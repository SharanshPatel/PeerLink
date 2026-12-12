import { io, type Socket } from 'socket.io-client';
import type {
  IceServerConfig,
  ParticipantRole,
  RoomSnapshot,
  SignalingClientToServerEvents,
  SignalingServerToClientEvents,
  TransferSyncState
} from '@peerlink/protocol';
import { PeerLinkError, PeerLinkErrorCode } from '@peerlink/shared';
import type { TransportSignalingBridge, Unsubscribe } from '@peerlink/transport';

export interface CreateRoomResponse {
  room: RoomSnapshot;
  inviteToken: string;
  sessionId: string;
  sessionToken: string;
}

export interface ResolveCodeResponse {
  roomId: string;
  roomCode: string;
  status: RoomSnapshot['status'];
  expiresAt: string;
}

export interface JoinRequestResponse {
  room: RoomSnapshot;
  sessionId: string;
  sessionToken: string;
}

export class PeerLinkApiClient {
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  public async createRoom(): Promise<CreateRoomResponse> {
    return this.request<CreateRoomResponse>('POST', '/api/rooms');
  }

  public async resolveRoomCode(roomCode: string): Promise<ResolveCodeResponse> {
    return this.request<ResolveCodeResponse>('POST', '/api/rooms/resolve-code', {
      body: { roomCode }
    });
  }

  public async requestJoin(params: {
    inviteToken?: string | undefined;
    roomCode?: string | undefined;
  }): Promise<JoinRequestResponse> {
    return this.request<JoinRequestResponse>('POST', '/api/rooms/join-request', {
      body: params
    });
  }

  public async getRoom(roomId: string, sessionToken: string): Promise<{ room: RoomSnapshot }> {
    return this.request<{ room: RoomSnapshot }>('GET', `/api/rooms/${roomId}`, {
      sessionToken
    });
  }

  public async approveParticipant(
    roomId: string,
    participantSessionId: string,
    sessionToken: string
  ): Promise<{ room: RoomSnapshot }> {
    return this.request<{ room: RoomSnapshot }>('POST', `/api/rooms/${roomId}/approve`, {
      sessionToken,
      body: { participantSessionId }
    });
  }

  public async rejectParticipant(
    roomId: string,
    participantSessionId: string,
    sessionToken: string
  ): Promise<{ room: RoomSnapshot }> {
    return this.request<{ room: RoomSnapshot }>('POST', `/api/rooms/${roomId}/reject`, {
      sessionToken,
      body: { participantSessionId }
    });
  }

  public async extendRoom(
    roomId: string,
    sessionToken: string
  ): Promise<{ room: RoomSnapshot }> {
    return this.request<{ room: RoomSnapshot }>('POST', `/api/rooms/${roomId}/extend`, {
      sessionToken
    });
  }

  public async terminateRoom(
    roomId: string,
    sessionToken: string
  ): Promise<{ room: RoomSnapshot }> {
    return this.request<{ room: RoomSnapshot }>('POST', `/api/rooms/${roomId}/terminate`, {
      sessionToken
    });
  }

  public async getIceServers(
    roomId: string,
    sessionToken: string
  ): Promise<{ iceServers: IceServerConfig[] }> {
    return this.request<{ iceServers: IceServerConfig[] }>(
      'GET',
      `/api/rooms/${roomId}/ice-servers`,
      { sessionToken }
    );
  }

  private async request<T>(
    method: string,
    path: string,
    options?: { body?: unknown; sessionToken?: string | undefined }
  ): Promise<T> {
    let response: Response;
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (options?.sessionToken) {
        headers['Authorization'] = `Bearer ${options.sessionToken}`;
      }
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: options?.body !== undefined ? JSON.stringify(options.body) : null
      });
    } catch (err) {
      throw new PeerLinkError(
        PeerLinkErrorCode.SIGNALING_UNAVAILABLE,
        'Unable to reach PeerLink signaling server.',
        { recoverable: true, cause: err }
      );
    }

    const data = (await response.json().catch(() => ({}))) as {
      code?: PeerLinkErrorCode;
      message?: string;
    };

    if (!response.ok) {
      throw new PeerLinkError(
        data.code ?? PeerLinkErrorCode.VALIDATION_ERROR,
        data.message ?? `Request failed (${response.status})`
      );
    }
    return data as T;
  }
}

export class SocketIoSignalingClient implements TransportSignalingBridge {
  private socket: Socket<SignalingServerToClientEvents, SignalingClientToServerEvents> | null =
    null;
  private roomId: string | null = null;

  private readonly offerListeners = new Set<(sdp: RTCSessionDescriptionInit) => void>();
  private readonly answerListeners = new Set<(sdp: RTCSessionDescriptionInit) => void>();
  private readonly iceListeners = new Set<(candidate: RTCIceCandidateInit) => void>();
  private bufferedOffers: RTCSessionDescriptionInit[] = [];
  private bufferedAnswers: RTCSessionDescriptionInit[] = [];
  private bufferedIce: RTCIceCandidateInit[] = [];

