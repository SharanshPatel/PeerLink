import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, constantTimeEqual, generateUuid } from '@peerlink/shared';

export interface FileFingerprint {
  name: string;
  size: number;
  lastModified: number;
  headSha256: string;
}

export interface IncrementalHashSession {
  update(chunk: Uint8Array): Promise<void>;
  digestHex(): Promise<string>;
  dispose(): Promise<void>;
}

const HEAD_FINGERPRINT_BYTES = 65_536;
const DEFAULT_STREAM_SLICE_BYTES = 262_144;

interface PendingWorkerCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

/**
 * Incremental SHA-256 service executing inside a dedicated Web Worker in browsers
 * with a clean fallback for Node/Vitest environments.
 */
export class IntegrityService {
  private worker: Worker | null = null;
  private nextRequestId = 1;
  private readonly pending = new Map<number, PendingWorkerCall>();
  private readonly localSessions = new Map<string, ReturnType<typeof sha256.create>>();
  private readonly useWorker: boolean;

  constructor(options?: { disableWorker?: boolean }) {
    this.useWorker = !options?.disableWorker && typeof Worker !== 'undefined';
  }

  public async hashChunk(bytes: Uint8Array): Promise<Uint8Array> {
    if (!this.useWorker) {
      return sha256(bytes);
    }
    // Copy slice so transferring buffer to worker never detaches caller's buffer
    const copy = new Uint8Array(bytes);
    const res = (await this.callWorker(
      { op: 'hashChunk', bytes: copy },
      [copy.buffer]
    )) as { digest: Uint8Array };
    return res.digest;
  }

  public async verifyChunk(bytes: Uint8Array, expectedSha256: Uint8Array): Promise<boolean> {
    if (expectedSha256.length !== 32) return false;
    const actual = await this.hashChunk(bytes);
    return constantTimeEqual(actual, expectedSha256);
  }

  public async createStreamSession(): Promise<IncrementalHashSession> {
    const sessionId = generateUuid();
    if (!this.useWorker) {
      this.localSessions.set(sessionId, sha256.create());
      return {
        update: async (chunk) => {
          const inst = this.localSessions.get(sessionId);
          if (!inst) throw new Error('Hash session disposed');
          inst.update(chunk);
        },
        digestHex: async () => {
          const inst = this.localSessions.get(sessionId);
          if (!inst) throw new Error('Hash session disposed');
          const hex = bytesToHex(inst.digest());
          this.localSessions.delete(sessionId);
          return hex;
        },
        dispose: async () => {
          this.localSessions.delete(sessionId);
        }
      };
    }

    await this.callWorker({ op: 'initStream', sessionId });
    return {
      update: async (chunk) => {
        const copy = new Uint8Array(chunk);
        await this.callWorker({ op: 'updateStream', sessionId, bytes: copy }, [copy.buffer]);
      },
      digestHex: async () => {
        const res = (await this.callWorker({ op: 'digestStream', sessionId })) as { hex: string };
        return res.hex;
      },
      dispose: async () => {
        await this.callWorker({ op: 'disposeStream', sessionId });
      }
    };
  }

  public async hashBlobIncremental(
    blob: Blob,
    sliceSize = DEFAULT_STREAM_SLICE_BYTES,
    onProgress?: (hashedBytes: number, totalBytes: number) => void
  ): Promise<string> {
    const session = await this.createStreamSession();
    try {
      let offset = 0;
      while (offset < blob.size) {
        const end = Math.min(blob.size, offset + sliceSize);
        const buf = await blob.slice(offset, end).arrayBuffer();
        await session.update(new Uint8Array(buf));
        offset = end;
        onProgress?.(offset, blob.size);
      }
      return await session.digestHex();
    } catch (err) {
      await session.dispose();
      throw err;
    }
  }

  public async computeFileFingerprint(file: File): Promise<FileFingerprint> {
    const headLen = Math.min(file.size, HEAD_FINGERPRINT_BYTES);
    const headBuf = await file.slice(0, headLen).arrayBuffer();
    const headDigest = await this.hashChunk(new Uint8Array(headBuf));
    return {
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      headSha256: bytesToHex(headDigest)
    };
  }

  public async matchesFingerprint(file: File, expected: FileFingerprint): Promise<boolean> {
    if (file.size !== expected.size) return false;
    const actual = await this.computeFileFingerprint(file);
    return actual.headSha256 === expected.headSha256;
  }

  public dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const call of this.pending.values()) {
      call.reject(new Error('IntegrityService disposed'));
    }
    this.pending.clear();
    this.localSessions.clear();
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./integrity.worker.js', import.meta.url), {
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
        call.reject(new Error(msg.error ?? 'Worker hashing error'));
      }
    };
    worker.onerror = (err) => {
      for (const call of this.pending.values()) {
        call.reject(new Error(err.message || 'Integrity worker crashed'));
      }
      this.pending.clear();
      this.worker = null;
    };
    this.worker = worker;
    return worker;
  }

  private callWorker(payload: Record<string, unknown>, transfer: Transferable[] = []): Promise<unknown> {
    const worker = this.ensureWorker();
    const id = this.nextRequestId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, ...payload }, transfer);
    });
  }
}
