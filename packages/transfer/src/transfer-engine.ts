import { IntegrityService } from '@peerlink/integrity';
import {
  DEFAULT_CHUNK_SIZE_BYTES,
  PROTOCOL_VERSION,
  TransferStatus,
  decodeChunkFrame,
  decodeControlMessage,
  encodeChunkFrame,
  encodeControlMessage,
  type ControlMessage
} from '@peerlink/protocol';
import {
  COMPLETED_RECOVERY_TTL_MS,
  DEFAULT_RECOVERY_TTL_MS,
  RecoveryManager
} from '@peerlink/recovery';
import {
  ChunkBitset,
  PeerLinkError,
  PeerLinkErrorCode,
  expandMissingIndices,
  generateUuid,
  randomTokenBase64Url,
  type ChunkRange
} from '@peerlink/shared';
import type { PeerTransport, TransportState, Unsubscribe } from '@peerlink/transport';

export interface TransferSnapshot {
  transferId: string;
  direction: 'send' | 'receive';
  fileName: string;
  fileSize: number;
  mimeType: string;
  chunkSize: number;
  totalChunks: number;
  status: TransferStatus;
  persistedChunks: number;
  transferredBytes: number;
  remainingBytes: number;
  percentage: number;
  currentSpeedBps: number;
  averageSpeedBps: number;
  etaSeconds: number | null;
  recoveryToken: string;
  recoveryExpiresAt: string;
  needsSenderFileReattach: boolean;
  stagingCleared?: boolean | undefined;
  verifiedSha256?: string | undefined;
  errorCode?: PeerLinkErrorCode | undefined;
  errorMessage?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface TransferEngineOptions {
  transport: PeerTransport;
  recovery: RecoveryManager;
  integrity: IntegrityService;
  defaultChunkSizeBytes?: number | undefined;
  maxInFlightChunks?: number | undefined;
  highWaterMarkBytes?: number | undefined;
  lowWaterMarkBytes?: number | undefined;
}

interface InternalTransfer {
  snapshot: TransferSnapshot;
  bitset: ChunkBitset;
  file?: File | undefined;
  pendingIndices: number[];
  inFlight: Set<number>;
  pumping: boolean;
  abortController?: AbortController | undefined;
  startedAtMs: number | null;
  lastTickAtMs: number;
  bytesSinceLastTick: number;
  ewmaSpeedBps: number;
  bytesAtResumeStart: number;
  writeChain: Promise<void>;
}

const DEFAULT_MAX_IN_FLIGHT = 32;
const DEFAULT_HIGH_WATER_MARK = 4_194_304; // 4 MiB
const DEFAULT_LOW_WATER_MARK = 1_048_576; // 1 MiB
const TELEMETRY_EMIT_INTERVAL_MS = 150;
const PIPELINE_PREPARE_CONCURRENCY = 4;

export class TransferEngine {
  private readonly transport: PeerTransport;
  private readonly recovery: RecoveryManager;
  private readonly integrity: IntegrityService;
  private readonly explicitDefaultChunkSize: number | undefined;
  private readonly defaultChunkSize: number;
  private readonly maxInFlight: number;
  private readonly highWaterMark: number;
  private readonly lowWaterMark: number;

  private readonly transfers = new Map<string, InternalTransfer>();
  private readonly listeners = new Set<(snapshots: TransferSnapshot[]) => void>();
  private readonly unsubscribes: Unsubscribe[] = [];
  private telemetryTimer: ReturnType<typeof setTimeout> | null = null;
  private activeLockRelease: (() => void) | null = null;

  constructor(options: TransferEngineOptions) {
    this.transport = options.transport;
    this.recovery = options.recovery;
    this.integrity = options.integrity;
    this.explicitDefaultChunkSize = options.defaultChunkSizeBytes;
    this.defaultChunkSize = options.defaultChunkSizeBytes ?? DEFAULT_CHUNK_SIZE_BYTES;
    this.maxInFlight = options.maxInFlightChunks ?? DEFAULT_MAX_IN_FLIGHT;
    this.highWaterMark = options.highWaterMarkBytes ?? DEFAULT_HIGH_WATER_MARK;
    this.lowWaterMark = options.lowWaterMarkBytes ?? DEFAULT_LOW_WATER_MARK;

    this.unsubscribes.push(
      this.transport.onControlMessage((bytes) => {
        void this.handleControlMessage(bytes);
      }),
      this.transport.onDataMessage((bytes) => {
        void this.handleDataMessage(bytes);
      }),
      this.transport.onStateChange((state) => {
        void this.handleTransportStateChange(state);
      })
    );
  }

  public subscribe(listener: (snapshots: TransferSnapshot[]) => void): Unsubscribe {
    this.listeners.add(listener);
    listener(this.getSnapshots());
    return () => this.listeners.delete(listener);
  }

  public getSnapshots(): TransferSnapshot[] {
    return Array.from(this.transfers.values()).map((t) => ({ ...t.snapshot }));
  }

  public getSnapshot(transferId: string): TransferSnapshot | undefined {
    const entry = this.transfers.get(transferId);
    return entry ? { ...entry.snapshot } : undefined;
  }

