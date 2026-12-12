import type { Server as HttpServer } from 'node:http';
import { Server as SocketIoServer, type Socket } from 'socket.io';
import {
  ParticipantConnectionStatus,
  ParticipantRole,
  RoomStatus,
  RtcIceCandidatePayloadSchema,
  RtcOfferPayloadSchema,
  TransferSyncPayloadSchema,
  type RoomSnapshot,
  type SignalingClientToServerEvents,
  type SignalingServerToClientEvents,
  type TransferStatus
} from '@peerlink/protocol';
import { PeerLinkErrorCode } from '@peerlink/shared';
import type { DataStore } from '../repositories/interfaces.js';
import type { RoomService } from '../services/room-service.js';

interface SocketAuth {
  roomId: string;
  sessionId: string;
  sessionToken: string;
  role: ParticipantRole;
}

export class SignalingGateway {
  private readonly io: SocketIoServer<
    SignalingClientToServerEvents,
    SignalingServerToClientEvents
  >;
  private readonly roomService: RoomService;
  private readonly store: DataStore;

  constructor(
    httpServer: HttpServer,
    options: {
      clientOrigin: string;
      roomService: RoomService;
      store: DataStore;
    }
  ) {
    this.roomService = options.roomService;
    this.store = options.store;
    this.io = new SocketIoServer(httpServer, {
      cors: {
        origin: options.clientOrigin,
        methods: ['GET', 'POST']
      }
    });

    this.io.use(async (socket, next) => {
      try {
        const auth = socket.handshake.auth as Partial<SocketAuth>;
        if (!auth.roomId || !auth.sessionId || !auth.sessionToken) {
          next(new Error('Missing room authentication credentials.'));
          return;
        }
        const participant = await this.roomService.authenticateParticipant(
          auth.roomId,
          auth.sessionToken
        );
        if (participant.sessionId !== auth.sessionId) {
          next(new Error('Session mismatch.'));
          return;
        }
        await this.roomService.requireActiveRoom(auth.roomId);
        socket.data.auth = {
          roomId: auth.roomId,
          sessionId: auth.sessionId,
          sessionToken: auth.sessionToken,
          role: participant.role
        } satisfies SocketAuth;
        next();
      } catch (err) {
        next(err instanceof Error ? err : new Error('Unauthorized'));
      }
    });

    this.io.on('connection', (socket) => {
      void this.handleConnection(socket);
    });
  }

  public broadcastRoomUpdate(room: RoomSnapshot): void {
    this.io.to(this.roomChannel(room.roomId)).emit('room:state-update', room);
  }

  public notifyJoinRequest(room: RoomSnapshot, participantSessionId: string): void {
    this.broadcastRoomUpdate(room);
    this.io.to(this.roomChannel(room.roomId)).emit('room:join-request', {
      roomId: room.roomId,
      participantSessionId,
      requestedAt: new Date().toISOString()
    });
  }

  public notifyApprovalResult(
    room: RoomSnapshot,
    participantSessionId: string,
    approved: boolean,
    reason?: string
  ): void {
    this.io
      .to(this.sessionChannel(room.roomId, participantSessionId))
      .emit('room:approval-result', {
        roomId: room.roomId,
        approved,
        ...(reason !== undefined ? { reason } : {})
      });
    this.broadcastRoomUpdate(room);
  }

  public notifyRoomExpired(roomId: string): void {
    const channel = this.roomChannel(roomId);
    this.io.to(channel).emit('room:expired', {
      roomId,
      expiredAt: new Date().toISOString()
    });
    this.io.in(channel).disconnectSockets(true);
  }

  public notifyRoomTerminated(roomId: string, bySessionId: string): void {
    const channel = this.roomChannel(roomId);
    this.io.to(channel).emit('room:terminated', {
      roomId,
      terminatedAt: new Date().toISOString(),
      bySessionId
    });
    this.io.in(channel).disconnectSockets(true);
  }

  public async close(): Promise<void> {
    await this.io.close();
  }

