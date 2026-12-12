import { useEffect, useState } from 'react';
import { PeerLinkClient, type PeerLinkClientSnapshot } from '@peerlink/core';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';
const SIGNALING_URL = import.meta.env.VITE_SIGNALING_URL || API_URL;
const DEFAULT_CHUNK_SIZE = Number(import.meta.env.VITE_DEFAULT_CHUNK_SIZE_BYTES) || 262_144;

let sharedClient: PeerLinkClient | null = null;

export function getPeerLinkClient(): PeerLinkClient {
  if (!sharedClient) {
    sharedClient = new PeerLinkClient({
      apiUrl: API_URL,
      signalingUrl: SIGNALING_URL,
      defaultChunkSizeBytes: DEFAULT_CHUNK_SIZE
    });
  }
  return sharedClient;
}

export function usePeerLink() {
  const client = getPeerLinkClient();
  const [snapshot, setSnapshot] = useState<PeerLinkClientSnapshot>(() => client.getSnapshot());

  useEffect(() => {
    const unsub = client.subscribe(setSnapshot);
    void client.initialize();
    return unsub;
  }, [client]);

  return { client, state: snapshot };
}