  /**
   * Restores eligible interrupted/paused transfers from local persistence after a refresh.
   */
  public async hydrateFromRecovery(): Promise<TransferSnapshot[]> {
    const records = await this.recovery.listRecoverable();
    for (const rec of records) {
      if (this.transfers.has(rec.transferId)) continue;
      const bitset = new ChunkBitset(rec.totalChunks, rec.bitsetBytes);
      const persistedChunks = bitset.count();
      const transferredBytes = this.computeTransferredBytes(
        rec.fileSize,
        rec.chunkSize,
        rec.totalChunks,
        bitset
      );
      const status =
        rec.status === TransferStatus.TRANSFERRING ||
        rec.status === TransferStatus.PREPARING ||
        rec.status === TransferStatus.RESUMING ||
        rec.status === TransferStatus.VERIFYING
          ? TransferStatus.INTERRUPTED
          : rec.status;

      if (status !== rec.status) {
        await this.recovery.updateStatus(rec.transferId, status);
      }

      const entry: InternalTransfer = {
        snapshot: {
          transferId: rec.transferId,
          direction: rec.direction,
          fileName: rec.fileName,
          fileSize: rec.fileSize,
          mimeType: rec.mimeType,
          chunkSize: rec.chunkSize,
          totalChunks: rec.totalChunks,
          status,
          persistedChunks,
          transferredBytes,
          remainingBytes: Math.max(0, rec.fileSize - transferredBytes),
          percentage:
            rec.fileSize === 0
              ? status === TransferStatus.COMPLETED
                ? 100
                : 0
              : Math.min(100, (transferredBytes / rec.fileSize) * 100),
          currentSpeedBps: 0,
          averageSpeedBps: 0,
          etaSeconds: null,
          recoveryToken: rec.recoveryToken,
          recoveryExpiresAt: rec.recoveryExpiresAt,
          needsSenderFileReattach: rec.direction === 'send',
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt
        },
        bitset,
        pendingIndices: expandMissingIndices(bitset.toMissingRanges()),
        inFlight: new Set(),
        pumping: false,
        startedAtMs: null,
        lastTickAtMs: Date.now(),
        bytesSinceLastTick: 0,
        ewmaSpeedBps: 0,
        bytesAtResumeStart: transferredBytes,
        writeChain: Promise.resolve()
      };

      // Try automatic FileSystemFileHandle restoration if permission is already granted
      if (rec.direction === 'send' && rec.fileHandle) {
        try {
          const perm = await (
            rec.fileHandle as FileSystemFileHandle & {
              queryPermission?: (desc: { mode: string }) => Promise<string>;
            }
          ).queryPermission?.({ mode: 'read' });
          if (perm === 'granted') {
            const restoredFile = await rec.fileHandle.getFile();
            if (await this.recovery.validateSenderFile(rec.transferId, restoredFile)) {
              entry.file = restoredFile;
              entry.snapshot.needsSenderFileReattach = false;
            }
          }
        } catch {
          // User re-selection fallback remains available
        }
      }

      this.transfers.set(rec.transferId, entry);
    }
    this.emitSnapshots();
    return this.getSnapshots();
  }

  public async attachSenderFileForRecovery(
    transferId: string,
    file: File,
    fileHandle?: FileSystemFileHandle
  ): Promise<void> {
    const entry = this.transfers.get(transferId);
    if (!entry || entry.snapshot.direction !== 'send') {
      throw new PeerLinkError(
        PeerLinkErrorCode.RECOVERY_UNAVAILABLE,
        'Sender transfer record not found.'
      );
    }
    const valid = await this.recovery.validateSenderFile(transferId, file);
    if (!valid) {
      throw new PeerLinkError(
        PeerLinkErrorCode.ORIGINAL_FILE_UNAVAILABLE,
        `Selected file does not match original transfer (${entry.snapshot.fileName}, ${entry.snapshot.fileSize} bytes).`
      );
    }
    entry.file = file;
    entry.snapshot.needsSenderFileReattach = false;
    if (fileHandle) {
      await this.recovery.attachSenderFileHandle(transferId, fileHandle);
    }
    this.emitSnapshots();
  }

  public async sendFile(
    file: File,
    options?: { chunkSize?: number | undefined; fileHandle?: FileSystemFileHandle | undefined }
  ): Promise<string> {
    if (this.transport.getState() !== 'connected') {
      throw new PeerLinkError(
        PeerLinkErrorCode.NETWORK_DISCONNECTED,
        'Cannot start transfer while peer transport is disconnected.',
        { recoverable: true }
      );
    }

    const transferId = generateUuid();
    const chunkSize = options?.chunkSize ?? this.chooseChunkSize(file.size);
    const totalChunks = file.size === 0 ? 0 : Math.ceil(file.size / chunkSize);
    const recoveryToken = randomTokenBase64Url(24);
    const now = new Date();
    const recoveryExpiresAt = new Date(now.getTime() + DEFAULT_RECOVERY_TTL_MS).toISOString();
    const fingerprint = await this.integrity.computeFileFingerprint(file);

    await this.recovery.createSenderRecord({
      transferId,
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || 'application/octet-stream',
      chunkSize,
      totalChunks,
      lastModified: file.lastModified,
      recoveryToken,
      fileFingerprint: fingerprint,
      fileHandle: options?.fileHandle,
      recoveryExpiresAt
    });

    const bitset = new ChunkBitset(totalChunks);
    const pendingIndices = Array.from({ length: totalChunks }, (_, i) => i);

    const entry: InternalTransfer = {
      snapshot: {
        transferId,
        direction: 'send',
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || 'application/octet-stream',
        chunkSize,
        totalChunks,
        status: TransferStatus.WAITING_APPROVAL,
        persistedChunks: 0,
        transferredBytes: 0,
        remainingBytes: file.size,
        percentage: 0,
        currentSpeedBps: 0,
        averageSpeedBps: 0,
        etaSeconds: null,
        recoveryToken,
        recoveryExpiresAt,
        needsSenderFileReattach: false,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      },
      bitset,
      file,
      pendingIndices,
      inFlight: new Set(),
      pumping: false,
      startedAtMs: null,
      lastTickAtMs: Date.now(),
      bytesSinceLastTick: 0,
      ewmaSpeedBps: 0,
      bytesAtResumeStart: 0,
      writeChain: Promise.resolve()
    };

    this.transfers.set(transferId, entry);
    this.emitSnapshots();

    await this.sendControl({
      version: PROTOCOL_VERSION,
      transferId,
      type: 'TRANSFER_REQUEST',
      fileName: file.name,
      fileSize: file.size,
      mimeType: entry.snapshot.mimeType,
      chunkSize,
      totalChunks,
      lastModified: file.lastModified,
      recoveryToken,
      recoveryExpiresAt
    });

    return transferId;
  }

