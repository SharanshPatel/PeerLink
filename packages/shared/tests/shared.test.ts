import { describe, expect, it } from 'vitest';
import {
  ChunkBitset,
  bytesToUuid,
  expandMissingIndices,
  formatBytes,
  formatDuration,
  generateRoomCode,
  normalizeRoomCode,
  sha256Hex,
  uuidToBytes
} from '../src/index.js';

describe('@peerlink/shared', () => {
  it('tracks bits and converts to/from compact ranges', () => {
    const bitset = new ChunkBitset(10);
    expect(bitset.count()).toBe(0);
    bitset.set(0);
    bitset.set(1);
    bitset.set(4);
    bitset.set(5);
    bitset.set(6);
    bitset.set(9);

    expect(bitset.count()).toBe(6);
    expect(bitset.toReceivedRanges()).toEqual([
      [0, 1],
      [4, 6],
      [9, 9]
    ]);
    expect(bitset.toMissingRanges()).toEqual([
      [2, 3],
      [7, 8]
    ]);
    expect(expandMissingIndices(bitset.toMissingRanges())).toEqual([2, 3, 7, 8]);

    const rebuilt = ChunkBitset.fromRanges(10, bitset.toReceivedRanges());
    expect(rebuilt.toBytes()).toEqual(bitset.toBytes());
  });

  it('round-trips UUIDs to 16 bytes', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    const bytes = uuidToBytes(uuid);
    expect(bytes.length).toBe(16);
    expect(bytesToUuid(bytes)).toBe(uuid);
  });

  it('generates and normalizes room codes', () => {
    const code = generateRoomCode();
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(normalizeRoomCode(`  ${code.replace('-', '').toLowerCase()}  `)).toBe(code);
  });

  it('hashes strings deterministically with SHA-256', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('formats bytes and durations', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024 * 1024 * 1.5)).toBe('1.50 MB');
    expect(formatDuration(75)).toBe('1m 15s');
  });
});
