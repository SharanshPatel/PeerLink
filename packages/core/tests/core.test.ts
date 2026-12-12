import { describe, expect, it } from 'vitest';
import { PeerLinkApiClient, PeerLinkClient } from '../src/index.js';
import { PeerLinkErrorCode } from '@peerlink/shared';

describe('@peerlink/core', () => {
  it('reports initial snapshot and handles unreachable signaling gracefully', async () => {
    const client = new PeerLinkClient({
      apiUrl: 'http://127.0.0.1:59999',
      signalingUrl: 'http://127.0.0.1:59999'
    });
    const snap = client.getSnapshot();
    expect(snap.initialized).toBe(false);
    expect(snap.transfers).toEqual([]);

    const api = new PeerLinkApiClient('http://127.0.0.1:59999');
    await expect(api.createRoom()).rejects.toMatchObject({
      code: PeerLinkErrorCode.SIGNALING_UNAVAILABLE
    });
    client.dispose();
  });
});