  public async acceptTransfer(transferId: string): Promise<void> {
    const entry = this.requireTransfer(transferId);
    if (entry.snapshot.direction !== 'receive') return;

    let quota = await this.recovery.storage.getQuotaInfo();
    if (quota.availableBytes !== null && quota.availableBytes < entry.snapshot.fileSize) {
      await this.purgeExpiredTransfers();
      quota = await this.recovery.storage.getQuotaInfo();
      if (quota.availableBytes !== null && quota.availableBytes < entry.snapshot.fileSize) {
        const evictedIds = await this.recovery.evictCompletedTransfers(transferId);
        for (const id of evictedIds) {
          const evictedEntry = this.transfers.get(id);
          if (evictedEntry) {
            evictedEntry.snapshot.stagingCleared = true;
          }
        }
        if (evictedIds.length > 0) {
          this.emitSnapshots();
        }
        quota = await this.recovery.storage.getQuotaInfo();
      }
      if (quota.availableBytes !== null && quota.availableBytes < entry.snapshot.fileSize) {
        const msg = `Insufficient browser storage (${quota.availableBytes} bytes free, ${entry.snapshot.fileSize} bytes needed). Save and clear completed transfers to free space.`;
        await this.failTransfer(entry, PeerLinkErrorCode.STORAGE_UNAVAILABLE, msg, true);
        throw new PeerLinkError(PeerLinkErrorCode.STORAGE_UNAVAILABLE, msg);
      }
    }

    await this.recovery.createReceiverRecord({
      transferId,
      fileName: entry.snapshot.fileName,
      fileSize: entry.snapshot.fileSize,
      mimeType: entry.snapshot.mimeType,
      chunkSize: entry.snapshot.chunkSize,
      totalChunks: entry.snapshot.totalChunks,
      recoveryToken: entry.snapshot.recoveryToken,
      recoveryExpiresAt: entry.snapshot.recoveryExpiresAt
    });

    entry.snapshot.status = TransferStatus.TRANSFERRING;
    entry.startedAtMs = Date.now();
    entry.lastTickAtMs = Date.now();
    await this.recovery.updateStatus(transferId, TransferStatus.TRANSFERRING);
    this.emitSnapshots();

    await this.sendControl({
      version: PROTOCOL_VERSION,
      transferId,
      type: 'TRANSFER_ACCEPT'
    });
  }

  public async rejectTransfer(transferId: string, reason = 'Rejected by receiver'): Promise<void> {
    const entry = this.requireTransfer(transferId);
    entry.snapshot.status = TransferStatus.CANCELLED;
    entry.snapshot.errorCode = PeerLinkErrorCode.TRANSFER_REJECTED;
    entry.snapshot.errorMessage = reason;
    await this.recovery.deleteTransfer(transferId);
    this.emitSnapshots();

    if (this.transport.getState() === 'connected') {
      await this.sendControl({
        version: PROTOCOL_VERSION,
        transferId,
        type: 'TRANSFER_REJECT',
        reason
      });
    }
  }

  public async pauseTransfer(transferId: string): Promise<void> {
    const entry = this.requireTransfer(transferId);
    if (
      entry.snapshot.status !== TransferStatus.TRANSFERRING &&
      entry.snapshot.status !== TransferStatus.PREPARING
    ) {
      return;
    }
    entry.snapshot.status = TransferStatus.PAUSED;
    entry.abortController?.abort();
    await this.recovery.flushRecord(transferId);
    await this.recovery.updateStatus(transferId, TransferStatus.PAUSED);
    this.emitSnapshots();

    if (this.transport.getState() === 'connected') {
      await this.sendControl({
        version: PROTOCOL_VERSION,
        transferId,
        type: 'TRANSFER_PAUSE'
      });
    }
  }

  public async resumeTransfer(transferId: string): Promise<void> {
    const entry = this.requireTransfer(transferId);
    if (this.transport.getState() !== 'connected') {
      throw new PeerLinkError(
        PeerLinkErrorCode.NETWORK_DISCONNECTED,
        'Cannot resume until peer connection is restored.',
        { recoverable: true }
      );
    }

    if (entry.snapshot.direction === 'send') {
      if (!entry.file) {
        entry.snapshot.needsSenderFileReattach = true;
        this.emitSnapshots();
        throw new PeerLinkError(
          PeerLinkErrorCode.ORIGINAL_FILE_UNAVAILABLE,
          'Please re-select the original file to resume this transfer.'
        );
      }

      if (entry.snapshot.status === TransferStatus.PAUSED) {
        entry.snapshot.status = TransferStatus.TRANSFERRING;
        entry.startedAtMs = Date.now();
        entry.lastTickAtMs = Date.now();
        entry.bytesAtResumeStart = entry.snapshot.transferredBytes;
        await this.recovery.updateStatus(transferId, TransferStatus.TRANSFERRING);
        this.emitSnapshots();
        await this.sendControl({
          version: PROTOCOL_VERSION,
          transferId,
          type: 'TRANSFER_RESUME'
        });
        void this.pumpSendLoop(entry);
        return;
      }

      // Interrupted / cross-room recovery negotiation
      entry.snapshot.status = TransferStatus.RESUMING;
      await this.recovery.updateStatus(transferId, TransferStatus.RESUMING);
      this.emitSnapshots();

      await this.sendControl({
        version: PROTOCOL_VERSION,
        transferId,
        type: 'RECOVERY_REQUEST',
        recoveryToken: entry.snapshot.recoveryToken,
        fileName: entry.snapshot.fileName,
        fileSize: entry.snapshot.fileSize,
        chunkSize: entry.snapshot.chunkSize,
        totalChunks: entry.snapshot.totalChunks
      });
      return;
    }

    // Receiver initiating resume request for a paused transfer
    if (entry.snapshot.status === TransferStatus.PAUSED) {
      entry.snapshot.status = TransferStatus.TRANSFERRING;
      await this.recovery.updateStatus(transferId, TransferStatus.TRANSFERRING);
      this.emitSnapshots();
      await this.sendControl({
        version: PROTOCOL_VERSION,
        transferId,
        type: 'TRANSFER_RESUME'
      });
    }
  }

  public async cancelTransfer(transferId: string, reason = 'Cancelled by user'): Promise<void> {
    const entry = this.requireTransfer(transferId);
    entry.snapshot.status = TransferStatus.CANCELLED;
    entry.snapshot.errorCode = PeerLinkErrorCode.TRANSFER_CANCELLED;
    entry.snapshot.errorMessage = reason;
    entry.abortController?.abort();
    await this.recovery.deleteTransfer(transferId);
    this.emitSnapshots();

    if (this.transport.getState() === 'connected') {
      await this.sendControl({
        version: PROTOCOL_VERSION,
        transferId,
        type: 'TRANSFER_CANCEL',
        reason
      });
    }
  }

