import { PeerLinkError, PeerLinkErrorCode } from '@peerlink/shared';
import { KeyedMutex, type ChunkStorageAdapter, type StorageQuotaInfo } from './chunk-storage.js';

const OPFS_DIR_NAME = 'peerlink-transfers';

interface PendingOpfsCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

export class OpfsChunkStorage implements ChunkStorageAdapter {
  public readonly backend = 'opfs' as const;
  private readonly mutex = new KeyedMutex();
  private worker: Worker | null = null;
  private syncSupported: boolean | null = null;
  private syncInitPromise: Promise<boolean> | null = null;
  private nextRequestId = 1;
  private readonly pending = new Map<number, PendingOpfsCall>();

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
    if (await this.ensureSyncWorker()) {
      await this.callWorker({ op: 'init', transferId });
      return;
    }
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
    if (await this.ensureSyncWorker()) {
      try {
        const copy = new Uint8Array(data);
        await this.callWorker(
          {
            op: 'write',
            transferId,
            offset: chunkIndex * chunkSize,
            data: copy
          },
          [copy.buffer]
        );
        return;
      } catch (err) {
        throw new PeerLinkError(
          PeerLinkErrorCode.STORAGE_UNAVAILABLE,
          'Failed to persist chunk via OPFS sync worker.',
          { recoverable: false, cause: err }
        );
      }
    }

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

  public async flushTransfer(transferId: string): Promise<void> {
    if (this.syncSupported && this.worker) {
      await this.callWorker({ op: 'flush', transferId }).catch(() => undefined);
    }
  }

  public async readChunk(
    transferId: string,
    chunkIndex: number,
    chunkSize: number,
    expectedLength: number
  ): Promise<Uint8Array> {
    if (await this.ensureSyncWorker()) {
      const res = (await this.callWorker({
        op: 'read',
        transferId,
        offset: chunkIndex * chunkSize,
        length: expectedLength
      })) as { data: Uint8Array };
      return res.data;
    }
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
    await this.closeSyncHandleIfOpen(transferId);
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
    await this.closeSyncHandleIfOpen(transferId);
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
    await this.closeSyncHandleIfOpen(transferId);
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
    if (this.syncSupported && this.worker) {
      await this.callWorker({ op: 'delete', transferId }).catch(() => undefined);
      return;
    }
    await this.mutex.run(transferId, async () => {
      try {
        const dir = await this.getTransferDir();
        await dir.removeEntry(`${transferId}.part`);
      } catch {
        // Ignore if already absent
      }
    });
  }

  public async listTransferIds(): Promise<string[]> {
    try {
      const dir = await this.getTransferDir();
      const ids: string[] = [];
      const iterableDir = dir as FileSystemDirectoryHandle & {
        keys?: () => AsyncIterable<string>;
      };
      if (typeof iterableDir.keys === 'function') {
        for await (const name of iterableDir.keys()) {
          if (name.endsWith('.part') && name.length > 5) {
            ids.push(name.slice(0, -5));
          }
        }
      }
      return ids;
    } catch {
      return [];
    }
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

  private async closeSyncHandleIfOpen(transferId: string): Promise<void> {
    if (this.syncSupported && this.worker) {
      await this.callWorker({ op: 'close', transferId }).catch(() => undefined);
    }
  }

  private async ensureSyncWorker(): Promise<boolean> {
    if (this.syncSupported !== null) return this.syncSupported;
    if (this.syncInitPromise) return this.syncInitPromise;

    this.syncInitPromise = (async () => {
      if (typeof Worker === 'undefined') {
        this.syncSupported = false;
        return false;
      }
      try {
        const worker = new Worker(new URL('./opfs.worker.js', import.meta.url), {
          type: 'module'
        });
        worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; error?: string }>) => {
          const msg = event.data;
          const call = this.pending.get(msg.id);
          if (!call) return;
          this.pending.delete(msg.id);
          if (msg.ok) {
            call.resolve(msg);
          } else {
            call.reject(new Error(msg.error ?? 'OPFS worker error'));
          }
        };
        worker.onerror = (err) => {
          for (const call of this.pending.values()) {
            call.reject(new Error(err.message || 'OPFS worker crashed'));
          }
          this.pending.clear();
          this.worker = null;
          this.syncSupported = false;
        };
        this.worker = worker;
        await this.callWorker({ op: 'probe' });
        this.syncSupported = true;
        return true;
      } catch {
        this.worker?.terminate();
        this.worker = null;
        this.syncSupported = false;
        return false;
      }
    })();

    return this.syncInitPromise;
  }

  private callWorker(
    payload: Record<string, unknown>,
    transfer: Transferable[] = []
  ): Promise<unknown> {
    const worker = this.worker;
    if (!worker) {
      return Promise.reject(new Error('OPFS worker not initialized'));
    }
    const id = this.nextRequestId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, ...payload }, transfer);
    });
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
