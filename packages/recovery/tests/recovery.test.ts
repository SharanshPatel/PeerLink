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

  it('caps completed retention to 2h, sweeps orphan storage blobs, and evicts completed buffers on quota pressure', async () => {
    const storage = new MemoryChunkStorage();
    const metadataStore = new MemoryRecoveryMetadataStore();
    const integrity = new IntegrityService({ disableWorker: true });
    const manager = new RecoveryManager({
      storage,
      metadataStore,
      integrity
    });

    const completedId = '550e8400-e29b-41d4-a716-446655440001';
    const orphanId = '550e8400-e29b-41d4-a716-446655440099';
    const now = Date.now();
    await manager.createReceiverRecord({
      transferId: completedId,
      fileName: 'done.bin',
      fileSize: 500,
      mimeType: 'application/octet-stream',
      chunkSize: 250,
      totalChunks: 2,
      recoveryToken: 'token-completed-1234',
      recoveryExpiresAt: new Date(now + 24 * 60 * 60 * 1000).toISOString()
    });
    await storage.writeChunk(completedId, 0, 250, new Uint8Array(250).fill(5));
    await manager.updateStatus(completedId, TransferStatus.COMPLETED);

    const updatedRec = await manager.getRecord(completedId);
    expect(updatedRec).toBeDefined();
    expect(Date.parse(updatedRec!.recoveryExpiresAt)).toBeLessThanOrEqual(
      Date.now() + 2 * 60 * 60 * 1000 + 5_000
    );

    // Seed orphaned chunk data with no metadata record
    await storage.writeChunk(orphanId, 0, 250, new Uint8Array(250).fill(9));
    expect(await storage.listTransferIds()).toContain(orphanId);

    const swept = await manager.purgeExpired(now);
    expect(swept).toBe(1);
    expect(await storage.listTransferIds()).toEqual([completedId]);

    // Quota-pressure eviction clears completed buffers
    const evicted = await manager.evictCompletedTransfers();
    expect(evicted).toEqual([completedId]);
    expect(await storage.listTransferIds()).toEqual([]);
  });
});