  public async exportReceivedBlob(transferId: string): Promise<Blob> {
    const entry = this.requireTransfer(transferId);
    if (entry.snapshot.direction !== 'receive' || entry.snapshot.status !== TransferStatus.COMPLETED) {
      throw new PeerLinkError(
        PeerLinkErrorCode.INVALID_STATE_TRANSITION,
        'Transfer must be completed before exporting.'
      );
    }
    return this.recovery.storage.exportBlob(
      transferId,
      entry.snapshot.totalChunks,
      entry.snapshot.chunkSize,
      entry.snapshot.fileSize,
      entry.snapshot.mimeType
    );
  }

  public async saveReceivedToFileHandle(
    transferId: string,
    targetHandle: FileSystemFileHandle
  ): Promise<void> {
    const entry = this.requireTransfer(transferId);
    if (!this.recovery.storage.saveToFileHandle) {
      const blob = await this.exportReceivedBlob(transferId);
      const writable = await targetHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    }
    await this.recovery.storage.saveToFileHandle(
      transferId,
      entry.snapshot.totalChunks,
      entry.snapshot.chunkSize,
      entry.snapshot.fileSize,
      targetHandle
    );
  }

  public async markTransferSavedAndCleanup(transferId: string): Promise<void> {
    await this.recovery.deleteTransfer(transferId);
    const entry = this.transfers.get(transferId);
    if (entry) {
      entry.snapshot.stagingCleared = true;
      this.emitSnapshots();
    }
  }

  public async purgeExpiredTransfers(nowMs = Date.now()): Promise<number> {
    const removed = await this.recovery.purgeExpired(nowMs);
    let evictedFromView = false;
    for (const [id, entry] of this.transfers.entries()) {
      const s = entry.snapshot.status;
      if (
        s !== TransferStatus.TRANSFERRING &&
        s !== TransferStatus.VERIFYING &&
        s !== TransferStatus.RESUMING &&
        s !== TransferStatus.PREPARING &&
        Date.parse(entry.snapshot.recoveryExpiresAt) <= nowMs
      ) {
        this.transfers.delete(id);
        evictedFromView = true;
      }
    }
    if (evictedFromView) {
      this.emitSnapshots();
    }
    return removed;
  }

  public dispose(): void {
    if (this.telemetryTimer) {
      clearTimeout(this.telemetryTimer);
      this.telemetryTimer = null;
    }
    this.releaseActiveTransferLock();
    for (const entry of this.transfers.values()) {
      entry.abortController?.abort();
    }
    for (const unsub of this.unsubscribes) {
      unsub();
    }
    this.unsubscribes.length = 0;
    this.listeners.clear();
  }

