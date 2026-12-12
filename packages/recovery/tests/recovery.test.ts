import { describe, expect, it } from 'vitest';
import { IntegrityService } from '@peerlink/integrity';
import { TransferStatus } from '@peerlink/protocol';
import {
  MemoryChunkStorage,
  MemoryRecoveryMetadataStore,
  RecoveryManager
} from '../src/index.js';

describe('@peerlink/recovery', () => {
  it('tracks persisted chunks, computes missing ranges, and purges only expired records', async () => {
    const storage = new MemoryChunkStorage();
    const metadataStore = new MemoryRecoveryMetadataStore();
    const integrity = new IntegrityService({ disableWorker: true });
    const manager = new RecoveryManager({
      storage,
      metadataStore,
      integrity,
      recoveryTtlMs: 60_000
    });

    const transferId = '550e8400-e29b-41d4-a716-446655440000';
    await manager.createReceiverRecord({
      transferId,
      fileName: 'archive.zip',
      fileSize: 1000,
      mimeType: 'application/zip',
      chunkSize: 250,
      totalChunks: 4,
      recoveryToken: 'secret-recovery-token-1234',
      recoveryExpiresAt: new Date(Date.now() + 60_000).toISOString()
    });

    await storage.writeChunk(transferId, 0, 250, new Uint8Array(250).fill(1));
    await manager.markChunkCompleted(transferId, 0);
    await storage.writeChunk(transferId, 2, 250, new Uint8Array(250).fill(3));
    await manager.markChunkCompleted(transferId, 2);
    await manager.updateStatus(transferId, TransferStatus.INTERRUPTED);

    const ranges = await manager.getReceivedAndMissingRanges(transferId);
    expect(ranges.persistedChunkCount).toBe(2);
    expect(ranges.receivedRanges).toEqual([
      [0, 0],
      [2, 2]
    ]);
    expect(ranges.missingRanges).toEqual([
      [1, 1],
      [3, 3]
    ]);

    const recoverableNow = await manager.listRecoverable(Date.now());
    expect(recoverableNow).toHaveLength(1);

    const purged = await manager.purgeExpired(Date.now() + 120_000);
    expect(purged).toBe(1);
    expect(await manager.getRecord(transferId)).toBeUndefined();
  });
});
