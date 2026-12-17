import { IntegrityService, type FileFingerprint } from '@peerlink/integrity';
import { TransferStatus } from '@peerlink/protocol';
import { ChunkBitset, type ChunkRange } from '@peerlink/shared';
import type { ChunkStorageAdapter } from './chunk-storage.js';
import { IndexedDbChunkStorage } from './idb-storage.js';
import { OpfsChunkStorage } from './opfs-storage.js';
import {
  IndexedDbRecoveryMetadataStore,
  type RecoveryMetadataStore,
  type RecoveryRecord
} from './recovery-store.js';

export const DEFAULT_RECOVERY_TTL_MS = 24 * 60 * 60 * 1000;
export const COMPLETED_RECOVERY_TTL_MS = 2 * 60 * 60 * 1000;
const CHECKPOINT_CHUNK_INTERVAL = 32;
const CHECKPOINT_TIME_INTERVAL_MS = 1_000;

export async function createBrowserChunkStorage(): Promise<ChunkStorageAdapter> {
  if (await OpfsChunkStorage.isSupported()) {
    return new OpfsChunkStorage();
  }
  return new IndexedDbChunkStorage();
}

interface CachedRecoveryEntry {
  record: RecoveryRecord;
  bitset: ChunkBitset;
  dirtyChunks: number;
  lastFlushedAt: number;
}

export class RecoveryManager {
  public readonly storage: ChunkStorageAdapter;
  public readonly metadataStore: RecoveryMetadataStore;
  private readonly integrity: IntegrityService;
  private readonly recoveryTtlMs: number;
  private readonly cache = new Map<string, CachedRecoveryEntry>();

  constructor(options: {
    storage: ChunkStorageAdapter;
    metadataStore?: RecoveryMetadataStore;
    integrity: IntegrityService;
    recoveryTtlMs?: number;
  }) {
    this.storage = options.storage;
    this.metadataStore = options.metadataStore ?? new IndexedDbRecoveryMetadataStore();
    this.integrity = options.integrity;
    this.recoveryTtlMs = options.recoveryTtlMs ?? DEFAULT_RECOVERY_TTL_MS;
  }

  public async createSenderRecord(params: {
    transferId: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    chunkSize: number;
    totalChunks: number;
    lastModified?: number | undefined;
    recoveryToken: string;
    fileFingerprint?: FileFingerprint | undefined;
    fileHandle?: FileSystemFileHandle | undefined;
    recoveryExpiresAt?: string | undefined;
  }): Promise<RecoveryRecord> {
    const now = new Date();
    const bitset = new ChunkBitset(params.totalChunks);
    const record: RecoveryRecord = {
      transferId: params.transferId,
      direction: 'send',
      fileName: params.fileName,
      fileSize: params.fileSize,
      mimeType: params.mimeType,
      chunkSize: params.chunkSize,
      totalChunks: params.totalChunks,
      lastModified: params.lastModified,
      recoveryToken: params.recoveryToken,
      status: TransferStatus.WAITING_APPROVAL,
      bitsetBytes: bitset.toBytes(),
      persistedChunkCount: 0,
      fileFingerprint: params.fileFingerprint,
      fileHandle: params.fileHandle,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      recoveryExpiresAt:
        params.recoveryExpiresAt ?? new Date(now.getTime() + this.recoveryTtlMs).toISOString()
    };
    this.cache.set(params.transferId, {
      record,
      bitset,
      dirtyChunks: 0,
      lastFlushedAt: Date.now()
    });
    await this.metadataStore.put(record);
    return record;
  }

