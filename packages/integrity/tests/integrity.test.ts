import { describe, expect, it } from 'vitest';
import { IntegrityService } from '../src/index.js';
import { sha256Hex } from '@peerlink/shared';

describe('@peerlink/integrity', () => {
  it('computes per-chunk and incremental whole-file SHA-256 identically', async () => {
    const svc = new IntegrityService({ disableWorker: true });
    const partA = new Uint8Array(100_000).fill(0x41);
    const partB = new Uint8Array(50_000).fill(0x42);

    const combined = new Uint8Array(partA.length + partB.length);
    combined.set(partA, 0);
    combined.set(partB, partA.length);
    const expectedWholeHex = sha256Hex(combined);

    const chunkDigest = await svc.hashChunk(partA);
    expect(await svc.verifyChunk(partA, chunkDigest)).toBe(true);
    expect(await svc.verifyChunk(partB, chunkDigest)).toBe(false);

    const session = await svc.createStreamSession();
    await session.update(partA);
    await session.update(partB);
    const actualWholeHex = await session.digestHex();
    expect(actualWholeHex).toBe(expectedWholeHex);

    const blobHex = await svc.hashBlobIncremental(new Blob([combined]), 32_768);
    expect(blobHex).toBe(expectedWholeHex);
  });
});
