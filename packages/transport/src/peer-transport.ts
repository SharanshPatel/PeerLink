import type { PeerLinkErrorCode } from '@peerlink/shared';
import type { IceServerConfig, ParticipantRole } from '@peerlink/protocol';

export type Unsubscribe = () => void;

export type TransportState =
  | 'idle'
  | 'initializing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'failed'
  | 'closed';

export type TransportPathType = 'direct' | 'relayed' | 'unknown';

export interface TransportCapabilities {
  maxControlMessageBytes: number;
  maxDataMessageBytes: number;
  maxTransportFrameBytes: number;
  separateControlChannel: boolean;
}

export interface TransportStats {
  state: TransportState;
  pathType: TransportPathType;
  bufferedAmountBytes: number;
  rttMs?: number | undefined;
}

export interface TransportError {
  code: PeerLinkErrorCode;
  message: string;
  recoverable: boolean;
  cause?: unknown;
}

export interface TransportSignalingBridge {
  sendOffer(sdp: RTCSessionDescriptionInit): void;
  sendAnswer(sdp: RTCSessionDescriptionInit): void;
  sendIceCandidate(candidate: RTCIceCandidateInit): void;
  onOffer(cb: (sdp: RTCSessionDescriptionInit) => void): Unsubscribe;
  onAnswer(cb: (sdp: RTCSessionDescriptionInit) => void): Unsubscribe;
  onIceCandidate(cb: (candidate: RTCIceCandidateInit) => void): Unsubscribe;
}

export interface TransportInitConfig {
  role?: ParticipantRole | undefined;
  iceServers?: IceServerConfig[] | undefined;
  signaling?: TransportSignalingBridge | undefined;
  maxTransportFrameBytes?: number | undefined;
  connectTimeoutMs?: number | undefined;
}

export interface PeerTransport {
  initialize(config: TransportInitConfig): Promise<TransportCapabilities>;
  connect(): Promise<void>;
  sendControl(message: Uint8Array): Promise<void>;
  sendData(message: Uint8Array): Promise<void>;
  close(): Promise<void>;
  dispose(): Promise<void>;
  getState(): TransportState;
  getCapabilities(): TransportCapabilities;
  getBufferedAmount(): number;
  getStats(): Promise<TransportStats>;
  waitForBufferDrain(lowThresholdBytes: number, signal?: AbortSignal): Promise<void>;
  onControlMessage(callback: (message: Uint8Array) => void): Unsubscribe;
  onDataMessage(callback: (message: Uint8Array) => void): Unsubscribe;
  onStateChange(callback: (state: TransportState) => void): Unsubscribe;
  onError(callback: (error: TransportError) => void): Unsubscribe;
}
