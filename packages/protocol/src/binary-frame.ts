import {
  PeerLinkError,
  PeerLinkErrorCode,
  bytesToUuid,
  uuidToBytes
} from '@peerlink/shared';
import { MAX_ALLOWED_CHUNK_SIZE_BYTES, PROTOCOL_VERSION } from './transfer-protocol.js';

export const CHUNK_FRAME_MAGIC_0 = 0x50; // 'P'
export const CHUNK_FRAME_MAGIC_1 = 0x4c; // 'L'
export const CHUNK_FRAME_TYPE_DATA = 0x01;
export const CHUNK_FRAME_HEADER_BYTES = 60;

export interface ChunkFrameHeader {
  version: number;
  frameType: number;
  transferId: string;
  chunkIndex: number;
  payloadLength: number;
  chunkSha256: Uint8Array;
}

/**
 * Encodes a logical CHUNK_DATA frame:
 * [0..1]   Magic ('PL')
 * [2]      Protocol version (1)
 * [3]      Frame type (1 = CHUNK_DATA)
 * [4..19]  Transfer UUID (16 bytes)
 * [20..23] Chunk index (uint32 BE)
 * [24..27] Payload length (uint32 BE)
 * [28..59] Chunk SHA-256 (32 bytes)
 * [60..]   Payload bytes
 */
export function encodeChunkFrame(
  transferId: string,
  chunkIndex: number,
  chunkSha256: Uint8Array,
  payload: Uint8Array
): Uint8Array {
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
    throw new PeerLinkError(PeerLinkErrorCode.INVALID_CHUNK, `Invalid chunkIndex: ${chunkIndex}`);
  }
  if (chunkSha256.length !== 32) {
    throw new PeerLinkError(
      PeerLinkErrorCode.INVALID_CHUNK,
      `Expected 32-byte chunkSha256, got ${chunkSha256.length}`
    );
  }
  if (payload.length > MAX_ALLOWED_CHUNK_SIZE_BYTES) {
    throw new PeerLinkError(
      PeerLinkErrorCode.INVALID_CHUNK,
      `Chunk payload ${payload.length} exceeds max ${MAX_ALLOWED_CHUNK_SIZE_BYTES}`
    );
  }

  const out = new Uint8Array(CHUNK_FRAME_HEADER_BYTES + payload.length);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  out[0] = CHUNK_FRAME_MAGIC_0;
  out[1] = CHUNK_FRAME_MAGIC_1;
  out[2] = PROTOCOL_VERSION;
  out[3] = CHUNK_FRAME_TYPE_DATA;
  out.set(uuidToBytes(transferId), 4);
  view.setUint32(20, chunkIndex, false);
  view.setUint32(24, payload.length, false);
  out.set(chunkSha256, 28);
  out.set(payload, CHUNK_FRAME_HEADER_BYTES);
  return out;
}

export function decodeChunkFrame(bytes: Uint8Array): {
  header: ChunkFrameHeader;
  payload: Uint8Array;
} {
  if (bytes.length < CHUNK_FRAME_HEADER_BYTES) {
    throw new PeerLinkError(
      PeerLinkErrorCode.INVALID_CHUNK,
      `Chunk frame truncated: ${bytes.length} bytes`
    );
  }
  if (bytes[0] !== CHUNK_FRAME_MAGIC_0 || bytes[1] !== CHUNK_FRAME_MAGIC_1) {
    throw new PeerLinkError(PeerLinkErrorCode.INVALID_CHUNK, 'Invalid chunk frame magic bytes');
  }
  const version = bytes[2] ?? 0;
  if (version !== PROTOCOL_VERSION) {
    throw new PeerLinkError(
      PeerLinkErrorCode.INVALID_CHUNK,
      `Unsupported chunk protocol version: ${version}`
    );
  }
  const frameType = bytes[3] ?? 0;
  if (frameType !== CHUNK_FRAME_TYPE_DATA) {
    throw new PeerLinkError(
      PeerLinkErrorCode.INVALID_CHUNK,
      `Unexpected chunk frame type: ${frameType}`
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const transferId = bytesToUuid(bytes.subarray(4, 20));
  const chunkIndex = view.getUint32(20, false);
  const payloadLength = view.getUint32(24, false);

  if (payloadLength > MAX_ALLOWED_CHUNK_SIZE_BYTES) {
    throw new PeerLinkError(
      PeerLinkErrorCode.INVALID_CHUNK,
      `Chunk payloadLength ${payloadLength} exceeds maximum`
    );
  }
  if (bytes.length !== CHUNK_FRAME_HEADER_BYTES + payloadLength) {
    throw new PeerLinkError(
      PeerLinkErrorCode.INVALID_CHUNK,
      `Chunk frame length mismatch: expected ${CHUNK_FRAME_HEADER_BYTES + payloadLength}, got ${bytes.length}`
    );
  }

  const chunkSha256 = new Uint8Array(bytes.subarray(28, 60));
  const payload = bytes.subarray(CHUNK_FRAME_HEADER_BYTES);

  return {
    header: {
      version,
      frameType,
      transferId,
      chunkIndex,
      payloadLength,
      chunkSha256
    },
    payload
  };
}