  private async handleControlMessage(bytes: Uint8Array): Promise<void> {
    let msg: ControlMessage;
    try {
      msg = decodeControlMessage(bytes);
    } catch {
      return;
    }

    switch (msg.type) {
      case 'TRANSFER_REQUEST': {
        if (this.transfers.has(msg.transferId)) return;
        const bitset = new ChunkBitset(msg.totalChunks);
        const now = new Date().toISOString();
        const entry: InternalTransfer = {
          snapshot: {
            transferId: msg.transferId,
            direction: 'receive',
            fileName: msg.fileName,
            fileSize: msg.fileSize,
            mimeType: msg.mimeType,
            chunkSize: msg.chunkSize,
            totalChunks: msg.totalChunks,
            status: TransferStatus.WAITING_APPROVAL,
            persistedChunks: 0,
            transferredBytes: 0,
            remainingBytes: msg.fileSize,
            percentage: 0,
            currentSpeedBps: 0,
            averageSpeedBps: 0,
            etaSeconds: null,
            recoveryToken: msg.recoveryToken,
            recoveryExpiresAt: msg.recoveryExpiresAt,
            needsSenderFileReattach: false,
            createdAt: now,
            updatedAt: now
          },
          bitset,
          pendingIndices: [],
          inFlight: new Set(),
          pumping: false,
          startedAtMs: null,
          lastTickAtMs: Date.now(),
          bytesSinceLastTick: 0,
          ewmaSpeedBps: 0,
          bytesAtResumeStart: 0,
          writeChain: Promise.resolve()
        };
        this.transfers.set(msg.transferId, entry);
        this.emitSnapshots();
        break;
      }

      case 'TRANSFER_ACCEPT': {
        const entry = this.transfers.get(msg.transferId);
        if (!entry || entry.snapshot.direction !== 'send') return;
        entry.snapshot.status = TransferStatus.TRANSFERRING;
        entry.startedAtMs = Date.now();
        entry.lastTickAtMs = Date.now();
        await this.recovery.updateStatus(msg.transferId, TransferStatus.TRANSFERRING);
        this.emitSnapshots();
        if (entry.snapshot.totalChunks === 0) {
          await this.finalizeSenderVerification(entry);
        } else {
          void this.pumpSendLoop(entry);
        }
        break;
      }

      case 'TRANSFER_REJECT': {
        const entry = this.transfers.get(msg.transferId);
        if (!entry) return;
        entry.snapshot.status = TransferStatus.CANCELLED;
        entry.snapshot.errorCode = PeerLinkErrorCode.TRANSFER_REJECTED;
        entry.snapshot.errorMessage = msg.reason ?? 'Rejected by receiver';
        await this.recovery.deleteTransfer(msg.transferId);
        this.emitSnapshots();
        break;
      }

      case 'TRANSFER_PAUSE': {
        const entry = this.transfers.get(msg.transferId);
        if (!entry) return;
        entry.snapshot.status = TransferStatus.PAUSED;
        entry.abortController?.abort();
        await this.recovery.updateStatus(msg.transferId, TransferStatus.PAUSED);
        this.emitSnapshots();
        break;
      }

      case 'TRANSFER_RESUME': {
        const entry = this.transfers.get(msg.transferId);
        if (!entry) return;
        if (entry.snapshot.status === TransferStatus.PAUSED) {
          entry.snapshot.status = TransferStatus.TRANSFERRING;
          entry.startedAtMs = Date.now();
          entry.lastTickAtMs = Date.now();
          entry.bytesAtResumeStart = entry.snapshot.transferredBytes;
          await this.recovery.updateStatus(msg.transferId, TransferStatus.TRANSFERRING);
          this.emitSnapshots();
          if (entry.snapshot.direction === 'send') {
            void this.pumpSendLoop(entry);
          }
        }
        break;
      }

      case 'TRANSFER_CANCEL': {
        const entry = this.transfers.get(msg.transferId);
        if (!entry) return;
        entry.snapshot.status = TransferStatus.CANCELLED;
        entry.snapshot.errorCode = PeerLinkErrorCode.TRANSFER_CANCELLED;
        entry.snapshot.errorMessage = msg.reason ?? 'Cancelled by peer';
        entry.abortController?.abort();
        await this.recovery.deleteTransfer(msg.transferId);
        this.emitSnapshots();
        break;
      }

      case 'CHUNK_ACK': {
        const entry = this.transfers.get(msg.transferId);
        if (!entry || entry.snapshot.direction !== 'send') return;
        entry.inFlight.delete(msg.chunkIndex);
        const newlyAcked = entry.bitset.set(msg.chunkIndex);
        if (newlyAcked) {
          await this.recovery.markChunkCompleted(msg.transferId, msg.chunkIndex, true, {
            deferPersist: true
          });
          const chunkBytes = this.expectedChunkLength(entry.snapshot, msg.chunkIndex);
          this.updateTelemetry(entry, chunkBytes, true);
        }
        if (
          entry.snapshot.persistedChunks >= entry.snapshot.totalChunks &&
          entry.snapshot.status === TransferStatus.TRANSFERRING
        ) {
          await this.recovery.flushRecord(msg.transferId);
          await this.finalizeSenderVerification(entry);
        } else {
          void this.pumpSendLoop(entry);
        }
        break;
      }

      case 'CHUNK_RETRY': {
        const entry = this.transfers.get(msg.transferId);
        if (!entry || entry.snapshot.direction !== 'send') return;
        entry.inFlight.delete(msg.chunkIndex);
        if (!entry.bitset.has(msg.chunkIndex) && !entry.pendingIndices.includes(msg.chunkIndex)) {
          entry.pendingIndices.unshift(msg.chunkIndex);
        }
        void this.pumpSendLoop(entry);
        break;
      }

      case 'RECOVERY_REQUEST': {
        const rec = await this.recovery.getRecord(msg.transferId);
        if (
          !rec ||
          rec.direction !== 'receive' ||
          rec.recoveryToken !== msg.recoveryToken ||
          rec.fileSize !== msg.fileSize ||
          rec.chunkSize !== msg.chunkSize ||
          Date.parse(rec.recoveryExpiresAt) <= Date.now()
        ) {
          await this.sendControl({
            version: PROTOCOL_VERSION,
            transferId: msg.transferId,
            type: 'RECOVERY_METADATA',
            accepted: false,
            persistedChunkCount: 0,
            receivedRanges: [],
            reason: 'Recovery data unavailable or expired on receiver.'
          });
          return;
        }

        const entry = this.transfers.get(msg.transferId);
        if (entry) {
          entry.snapshot.status = TransferStatus.TRANSFERRING;
          entry.startedAtMs = Date.now();
          entry.lastTickAtMs = Date.now();
          entry.bytesAtResumeStart = entry.snapshot.transferredBytes;
        }
        await this.recovery.updateStatus(msg.transferId, TransferStatus.TRANSFERRING);
        const ranges = await this.recovery.getReceivedAndMissingRanges(msg.transferId);
        this.emitSnapshots();

        await this.sendControl({
          version: PROTOCOL_VERSION,
          transferId: msg.transferId,
          type: 'RECOVERY_METADATA',
          accepted: true,
          persistedChunkCount: ranges.persistedChunkCount,
          receivedRanges: ranges.receivedRanges
        });
        break;
      }

      case 'RECOVERY_METADATA': {
        const entry = this.transfers.get(msg.transferId);
        if (!entry || entry.snapshot.direction !== 'send') return;
        if (!msg.accepted) {
          await this.failTransfer(
            entry,
            PeerLinkErrorCode.RECOVERY_UNAVAILABLE,
            msg.reason ?? 'Receiver cannot resume this transfer.',
            false
          );
          return;
        }

        const missingRanges = await this.recovery.applyRemoteReceivedRanges(
          msg.transferId,
          msg.receivedRanges as ChunkRange[]
        );
        entry.bitset = ChunkBitset.fromRanges(
          entry.snapshot.totalChunks,
          msg.receivedRanges as ChunkRange[]
        );
        entry.inFlight.clear();
        entry.pendingIndices = expandMissingIndices(missingRanges);
        this.recalculateCounts(entry);

        await this.sendControl({
          version: PROTOCOL_VERSION,
          transferId: msg.transferId,
          type: 'MISSING_CHUNKS',
          missingRanges
        });

        entry.snapshot.status = TransferStatus.TRANSFERRING;
        entry.startedAtMs = Date.now();
        entry.lastTickAtMs = Date.now();
        entry.bytesAtResumeStart = entry.snapshot.transferredBytes;
        await this.recovery.updateStatus(msg.transferId, TransferStatus.TRANSFERRING);
        this.emitSnapshots();

        if (entry.bitset.isComplete()) {
          await this.finalizeSenderVerification(entry);
        } else {
          void this.pumpSendLoop(entry);
        }
        break;
      }

      case 'INTEGRITY_CHECK': {
        const entry = this.transfers.get(msg.transferId);
        if (!entry || entry.snapshot.direction !== 'receive') return;
        entry.writeChain = entry.writeChain.then(async () => {
          await this.recovery.flushRecord(msg.transferId);
          if (entry.snapshot.persistedChunks < entry.snapshot.totalChunks) {
            await this.sendControl({
              version: PROTOCOL_VERSION,
              transferId: msg.transferId,
              type: 'INTEGRITY_RESULT',
              valid: false,
              reason: 'Missing chunks during integrity check.'
            });
            await this.failTransfer(
              entry,
              PeerLinkErrorCode.INTEGRITY_MISMATCH,
              'Transfer incomplete at integrity check.',
              false
            );
            return;
          }

          entry.snapshot.status = TransferStatus.VERIFYING;
          await this.recovery.updateStatus(msg.transferId, TransferStatus.VERIFYING);
          this.emitSnapshots();

          const session = await this.integrity.createStreamSession();
          try {
            if (entry.snapshot.totalChunks > 0) {
              for await (const chunk of this.recovery.storage.iterateChunks(
                msg.transferId,
                entry.snapshot.totalChunks,
                entry.snapshot.chunkSize,
                entry.snapshot.fileSize
              )) {
                await session.update(chunk);
              }
            }
            const computed = await session.digestHex();
            if (computed !== msg.fileSha256) {
              await this.sendControl({
                version: PROTOCOL_VERSION,
                transferId: msg.transferId,
                type: 'INTEGRITY_RESULT',
                valid: false,
                computedSha256: computed,
                reason: 'SHA-256 verification mismatch.'
              });
              await this.failTransfer(
                entry,
                PeerLinkErrorCode.INTEGRITY_MISMATCH,
                'Reconstructed file failed SHA-256 verification.',
                false
              );
              return;
            }

            entry.snapshot.status = TransferStatus.COMPLETED;
            entry.snapshot.verifiedSha256 = computed;
            entry.snapshot.etaSeconds = 0;
            entry.snapshot.recoveryExpiresAt = new Date(
              Math.min(
                Date.parse(entry.snapshot.recoveryExpiresAt) || Infinity,
                Date.now() + COMPLETED_RECOVERY_TTL_MS
              )
            ).toISOString();
            await this.recovery.updateStatus(msg.transferId, TransferStatus.COMPLETED);
            this.emitSnapshots();

            await this.sendControl({
              version: PROTOCOL_VERSION,
              transferId: msg.transferId,
              type: 'INTEGRITY_RESULT',
              valid: true,
              computedSha256: computed
            });
          } catch (err) {
            await session.dispose().catch(() => undefined);
            await this.failTransfer(
              entry,
              PeerLinkErrorCode.INTEGRITY_MISMATCH,
              err instanceof Error ? err.message : 'Integrity verification failed.',
              false
            );
          }
        });
        await entry.writeChain;
        break;
      }

      case 'INTEGRITY_RESULT': {
        const entry = this.transfers.get(msg.transferId);
        if (!entry || entry.snapshot.direction !== 'send') return;
        if (msg.valid) {
          entry.snapshot.status = TransferStatus.COMPLETED;
          entry.snapshot.verifiedSha256 = msg.computedSha256;
          entry.snapshot.etaSeconds = 0;
          entry.snapshot.recoveryExpiresAt = new Date(
            Math.min(
              Date.parse(entry.snapshot.recoveryExpiresAt) || Infinity,
              Date.now() + COMPLETED_RECOVERY_TTL_MS
            )
          ).toISOString();
          await this.recovery.updateStatus(msg.transferId, TransferStatus.COMPLETED);
          this.emitSnapshots();
          await this.sendControl({
            version: PROTOCOL_VERSION,
            transferId: msg.transferId,
            type: 'TRANSFER_COMPLETE'
          });
        } else {
          await this.failTransfer(
            entry,
            PeerLinkErrorCode.INTEGRITY_MISMATCH,
            msg.reason ?? 'Receiver reported SHA-256 mismatch.',
            false
          );
        }
        break;
      }

      case 'TRANSFER_FAILED': {
        const entry = this.transfers.get(msg.transferId);
        if (!entry) return;
        await this.failTransfer(entry, msg.errorCode, msg.message, false);
        break;
      }
    }
  }

