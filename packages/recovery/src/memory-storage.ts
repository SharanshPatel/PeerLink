import { PeerLinkError, PeerLinkErrorCode } from '@peerlink/shared';
import type { ChunkStorageAdapter, StorageQuotaInfo } from './chunk-storage.js';

export class MemoryChunkStorage implements ChunkStorageAdapter {
  public readonly backend = 'memory' as const;
  private readonly transfers = new Map<string, Map<number, Uint8Array>>();
  private quotaBytes: number | null;
  private failWrites = false;

  constructor(options?: { quotaBytes?: number | null }) {
    this.quotaBytes = options?.quotaBytes ?? null;
  }

  public setFailWrites(fail: boolean): void {
    this.failWrites = fail;
  }

  public async initTransfer(transferId: string, _totalSize: number): Promise<void> {
    if (!this.transfers.has(transferId)) {
      this.transfers.set(transferId, new Map());
    }
  }

  public async writeChunk(
    transferId: string,
    chunkIndex: number,
    _chunkSize: number,
    data: Uint8Array
  ): Promise<void> {
    if (this.failWrites) {
      throw new PeerLinkError(
        PeerLinkErrorCode.STORAGE_UNAVAILABLE,
        'Simulated storage write failure'
      );
    }
    let map = this.transfers.get(transferId);
    if (!map) {
      map = new Map();
      this.transfers.set(transferId, map);
    }
    map.set(chunkIndex, new Uint8Array(data));
  }

  public async readChunk(
    transferId: string,
    chunkIndex: number,
    _chunkSize: number,
    _expectedLength: number
  ): Promise<Uint8Array> {
    const chunk = this.transfers.get(transferId)?.get(chunkIndex);
    if (!chunk) {
      throw new PeerLinkError(
        PeerLinkErrorCode.RECOVERY_UNAVAILABLE,
        `Chunk ${chunkIndex} not found in memory storage`
      );
    }
    return new Uint8Array(chunk);
  }

  public async *iterateChunks(
    transferId: string,
    totalChunks: number,
    chunkSize: number,
    totalSize: number
  ): AsyncIterable<Uint8Array> {
    for (let i = 0; i < totalChunks; i++) {
      const expectedLength = Math.min(chunkSize, totalSize - i * chunkSize);
      yield await this.readChunk(transferId, i, chunkSize, expectedLength);
    }
  }

  public async exportBlob(
    transferId: string,
    totalChunks: number,
    chunkSize: number,
    totalSize: number,
    mimeType: string
  ): Promise<Blob> {
    const parts: BlobPart[] = [];
    for await (const chunk of this.iterateChunks(transferId, totalChunks, chunkSize, totalSize)) {
      parts.push(chunk as unknown as BlobPart);
    }
    return new Blob(parts, { type: mimeType || 'application/octet-stream' });
  }

  public async deleteTransfer(transferId: string): Promise<void> {
    this.transfers.delete(transferId);
  }

  public async listTransferIds(): Promise<string[]> {
    return Array.from(this.transfers.keys());
  }

  public async getQuotaInfo(): Promise<StorageQuotaInfo> {
    let usage = 0;
    for (const map of this.transfers.values()) {
      for (const buf of map.values()) {
        usage += buf.length;
      }
    }
    return {
      backend: 'memory',
      availableBytes: this.quotaBytes !== null ? Math.max(0, this.quotaBytes - usage) : null,
      usageBytes: usage,
      persisted: false
    };
  }
}
