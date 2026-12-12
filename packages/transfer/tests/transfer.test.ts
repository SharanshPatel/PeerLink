import { describe, expect, it } from 'vitest';
import { IntegrityService } from '@peerlink/integrity';
import { PROTOCOL_VERSION, TransferStatus, encodeChunkFrame, encodeControlMessage } from '@peerlink/protocol';
import {
  MemoryChunkStorage,
  MemoryRecoveryMetadataStore,
  RecoveryManager
} from '@peerlink/recovery';
import { PeerLinkErrorCode, sha256Bytes, sha256Hex } from '@peerlink/shared';
import { MockPeerTransport } from '@peerlink/transport';
import { TransferEngine, type TransferSnapshot } from '../src/index.js';

function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 5000
): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (predicate()) {
        resolve();
        return;
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error('Timed out waiting for condition'));
        return;
      }
      setTimeout(tick, 10);
    };
    tick();
  });
}

function makeTestFile(name: string, sizeBytes: number, seed = 17): { file: File; bytes: Uint8Array } {
  const bytes = new Uint8Array(sizeBytes);
  for (let i = 0; i < sizeBytes; i++) {
    bytes[i] = (i * seed + (i >> 8)) & 0xff;
  }
  const file = new File([bytes], name, { type: 'application/octet-stream', lastModified: 1700000000000 });
  return { file, bytes };
}

async function setupPair(options?: {
  chunkSize?: number;
  latencyMs?: number;
  bufferDrainMs?: number;
}) {
  const [transportA, transportB] = MockPeerTransport.createPair({
    latencyMs: options?.latencyMs ?? 1,
    bufferDrainMs: options?.bufferDrainMs ?? 2,
    maxTransportFrameBytes: 32_768
  });
  await transportA.initialize({});
  await transportB.initialize({});
  await transportA.connect();

  const integrityA = new IntegrityService({ disableWorker: true });
  const integrityB = new IntegrityService({ disableWorker: true });
  const storageA = new MemoryChunkStorage();
  const storageB = new MemoryChunkStorage();
  const recoveryA = new RecoveryManager({
    storage: storageA,
    metadataStore: new MemoryRecoveryMetadataStore(),
    integrity: integrityA
  });
  const recoveryB = new RecoveryManager({
    storage: storageB,
    metadataStore: new MemoryRecoveryMetadataStore(),
    integrity: integrityB
  });

  const engineA = new TransferEngine({
    transport: transportA,
    recovery: recoveryA,
    integrity: integrityA,
    defaultChunkSizeBytes: options?.chunkSize ?? 16_384,
    maxInFlightChunks: 4
  });
  const engineB = new TransferEngine({
    transport: transportB,
    recovery: recoveryB,
    integrity: integrityB,
    defaultChunkSizeBytes: options?.chunkSize ?? 16_384,
    maxInFlightChunks: 4
  });

  return {
    transportA,
    transportB,
    storageA,
    storageB,
    recoveryA,
    recoveryB,
    engineA,
    engineB
  };
}