  public async createReceiverRecord(params: {
    transferId: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    chunkSize: number;
    totalChunks: number;
    lastModified?: number | undefined;
    recoveryToken: string;
    recoveryExpiresAt: string;
  }): Promise<RecoveryRecord> {
    await this.storage.initTransfer(params.transferId, params.fileSize);
    const now = new Date().toISOString();
    const bitset = new ChunkBitset(params.totalChunks);
    const record: RecoveryRecord = {
      transferId: params.transferId,
      direction: 'receive',
      fileName: params.fileName,
      fileSize: params.fileSize,
      mimeType: params.mimeType,
      chunkSize: params.chunkSize,
      totalChunks: params.totalChunks,
      lastModified: params.lastModified,
      recoveryToken: params.recoveryToken,
      status: TransferStatus.PREPARING,
      bitsetBytes: bitset.toBytes(),
      persistedChunkCount: 0,
      createdAt: now,
      updatedAt: now,
      recoveryExpiresAt: params.recoveryExpiresAt
    };
    this.cache.set(params.transferId, {
      record,
      bitset,
      dirtyChunks: 0,
      lastFlushedAt: Date.now()
    });
    await this.metadataStore.put(record);
    return record;
  }

  public async markChunkCompleted(
    transferId: string,
    chunkIndex: number,
    extendRetention = true,
    options?: { deferPersist?: boolean }
  ): Promise<RecoveryRecord | undefined> {
    const entry = await this.getOrLoadCached(transferId);
    if (!entry) return undefined;

    const changed = entry.bitset.set(chunkIndex);
    if (changed) {
      entry.record.persistedChunkCount++;
      entry.dirtyChunks++;
    }
    const now = Date.now();
    entry.record.updatedAt = new Date(now).toISOString();
    if (extendRetention) {
      entry.record.recoveryExpiresAt = new Date(now + this.recoveryTtlMs).toISOString();
    }

    const shouldFlush =
      !options?.deferPersist ||
      entry.dirtyChunks >= CHECKPOINT_CHUNK_INTERVAL ||
      now - entry.lastFlushedAt >= CHECKPOINT_TIME_INTERVAL_MS ||
      entry.record.persistedChunkCount === entry.record.totalChunks;

    if (shouldFlush) {
      entry.record.bitsetBytes = entry.bitset.toBytes();
      entry.dirtyChunks = 0;
      entry.lastFlushedAt = now;
      await this.metadataStore.put(entry.record);
    }
    return entry.record;
  }

  public async flushRecord(transferId: string): Promise<void> {
    await this.storage.flushTransfer?.(transferId);
    const entry = this.cache.get(transferId);
    if (!entry || entry.dirtyChunks === 0) return;
    entry.record.bitsetBytes = entry.bitset.toBytes();
    entry.dirtyChunks = 0;
    entry.lastFlushedAt = Date.now();
    await this.metadataStore.put(entry.record);
  }

  public async updateStatus(transferId: string, status: TransferStatus): Promise<void> {
    if (
      status === TransferStatus.PAUSED ||
      status === TransferStatus.INTERRUPTED ||
      status === TransferStatus.VERIFYING ||
      status === TransferStatus.COMPLETED
    ) {
      await this.storage.flushTransfer?.(transferId);
    }
    const entry = await this.getOrLoadCached(transferId);
    if (!entry) return;
    const nowMs = Date.now();
    entry.record.status = status;
    entry.record.bitsetBytes = entry.bitset.toBytes();
    entry.record.updatedAt = new Date(nowMs).toISOString();
    if (status === TransferStatus.COMPLETED) {
      const cappedExpiry = Math.min(
        Date.parse(entry.record.recoveryExpiresAt) || Infinity,
        nowMs + COMPLETED_RECOVERY_TTL_MS
      );
      entry.record.recoveryExpiresAt = new Date(cappedExpiry).toISOString();
    }
    entry.dirtyChunks = 0;
    entry.lastFlushedAt = nowMs;
    await this.metadataStore.put(entry.record);
  }

  public async getRecord(transferId: string): Promise<RecoveryRecord | undefined> {
    const entry = await this.getOrLoadCached(transferId);
    if (!entry) return undefined;
    entry.record.bitsetBytes = entry.bitset.toBytes();
    return entry.record;
  }

  public async getReceivedAndMissingRanges(transferId: string): Promise<{
    persistedChunkCount: number;
    receivedRanges: ChunkRange[];
    missingRanges: ChunkRange[];
  }> {
    const entry = await this.getOrLoadCached(transferId);
    if (!entry) {
      return { persistedChunkCount: 0, receivedRanges: [], missingRanges: [] };
    }
    return {
      persistedChunkCount: entry.record.persistedChunkCount,
      receivedRanges: entry.bitset.toReceivedRanges(),
      missingRanges: entry.bitset.toMissingRanges()
    };
  }

