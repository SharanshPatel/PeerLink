import { describe, expect, it } from 'vitest';
import {
  PROTOCOL_VERSION,
  RoomStatus,
  TransferStatus,
  assertValidRoomTransition,
  assertValidTransferTransition,
  decodeChunkFrame,
  decodeControlMessage,
  encodeChunkFrame,
  encodeControlMessage
} from '../src/index.js';
import { sha256Bytes } from '@peerlink/shared';

describe('@peerlink/protocol', () => {
  it('encodes and decodes binary chunk frames cleanly', () => {
    const transferId = '550e8400-e29b-41d4-a716-446655440000';
    const payload = new Uint8Array([10, 20, 30, 40, 50]);
    const digest = sha256Bytes(payload);

    const frame = encodeChunkFrame(transferId, 27, digest, payload);
    const decoded = decodeChunkFrame(frame);

    expect(decoded.header.transferId).toBe(transferId);
    expect(decoded.header.chunkIndex).toBe(27);
    expect(decoded.header.payloadLength).toBe(5);
    expect(decoded.header.chunkSha256).toEqual(digest);
    expect(decoded.payload).toEqual(payload);
  });

  it('rejects corrupted chunk magic bytes and truncated frames', () => {
    const transferId = '550e8400-e29b-41d4-a716-446655440000';
    const payload = new Uint8Array([1, 2, 3]);
    const frame = encodeChunkFrame(transferId, 0, sha256Bytes(payload), payload);

    const badMagic = new Uint8Array(frame);
    badMagic[0] = 0x00;
    expect(() => decodeChunkFrame(badMagic)).toThrow();

    expect(() => decodeChunkFrame(frame.subarray(0, 12))).toThrow();
  });

  it('validates control messages with zod', () => {
    const encoded = encodeControlMessage({
      version: PROTOCOL_VERSION,
      transferId: '550e8400-e29b-41d4-a716-446655440000',
      type: 'CHUNK_ACK',
      chunkIndex: 42
    });
    const decoded = decodeControlMessage(encoded);
    expect(decoded).toEqual({
      version: 1,
      transferId: '550e8400-e29b-41d4-a716-446655440000',
      type: 'CHUNK_ACK',
      chunkIndex: 42
    });
  });

  it('enforces valid room and transfer state transitions', () => {
    expect(() =>
      assertValidRoomTransition(RoomStatus.CREATED, RoomStatus.WAITING_FOR_PARTICIPANT)
    ).not.toThrow();
    expect(() =>
      assertValidRoomTransition(RoomStatus.EXPIRED, RoomStatus.ACTIVE)
    ).toThrow();

    expect(() =>
      assertValidTransferTransition(TransferStatus.TRANSFERRING, TransferStatus.INTERRUPTED)
    ).not.toThrow();
    expect(() =>
      assertValidTransferTransition(TransferStatus.COMPLETED, TransferStatus.TRANSFERRING)
    ).toThrow();
  });
});
