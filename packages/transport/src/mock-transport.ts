import { PeerLinkError, PeerLinkErrorCode } from '@peerlink/shared';
import {
  DEFAULT_MAX_TRANSPORT_FRAME_BYTES,
  TransportFrameReassembler,
  segmentTransportMessage
} from './framing.js';
import type {
  PeerTransport,
  TransportCapabilities,
  TransportError,
  TransportInitConfig,
  TransportState,
  TransportStats,
  Unsubscribe
} from './peer-transport.js';

export interface MockTransportOptions {
  latencyMs?: number | undefined;
  maxTransportFrameBytes?: number | undefined;
  bufferDrainMs?: number | undefined;
}

/**
 * Deterministic in-memory PeerTransport implementation for testing framing,
 * backpressure, dropped messages, and network interruptions without a browser.
 */
export class MockPeerTransport implements PeerTransport {
  private peer: MockPeerTransport | null = null;
  private state: TransportState = 'idle';
  private maxTransportFrameBytes: number;
  private latencyMs: number;
  private bufferDrainMs: number;
  private bufferedAmount = 0;
  private nextMessageId = 1;
  private dropNextDataCount = 0;

  private readonly controlReassembler = new TransportFrameReassembler();
  private readonly dataReassembler = new TransportFrameReassembler();

  private readonly controlListeners = new Set<(msg: Uint8Array) => void>();
  private readonly dataListeners = new Set<(msg: Uint8Array) => void>();
  private readonly stateListeners = new Set<(state: TransportState) => void>();
  private readonly errorListeners = new Set<(err: TransportError) => void>();
  private readonly drainWaiters = new Set<() => void>();

  constructor(options?: MockTransportOptions) {
    this.latencyMs = options?.latencyMs ?? 0;
    this.maxTransportFrameBytes =
      options?.maxTransportFrameBytes ?? DEFAULT_MAX_TRANSPORT_FRAME_BYTES;
    this.bufferDrainMs = options?.bufferDrainMs ?? 5;
  }

  public static createPair(
    options?: MockTransportOptions
  ): [MockPeerTransport, MockPeerTransport] {
    const a = new MockPeerTransport(options);
    const b = new MockPeerTransport(options);
    a.peer = b;
    b.peer = a;
    return [a, b];
  }

  public setLatency(latencyMs: number): void {
    this.latencyMs = latencyMs;
  }

  public dropNextDataMessages(count: number): void {
    this.dropNextDataCount = count;
  }

  public simulateDisconnect(): void {
    this.setState('disconnected');
    this.peer?.setState('disconnected');
    this.controlReassembler.clear();
    this.dataReassembler.clear();
    this.peer?.controlReassembler.clear();
    this.peer?.dataReassembler.clear();
  }

  public simulateReconnect(): void {
    this.setState('connected');
    this.peer?.setState('connected');
  }

  public async initialize(config: TransportInitConfig): Promise<TransportCapabilities> {
    if (config.maxTransportFrameBytes) {
      this.maxTransportFrameBytes = config.maxTransportFrameBytes;
    }
    this.setState('initializing');
    return this.getCapabilities();
  }

  public async connect(): Promise<void> {
    if (!this.peer) {
      throw new PeerLinkError(PeerLinkErrorCode.CONNECTION_FAILED, 'No paired MockPeerTransport');
    }
    this.setState('connected');
    this.peer.setState('connected');
  }

  public async sendControl(message: Uint8Array): Promise<void> {
    this.assertConnected();
    const frames = segmentTransportMessage(
      this.nextMessageId++,
      message,
      this.maxTransportFrameBytes
    );
    this.deliverFrames('control', frames);
  }

  public async sendData(message: Uint8Array): Promise<void> {
    this.assertConnected();
    if (this.dropNextDataCount > 0) {
      this.dropNextDataCount--;
      return;
    }
    this.bufferedAmount += message.length;
    const frames = segmentTransportMessage(
      this.nextMessageId++,
      message,
      this.maxTransportFrameBytes
    );
    this.deliverFrames('data', frames, message.length);
  }

  public async close(): Promise<void> {
    this.setState('closed');
    this.bufferedAmount = 0;
  }

