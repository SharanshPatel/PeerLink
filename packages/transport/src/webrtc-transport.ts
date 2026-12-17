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
  TransportPathType,
  TransportState,
  TransportStats,
  Unsubscribe
} from './peer-transport.js';

const DEFAULT_CONNECT_TIMEOUT_MS = 25_000;
const DEFAULT_MAX_LOGICAL_MESSAGE_BYTES = 2 * 1024 * 1024; // 2 MiB logical cap

export class WebRtcTransport implements PeerTransport {
  private pc: RTCPeerConnection | null = null;
  private controlChannel: RTCDataChannel | null = null;
  private dataChannel: RTCDataChannel | null = null;
  private config: TransportInitConfig = {};
  private state: TransportState = 'idle';
  private polite = false;
  private makingOffer = false;
  private ignoreOffer = false;
  private isSettingRemoteAnswerPending = false;
  private nextMessageId = 1;
  private maxTransportFrameBytes = DEFAULT_MAX_TRANSPORT_FRAME_BYTES;

  private readonly controlReassembler = new TransportFrameReassembler();
  private readonly dataReassembler = new TransportFrameReassembler();
  private pendingRemoteIceCandidates: RTCIceCandidateInit[] = [];

  private readonly controlListeners = new Set<(msg: Uint8Array) => void>();
  private readonly dataListeners = new Set<(msg: Uint8Array) => void>();
  private readonly stateListeners = new Set<(state: TransportState) => void>();
  private readonly errorListeners = new Set<(err: TransportError) => void>();
  private readonly unsubscribes: Unsubscribe[] = [];

  public async initialize(config: TransportInitConfig): Promise<TransportCapabilities> {
    if (typeof RTCPeerConnection === 'undefined') {
      throw new PeerLinkError(
        PeerLinkErrorCode.UNSUPPORTED_BROWSER,
        'WebRTC RTCPeerConnection is not supported in this browser.'
      );
    }

    this.cleanupConnections();
    this.config = config;
    this.polite = config.role === 'creator';
    this.maxTransportFrameBytes = Math.min(
      DEFAULT_MAX_TRANSPORT_FRAME_BYTES,
      config.maxTransportFrameBytes ?? DEFAULT_MAX_TRANSPORT_FRAME_BYTES
    );
    this.setState('initializing');

    const iceServers: RTCIceServer[] = (config.iceServers ?? []).map((srv) => {
      const entry: RTCIceServer = { urls: srv.urls };
      if (srv.username !== undefined) entry.username = srv.username;
      if (srv.credential !== undefined) entry.credential = srv.credential;
      return entry;
    });

    const pc = new RTCPeerConnection({ iceServers });
    this.pc = pc;

    this.bindPeerConnectionEvents(pc);
    this.bindSignalingEvents(pc);

    if (config.role === 'creator') {
      const control = pc.createDataChannel('peerlink-control', { ordered: true });
      const data = pc.createDataChannel('peerlink-data', { ordered: true });
      this.attachChannel('control', control);
      this.attachChannel('data', data);
    } else {
      pc.ondatachannel = (event) => {
        if (event.channel.label === 'peerlink-control') {
          this.attachChannel('control', event.channel);
        } else if (event.channel.label === 'peerlink-data') {
          this.attachChannel('data', event.channel);
        }
      };
    }

    return this.getCapabilities();
  }