  public async applyRemoteReceivedRanges(
    transferId: string,
    receivedRanges: ChunkRange[]
  ): Promise<ChunkRange[]> {
    const entry = await this.getOrLoadCached(transferId);
    if (!entry) return [];
    const bitset = ChunkBitset.fromRanges(entry.record.totalChunks, receivedRanges);
    entry.bitset = bitset;
    entry.record.bitsetBytes = bitset.toBytes();
    entry.record.persistedChunkCount = bitset.count();
    entry.record.updatedAt = new Date().toISOString();
    entry.dirtyChunks = 0;
    entry.lastFlushedAt = Date.now();
    await this.metadataStore.put(entry.record);
    return bitset.toMissingRanges();
  }

  public async validateSenderFile(transferId: string, file: File): Promise<boolean> {
    const rec = await this.getRecord(transferId);
    if (!rec || rec.direction !== 'send') return false;
    if (rec.fileFingerprint) {
      return this.integrity.matchesFingerprint(file, rec.fileFingerprint);
    }
    return file.size === rec.fileSize && file.name === rec.fileName;
  }

  public async attachSenderFileHandle(
    transferId: string,
    fileHandle: FileSystemFileHandle
  ): Promise<void> {
    const entry = await this.getOrLoadCached(transferId);
    if (!entry) return;
    entry.record.fileHandle = fileHandle;
    await this.metadataStore.put(entry.record);
  }

  public async listRecoverable(nowMs = Date.now()): Promise<RecoveryRecord[]> {
    await this.purgeExpired(nowMs);
    const all = await this.metadataStore.listAll();
    return all.filter(
      (rec) =>
        rec.status !== TransferStatus.COMPLETED &&
        rec.status !== TransferStatus.CANCELLED &&
        Date.parse(rec.recoveryExpiresAt) > nowMs
    );
  }

  public async purgeExpired(nowMs = Date.now()): Promise<number> {
    const all = await this.metadataStore.listAll();
    const activeIds = new Set<string>();
    let removed = 0;
    for (const rec of all) {
      if (Date.parse(rec.recoveryExpiresAt) <= nowMs) {
        await this.deleteTransfer(rec.transferId);
        removed++;
      } else {
        activeIds.add(rec.transferId);
      }
    }

    // Sweep orphaned storage entries (e.g. .part files after a crash before metadata flush)
    if (this.storage.listTransferIds) {
      const storedIds = await this.storage.listTransferIds().catch(() => []);
      for (const storedId of storedIds) {
        if (!activeIds.has(storedId)) {
          await this.storage.deleteTransfer(storedId).catch(() => undefined);
          removed++;
        }
      }
    }

    return removed;
  }

  public async evictCompletedTransfers(excludeTransferId?: string): Promise<string[]> {
    const all = await this.metadataStore.listAll();
    const completed = all
      .filter(
        (rec) =>
          rec.status === TransferStatus.COMPLETED &&
          rec.transferId !== excludeTransferId
      )
      .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));

    const evicted: string[] = [];
    for (const rec of completed) {
      await this.deleteTransfer(rec.transferId);
      evicted.push(rec.transferId);
    }
    return evicted;
  }

  public async deleteTransfer(transferId: string): Promise<void> {
    this.cache.delete(transferId);
    await this.storage.deleteTransfer(transferId);
    await this.metadataStore.delete(transferId);
  }

  private async getOrLoadCached(transferId: string): Promise<CachedRecoveryEntry | undefined> {
    const cached = this.cache.get(transferId);
    if (cached) return cached;
    const rec = await this.metadataStore.get(transferId);
    if (!rec) return undefined;
    const bitset = new ChunkBitset(rec.totalChunks, rec.bitsetBytes);
    const entry: CachedRecoveryEntry = {
      record: rec,
      bitset,
      dirtyChunks: 0,
      lastFlushedAt: Date.now()
    };
    this.cache.set(transferId, entry);
    return entry;
  }
}