  private async handleDataMessage(bytes: Uint8Array): Promise<void> {
    let decoded: ReturnType<typeof decodeChunkFrame>;
    try {
      decoded = decodeChunkFrame(bytes);
    } catch {
      return;
    }

    const { header, payload } = decoded;
    const entry = this.transfers.get(header.transferId);
    if (!entry || entry.snapshot.direction !== 'receive') return;

    if (
      entry.snapshot.status === TransferStatus.CANCELLED ||
      entry.snapshot.status === TransferStatus.COMPLETED
    ) {
      return;
    }

    if (header.chunkIndex < 0 || header.chunkIndex >= entry.snapshot.totalChunks) {
      await this.sendChunkRetry(header.transferId, header.chunkIndex, 'Chunk index out of bounds');
      return;
    }

    const expectedLen = this.expectedChunkLength(entry.snapshot, header.chunkIndex);
    if (payload.length !== expectedLen) {
      await this.sendChunkRetry(header.transferId, header.chunkIndex, 'Unexpected chunk length');
      return;
    }

    // Pipeline SHA-256 verification before entering the serialized disk-write chain
    const validDigest = await this.integrity.verifyChunk(payload, header.chunkSha256);
    if (!validDigest) {
      await this.sendChunkRetry(header.transferId, header.chunkIndex, 'Chunk SHA-256 mismatch');
      return;
    }

    entry.writeChain = entry.writeChain.then(async () => {
      if (
        entry.snapshot.status === TransferStatus.CANCELLED ||
        entry.snapshot.status === TransferStatus.COMPLETED
      ) {
        return;
      }

      // Duplicate chunk handling (Section 5.6): do not overwrite or corrupt already persisted chunk
      if (entry.bitset.has(header.chunkIndex)) {
        await this.sendControl({
          version: PROTOCOL_VERSION,
          transferId: header.transferId,
          type: 'CHUNK_ACK',
          chunkIndex: header.chunkIndex
        });
        return;
      }

      try {
        await this.recovery.storage.writeChunk(
          header.transferId,
          header.chunkIndex,
          entry.snapshot.chunkSize,
          payload
        );
        const newlyPersisted = entry.bitset.set(header.chunkIndex);
        if (newlyPersisted) {
          await this.recovery.markChunkCompleted(header.transferId, header.chunkIndex, true, {
            deferPersist: true
          });
          this.updateTelemetry(entry, payload.length, true);
        }

        // Critical reliability rule (Section 5.4): ACK only AFTER persistence succeeds
        await this.sendControl({
          version: PROTOCOL_VERSION,
          transferId: header.transferId,
          type: 'CHUNK_ACK',
          chunkIndex: header.chunkIndex
        });
      } catch (err) {
        await this.failTransfer(
          entry,
          PeerLinkErrorCode.STORAGE_UNAVAILABLE,
          err instanceof Error ? err.message : 'Receiver storage write failed.',
          true
        );
      }
    });

    await entry.writeChain;
  }

