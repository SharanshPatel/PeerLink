const OPFS_DIR_NAME = 'peerlink-transfers';

interface SyncAccessHandle {
  write(buffer: ArrayBufferView | ArrayBuffer, options?: { at?: number }): number;
  read(buffer: ArrayBufferView | ArrayBuffer, options?: { at?: number }): number;
  flush(): void;
  close(): void;
  getSize(): number;
}

interface FileHandleWithSync extends FileSystemFileHandle {
  createSyncAccessHandle?: () => Promise<SyncAccessHandle>;
}

const openHandles = new Map<string, { handle: SyncAccessHandle; writesSinceFlush: number }>();

type OpfsWorkerRequest =
  | { id: number; op: 'probe' }
  | { id: number; op: 'init'; transferId: string }
  | { id: number; op: 'write'; transferId: string; offset: number; data: Uint8Array; flushNow?: boolean }
  | { id: number; op: 'read'; transferId: string; offset: number; length: number }
  | { id: number; op: 'flush'; transferId: string }
  | { id: number; op: 'close'; transferId: string }
  | { id: number; op: 'delete'; transferId: string };

async function getTransferDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
}

async function getOrOpenSyncHandle(transferId: string): Promise<{
  handle: SyncAccessHandle;
  writesSinceFlush: number;
}> {
  let entry = openHandles.get(transferId);
  if (entry) return entry;

  const dir = await getTransferDir();
  const fileHandle = (await dir.getFileHandle(`${transferId}.part`, {
    create: true
  })) as FileHandleWithSync;
  if (typeof fileHandle.createSyncAccessHandle !== 'function') {
    throw new Error('FileSystemSyncAccessHandle is unavailable');
  }
  const handle = await fileHandle.createSyncAccessHandle();
  entry = { handle, writesSinceFlush: 0 };
  openHandles.set(transferId, entry);
  return entry;
}

function closeSyncHandle(transferId: string): void {
  const entry = openHandles.get(transferId);
  if (!entry) return;
  openHandles.delete(transferId);
  try {
    entry.handle.flush();
  } catch {
    // ignore
  }
  try {
    entry.handle.close();
  } catch {
    // ignore
  }
}

self.onmessage = async (event: MessageEvent<OpfsWorkerRequest>) => {
  const req = event.data;
  try {
    switch (req.op) {
      case 'probe': {
        const dir = await getTransferDir();
        const probeHandle = (await dir.getFileHandle('.sync-probe', {
          create: true
        })) as FileHandleWithSync;
        if (typeof probeHandle.createSyncAccessHandle !== 'function') {
          throw new Error('createSyncAccessHandle not supported');
        }
        const sync = await probeHandle.createSyncAccessHandle();
        sync.close();
        await dir.removeEntry('.sync-probe').catch(() => undefined);
        self.postMessage({ id: req.id, ok: true });
        break;
      }

      case 'init': {
        await getOrOpenSyncHandle(req.transferId);
        self.postMessage({ id: req.id, ok: true });
        break;
      }

      case 'write': {
        const entry = await getOrOpenSyncHandle(req.transferId);
        entry.handle.write(req.data, { at: req.offset });
        entry.writesSinceFlush++;
        if (req.flushNow || entry.writesSinceFlush >= 16) {
          entry.handle.flush();
          entry.writesSinceFlush = 0;
        }
        self.postMessage({ id: req.id, ok: true });
        break;
      }

      case 'read': {
        const entry = await getOrOpenSyncHandle(req.transferId);
        const out = new Uint8Array(req.length);
        const bytesRead = entry.handle.read(out, { at: req.offset });
        const slice = bytesRead === req.length ? out : out.slice(0, bytesRead);
        self.postMessage({ id: req.id, ok: true, data: slice }, { transfer: [slice.buffer] });
        break;
      }

      case 'flush': {
        const entry = openHandles.get(req.transferId);
        if (entry) {
          entry.handle.flush();
          entry.writesSinceFlush = 0;
        }
        self.postMessage({ id: req.id, ok: true });
        break;
      }

      case 'close': {
        closeSyncHandle(req.transferId);
        self.postMessage({ id: req.id, ok: true });
        break;
      }

      case 'delete': {
        closeSyncHandle(req.transferId);
        const dir = await getTransferDir();
        await dir.removeEntry(`${req.transferId}.part`).catch(() => undefined);
        self.postMessage({ id: req.id, ok: true });
        break;
      }
    }
  } catch (err) {
    self.postMessage({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : 'OPFS worker operation failed'
    });
  }
};
