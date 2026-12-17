import { PeerLinkError, PeerLinkErrorCode } from '@peerlink/shared';
import {
  openRelaxedReadWriteTransaction,
  type ChunkStorageAdapter,
  type StorageQuotaInfo
} from './chunk-storage.js';

const IDB_NAME = 'peerlink-chunks-db';
const IDB_VERSION = 1;
const STORE_NAME = 'chunks';

interface ChunkRow {
  key: string;
  transferId: string;
  chunkIndex: number;
  data: ArrayBuffer;
}

function makeKey(transferId: string, chunkIndex: number): string {
  return `${transferId}:${chunkIndex}`;
}

export class IndexedDbChunkStorage implements ChunkStorageAdapter {
  public readonly backend = 'indexeddb' as const;
  private dbPromise: Promise<IDBDatabase> | null = null;

  public async initTransfer(_transferId: string, _totalSize: number): Promise<void> {
    await this.openDb();
  }

  public async writeChunk(
    transferId: string,
    chunkIndex: number,
    _chunkSize: number,
    data: Uint8Array
  ): Promise<void> {
    const db = await this.openDb();
    const copy = new Uint8Array(data);
    const row: ChunkRow = {
      key: makeKey(transferId, chunkIndex),
      transferId,
      chunkIndex,
      data: copy.buffer
    };

    await new Promise<void>((resolve, reject) => {
      const tx = openRelaxedReadWriteTransaction(db, STORE_NAME);
      const store = tx.objectStore(STORE_NAME);
      store.put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(
          new PeerLinkError(
            PeerLinkErrorCode.STORAGE_UNAVAILABLE,
            'Failed to persist chunk in IndexedDB.',
            { cause: tx.error }
          )
        );
      tx.onabort = () =>
        reject(
          new PeerLinkError(
            PeerLinkErrorCode.STORAGE_UNAVAILABLE,
            'IndexedDB transaction aborted while saving chunk.',
            { cause: tx.error }
          )
        );
    });
  }

  public async readChunk(
    transferId: string,
    chunkIndex: number,
    _chunkSize: number,
    _expectedLength: number
  ): Promise<Uint8Array> {
    const db = await this.openDb();
    const row = await new Promise<ChunkRow | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(makeKey(transferId, chunkIndex));
      req.onsuccess = () => resolve(req.result as ChunkRow | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!row) {
      throw new PeerLinkError(
        PeerLinkErrorCode.RECOVERY_UNAVAILABLE,
        `Missing persisted chunk ${chunkIndex} for transfer ${transferId}`
      );
    }
    return new Uint8Array(row.data);
  }

  public async *iterateChunks(
    transferId: string,
    totalChunks: number,
    chunkSize: number,
    totalSize: number
  ): AsyncIterable<Uint8Array> {
    for (let i = 0; i < totalChunks; i++) {
      const expectedLen = Math.min(chunkSize, totalSize - i * chunkSize);
      yield await this.readChunk(transferId, i, chunkSize, expectedLen);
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
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = openRelaxedReadWriteTransaction(db, STORE_NAME);
      const index = tx.objectStore(STORE_NAME).index('byTransfer');
      const cursorReq = index.openKeyCursor(IDBKeyRange.only(transferId));
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          tx.objectStore(STORE_NAME).delete(cursor.primaryKey);
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async listTransferIds(): Promise<string[]> {
    const db = await this.openDb();
    return new Promise<string[]>((resolve, reject) => {
      const ids: string[] = [];
      const tx = db.transaction(STORE_NAME, 'readonly');
      const index = tx.objectStore(STORE_NAME).index('byTransfer');
      const cursorReq = index.openKeyCursor(null, 'nextunique');
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          if (typeof cursor.key === 'string') {
            ids.push(cursor.key);
          }
          cursor.continue();
        } else {
          resolve(ids);
        }
      };
      cursorReq.onerror = () => reject(cursorReq.error);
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
      backend: 'indexeddb',
      availableBytes,
      usageBytes,
      persisted
    };
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(
        new PeerLinkError(
          PeerLinkErrorCode.STORAGE_UNAVAILABLE,
          'IndexedDB is unavailable in this browser.'
        )
      );
    }
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('byTransfer', 'transferId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () =>
        reject(
          new PeerLinkError(
            PeerLinkErrorCode.STORAGE_UNAVAILABLE,
            'Could not open IndexedDB chunk storage.',
            { cause: req.error }
          )
        );
    });
    return this.dbPromise;
  }
}