  private async pumpSendLoop(entry: InternalTransfer): Promise<void> {
    if (entry.pumping) return;
    if (entry.snapshot.status !== TransferStatus.TRANSFERRING || !entry.file) return;

    entry.pumping = true;
    const abortController = new AbortController();
    entry.abortController = abortController;

    try {
      while (
        entry.snapshot.status === TransferStatus.TRANSFERRING &&
        this.transport.getState() === 'connected' &&
        entry.pendingIndices.length > 0 &&
        entry.inFlight.size < this.maxInFlight
      ) {
        if (this.transport.getBufferedAmount() > this.highWaterMark) {
          await this.transport.waitForBufferDrain(this.lowWaterMark, abortController.signal);
          if (entry.snapshot.status !== TransferStatus.TRANSFERRING) break;
        }

        const availableSlots = this.maxInFlight - entry.inFlight.size;
        const batchSize = Math.min(
          PIPELINE_PREPARE_CONCURRENCY,
          availableSlots,
          entry.pendingIndices.length
        );
        const batchIndices: number[] = [];
        while (batchIndices.length < batchSize && entry.pendingIndices.length > 0) {
          const idx = entry.pendingIndices.shift();
          if (idx === undefined) break;
          if (!entry.bitset.has(idx) && !entry.inFlight.has(idx)) {
            batchIndices.push(idx);
          }
        }
        if (batchIndices.length === 0) continue;

        const file = entry.file;
        const prepared = await Promise.all(
          batchIndices.map(async (chunkIndex) => {
            const start = chunkIndex * entry.snapshot.chunkSize;
            const end = Math.min(entry.snapshot.fileSize, start + entry.snapshot.chunkSize);
            const buf = await file.slice(start, end).arrayBuffer();
            const bytes = new Uint8Array(buf);
            const digest = await this.integrity.hashChunk(bytes);
            const frame = encodeChunkFrame(entry.snapshot.transferId, chunkIndex, digest, bytes);
            return { chunkIndex, frame };
          })
        );

        for (let i = 0; i < prepared.length; i++) {
          const item = prepared[i]!;
          if (entry.snapshot.status !== TransferStatus.TRANSFERRING) {
            for (let j = prepared.length - 1; j >= i; j--) {
              entry.pendingIndices.unshift(prepared[j]!.chunkIndex);
            }
            return;
          }
          entry.inFlight.add(item.chunkIndex);
          try {
            await this.transport.sendData(item.frame);
          } catch (err) {
            entry.inFlight.delete(item.chunkIndex);
            for (let j = prepared.length - 1; j >= i; j--) {
              entry.pendingIndices.unshift(prepared[j]!.chunkIndex);
            }
            throw err;
          }
        }
      }
    } catch (err) {
      if (
        err instanceof PeerLinkError &&
        err.code === PeerLinkErrorCode.NETWORK_DISCONNECTED
      ) {
        await this.markInterrupted(entry);
      }
    } finally {
      entry.pumping = false;
    }
  }

  private async finalizeSenderVerification(entry: InternalTransfer): Promise<void> {
    if (!entry.file) {
      await this.failTransfer(
        entry,
        PeerLinkErrorCode.ORIGINAL_FILE_UNAVAILABLE,
        'Original file unavailable for integrity verification.',
        false
      );
      return;
    }
    entry.snapshot.status = TransferStatus.VERIFYING;
    await this.recovery.updateStatus(entry.snapshot.transferId, TransferStatus.VERIFYING);
    this.emitSnapshots();

    const fileSha256 = await this.integrity.hashBlobIncremental(
      entry.file,
      entry.snapshot.chunkSize
    );

    if (this.transport.getState() === 'connected') {
      await this.sendControl({
        version: PROTOCOL_VERSION,
        transferId: entry.snapshot.transferId,
        type: 'INTEGRITY_CHECK',
        fileSha256,
        totalBytes: entry.snapshot.fileSize
      });
    } else {
      await this.markInterrupted(entry);
    }
  }

  private async handleTransportStateChange(state: TransportState): Promise<void> {
    if (
      state === 'disconnected' ||
      state === 'reconnecting' ||
      state === 'failed' ||
      state === 'closed'
    ) {
      for (const entry of this.transfers.values()) {
        if (
          entry.snapshot.status === TransferStatus.TRANSFERRING ||
          entry.snapshot.status === TransferStatus.PREPARING ||
          entry.snapshot.status === TransferStatus.RESUMING ||
          entry.snapshot.status === TransferStatus.VERIFYING
        ) {
          await this.markInterrupted(entry);
        }
      }
    }
  }

  private async markInterrupted(entry: InternalTransfer): Promise<void> {
    entry.abortController?.abort();
    entry.inFlight.clear();
    entry.pendingIndices = expandMissingIndices(entry.bitset.toMissingRanges());
    entry.snapshot.status = TransferStatus.INTERRUPTED;
    entry.snapshot.currentSpeedBps = 0;
    entry.snapshot.etaSeconds = null;
    entry.snapshot.updatedAt = new Date().toISOString();
    await this.recovery.flushRecord(entry.snapshot.transferId);
    await this.recovery.updateStatus(entry.snapshot.transferId, TransferStatus.INTERRUPTED);
    this.emitSnapshots();
  }

  private async failTransfer(
    entry: InternalTransfer,
    errorCode: PeerLinkErrorCode,
    message: string,
    notifyPeer: boolean
  ): Promise<void> {
    entry.abortController?.abort();
    entry.snapshot.status = TransferStatus.FAILED;
    entry.snapshot.errorCode = errorCode;
    entry.snapshot.errorMessage = message;
    entry.snapshot.currentSpeedBps = 0;
    entry.snapshot.etaSeconds = null;
    entry.snapshot.updatedAt = new Date().toISOString();
    await this.recovery.updateStatus(entry.snapshot.transferId, TransferStatus.FAILED);
    this.emitSnapshots();

    if (notifyPeer && this.transport.getState() === 'connected') {
      await this.sendControl({
        version: PROTOCOL_VERSION,
        transferId: entry.snapshot.transferId,
        type: 'TRANSFER_FAILED',
        errorCode,
        message
      }).catch(() => undefined);
    }
  }