  private async handleConnection(
    socket: Socket<SignalingClientToServerEvents, SignalingServerToClientEvents>
  ): Promise<void> {
    const auth = socket.data.auth as SocketAuth;
    await socket.join(this.roomChannel(auth.roomId));
    await socket.join(this.sessionChannel(auth.roomId, auth.sessionId));

    const existing = await this.store.findParticipant(auth.roomId, auth.sessionId);
    if (
      existing &&
      existing.connectionStatus !== ParticipantConnectionStatus.PENDING_APPROVAL &&
      existing.connectionStatus !== ParticipantConnectionStatus.REJECTED
    ) {
      await this.store.updateParticipantStatus(
        auth.roomId,
        auth.sessionId,
        ParticipantConnectionStatus.CONNECTED
      );
      const room = await this.store.findRoomById(auth.roomId);
      const participants = await this.store.listParticipantsByRoom(auth.roomId);
      if (room && participants.length === 2 && participants.every((p) => p.connectionStatus === 'connected')) {
        await this.store.updateRoom(room.id, { status: RoomStatus.ACTIVE });
      }
      if (room) {
        const refreshed = (await this.store.findRoomById(room.id))!;
        this.broadcastRoomUpdate(this.roomService.toSnapshot(refreshed, participants));
      }
    }

    socket.on('room:subscribe', async ({ roomId }, ack) => {
      if (roomId !== auth.roomId) {
        ack?.({ ok: false, error: 'Unauthorized room' });
        return;
      }
      try {
        const { room } = await this.roomService.getRoomForParticipant(roomId, auth.sessionToken);
        ack?.({ ok: true, room });
      } catch (err) {
        ack?.({ ok: false, error: err instanceof Error ? err.message : 'Error' });
      }
    });

    socket.on('rtc:offer', async (raw) => {
      const parsed = RtcOfferPayloadSchema.safeParse(raw);
      if (!parsed.success || parsed.data.roomId !== auth.roomId) return;
      if (!(await this.isAuthorizedForRtc(auth))) {
        socket.emit('signaling:error', {
          code: PeerLinkErrorCode.UNAUTHORIZED,
          message: 'Participant is not authorized for WebRTC signaling.'
        });
        return;
      }
      socket.to(this.roomChannel(auth.roomId)).emit('rtc:offer', {
        fromSessionId: auth.sessionId,
        sdp: parsed.data.sdp
      });
    });

    socket.on('rtc:answer', async (raw) => {
      const parsed = RtcOfferPayloadSchema.safeParse(raw);
      if (!parsed.success || parsed.data.roomId !== auth.roomId) return;
      if (!(await this.isAuthorizedForRtc(auth))) {
        socket.emit('signaling:error', {
          code: PeerLinkErrorCode.UNAUTHORIZED,
          message: 'Participant is not authorized for WebRTC signaling.'
        });
        return;
      }
      socket.to(this.roomChannel(auth.roomId)).emit('rtc:answer', {
        fromSessionId: auth.sessionId,
        sdp: parsed.data.sdp
      });
    });

    socket.on('rtc:ice-candidate', async (raw) => {
      const parsed = RtcIceCandidatePayloadSchema.safeParse(raw);
      if (!parsed.success || parsed.data.roomId !== auth.roomId) return;
      if (!(await this.isAuthorizedForRtc(auth))) return;
      socket.to(this.roomChannel(auth.roomId)).emit('rtc:ice-candidate', {
        fromSessionId: auth.sessionId,
        candidate: parsed.data.candidate
      });
    });

    socket.on('transfer:sync-state', async (raw) => {
      const parsed = TransferSyncPayloadSchema.safeParse(raw);
      if (!parsed.success || parsed.data.roomId !== auth.roomId) return;
      if (!(await this.isAuthorizedForRtc(auth))) return;
      const d = parsed.data;
      const now = new Date();
      await this.store.upsertTransfer(
        {
          id: d.transferId,
          roomId: d.roomId,
          senderSessionId: d.senderSessionId,
          receiverSessionId: d.receiverSessionId,
          fileName: d.fileName,
          fileSize: d.fileSize,
          mimeType: d.mimeType,
          chunkSize: d.chunkSize,
          totalChunks: d.totalChunks,
          status: d.status as TransferStatus,
          integrityMetadata: d.integrityMetadata ?? null,
          createdAt: now,
          updatedAt: now,
          recoveryExpiresAt: new Date(d.recoveryExpiresAt)
        },
        {
          transferId: d.transferId,
          recoveryOwner: d.receiverSessionId === auth.sessionId ? 'receiver' : 'sender',
          persistedChunkCount: d.persistedChunkCount,
          receivedChunkRanges: d.receivedChunkRanges,
          lastAcknowledgedAt: d.persistedChunkCount > 0 ? now : null,
          recoveryStatus: d.status
        }
      );
    });

    socket.on('disconnect', async () => {
      const p = await this.store.findParticipant(auth.roomId, auth.sessionId);
      if (!p || p.connectionStatus === ParticipantConnectionStatus.PENDING_APPROVAL) return;
      await this.store.updateParticipantStatus(
        auth.roomId,
        auth.sessionId,
        ParticipantConnectionStatus.DISCONNECTED
      );
      const room = await this.store.findRoomById(auth.roomId);
      if (room && room.status === RoomStatus.ACTIVE) {
        await this.store.updateRoom(room.id, { status: RoomStatus.DISCONNECTED });
      }
      const updatedRoom = await this.store.findRoomById(auth.roomId);
      if (updatedRoom) {
        const participants = await this.store.listParticipantsByRoom(auth.roomId);
        this.broadcastRoomUpdate(this.roomService.toSnapshot(updatedRoom, participants));
      }
    });
  }

  private async isAuthorizedForRtc(auth: SocketAuth): Promise<boolean> {
    try {
      await this.roomService.requireActiveRoom(auth.roomId);
      const p = await this.store.findParticipant(auth.roomId, auth.sessionId);
      if (!p) return false;
      return (
        p.connectionStatus !== ParticipantConnectionStatus.PENDING_APPROVAL &&
        p.connectionStatus !== ParticipantConnectionStatus.REJECTED &&
        p.connectionStatus !== ParticipantConnectionStatus.LEFT
      );
    } catch {
      return false;
    }
  }

  private roomChannel(roomId: string): string {
    return `room:${roomId}`;
  }

  private sessionChannel(roomId: string, sessionId: string): string {
    return `room:${roomId}:session:${sessionId}`;
  }
}
