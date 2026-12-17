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
import { createOriginValidator } from '../http/cors.js';

interface SocketAuth {
  roomId: string;
  sessionId: string;
  sessionToken: string;
  role: ParticipantRole;
}

interface BufferedSignal {
  fromSessionId: string;
  offer?: ReturnType<typeof RtcOfferPayloadSchema.parse>['sdp'];
  iceCandidates: Array<ReturnType<typeof RtcIceCandidatePayloadSchema.parse>['candidate']>;
  updatedAt: number;
}

export class SignalingGateway {
  private readonly io: SocketIoServer<
    SignalingClientToServerEvents,
    SignalingServerToClientEvents
  >;
  private readonly roomService: RoomService;
  private readonly store: DataStore;
  private readonly signalBuffer = new Map<string, Map<string, BufferedSignal>>();
  private readonly activeSockets = new Map<string, string>();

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
        origin: createOriginValidator(options.clientOrigin),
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

  public async notifyApprovalResult(
    room: RoomSnapshot,
    participantSessionId: string,
    approved: boolean,
    reason?: string
  ): Promise<RoomSnapshot> {
    let latestRoom = room;
    if (approved && this.activeSockets.has(`${room.roomId}:${participantSessionId}`)) {
      await this.store.updateParticipantStatus(
        room.roomId,
        participantSessionId,
        ParticipantConnectionStatus.CONNECTED
      );
      const refreshedRoom = await this.store.findRoomById(room.roomId);
      const participants = await this.store.listParticipantsByRoom(room.roomId);
      if (
        refreshedRoom &&
        participants.length === 2 &&
        participants.every((p) => p.connectionStatus === ParticipantConnectionStatus.CONNECTED)
      ) {
        await this.store.updateRoom(refreshedRoom.id, { status: RoomStatus.ACTIVE });
        refreshedRoom.status = RoomStatus.ACTIVE;
      }
      if (refreshedRoom) {
        latestRoom = this.roomService.toSnapshot(refreshedRoom, participants);
      }
    }

    this.io
      .to(this.sessionChannel(latestRoom.roomId, participantSessionId))
      .emit('room:approval-result', {
        roomId: latestRoom.roomId,
        approved,
        ...(reason !== undefined ? { reason } : {})
      });
    this.broadcastRoomUpdate(latestRoom);
    return latestRoom;
  }

  public notifyRoomExpired(roomId: string): void {
    this.signalBuffer.delete(roomId);
    const channel = this.roomChannel(roomId);
    this.io.to(channel).emit('room:expired', {
      roomId,
      expiredAt: new Date().toISOString()
    });
    this.io.in(channel).disconnectSockets(true);
  }

  public notifyRoomTerminated(roomId: string, bySessionId: string): void {
    this.signalBuffer.delete(roomId);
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
    const socketKey = `${auth.roomId}:${auth.sessionId}`;
    this.activeSockets.set(socketKey, socket.id);
    this.signalBuffer.get(auth.roomId)?.delete(auth.sessionId);

    const setupPromise = (async () => {
      await socket.join(this.roomChannel(auth.roomId));
      await socket.join(this.sessionChannel(auth.roomId, auth.sessionId));

      if (this.activeSockets.get(socketKey) !== socket.id) return;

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
        if (
          room &&
          participants.length === 2 &&
          participants.every((p) => p.connectionStatus === 'connected')
        ) {
          await this.store.updateRoom(room.id, { status: RoomStatus.ACTIVE });
        }
        if (room) {
          const refreshed = (await this.store.findRoomById(room.id))!;
          this.broadcastRoomUpdate(this.roomService.toSnapshot(refreshed, participants));
        }
      }
    })();

    socket.on('room:subscribe', async ({ roomId }, ack) => {
      if (roomId !== auth.roomId) {
        ack?.({ ok: false, error: 'Unauthorized room' });
        return;
      }
      try {
        await setupPromise;
        const currentParticipant = await this.store.findParticipant(roomId, auth.sessionId);
        if (
          currentParticipant &&
          currentParticipant.connectionStatus === ParticipantConnectionStatus.APPROVED
        ) {
          await this.store.updateParticipantStatus(
            roomId,
            auth.sessionId,
            ParticipantConnectionStatus.CONNECTED
          );
          const r = await this.store.findRoomById(roomId);
          const participants = await this.store.listParticipantsByRoom(roomId);
          if (
            r &&
            participants.length === 2 &&
            participants.every((p) => p.connectionStatus === ParticipantConnectionStatus.CONNECTED)
          ) {
            await this.store.updateRoom(r.id, { status: RoomStatus.ACTIVE });
          }
        }
        const { room } = await this.roomService.getRoomForParticipant(roomId, auth.sessionToken);
        ack?.({ ok: true, room });
        this.broadcastRoomUpdate(room);
        this.replayBufferedSignals(socket, roomId, auth.sessionId);
      } catch (err) {
        ack?.({ ok: false, error: err instanceof Error ? err.message : 'Error' });
      }
    });