  public async connect(): Promise<void> {
    if (!this.pc) {
      throw new PeerLinkError(
        PeerLinkErrorCode.CONNECTION_FAILED,
        'WebRtcTransport must be initialized before calling connect().'
      );
    }
    if (this.areChannelsOpen()) {
      this.setState('connected');
      return;
    }

    this.setState('connecting');
    const timeoutMs = this.config.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        unsubState();
        const iceState = this.pc?.iceConnectionState ?? 'unknown';
        this.setState('failed');
        const err: TransportError = {
          code: PeerLinkErrorCode.CONNECTION_FAILED,
          message: `Timed out waiting for WebRTC data channels to open (ICE: ${iceState}). If testing across restrictive Wi-Fi/NATs, configure TURN_URLS or check firewall UDP rules.`,
          recoverable: true
        };
        this.emitError(err);
        reject(new PeerLinkError(err.code, err.message, { recoverable: true }));
      }, timeoutMs);

      const checkReady = () => {
        if (settled) return;
        if (this.areChannelsOpen()) {
          settled = true;
          clearTimeout(timer);
          unsubState();
          this.updateNegotiatedSctpCeiling();
          this.setState('connected');
          resolve();
        }
      };

      const unsubState = this.onStateChange((next) => {
        if (settled) return;
        if (next === 'connected') {
          settled = true;
          clearTimeout(timer);
          unsubState();
          resolve();
        } else if (next === 'failed' || next === 'closed') {
          settled = true;
          clearTimeout(timer);
          unsubState();
          reject(
            new PeerLinkError(
              PeerLinkErrorCode.CONNECTION_FAILED,
              `WebRTC connection entered ${next} state.`,
              { recoverable: next === 'failed' }
            )
          );
        }
      });

      checkReady();
    });
  }

  public async sendControl(message: Uint8Array): Promise<void> {
    if (!this.controlChannel || this.controlChannel.readyState !== 'open') {
      throw new PeerLinkError(
        PeerLinkErrorCode.NETWORK_DISCONNECTED,
        'Control data channel is not open.',
        { recoverable: true }
      );
    }
    this.sendFramed(this.controlChannel, message);
  }

  public async sendData(message: Uint8Array): Promise<void> {
    if (!this.dataChannel || this.dataChannel.readyState !== 'open') {
      throw new PeerLinkError(
        PeerLinkErrorCode.NETWORK_DISCONNECTED,
        'Data channel is not open.',
        { recoverable: true }
      );
    }
    this.sendFramed(this.dataChannel, message);
  }

  public async close(): Promise<void> {
    if (this.state === 'closed') return;
    this.cleanupConnections();
    this.setState('closed');
  }

  public async dispose(): Promise<void> {
    await this.close();
    this.controlListeners.clear();
    this.dataListeners.clear();
    this.stateListeners.clear();
    this.errorListeners.clear();
  }

  public getState(): TransportState {
    return this.state;
  }

  public getCapabilities(): TransportCapabilities {
    return {
      maxControlMessageBytes: DEFAULT_MAX_LOGICAL_MESSAGE_BYTES,
      maxDataMessageBytes: DEFAULT_MAX_LOGICAL_MESSAGE_BYTES,
      maxTransportFrameBytes: this.maxTransportFrameBytes,
      separateControlChannel: true
    };
  }

  public getBufferedAmount(): number {
    return this.dataChannel?.bufferedAmount ?? 0;
  }

  public async getStats(): Promise<TransportStats> {
    const base: TransportStats = {
      state: this.state,
      pathType: 'unknown',
      bufferedAmountBytes: this.getBufferedAmount()
    };
    if (!this.pc) return base;

    try {
      const report = await this.pc.getStats();
      let selectedPair: RTCStats | undefined;
      const allStats = new Map<string, RTCStats>();
      const localCandidates = new Map<string, Record<string, unknown>>();
      const remoteCandidates = new Map<string, Record<string, unknown>>();

      report.forEach((stat) => {
        allStats.set(stat.id, stat);
      });

      allStats.forEach((stat) => {
        const rec = stat as unknown as Record<string, unknown>;
        if (stat.type === 'local-candidate') {
          localCandidates.set(stat.id, rec);
        } else if (stat.type === 'remote-candidate') {
          remoteCandidates.set(stat.id, rec);
        } else if (stat.type === 'candidate-pair') {
          if (rec['nominated'] === true && rec['state'] === 'succeeded') {
            selectedPair = stat;
          }
        } else if (stat.type === 'transport' && typeof rec['selectedCandidatePairId'] === 'string') {
          const pair = allStats.get(rec['selectedCandidatePairId']);
          if (pair) selectedPair = pair;
        }
      });

      if (selectedPair) {
        const pairRec = selectedPair as unknown as Record<string, unknown>;
        if (typeof pairRec['currentRoundTripTime'] === 'number') {
          base.rttMs = Math.round(pairRec['currentRoundTripTime'] * 1000);
        }
        const local =
          typeof pairRec['localCandidateId'] === 'string'
            ? localCandidates.get(pairRec['localCandidateId'])
            : undefined;
        const remote =
          typeof pairRec['remoteCandidateId'] === 'string'
            ? remoteCandidates.get(pairRec['remoteCandidateId'])
            : undefined;
        const localType = local?.['candidateType'];
        const remoteType = remote?.['candidateType'];
        let pathType: TransportPathType = 'unknown';
        if (localType === 'relay' || remoteType === 'relay') {
          pathType = 'relayed';
        } else if (typeof localType === 'string' || typeof remoteType === 'string') {
          pathType = 'direct';
        }
        base.pathType = pathType;
      }
    } catch {
      // Stats inspection is best-effort
    }

    return base;
  }

  public async waitForBufferDrain(lowThresholdBytes: number, signal?: AbortSignal): Promise<void> {
    const channel = this.dataChannel;
    if (!channel || channel.readyState !== 'open') {
      throw new PeerLinkError(
        PeerLinkErrorCode.NETWORK_DISCONNECTED,
        'Data channel closed while waiting for buffer drain.',
        { recoverable: true }
      );
    }
    if (channel.bufferedAmount <= lowThresholdBytes) {
      return;
    }

    channel.bufferedAmountLowThreshold = lowThresholdBytes;
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const cleanup = () => {
        channel.removeEventListener('bufferedamountlow', onLow);
        channel.removeEventListener('close', onClose);
        signal?.removeEventListener('abort', onAbort);
      };
      const onLow = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve();
      };
      const onClose = () => {
        if (done) return;
        done = true;
        cleanup();
        reject(
          new PeerLinkError(
            PeerLinkErrorCode.NETWORK_DISCONNECTED,
            'Data channel closed during buffer drain.',
            { recoverable: true }
          )
        );
      };
      const onAbort = () => {
        if (done) return;
        done = true;
        cleanup();
        reject(new PeerLinkError(PeerLinkErrorCode.TRANSFER_CANCELLED, 'Buffer drain aborted.'));
      };

      channel.addEventListener('bufferedamountlow', onLow);
      channel.addEventListener('close', onClose);
      signal?.addEventListener('abort', onAbort, { once: true });

      if (channel.bufferedAmount <= lowThresholdBytes) {
        onLow();
      }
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

  private sendFramed(channel: RTCDataChannel, payload: Uint8Array): void {
    const messageId = this.nextMessageId++;
    const frames = segmentTransportMessage(messageId, payload, this.maxTransportFrameBytes);
    for (const frame of frames) {
      channel.send(frame as unknown as ArrayBufferView<ArrayBuffer>);
    }
  }

  private attachChannel(kind: 'control' | 'data', channel: RTCDataChannel): void {
    channel.binaryType = 'arraybuffer';
    if (kind === 'control') {
      this.controlChannel = channel;
    } else {
      this.dataChannel = channel;
    }

    channel.onopen = () => {
      const current = kind === 'control' ? this.controlChannel : this.dataChannel;
      if (channel !== current || this.state === 'closed') return;
      if (this.areChannelsOpen()) {
        this.updateNegotiatedSctpCeiling();
        this.setState('connected');
      }
    };

    channel.onclose = () => {
      const current = kind === 'control' ? this.controlChannel : this.dataChannel;
      if (channel !== current || this.state === 'closed') return;
      if (this.state === 'connected' || this.state === 'connecting') {
        this.setState('disconnected');
      }
    };

    channel.onerror = (event: Event) => {
      const current = kind === 'control' ? this.controlChannel : this.dataChannel;
      if (channel !== current || this.state === 'closed') return;
      const rtcErr = (
        event as Event & {
          error?: { errorDetail?: string; message?: string; sctpCauseCode?: number };
        }
      ).error;
      const detail = rtcErr?.errorDetail ?? rtcErr?.message ?? '';
      const suffix = detail
        ? ` (${detail}${rtcErr?.sctpCauseCode !== undefined ? `, sctp=${rtcErr.sctpCauseCode}` : ''})`
        : '';
      this.emitError({
        code: PeerLinkErrorCode.CONNECTION_FAILED,
        message: `WebRTC ${kind} data channel error${suffix}`,
        recoverable: true
      });
    };

    channel.onmessage = (event) => {
      const bytes =
        event.data instanceof ArrayBuffer
          ? new Uint8Array(event.data)
          : ArrayBuffer.isView(event.data)
            ? new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength)
            : null;
      if (!bytes) return;

      try {
        const reassembler = kind === 'control' ? this.controlReassembler : this.dataReassembler;
        const complete = reassembler.pushFrame(bytes);
        if (!complete) return;
        const target = kind === 'control' ? this.controlListeners : this.dataListeners;
        for (const cb of target) {
          cb(complete);
        }
      } catch (err) {
        this.emitError({
          code: PeerLinkErrorCode.INVALID_CHUNK,
          message: err instanceof Error ? err.message : 'Failed to reassemble transport frame',
          recoverable: true,
          cause: err
        });
      }
    };
  }

  private bindPeerConnectionEvents(pc: RTCPeerConnection): void {
    pc.onnegotiationneeded = async () => {
      try {
        this.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription) {
          this.config.signaling?.sendOffer(pc.localDescription);
        }
      } catch (err) {
        this.emitError({
          code: PeerLinkErrorCode.CONNECTION_FAILED,
          message: 'Negotiation failed',
          recoverable: true,
          cause: err
        });
      } finally {
        this.makingOffer = false;
      }
    };

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        this.config.signaling?.sendIceCandidate(candidate.toJSON());
      }
    };

    pc.onconnectionstatechange = () => {
      switch (pc.connectionState) {
        case 'connected':
          if (this.areChannelsOpen()) {
            this.updateNegotiatedSctpCeiling();
            this.setState('connected');
          }
          break;
        case 'disconnected':
          this.setState('reconnecting');
          break;
        case 'failed':
          this.setState('failed');
          this.emitError({
            code: PeerLinkErrorCode.CONNECTION_FAILED,
            message: 'WebRTC peer connection failed.',
            recoverable: true
          });
          break;
        case 'closed':
          this.setState('closed');
          break;
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'disconnected' && this.state === 'connected') {
        this.setState('reconnecting');
      }
    };
  }

  private bindSignalingEvents(pc: RTCPeerConnection): void {
    const signaling = this.config.signaling;
    if (!signaling) return;

    const extractFingerprint = (sdp?: string): string | null => {
      if (!sdp) return null;
      const match = sdp.match(/^a=fingerprint:(.+)$/m);
      return match?.[1]?.trim() ?? null;
    };

    const handleDescription = async (description: RTCSessionDescriptionInit) => {
      try {
        if (description.type === 'offer' && pc.remoteDescription?.sdp) {
          const prevFp = extractFingerprint(pc.remoteDescription.sdp);
          const nextFp = extractFingerprint(description.sdp);
          if (prevFp && nextFp && prevFp !== nextFp && this.config.role !== 'creator') {
            // Peer created a fresh RTCPeerConnection (e.g., page reload); rebuild cleanly
            const queuedBeforeReset = [...this.pendingRemoteIceCandidates];
            await this.initialize(this.config);
            this.pendingRemoteIceCandidates.push(...queuedBeforeReset);
            this.setState('connecting');
            const freshPc = this.pc;
            if (freshPc) {
              await freshPc.setRemoteDescription(description);
              if (this.pendingRemoteIceCandidates.length > 0) {
                const queued = this.pendingRemoteIceCandidates;
                this.pendingRemoteIceCandidates = [];
                for (const candidate of queued) {
                  await freshPc.addIceCandidate(candidate).catch(() => undefined);
                }
              }
              await freshPc.setLocalDescription();
              if (freshPc.localDescription) {
                this.config.signaling?.sendAnswer(freshPc.localDescription);
              }
            }
            return;
          }
        }

        const readyForOffer =
          !this.makingOffer &&
          (pc.signalingState === 'stable' || this.isSettingRemoteAnswerPending);
        const offerCollision = description.type === 'offer' && !readyForOffer;

        this.ignoreOffer = !this.polite && offerCollision;
        if (this.ignoreOffer) return;

        this.isSettingRemoteAnswerPending = description.type === 'answer';
        await pc.setRemoteDescription(description);
        this.isSettingRemoteAnswerPending = false;

        if (this.pendingRemoteIceCandidates.length > 0) {
          const queued = this.pendingRemoteIceCandidates;
          this.pendingRemoteIceCandidates = [];
          for (const candidate of queued) {
            await pc.addIceCandidate(candidate).catch(() => undefined);
          }
        }

        if (description.type === 'offer') {
          await pc.setLocalDescription();
          if (pc.localDescription) {
            signaling.sendAnswer(pc.localDescription);
          }
        }
      } catch (err) {
        this.isSettingRemoteAnswerPending = false;
        this.emitError({
          code: PeerLinkErrorCode.CONNECTION_FAILED,
          message: 'Failed to handle remote SDP description',
          recoverable: true,
          cause: err
        });
      }
    };

    this.unsubscribes.push(
      signaling.onOffer((sdp) => {
        void handleDescription(sdp);
      }),
      signaling.onAnswer((sdp) => {
        void handleDescription(sdp);
      }),
      signaling.onIceCandidate(async (candidate) => {
        if (!pc.remoteDescription) {
          this.pendingRemoteIceCandidates.push(candidate);
          return;
        }
        try {
          await pc.addIceCandidate(candidate);
        } catch (err) {
          if (!this.ignoreOffer) {
            this.emitError({
              code: PeerLinkErrorCode.CONNECTION_FAILED,
              message: 'Failed to add ICE candidate',
              recoverable: true,
              cause: err
            });
          }
        }
      })
    );
  }

  private updateNegotiatedSctpCeiling(): void {
    const remoteMax = this.pc?.sctp?.maxMessageSize;
    if (typeof remoteMax === 'number' && Number.isFinite(remoteMax) && remoteMax > 1024) {
      this.maxTransportFrameBytes = Math.min(
        DEFAULT_MAX_TRANSPORT_FRAME_BYTES,
        this.config.maxTransportFrameBytes ?? DEFAULT_MAX_TRANSPORT_FRAME_BYTES,
        Math.floor(remoteMax)
      );
    }
  }

  private areChannelsOpen(): boolean {
    return (
      this.controlChannel?.readyState === 'open' && this.dataChannel?.readyState === 'open'
    );
  }

  private setState(next: TransportState): void {
    if (this.state === next) return;
    this.state = next;
    for (const cb of this.stateListeners) {
      cb(next);
    }
  }

  private emitError(err: TransportError): void {
    for (const cb of this.errorListeners) {
      cb(err);
    }
  }

  private cleanupConnections(): void {
    for (const unsub of this.unsubscribes) {
      unsub();
    }
    this.unsubscribes.length = 0;
    this.pendingRemoteIceCandidates = [];
    this.controlReassembler.clear();
    this.dataReassembler.clear();

    const detachChannel = (ch: RTCDataChannel | null) => {
      if (!ch) return;
      ch.onopen = null;
      ch.onclose = null;
      ch.onerror = null;
      ch.onmessage = null;
      try {
        ch.close();
      } catch {
        // ignore
      }
    };
    detachChannel(this.controlChannel);
    detachChannel(this.dataChannel);

    if (this.pc) {
      this.pc.onnegotiationneeded = null;
      this.pc.onicecandidate = null;
      this.pc.onconnectionstatechange = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.ondatachannel = null;
      try {
        this.pc.close();
      } catch {
        // ignore
      }
    }
    this.controlChannel = null;
    this.dataChannel = null;
    this.pc = null;
  }
}