  public async dispose(): Promise<void> {
    await this.close();
    this.controlListeners.clear();
    this.dataListeners.clear();
    this.stateListeners.clear();
    this.errorListeners.clear();
    this.drainWaiters.clear();
  }

  public getState(): TransportState {
    return this.state;
  }

  public getCapabilities(): TransportCapabilities {
    return {
      maxControlMessageBytes: 2 * 1024 * 1024,
      maxDataMessageBytes: 2 * 1024 * 1024,
      maxTransportFrameBytes: this.maxTransportFrameBytes,
      separateControlChannel: true
    };
  }

  public getBufferedAmount(): number {
    return this.bufferedAmount;
  }

  public async getStats(): Promise<TransportStats> {
    return {
      state: this.state,
      pathType: 'direct',
      bufferedAmountBytes: this.bufferedAmount,
      rttMs: this.latencyMs * 2
    };
  }

  public async waitForBufferDrain(lowThresholdBytes: number, signal?: AbortSignal): Promise<void> {
    if (this.bufferedAmount <= lowThresholdBytes) return;
    await new Promise<void>((resolve, reject) => {
      const check = () => {
        if (this.state !== 'connected') {
          this.drainWaiters.delete(check);
          reject(
            new PeerLinkError(
              PeerLinkErrorCode.NETWORK_DISCONNECTED,
              'Disconnected during buffer drain',
              { recoverable: true }
            )
          );
          return;
        }
        if (this.bufferedAmount <= lowThresholdBytes) {
          this.drainWaiters.delete(check);
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }
      };
      const onAbort = () => {
        this.drainWaiters.delete(check);
        reject(new PeerLinkError(PeerLinkErrorCode.TRANSFER_CANCELLED, 'Buffer drain aborted'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.drainWaiters.add(check);
    });
  }

  public onControlMessage(callback: (message: Uint8Array) => void): Unsubscribe {
    this.controlListeners.add(callback);
    return () => this.controlListeners.delete(callback);
  }

  public onDataMessage(callback: (message: Uint8Array) => void): Unsubscribe {
    this.dataListeners.add(callback);
    return () => this.dataListeners.delete(callback);
  }

  public onStateChange(callback: (state: TransportState) => void): Unsubscribe {
    this.stateListeners.add(callback);
    return () => this.stateListeners.delete(callback);
  }

  public onError(callback: (error: TransportError) => void): Unsubscribe {
    this.errorListeners.add(callback);
    return () => this.errorListeners.delete(callback);
  }

  private assertConnected(): void {
    if (this.state !== 'connected' || !this.peer || this.peer.state !== 'connected') {
      throw new PeerLinkError(PeerLinkErrorCode.NETWORK_DISCONNECTED, 'Mock transport disconnected', {
        recoverable: true
      });
    }
  }

  private deliverFrames(kind: 'control' | 'data', frames: Uint8Array[], deductBytes = 0): void {
    const peer = this.peer;
    if (!peer) return;

    const dispatch = () => {
      if (deductBytes > 0) {
        this.bufferedAmount = Math.max(0, this.bufferedAmount - deductBytes);
        for (const waiter of this.drainWaiters) {
          waiter();
        }
      }
      if (this.state !== 'connected' || peer.state !== 'connected') {
        return;
      }
      const reassembler = kind === 'control' ? peer.controlReassembler : peer.dataReassembler;
      const listeners = kind === 'control' ? peer.controlListeners : peer.dataListeners;
      for (const frame of frames) {
        const msg = reassembler.pushFrame(frame);
        if (msg) {
          for (const cb of listeners) {
            cb(msg);
          }
        }
      }
    };

    const delay = kind === 'data' ? Math.max(this.latencyMs, this.bufferDrainMs) : this.latencyMs;
    if (delay <= 0) {
      queueMicrotask(dispatch);
    } else {
      setTimeout(dispatch, delay);
    }
  }

  private setState(next: TransportState): void {
    if (this.state === next) return;
    this.state = next;
    for (const cb of this.stateListeners) {
      cb(next);
    }
    for (const waiter of this.drainWaiters) {
      waiter();
    }
  }
}