    socket.on('rtc:offer', async (raw) => {
      await setupPromise.catch(() => undefined);
      const parsed = RtcOfferPayloadSchema.safeParse(raw);
      if (!parsed.success || parsed.data.roomId !== auth.roomId) return;
      if (!(await this.isAuthorizedForRtc(auth))) {
        socket.emit('signaling:error', {
          code: PeerLinkErrorCode.UNAUTHORIZED,
          message: 'Participant is not authorized for WebRTC signaling.'
        });
        return;
      }
      this.recordBufferedOffer(auth.roomId, auth.sessionId, parsed.data.sdp);
      socket.to(this.roomChannel(auth.roomId)).emit('rtc:offer', {
        fromSessionId: auth.sessionId,
        sdp: parsed.data.sdp
      });
    });

    socket.on('rtc:answer', async (raw) => {
      await setupPromise.catch(() => undefined);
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
      await setupPromise.catch(() => undefined);
      const parsed = RtcIceCandidatePayloadSchema.safeParse(raw);
      if (!parsed.success || parsed.data.roomId !== auth.roomId) return;
      if (!(await this.isAuthorizedForRtc(auth))) return;
      this.recordBufferedIce(auth.roomId, auth.sessionId, parsed.data.candidate);
      socket.to(this.roomChannel(auth.roomId)).emit('rtc:ice-candidate', {
        fromSessionId: auth.sessionId,
        candidate: parsed.data.candidate
      });
    });

    socket.on('transfer:sync-state', async (raw) => {
      await setupPromise.catch(() => undefined);
      const parsed = TransferSyncPayloadSchema.safeParse(raw);
      if (!parsed.success || parsed.data.roomId !== auth.roomId) return;
      if (!(await this.isAuthorizedForRtc(auth))) return;
      const d = parsed.data;
      if (d.status === 'cancelled') {
        await this.store.deleteTransfer(d.transferId);
        return;
      }
      const now = new Date();
      const rawExpiryMs = Date.parse(d.recoveryExpiresAt);
      const effectiveExpiry =
        d.status === 'completed'
          ? new Date(Math.min(rawExpiryMs || Infinity, now.getTime() + 60 * 60_000))
          : new Date(rawExpiryMs);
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
          recoveryExpiresAt: effectiveExpiry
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
      if (this.activeSockets.get(socketKey) !== socket.id) {
        return;
      }
      this.activeSockets.delete(socketKey);
      await setupPromise.catch(() => undefined);
      if (this.activeSockets.has(socketKey)) {
        return;
      }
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

    await setupPromise;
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

  private recordBufferedOffer(
    roomId: string,
    fromSessionId: string,
    sdp: ReturnType<typeof RtcOfferPayloadSchema.parse>['sdp']
  ): void {
    let bySender = this.signalBuffer.get(roomId);
    if (!bySender) {
      bySender = new Map();
      this.signalBuffer.set(roomId, bySender);
    }
    bySender.set(fromSessionId, {
      fromSessionId,
      offer: sdp,
      iceCandidates: [],
      updatedAt: Date.now()
    });
  }

  private recordBufferedIce(
    roomId: string,
    fromSessionId: string,
    candidate: ReturnType<typeof RtcIceCandidatePayloadSchema.parse>['candidate']
  ): void {
    let bySender = this.signalBuffer.get(roomId);
    if (!bySender) {
      bySender = new Map();
      this.signalBuffer.set(roomId, bySender);
    }
    let entry = bySender.get(fromSessionId);
    if (!entry) {
      entry = { fromSessionId, iceCandidates: [], updatedAt: Date.now() };
      bySender.set(fromSessionId, entry);
    }
    entry.iceCandidates.push(candidate);
    if (entry.iceCandidates.length > 64) {
      entry.iceCandidates.shift();
    }
    entry.updatedAt = Date.now();
  }

  private replayBufferedSignals(
    socket: Socket<SignalingClientToServerEvents, SignalingServerToClientEvents>,
    roomId: string,
    recipientSessionId: string
  ): void {
    const bySender = this.signalBuffer.get(roomId);
    if (!bySender) return;
    const now = Date.now();
    for (const [senderId, entry] of bySender.entries()) {
      if (senderId === recipientSessionId) continue;
      if (now - entry.updatedAt > 60_000) {
        bySender.delete(senderId);
        continue;
      }
      if (entry.offer) {
        socket.emit('rtc:offer', {
          fromSessionId: entry.fromSessionId,
          sdp: entry.offer
        });
      }
      for (const candidate of entry.iceCandidates) {
        socket.emit('rtc:ice-candidate', {
          fromSessionId: entry.fromSessionId,
          candidate
        });
      }
    }
  }

  private roomChannel(roomId: string): string {
    return `room:${roomId}`;
  }

  private sessionChannel(roomId: string, sessionId: string): string {
    return `room:${roomId}:session:${sessionId}`;
  }
}
