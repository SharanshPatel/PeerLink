import type { FileFingerprint } from '@peerlink/integrity';
import type { TransferStatus } from '@peerlink/protocol';
import { PeerLinkError, PeerLinkErrorCode } from '@peerlink/shared';
import { openRelaxedReadWriteTransaction } from './chunk-storage.js';

export interface RecoveryRecord {
  transferId: string;
  direction: 'send' | 'receive';
  fileName: string;
  fileSize: number;
  mimeType: string;
  chunkSize: number;
  totalChunks: number;
  lastModified?: number | undefined;
  recoveryToken: string;
  status: TransferStatus;
  bitsetBytes: Uint8Array;
  persistedChunkCount: number;
  fileFingerprint?: FileFingerprint | undefined;
  fileHandle?: FileSystemFileHandle | undefined;
  createdAt: string;
  updatedAt: string;
  recoveryExpiresAt: string;
}

export interface RecoveryMetadataStore {
  put(record: RecoveryRecord): Promise<void>;
  get(transferId: string): Promise<RecoveryRecord | undefined>;
  listAll(): Promise<RecoveryRecord[]>;
  delete(transferId: string): Promise<void>;
}

export class MemoryRecoveryMetadataStore implements RecoveryMetadataStore {
  private readonly records = new Map<string, RecoveryRecord>();

  public async put(record: RecoveryRecord): Promise<void> {
    this.records.set(record.transferId, {
      ...record,
      bitsetBytes: new Uint8Array(record.bitsetBytes)
    });
  }

  public async get(transferId: string): Promise<RecoveryRecord | undefined> {
    const rec = this.records.get(transferId);
    if (!rec) return undefined;
    return { ...rec, bitsetBytes: new Uint8Array(rec.bitsetBytes) };
  }

  public async listAll(): Promise<RecoveryRecord[]> {
    return Array.from(this.records.values()).map((rec) => ({
      ...rec,
      bitsetBytes: new Uint8Array(rec.bitsetBytes)
    }));
  }

  public async delete(transferId: string): Promise<void> {
    this.records.delete(transferId);
  }
}

const META_DB_NAME = 'peerlink-recovery-meta-db';
const META_DB_VERSION = 1;
const META_STORE_NAME = 'records';

export class IndexedDbRecoveryMetadataStore implements RecoveryMetadataStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  public async put(record: RecoveryRecord): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = openRelaxedReadWriteTransaction(db, META_STORE_NAME);
      tx.objectStore(META_STORE_NAME).put({
        ...record,
        bitsetBytes: new Uint8Array(record.bitsetBytes)
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async get(transferId: string): Promise<RecoveryRecord | undefined> {
    const db = await this.openDb();
    return new Promise<RecoveryRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(META_STORE_NAME, 'readonly');
      const req = tx.objectStore(META_STORE_NAME).get(transferId);
      req.onsuccess = () => resolve(req.result as RecoveryRecord | undefined);
      req.onerror = () => reject(req.error);
    });
  }

  public async listAll(): Promise<RecoveryRecord[]> {
    const db = await this.openDb();
    return new Promise<RecoveryRecord[]>((resolve, reject) => {
      const tx = db.transaction(META_STORE_NAME, 'readonly');
      const req = tx.objectStore(META_STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as RecoveryRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  }

  public async delete(transferId: string): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = openRelaxedReadWriteTransaction(db, META_STORE_NAME);
      tx.objectStore(META_STORE_NAME).delete(transferId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(
        new PeerLinkError(
          PeerLinkErrorCode.STORAGE_UNAVAILABLE,
          'IndexedDB is unavailable for recovery metadata.'
        )
      );
    }
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(META_DB_NAME, META_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(META_STORE_NAME)) {
          db.createObjectStore(META_STORE_NAME, { keyPath: 'transferId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () =>
        reject(
          new PeerLinkError(
            PeerLinkErrorCode.STORAGE_UNAVAILABLE,
            'Failed to open IndexedDB recovery metadata store.',
            { cause: req.error }
          )
        );
    });
    return this.dbPromise;
  }
}