  private updateTelemetry(
    entry: InternalTransfer,
    deltaBytes: number,
    incrementPersistedCount = false
  ): void {
    const now = Date.now();
    entry.bytesSinceLastTick += deltaBytes;
    const elapsedTickSec = Math.max(0.05, (now - entry.lastTickAtMs) / 1000);
    const instBps = entry.bytesSinceLastTick / elapsedTickSec;
    entry.ewmaSpeedBps =
      entry.ewmaSpeedBps === 0 ? instBps : entry.ewmaSpeedBps * 0.7 + instBps * 0.3;
    entry.lastTickAtMs = now;
    entry.bytesSinceLastTick = 0;

    if (incrementPersistedCount) {
      entry.snapshot.persistedChunks += 1;
      entry.snapshot.transferredBytes = Math.min(
        entry.snapshot.fileSize,
        entry.snapshot.transferredBytes + deltaBytes
      );
      entry.snapshot.remainingBytes = Math.max(
        0,
        entry.snapshot.fileSize - entry.snapshot.transferredBytes
      );
      entry.snapshot.percentage =
        entry.snapshot.fileSize === 0
          ? 100
          : Math.min(100, (entry.snapshot.transferredBytes / entry.snapshot.fileSize) * 100);
    } else {
      this.recalculateCounts(entry);
    }

    const totalElapsedSec =
      entry.startedAtMs !== null ? Math.max(0.05, (now - entry.startedAtMs) / 1000) : 0.05;
    const sessionBytes = Math.max(0, entry.snapshot.transferredBytes - entry.bytesAtResumeStart);
    const avgBps = sessionBytes / totalElapsedSec;

    entry.snapshot.currentSpeedBps = Math.round(entry.ewmaSpeedBps);
    entry.snapshot.averageSpeedBps = Math.round(avgBps);
    entry.snapshot.etaSeconds =
      avgBps > 0 && entry.snapshot.remainingBytes > 0
        ? entry.snapshot.remainingBytes / avgBps
        : entry.snapshot.remainingBytes === 0
          ? 0
          : null;
    entry.snapshot.updatedAt = new Date(now).toISOString();
    if (entry.snapshot.persistedChunks >= entry.snapshot.totalChunks) {
      this.emitSnapshots();
    } else {
      this.scheduleTelemetryEmit();
    }
  }

  private recalculateCounts(entry: InternalTransfer): void {
    const persistedChunks = entry.bitset.count();
    const transferredBytes = this.computeTransferredBytes(
      entry.snapshot.fileSize,
      entry.snapshot.chunkSize,
      entry.snapshot.totalChunks,
      entry.bitset
    );
    entry.snapshot.persistedChunks = persistedChunks;
    entry.snapshot.transferredBytes = transferredBytes;
    entry.snapshot.remainingBytes = Math.max(0, entry.snapshot.fileSize - transferredBytes);
    entry.snapshot.percentage =
      entry.snapshot.fileSize === 0
        ? 100
        : Math.min(100, (transferredBytes / entry.snapshot.fileSize) * 100);
  }

  private computeTransferredBytes(
    fileSize: number,
    chunkSize: number,
    totalChunks: number,
    bitset: ChunkBitset
  ): number {
    let bytes = 0;
    for (let i = 0; i < totalChunks; i++) {
      if (bitset.has(i)) {
        bytes += Math.min(chunkSize, fileSize - i * chunkSize);
      }
    }
    return bytes;
  }

  private expectedChunkLength(snapshot: TransferSnapshot, chunkIndex: number): number {
    return Math.min(snapshot.chunkSize, snapshot.fileSize - chunkIndex * snapshot.chunkSize);
  }

  private async sendControl(msg: ControlMessage): Promise<void> {
    await this.transport.sendControl(encodeControlMessage(msg));
  }

  private async sendChunkRetry(
    transferId: string,
    chunkIndex: number,
    reason: string
  ): Promise<void> {
    if (this.transport.getState() === 'connected') {
      await this.sendControl({
        version: PROTOCOL_VERSION,
        transferId,
        type: 'CHUNK_RETRY',
        chunkIndex,
        reason
      }).catch(() => undefined);
    }
  }

  private requireTransfer(transferId: string): InternalTransfer {
    const entry = this.transfers.get(transferId);
    if (!entry) {
      throw new PeerLinkError(
        PeerLinkErrorCode.RECOVERY_UNAVAILABLE,
        `Unknown transfer: ${transferId}`
      );
    }
    return entry;
  }

  private chooseChunkSize(fileSize: number): number {
    if (this.explicitDefaultChunkSize !== undefined) {
      return this.explicitDefaultChunkSize;
    }
    if (this.recovery.storage.backend === 'indexeddb') {
      // Minimize per-chunk IndexedDB transaction overhead over HTTP LAN sessions
      if (fileSize >= 8 * 1024 * 1024) {
        return 1_048_576; // 1 MiB for >= 8 MiB
      }
      if (fileSize >= 1024 * 1024) {
        return 524_288; // 512 KiB for 1–8 MiB
      }
    }
    if (fileSize >= 512 * 1024 * 1024) {
      return 1_048_576; // 1 MiB for >= 512 MiB
    }
    if (fileSize >= 64 * 1024 * 1024) {
      return 524_288; // 512 KiB for 64–512 MiB
    }
    return this.defaultChunkSize;
  }

  private scheduleTelemetryEmit(): void {
    if (this.telemetryTimer) return;
    this.telemetryTimer = setTimeout(() => {
      this.telemetryTimer = null;
      this.emitSnapshotsNow();
    }, TELEMETRY_EMIT_INTERVAL_MS);
  }

  private updateBackgroundLock(snapshots: TransferSnapshot[]): void {
    const hasActive = snapshots.some(
      (s) =>
        s.status === TransferStatus.TRANSFERRING ||
        s.status === TransferStatus.VERIFYING ||
        s.status === TransferStatus.RESUMING
    );
    if (hasActive && !this.activeLockRelease) {
      const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
      if (locks?.request) {
        let released = false;
        void locks
          .request('peerlink-active-transfer', () => {
            if (released) return Promise.resolve();
            return new Promise<void>((resolve) => {
              this.activeLockRelease = () => {
                released = true;
                this.activeLockRelease = null;
                resolve();
              };
            });
          })
          .catch(() => undefined);
      }
    } else if (!hasActive && this.activeLockRelease) {
      this.releaseActiveTransferLock();
    }
  }

  private releaseActiveTransferLock(): void {
    const release = this.activeLockRelease;
    this.activeLockRelease = null;
    release?.();
  }

  private emitSnapshots(): void {
    if (this.telemetryTimer) {
      clearTimeout(this.telemetryTimer);
      this.telemetryTimer = null;
    }
    this.emitSnapshotsNow();
  }

  private emitSnapshotsNow(): void {
    const snapshots = this.getSnapshots();
    this.updateBackgroundLock(snapshots);
    for (const cb of this.listeners) {
      cb(snapshots);
    }
  }
}
