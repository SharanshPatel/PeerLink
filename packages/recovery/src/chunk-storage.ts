export interface StorageQuotaInfo {
  backend: 'opfs' | 'indexeddb' | 'memory';
  availableBytes: number | null;
  usageBytes: number | null;
  persisted: boolean;
}

export interface ChunkStorageAdapter {
  readonly backend: 'opfs' | 'indexeddb' | 'memory';
  initTransfer(transferId: string, totalSize: number): Promise<void>;
  writeChunk(
    transferId: string,
    chunkIndex: number,
    chunkSize: number,
    data: Uint8Array
  ): Promise<void>;
  readChunk(
    transferId: string,
    chunkIndex: number,
    chunkSize: number,
    expectedLength: number
  ): Promise<Uint8Array>;
  iterateChunks(
    transferId: string,
    totalChunks: number,
    chunkSize: number,
    totalSize: number
  ): AsyncIterable<Uint8Array>;
  exportBlob(
    transferId: string,
    totalChunks: number,
    chunkSize: number,
    totalSize: number,
    mimeType: string
  ): Promise<Blob>;
  saveToFileHandle?(
    transferId: string,
    totalChunks: number,
    chunkSize: number,
    totalSize: number,
    targetHandle: FileSystemFileHandle
  ): Promise<void>;
  flushTransfer?(transferId: string): Promise<void>;
  deleteTransfer(transferId: string): Promise<void>;
  listTransferIds?(): Promise<string[]>;
  getQuotaInfo(): Promise<StorageQuotaInfo>;
}

/**
 * Opens a relaxed-durability IndexedDB readwrite transaction where supported so
 * per-chunk persistence avoids synchronous flash fsync stalls on mobile/desktop.
 */
export function openRelaxedReadWriteTransaction(
  db: IDBDatabase,
  storeName: string
): IDBTransaction {
  try {
    return db.transaction(storeName, 'readwrite', {
      durability: 'relaxed'
    } as IDBTransactionOptions);
  } catch {
    return db.transaction(storeName, 'readwrite');
  }
}

/**
 * Serializes async write operations per transferId so offset writes never race.
 */
export class KeyedMutex {
  private readonly chains = new Map<string, Promise<void>>();

  public run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev.then(task, task);
    const cleanup = next.then(
      () => undefined,
      () => undefined
    );
    this.chains.set(key, cleanup);
    void cleanup.then(() => {
      if (this.chains.get(key) === cleanup) {
        this.chains.delete(key);
      }
    });
    return next;
  }
}
