import { useEffect, useState } from 'react';
import { PeerLinkClient, type PeerLinkClientSnapshot } from '@peerlink/core';

const DEFAULT_ORIGIN =
  typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3001';
const API_URL = import.meta.env.VITE_API_URL || DEFAULT_ORIGIN;
const SIGNALING_URL = import.meta.env.VITE_SIGNALING_URL || API_URL;
function resolveExplicitChunkSize(): number | undefined {
  if (typeof window !== 'undefined') {
    const param = Number(new URLSearchParams(window.location.search).get('chunkSize'));
    if (Number.isInteger(param) && param >= 16_384 && param <= 1_048_576) {
      return param;
    }
  }
  const envVal = Number(import.meta.env.VITE_DEFAULT_CHUNK_SIZE_BYTES);
  if (Number.isInteger(envVal) && envVal >= 16_384 && envVal <= 1_048_576) {
    return envVal;
  }
  return undefined;
}

const DEFAULT_CHUNK_SIZE = resolveExplicitChunkSize();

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
