import { describe, expect, it } from 'vitest';
import {
  MockPeerTransport,
  TransportFrameReassembler,
  segmentTransportMessage
} from '../src/index.js';

describe('@peerlink/transport', () => {
  it('segments and reassembles large messages into <=64 KiB transport frames', () => {
    const payload = new Uint8Array(262_144); // 256 KiB logical chunk
    for (let i = 0; i < payload.length; i++) {
      payload[i] = i & 0xff;
    }

    const frames = segmentTransportMessage(1, payload, 65_536);
    expect(frames.length).toBeGreaterThan(4);
    for (const f of frames) {
      expect(f.length).toBeLessThanOrEqual(65_536);
    }

    const reassembler = new TransportFrameReassembler();
    let assembled: Uint8Array | null = null;
    for (const f of frames) {
      assembled = reassembler.pushFrame(f);
    }
    expect(assembled).toEqual(payload);
  });

  it('delivers control and segmented data over MockPeerTransport and supports drain & disconnect', async () => {
    const [a, b] = MockPeerTransport.createPair({
      maxTransportFrameBytes: 16_384,
      bufferDrainMs: 10
    });
    await a.initialize({});
    await b.initialize({});
    await a.connect();

    const receivedControl: Uint8Array[] = [];
    const receivedData: Uint8Array[] = [];
    b.onControlMessage((msg) => receivedControl.push(msg));
    b.onDataMessage((msg) => receivedData.push(msg));

    const ctrl = new TextEncoder().encode('hello-control');
    const bigData = new Uint8Array(70_000).fill(7);

    await a.sendControl(ctrl);
    await a.sendData(bigData);
    await a.waitForBufferDrain(0);

    expect(receivedControl).toHaveLength(1);
    expect(receivedControl[0]).toEqual(ctrl);
    expect(receivedData).toHaveLength(1);
    expect(receivedData[0]).toEqual(bigData);

    a.simulateDisconnect();
    expect(a.getState()).toBe('disconnected');
    expect(b.getState()).toBe('disconnected');
  });
});
