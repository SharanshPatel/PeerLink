import { PeerLinkError, PeerLinkErrorCode } from '@peerlink/shared';

export const TRANSPORT_FRAME_MAGIC_0 = 0x54; // 'T'
export const TRANSPORT_FRAME_MAGIC_1 = 0x46; // 'F'
export const TRANSPORT_FRAME_HEADER_BYTES = 12;
export const DEFAULT_MAX_TRANSPORT_FRAME_BYTES = 65_536; // 64 KiB total SCTP frame ceiling

/**
 * Segments a logical message into transport frames of at most `maxFrameBytes`
 * (including the 12-byte transport frame header):
 * [0..1]   Magic ('TF')
 * [2..5]   Message ID (uint32 BE)
 * [6..7]   Frame index (uint16 BE)
 * [8..9]   Total frames (uint16 BE)
 * [10..11] Payload length (uint16 BE)
 * [12..]   Frame payload bytes
 */
export function segmentTransportMessage(
  messageId: number,
  message: Uint8Array,
  maxFrameBytes = DEFAULT_MAX_TRANSPORT_FRAME_BYTES
): Uint8Array[] {
  const maxPayloadPerFrame = maxFrameBytes - TRANSPORT_FRAME_HEADER_BYTES;
  if (maxPayloadPerFrame <= 0) {
    throw new PeerLinkError(
      PeerLinkErrorCode.VALIDATION_ERROR,
      `Invalid maxFrameBytes: ${maxFrameBytes}`
    );
  }

  const totalFrames = Math.max(1, Math.ceil(message.length / maxPayloadPerFrame));
  if (totalFrames > 0xffff) {
    throw new PeerLinkError(
      PeerLinkErrorCode.VALIDATION_ERROR,
      `Logical message too large to frame (${message.length} bytes)`
    );
  }

  const frames: Uint8Array[] = [];
  for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
    const start = frameIndex * maxPayloadPerFrame;
    const end = Math.min(message.length, start + maxPayloadPerFrame);
    const slice = message.subarray(start, end);

    const frame = new Uint8Array(TRANSPORT_FRAME_HEADER_BYTES + slice.length);
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);

    frame[0] = TRANSPORT_FRAME_MAGIC_0;
    frame[1] = TRANSPORT_FRAME_MAGIC_1;
    view.setUint32(2, messageId >>> 0, false);
    view.setUint16(6, frameIndex, false);
    view.setUint16(8, totalFrames, false);
    view.setUint16(10, slice.length, false);
    frame.set(slice, TRANSPORT_FRAME_HEADER_BYTES);
    frames.push(frame);
  }
  return frames;
}

interface PendingAssembly {
  totalFrames: number;
  receivedCount: number;
  totalBytes: number;
  parts: Array<Uint8Array | undefined>;
}

/**
 * Reassembles segmented transport frames back into complete logical messages.
 */
export class TransportFrameReassembler {
  private readonly pending = new Map<number, PendingAssembly>();
  private readonly maxPendingMessages: number;

  constructor(maxPendingMessages = 128) {
    this.maxPendingMessages = maxPendingMessages;
  }

  public pushFrame(frame: Uint8Array): Uint8Array | null {
    if (frame.length < TRANSPORT_FRAME_HEADER_BYTES) {
      throw new PeerLinkError(PeerLinkErrorCode.INVALID_CHUNK, 'Truncated transport frame');
    }
    if (frame[0] !== TRANSPORT_FRAME_MAGIC_0 || frame[1] !== TRANSPORT_FRAME_MAGIC_1) {
      throw new PeerLinkError(PeerLinkErrorCode.INVALID_CHUNK, 'Invalid transport frame magic');
    }

    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const messageId = view.getUint32(2, false);
    const frameIndex = view.getUint16(6, false);
    const totalFrames = view.getUint16(8, false);
    const payloadLength = view.getUint16(10, false);

    if (totalFrames === 0 || frameIndex >= totalFrames) {
      throw new PeerLinkError(
        PeerLinkErrorCode.INVALID_CHUNK,
        `Invalid transport frame indices: ${frameIndex}/${totalFrames}`
      );
    }
    if (frame.length !== TRANSPORT_FRAME_HEADER_BYTES + payloadLength) {
      throw new PeerLinkError(
        PeerLinkErrorCode.INVALID_CHUNK,
        `Transport frame payload length mismatch`
      );
    }

    const payload = frame.subarray(TRANSPORT_FRAME_HEADER_BYTES);
    if (totalFrames === 1) {
      return new Uint8Array(payload);
    }

    let entry = this.pending.get(messageId);
    if (!entry) {
      if (this.pending.size >= this.maxPendingMessages) {
        const oldestKey = this.pending.keys().next().value;
        if (oldestKey !== undefined) {
          this.pending.delete(oldestKey);
        }
      }
      entry = {
        totalFrames,
        receivedCount: 0,
        totalBytes: 0,
        parts: new Array<Uint8Array | undefined>(totalFrames)
      };
      this.pending.set(messageId, entry);
    }

    if (entry.totalFrames !== totalFrames) {
      this.pending.delete(messageId);
      throw new PeerLinkError(PeerLinkErrorCode.INVALID_CHUNK, 'Conflicting totalFrames for message');
    }

    if (!entry.parts[frameIndex]) {
      entry.parts[frameIndex] = new Uint8Array(payload);
      entry.receivedCount++;
      entry.totalBytes += payload.length;
    }

    if (entry.receivedCount < entry.totalFrames) {
      return null;
    }

    this.pending.delete(messageId);
    const assembled = new Uint8Array(entry.totalBytes);
    let offset = 0;
    for (const part of entry.parts) {
      if (!part) {
        throw new PeerLinkError(PeerLinkErrorCode.INVALID_CHUNK, 'Missing frame during assembly');
      }
      assembled.set(part, offset);
      offset += part.length;
    }
    return assembled;
  }

  public clear(): void {
    this.pending.clear();
  }
}