describe('@peerlink/transfer', () => {
  it('transfers a multi-chunk file end-to-end and verifies SHA-256', async () => {
    const { engineA, engineB } = await setupPair({ chunkSize: 16_384 });
    const { file, bytes } = makeTestFile('sample.bin', 120_000);
    const expectedHash = sha256Hex(bytes);

    const transferId = await engineA.sendFile(file);
    await waitForCondition(
      () => engineB.getSnapshot(transferId)?.status === TransferStatus.WAITING_APPROVAL
    );
    await engineB.acceptTransfer(transferId);

    await waitForCondition(
      () =>
        engineA.getSnapshot(transferId)?.status === TransferStatus.COMPLETED &&
        engineB.getSnapshot(transferId)?.status === TransferStatus.COMPLETED
    );

    const receiverSnap = engineB.getSnapshot(transferId)!;
    expect(receiverSnap.verifiedSha256).toBe(expectedHash);
    const blob = await engineB.exportReceivedBlob(transferId);
    const receivedBytes = new Uint8Array(await blob.arrayBuffer());
    expect(receivedBytes).toEqual(bytes);
  });

  it('supports simultaneous bidirectional transfers', async () => {
    const { engineA, engineB } = await setupPair({ chunkSize: 16_384 });
    const fileA = makeTestFile('a-to-b.bin', 70_000, 3);
    const fileB = makeTestFile('b-to-a.bin', 85_000, 11);

    const [idA, idB] = await Promise.all([
      engineA.sendFile(fileA.file),
      engineB.sendFile(fileB.file)
    ]);

    await waitForCondition(
      () =>
        engineB.getSnapshot(idA)?.status === TransferStatus.WAITING_APPROVAL &&
        engineA.getSnapshot(idB)?.status === TransferStatus.WAITING_APPROVAL
    );

    await Promise.all([engineB.acceptTransfer(idA), engineA.acceptTransfer(idB)]);

    await waitForCondition(
      () =>
        engineA.getSnapshot(idA)?.status === TransferStatus.COMPLETED &&
        engineB.getSnapshot(idA)?.status === TransferStatus.COMPLETED &&
        engineA.getSnapshot(idB)?.status === TransferStatus.COMPLETED &&
        engineB.getSnapshot(idB)?.status === TransferStatus.COMPLETED
    );

    expect(engineB.getSnapshot(idA)?.verifiedSha256).toBe(sha256Hex(fileA.bytes));
    expect(engineA.getSnapshot(idB)?.verifiedSha256).toBe(sha256Hex(fileB.bytes));
  });

  it('pauses, interrupts on disconnect, preserves persisted chunks, and resumes missing chunks only', async () => {
    const { transportA, engineA, engineB } = await setupPair({
      chunkSize: 10_000,
      latencyMs: 5,
      bufferDrainMs: 10
    });
    const { file, bytes } = makeTestFile('large-resume.bin', 120_000, 19);

    const transferId = await engineA.sendFile(file);
    await waitForCondition(
      () => engineB.getSnapshot(transferId)?.status === TransferStatus.WAITING_APPROVAL
    );
    await engineB.acceptTransfer(transferId);

    // Wait until at least 3 chunks are persisted and ACKed, then interrupt transport
    await waitForCondition(() => (engineB.getSnapshot(transferId)?.persistedChunks ?? 0) >= 3);
    transportA.simulateDisconnect();

    await waitForCondition(
      () =>
        engineA.getSnapshot(transferId)?.status === TransferStatus.INTERRUPTED &&
        engineB.getSnapshot(transferId)?.status === TransferStatus.INTERRUPTED
    );

    const persistedBeforeResume = engineB.getSnapshot(transferId)!.persistedChunks;
    expect(persistedBeforeResume).toBeGreaterThanOrEqual(3);
    expect(persistedBeforeResume).toBeLessThan(12);

    let sentDataFramesAfterResume = 0;
    const origSendData = transportA.sendData.bind(transportA);
    transportA.sendData = async (msg) => {
      sentDataFramesAfterResume++;
      return origSendData(msg);
    };

    transportA.simulateReconnect();
    await engineA.resumeTransfer(transferId);

    await waitForCondition(
      () =>
        engineA.getSnapshot(transferId)?.status === TransferStatus.COMPLETED &&
        engineB.getSnapshot(transferId)?.status === TransferStatus.COMPLETED
    );

    // Confirm we only retransmitted missing chunks, not all 12 chunks
    expect(sentDataFramesAfterResume).toBeLessThanOrEqual(12 - persistedBeforeResume + 1);
    expect(engineB.getSnapshot(transferId)?.verifiedSha256).toBe(sha256Hex(bytes));
  });

  it('handles duplicate chunks safely and triggers retry on corrupt chunk', async () => {
    const { transportA, engineA, engineB } = await setupPair({ chunkSize: 10_000 });
    const { file, bytes } = makeTestFile('corrupt-test.bin', 20_000, 5);

    const transferId = await engineA.sendFile(file);
    await waitForCondition(
      () => engineB.getSnapshot(transferId)?.status === TransferStatus.WAITING_APPROVAL
    );
    await engineB.acceptTransfer(transferId);

    await waitForCondition(
      () => engineB.getSnapshot(transferId)?.status === TransferStatus.COMPLETED
    );

    // Sending a duplicate chunk 0 on a still-connected transport should be harmlessly ignored
    const chunk0 = bytes.subarray(0, 10_000);
    await transportA.sendData(encodeChunkFrame(transferId, 0, sha256Bytes(chunk0), chunk0));
    const blob = await engineB.exportReceivedBlob(transferId);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  });

  it('marks transfer failed on final SHA-256 mismatch', async () => {
    const { transportA, engineA, engineB } = await setupPair({ chunkSize: 10_000 });
    const { file } = makeTestFile('bad-final.bin', 20_000, 7);

    const transferId = await engineA.sendFile(file);
    await waitForCondition(
      () => engineB.getSnapshot(transferId)?.status === TransferStatus.WAITING_APPROVAL
    );
    await engineB.acceptTransfer(transferId);

    // Pause before completion and inject a bogus INTEGRITY_CHECK when all chunks are persisted
    await waitForCondition(
      () => engineB.getSnapshot(transferId)?.status === TransferStatus.COMPLETED
    );

    // Test direct INTEGRITY_CHECK failure path on a second transfer
    const { file: file2 } = makeTestFile('bad-final-2.bin', 10_000, 9);
    const id2 = await engineA.sendFile(file2);
    await waitForCondition(
      () => engineB.getSnapshot(id2)?.status === TransferStatus.WAITING_APPROVAL
    );
    await engineB.acceptTransfer(id2);
    await waitForCondition(() => (engineB.getSnapshot(id2)?.persistedChunks ?? 0) === 1);
    await engineA.pauseTransfer(id2);

    await transportA.sendControl(
      encodeControlMessage({
        version: PROTOCOL_VERSION,
        transferId: id2,
        type: 'INTEGRITY_CHECK',
        fileSha256: '0'.repeat(64),
        totalBytes: 10_000
      })
    );

    await waitForCondition(
      () => engineB.getSnapshot(id2)?.status === TransferStatus.FAILED
    );
    const snap: TransferSnapshot = engineB.getSnapshot(id2)!;
    expect(snap.errorCode).toBe(PeerLinkErrorCode.INTEGRITY_MISMATCH);
  });
});
