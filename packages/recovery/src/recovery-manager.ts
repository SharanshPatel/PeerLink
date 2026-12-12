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

export async function createBrowserChunkStorage(): Promise<ChunkStorageAdapter> {
  if (await OpfsChunkStorage.isSupported()) {
    return new OpfsChunkStorage();
  }
  return new IndexedDbChunkStorage();
}

export class RecoveryManager {
  public readonly storage: ChunkStorageAdapter;
  public readonly metadataStore: RecoveryMetadataStore;
  private readonly integrity: IntegrityService;
  private readonly recoveryTtlMs: number;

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
      bitsetBytes: new ChunkBitset(params.totalChunks).toBytes(),
      persistedChunkCount: 0,
      fileFingerprint: params.fileFingerprint,
      fileHandle: params.fileHandle,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      recoveryExpiresAt:
        params.recoveryExpiresAt ?? new Date(now.getTime() + this.recoveryTtlMs).toISOString()
    };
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
      bitsetBytes: new ChunkBitset(params.totalChunks).toBytes(),
      persistedChunkCount: 0,
      createdAt: now,
      updatedAt: now,
      recoveryExpiresAt: params.recoveryExpiresAt
    };
    await this.metadataStore.put(record);
    return record;
  }

  public async markChunkCompleted(
    transferId: string,
    chunkIndex: number,
    extendRetention = true
  ): Promise<RecoveryRecord | undefined> {
    const rec = await this.metadataStore.get(transferId);
    if (!rec) return undefined;
    const bitset = new ChunkBitset(rec.totalChunks, rec.bitsetBytes);
    const changed = bitset.set(chunkIndex);
    if (changed) {
      rec.bitsetBytes = bitset.toBytes();
      rec.persistedChunkCount = bitset.count();
    }
    const now = Date.now();
    rec.updatedAt = new Date(now).toISOString();
    if (extendRetention) {
      rec.recoveryExpiresAt = new Date(now + this.recoveryTtlMs).toISOString();
    }
    await this.metadataStore.put(rec);
    return rec;
  }

  public async updateStatus(transferId: string, status: TransferStatus): Promise<void> {
    const rec = await this.metadataStore.get(transferId);
    if (!rec) return;
    rec.status = status;
    rec.updatedAt = new Date().toISOString();
    await this.metadataStore.put(rec);
  }

  public async getRecord(transferId: string): Promise<RecoveryRecord | undefined> {
    return this.metadataStore.get(transferId);
  }

  public async getReceivedAndMissingRanges(transferId: string): Promise<{
    persistedChunkCount: number;
    receivedRanges: ChunkRange[];
    missingRanges: ChunkRange[];
  }> {
    const rec = await this.metadataStore.get(transferId);
    if (!rec) {
      return { persistedChunkCount: 0, receivedRanges: [], missingRanges: [] };
    }
    const bitset = new ChunkBitset(rec.totalChunks, rec.bitsetBytes);
    return {
      persistedChunkCount: bitset.count(),
      receivedRanges: bitset.toReceivedRanges(),
      missingRanges: bitset.toMissingRanges()
    };
  }

  public async applyRemoteReceivedRanges(
    transferId: string,
    receivedRanges: ChunkRange[]
  ): Promise<ChunkRange[]> {
    const rec = await this.metadataStore.get(transferId);
    if (!rec) return [];
    const bitset = ChunkBitset.fromRanges(rec.totalChunks, receivedRanges);
    rec.bitsetBytes = bitset.toBytes();
    rec.persistedChunkCount = bitset.count();
    rec.updatedAt = new Date().toISOString();
    await this.metadataStore.put(rec);
    return bitset.toMissingRanges();
  }

  public async validateSenderFile(transferId: string, file: File): Promise<boolean> {
    const rec = await this.metadataStore.get(transferId);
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
    const rec = await this.metadataStore.get(transferId);
    if (!rec) return;
    rec.fileHandle = fileHandle;
    await this.metadataStore.put(rec);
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
    let removed = 0;
    for (const rec of all) {
      if (Date.parse(rec.recoveryExpiresAt) <= nowMs) {
        await this.deleteTransfer(rec.transferId);
        removed++;
      }
    }
    return removed;
  }

  public async deleteTransfer(transferId: string): Promise<void> {
    await this.storage.deleteTransfer(transferId);
    await this.metadataStore.delete(transferId);
  }
}
