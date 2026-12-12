import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';

type HashInstance = ReturnType<typeof sha256.create>;

const sessions = new Map<string, HashInstance>();

type WorkerRequest =
  | { id: number; op: 'hashChunk'; bytes: Uint8Array }
  | { id: number; op: 'initStream'; sessionId: string }
  | { id: number; op: 'updateStream'; sessionId: string; bytes: Uint8Array }
  | { id: number; op: 'digestStream'; sessionId: string }
  | { id: number; op: 'disposeStream'; sessionId: string };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    switch (req.op) {
      case 'hashChunk': {
        const digest = sha256(req.bytes);
        self.postMessage({ id: req.id, ok: true, digest }, { transfer: [digest.buffer] });
        break;
      }
      case 'initStream': {
        sessions.set(req.sessionId, sha256.create());
        self.postMessage({ id: req.id, ok: true });
        break;
      }
      case 'updateStream': {
        const hash = sessions.get(req.sessionId);
        if (!hash) throw new Error(`Missing hash stream session: ${req.sessionId}`);
        hash.update(req.bytes);
        self.postMessage({ id: req.id, ok: true });
        break;
      }
      case 'digestStream': {
        const hash = sessions.get(req.sessionId);
        if (!hash) throw new Error(`Missing hash stream session: ${req.sessionId}`);
        const hex = bytesToHex(hash.digest());
        sessions.delete(req.sessionId);
        self.postMessage({ id: req.id, ok: true, hex });
        break;
      }
      case 'disposeStream': {
        sessions.delete(req.sessionId);
        self.postMessage({ id: req.id, ok: true });
        break;
      }
    }
  } catch (err) {
    self.postMessage({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : 'Worker hashing failed'
    });
  }
};
