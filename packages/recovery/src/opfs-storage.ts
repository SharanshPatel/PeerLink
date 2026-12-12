import { PeerLinkError, PeerLinkErrorCode } from '@peerlink/shared';
import { KeyedMutex, type ChunkStorageAdapter, type StorageQuotaInfo } from './chunk-storage.js';

const OPFS_DIR_NAME = 'peerlink-transfers';

export class OpfsChunkStorage implements ChunkStorageAdapter {
  public readonly backend = 'opfs' as const;
  private readonly mutex = new KeyedMutex();

  public static async isSupported(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
      return false;
    }
    try {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
      const testHandle = await dir.getFileHandle('.probe', { create: true });
      const writable = await testHandle.createWritable();
      await writable.close();
      await dir.removeEntry('.probe');
      return true;
    } catch {
      return false;
    }
  }

  public async initTransfer(transferId: string, _totalSize: number): Promise<void> {
    await this.mutex.run(transferId, async () => {
      const dir = await this.getTransferDir();
      await dir.getFileHandle(`${transferId}.part`, { create: true });
    });
  }

  public async writeChunk(
    transferId: string,
    chunkIndex: number,
    chunkSize: number,
    data: Uint8Array
  ): Promise<void> {
    await this.mutex.run(transferId, async () => {
      try {
        const dir = await this.getTransferDir();
        const fileHandle = await dir.getFileHandle(`${transferId}.part`, { create: true });
        const writable = await fileHandle.createWritable({ keepExistingData: true });
        try {
          await writable.seek(chunkIndex * chunkSize);
          await writable.write(data as unknown as BufferSource);
          await writable.close();
        } catch (err) {
          await writable.abort().catch(() => undefined);
          throw err;
        }
      } catch (err) {
        throw new PeerLinkError(
          PeerLinkErrorCode.STORAGE_UNAVAILABLE,
          'Failed to persist chunk in OPFS storage.',
          { recoverable: false, cause: err }
        );
      }
    });
  }

  public async readChunk(
    transferId: string,
    chunkIndex: number,
    chunkSize: number,
    expectedLength: number
  ): Promise<Uint8Array> {
    const dir = await this.getTransferDir();
    const fileHandle = await dir.getFileHandle(`${transferId}.part`);
    const file = await fileHandle.getFile();
    const offset = chunkIndex * chunkSize;
    const buf = await file.slice(offset, offset + expectedLength).arrayBuffer();
    return new Uint8Array(buf);
  }

  public async *iterateChunks(
    transferId: string,
    totalChunks: number,
    chunkSize: number,
    totalSize: number
  ): AsyncIterable<Uint8Array> {
    const dir = await this.getTransferDir();
    const fileHandle = await dir.getFileHandle(`${transferId}.part`);
    const file = await fileHandle.getFile();
    for (let i = 0; i < totalChunks; i++) {
      const start = i * chunkSize;
      const end = Math.min(totalSize, start + chunkSize);
      const buf = await file.slice(start, end).arrayBuffer();
      yield new Uint8Array(buf);
    }
  }

  public async exportBlob(
    transferId: string,
    _totalChunks: number,
    _chunkSize: number,
    totalSize: number,
    mimeType: string
  ): Promise<Blob> {
    const dir = await this.getTransferDir();
    const fileHandle = await dir.getFileHandle(`${transferId}.part`);
    const file = await fileHandle.getFile();
    return file.slice(0, totalSize, mimeType || 'application/octet-stream');
  }

  public async saveToFileHandle(
    transferId: string,
    totalChunks: number,
    chunkSize: number,
    totalSize: number,
    targetHandle: FileSystemFileHandle
  ): Promise<void> {
    const writable = await targetHandle.createWritable();
    try {
      for await (const chunk of this.iterateChunks(transferId, totalChunks, chunkSize, totalSize)) {
        await writable.write(chunk as unknown as BufferSource);
      }
      await writable.close();
    } catch (err) {
      await writable.abort().catch(() => undefined);
      throw err;
    }
  }

  public async deleteTransfer(transferId: string): Promise<void> {
    await this.mutex.run(transferId, async () => {
      try {
        const dir = await this.getTransferDir();
        await dir.removeEntry(`${transferId}.part`);
      } catch {
        // Ignore if already absent
      }
    });
  }

  public async getQuotaInfo(): Promise<StorageQuotaInfo> {
    let availableBytes: number | null = null;
    let usageBytes: number | null = null;
    let persisted = false;

    if (typeof navigator !== 'undefined' && navigator.storage) {
      if (navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (typeof est.quota === 'number' && typeof est.usage === 'number') {
          usageBytes = est.usage;
          availableBytes = Math.max(0, est.quota - est.usage);
        }
      }
      if (navigator.storage.persisted) {
        persisted = await navigator.storage.persisted().catch(() => false);
      }
    }

    return {
      backend: 'opfs',
      availableBytes,
      usageBytes,
      persisted
    };
  }

  private async getTransferDir(): Promise<FileSystemDirectoryHandle> {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
      throw new PeerLinkError(
        PeerLinkErrorCode.STORAGE_UNAVAILABLE,
        'OPFS is unavailable in this environment.'
      );
    }
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
  }
}