  public connect(params: {
    signalingUrl: string;
    roomId: string;
    sessionId: string;
    sessionToken: string;
    role: ParticipantRole;
    onRoomUpdate: (room: RoomSnapshot) => void;
    onJoinRequest: (payload: {
      roomId: string;
      participantSessionId: string;
      requestedAt: string;
    }) => void;
    onApprovalResult: (payload: { roomId: string; approved: boolean; reason?: string }) => void;
    onRoomExpired: (payload: { roomId: string; expiredAt: string }) => void;
    onRoomTerminated: (payload: {
      roomId: string;
      terminatedAt: string;
      bySessionId: string;
    }) => void;
    onError: (err: { code: string; message: string }) => void;
    onSocketStatusChange: (connected: boolean) => void;
  }): void {
    this.disconnect();
    this.roomId = params.roomId;

    const socket: Socket<SignalingServerToClientEvents, SignalingClientToServerEvents> = io(
      params.signalingUrl,
      {
        transports: ['websocket', 'polling'],
        auth: {
          roomId: params.roomId,
          sessionId: params.sessionId,
          sessionToken: params.sessionToken,
          role: params.role
        }
      }
    );

    socket.on('connect', () => {
      params.onSocketStatusChange(true);
      socket.emit('room:subscribe', { roomId: params.roomId }, (ack) => {
        if (ack?.ok && ack.room) {
          params.onRoomUpdate(ack.room);
        }
      });
    });

    socket.on('disconnect', () => {
      params.onSocketStatusChange(false);
    });

    socket.on('connect_error', (err) => {
      params.onSocketStatusChange(false);
      params.onError({
        code: PeerLinkErrorCode.SIGNALING_UNAVAILABLE,
        message: err.message || 'Signaling connection error'
      });
    });

    socket.on('room:state-update', params.onRoomUpdate);
    socket.on('room:join-request', params.onJoinRequest);
    socket.on('room:approval-result', params.onApprovalResult);
    socket.on('room:expired', params.onRoomExpired);
    socket.on('room:terminated', params.onRoomTerminated);
    socket.on('signaling:error', params.onError);

    socket.on('rtc:offer', ({ sdp }) => {
      const normalized: RTCSessionDescriptionInit = { type: sdp.type };
      if (sdp.sdp !== undefined) normalized.sdp = sdp.sdp;
      if (this.offerListeners.size === 0) {
        this.bufferedOffers.push(normalized);
        return;
      }
      for (const cb of this.offerListeners) cb(normalized);
    });
    socket.on('rtc:answer', ({ sdp }) => {
      const normalized: RTCSessionDescriptionInit = { type: sdp.type };
      if (sdp.sdp !== undefined) normalized.sdp = sdp.sdp;
      if (this.answerListeners.size === 0) {
        this.bufferedAnswers.push(normalized);
        return;
      }
      for (const cb of this.answerListeners) cb(normalized);
    });
    socket.on('rtc:ice-candidate', ({ candidate }) => {
      const normalized: RTCIceCandidateInit = { candidate: candidate.candidate };
      if (candidate.sdpMid !== undefined) normalized.sdpMid = candidate.sdpMid;
      if (candidate.sdpMLineIndex !== undefined) normalized.sdpMLineIndex = candidate.sdpMLineIndex;
      if (candidate.usernameFragment !== undefined) {
        normalized.usernameFragment = candidate.usernameFragment;
      }
      if (this.iceListeners.size === 0) {
        this.bufferedIce.push(normalized);
        return;
      }
      for (const cb of this.iceListeners) cb(normalized);
    });

    this.socket = socket;
  }

  public sendOffer(sdp: RTCSessionDescriptionInit): void {
    if (!this.socket || !this.roomId) return;
    this.socket.emit('rtc:offer', { roomId: this.roomId, sdp });
  }

  public sendAnswer(sdp: RTCSessionDescriptionInit): void {
    if (!this.socket || !this.roomId) return;
    this.socket.emit('rtc:answer', { roomId: this.roomId, sdp });
  }

  public sendIceCandidate(candidate: RTCIceCandidateInit): void {
    if (!this.socket || !this.roomId) return;
    this.socket.emit('rtc:ice-candidate', {
      roomId: this.roomId,
      candidate: {
        candidate: candidate.candidate ?? '',
        ...(candidate.sdpMid !== undefined ? { sdpMid: candidate.sdpMid } : {}),
        ...(candidate.sdpMLineIndex !== undefined
          ? { sdpMLineIndex: candidate.sdpMLineIndex }
          : {}),
        ...(candidate.usernameFragment !== undefined
          ? { usernameFragment: candidate.usernameFragment }
          : {})
      }
    });
  }

  public syncTransferState(state: TransferSyncState): void {
    if (!this.socket?.connected) return;
    this.socket.emit('transfer:sync-state', state);
  }

  public onOffer(cb: (sdp: RTCSessionDescriptionInit) => void): Unsubscribe {
    this.offerListeners.add(cb);
    if (this.bufferedOffers.length > 0) {
      const pending = this.bufferedOffers;
      this.bufferedOffers = [];
      for (const sdp of pending) cb(sdp);
    }
    return () => this.offerListeners.delete(cb);
  }

  public onAnswer(cb: (sdp: RTCSessionDescriptionInit) => void): Unsubscribe {
    this.answerListeners.add(cb);
    if (this.bufferedAnswers.length > 0) {
      const pending = this.bufferedAnswers;
      this.bufferedAnswers = [];
      for (const sdp of pending) cb(sdp);
    }
    return () => this.answerListeners.delete(cb);
  }

  public onIceCandidate(cb: (candidate: RTCIceCandidateInit) => void): Unsubscribe {
    this.iceListeners.add(cb);
    if (this.bufferedIce.length > 0) {
      const pending = this.bufferedIce;
      this.bufferedIce = [];
      for (const c of pending) cb(c);
    }
    return () => this.iceListeners.delete(cb);
  }

  public disconnect(): void {
    this.bufferedOffers = [];
    this.bufferedAnswers = [];
    this.bufferedIce = [];
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.roomId = null;
  }
}
