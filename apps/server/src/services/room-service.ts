import {
  ParticipantConnectionStatus,
  ParticipantRole,
  RoomStatus,
  type RoomSnapshot
} from '@peerlink/protocol';
import {
  PeerLinkError,
  PeerLinkErrorCode,
  generateRoomCode,
  generateUuid,
  normalizeRoomCode,
  randomTokenBase64Url,
  sha256Hex
} from '@peerlink/shared';
import type { ServerConfig } from '../config.js';
import type { DataStore, ParticipantRecord, RoomRecord } from '../repositories/interfaces.js';

export class RoomService {
  private readonly store: DataStore;
  private readonly config: ServerConfig;

  constructor(store: DataStore, config: ServerConfig) {
    this.store = store;
    this.config = config;
  }

  public async createRoom(): Promise<{
    room: RoomSnapshot;
    inviteToken: string;
    sessionId: string;
    sessionToken: string;
  }> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.config.ROOM_TTL_MINUTES * 60_000);
    const maxExpiresAt = new Date(
      now.getTime() + this.config.MAX_ROOM_LIFETIME_MINUTES * 60_000
    );

    const roomId = generateUuid();
    const creatorSessionId = generateUuid();
    const inviteToken = randomTokenBase64Url(32);
    const sessionToken = randomTokenBase64Url(32);

    let roomCode = generateRoomCode();
    for (let i = 0; i < 5; i++) {
      const existing = await this.store.findActiveRoomByCode(roomCode);
      if (!existing) break;
      roomCode = generateRoomCode();
    }

    const room: RoomRecord = {
      id: roomId,
      roomCode,
      creatorSessionId,
      status: RoomStatus.WAITING_FOR_PARTICIPANT,
      createdAt: now,
      expiresAt,
      maxExpiresAt,
      terminatedAt: null
    };

    const creator: ParticipantRecord = {
      id: generateUuid(),
      roomId,
      sessionId: creatorSessionId,
      sessionTokenHash: sha256Hex(sessionToken),
      role: ParticipantRole.CREATOR,
      connectionStatus: ParticipantConnectionStatus.APPROVED,
      joinedAt: now,
      lastSeenAt: now
    };

    await this.store.withTransaction(async (tx) => {
      await tx.createRoom(room);
      await tx.createInvitation({
        id: generateUuid(),
        roomId,
        tokenHash: sha256Hex(inviteToken),
        status: 'active',
        createdAt: now,
        expiresAt,
        usedAt: null
      });
      await tx.createParticipant(creator);
    });

    return {
      room: this.toSnapshot(room, [creator]),
      inviteToken,
      sessionId: creatorSessionId,
      sessionToken
    };
  }

  public async resolveRoomCode(rawCode: string): Promise<{
    roomId: string;
    roomCode: string;
    status: RoomStatus;
    expiresAt: string;
  }> {
    const code = normalizeRoomCode(rawCode);
    const room = await this.store.findActiveRoomByCode(code);
    if (!room) {
      throw new PeerLinkError(PeerLinkErrorCode.ROOM_NOT_FOUND, 'Room code not found.');
    }
    if (room.expiresAt.getTime() <= Date.now()) {
      await this.markRoomExpired(room.id);
      throw new PeerLinkError(PeerLinkErrorCode.ROOM_EXPIRED, 'This room has expired.');
    }
    return {
      roomId: room.id,
      roomCode: room.roomCode,
      status: room.status,
      expiresAt: room.expiresAt.toISOString()
    };
  }

  public async requestJoin(params: {
    inviteToken?: string | undefined;
    roomCode?: string | undefined;
  }): Promise<{
    room: RoomSnapshot;
    sessionId: string;
    sessionToken: string;
  }> {
    return this.store.withTransaction(async (tx) => {
      let room: RoomRecord | null = null;
      let inviteId: string | null = null;
      let inviteStatus: 'active' | 'used' | 'revoked' | 'expired' | null = null;

      if (params.inviteToken) {
        const inv = await tx.findInvitationByTokenHash(sha256Hex(params.inviteToken));
        if (!inv) {
          throw new PeerLinkError(
            PeerLinkErrorCode.INVITATION_INVALID,
            'Invitation token is invalid.'
          );
        }
        if (inv.status === 'expired' || inv.expiresAt.getTime() <= Date.now()) {
          throw new PeerLinkError(
            PeerLinkErrorCode.INVITATION_EXPIRED,
            'This invitation has expired. Please request a new one.'
          );
        }
        inviteId = inv.id;
        inviteStatus = inv.status;
        room = await tx.findRoomById(inv.roomId);
      } else if (params.roomCode) {
        const normalized = normalizeRoomCode(params.roomCode);
        room = await tx.findActiveRoomByCode(normalized);
        if (room) {
          const inv = await tx.findActiveInvitationByRoomId(room.id);
          if (inv) {
            if (inv.expiresAt.getTime() <= Date.now()) {
              throw new PeerLinkError(
                PeerLinkErrorCode.INVITATION_EXPIRED,
                'Room invitation has expired.'
              );
            }
            inviteId = inv.id;
            inviteStatus = inv.status;
          }
        }
      } else {
        throw new PeerLinkError(
          PeerLinkErrorCode.VALIDATION_ERROR,
          'Either inviteToken or roomCode is required.'
        );
      }

      if (!room) {
        throw new PeerLinkError(PeerLinkErrorCode.ROOM_NOT_FOUND, 'Sharing room not found.');
      }
      if (room.status === RoomStatus.TERMINATED) {
        throw new PeerLinkError(PeerLinkErrorCode.ROOM_TERMINATED, 'Room was terminated.');
      }
      if (room.status === RoomStatus.EXPIRED || room.expiresAt.getTime() <= Date.now()) {
        await tx.updateRoom(room.id, { status: RoomStatus.EXPIRED });
        throw new PeerLinkError(PeerLinkErrorCode.ROOM_EXPIRED, 'Room has expired.');
      }

      const participants = await tx.listParticipantsByRoom(room.id);
      const activeOthers = participants.filter(
        (p) =>
          p.role !== ParticipantRole.CREATOR &&
          p.connectionStatus !== ParticipantConnectionStatus.REJECTED &&
          p.connectionStatus !== ParticipantConnectionStatus.LEFT
      );
      if (activeOthers.length >= 1) {
        throw new PeerLinkError(
          PeerLinkErrorCode.ROOM_FULL,
          'This room already has two participants.'
        );
      }

      if (inviteStatus !== 'active') {
        throw new PeerLinkError(
          PeerLinkErrorCode.INVITATION_INVALID,
          'This invitation has already been used or revoked.'
        );
      }

      // Single-use invitation consumed when join request is admitted into approval queue
      if (inviteId) {
        await tx.updateInvitation(inviteId, { status: 'used', usedAt: new Date() });
      }

      const sessionId = generateUuid();
      const sessionToken = randomTokenBase64Url(32);
      const now = new Date();
      const participant: ParticipantRecord = {
        id: generateUuid(),
        roomId: room.id,
        sessionId,
        sessionTokenHash: sha256Hex(sessionToken),
        role: ParticipantRole.PARTICIPANT,
        connectionStatus: ParticipantConnectionStatus.PENDING_APPROVAL,
        joinedAt: now,
        lastSeenAt: now
      };

      await tx.createParticipant(participant);
      await tx.updateRoom(room.id, { status: RoomStatus.AWAITING_APPROVAL });

      const updatedRoom = (await tx.findRoomById(room.id))!;
      const updatedParticipants = await tx.listParticipantsByRoom(room.id);
      return {
        room: this.toSnapshot(updatedRoom, updatedParticipants),
        sessionId,
        sessionToken
      };
    });
  }

  public async approveParticipant(
    roomId: string,
    creatorSessionToken: string,
    participantSessionId: string
  ): Promise<RoomSnapshot> {
    return this.store.withTransaction(async (tx) => {
      const creator = await this.authenticateParticipant(roomId, creatorSessionToken, tx);
      if (creator.role !== ParticipantRole.CREATOR) {
        throw new PeerLinkError(
          PeerLinkErrorCode.UNAUTHORIZED,
          'Only the room creator can approve participants.'
        );
      }

      const room = await this.requireActiveRoom(roomId, tx);
      const target = await tx.findParticipant(roomId, participantSessionId);
      if (!target || target.role !== ParticipantRole.PARTICIPANT) {
        throw new PeerLinkError(
          PeerLinkErrorCode.UNAUTHORIZED,
          'Requested participant not found.'
        );
      }

      await tx.updateParticipantStatus(
        room.id,
        participantSessionId,
        ParticipantConnectionStatus.APPROVED
      );
      await tx.updateRoom(room.id, { status: RoomStatus.CONNECTING });

      const updatedRoom = (await tx.findRoomById(room.id))!;
      const participants = await tx.listParticipantsByRoom(room.id);
      return this.toSnapshot(updatedRoom, participants);
    });
  }

  public async rejectParticipant(
    roomId: string,
    creatorSessionToken: string,
    participantSessionId: string
  ): Promise<RoomSnapshot> {
    return this.store.withTransaction(async (tx) => {
      const creator = await this.authenticateParticipant(roomId, creatorSessionToken, tx);
      if (creator.role !== ParticipantRole.CREATOR) {
        throw new PeerLinkError(
          PeerLinkErrorCode.UNAUTHORIZED,
          'Only the room creator can reject participants.'
        );
      }
      const room = await this.requireActiveRoom(roomId, tx);
      await tx.updateParticipantStatus(
        room.id,
        participantSessionId,
        ParticipantConnectionStatus.REJECTED
      );
      await tx.updateRoom(room.id, { status: RoomStatus.WAITING_FOR_PARTICIPANT });

      const updatedRoom = (await tx.findRoomById(room.id))!;
      const participants = await tx.listParticipantsByRoom(room.id);
      return this.toSnapshot(updatedRoom, participants);
    });
  }

  public async extendRoom(roomId: string, creatorSessionToken: string): Promise<RoomSnapshot> {
    return this.store.withTransaction(async (tx) => {
      const creator = await this.authenticateParticipant(roomId, creatorSessionToken, tx);
      if (creator.role !== ParticipantRole.CREATOR) {
        throw new PeerLinkError(
          PeerLinkErrorCode.UNAUTHORIZED,
          'Only the room creator can extend the room.'
        );
      }
      const room = await this.requireActiveRoom(roomId, tx);
      if (room.expiresAt.getTime() >= room.maxExpiresAt.getTime()) {
        throw new PeerLinkError(
          PeerLinkErrorCode.ROOM_EXTENSION_LIMIT,
          'Maximum room lifetime reached.'
        );
      }

      const nextExpires = new Date(
        Math.min(
          room.maxExpiresAt.getTime(),
          room.expiresAt.getTime() + this.config.ROOM_TTL_MINUTES * 60_000
        )
      );
      await tx.updateRoom(room.id, { expiresAt: nextExpires });
      const activeInv = await tx.findActiveInvitationByRoomId(room.id);
      if (activeInv) {
        await tx.updateInvitation(activeInv.id, { expiresAt: nextExpires });
      }

      const updated = (await tx.findRoomById(room.id))!;
      const participants = await tx.listParticipantsByRoom(room.id);
      return this.toSnapshot(updated, participants);
    });
  }

  public async terminateRoom(
    roomId: string,
    sessionToken: string
  ): Promise<{ room: RoomSnapshot; bySessionId: string }> {
    return this.store.withTransaction(async (tx) => {
      const actor = await this.authenticateParticipant(roomId, sessionToken, tx);
      const room = await tx.findRoomById(roomId);
      if (!room) {
        throw new PeerLinkError(PeerLinkErrorCode.ROOM_NOT_FOUND, 'Room not found.');
      }
      const now = new Date();
      await tx.updateRoom(room.id, { status: RoomStatus.TERMINATED, terminatedAt: now });
      await tx.revokeActiveInvitationsForRoom(room.id, 'revoked');

      const updated = (await tx.findRoomById(room.id))!;
      const participants = await tx.listParticipantsByRoom(room.id);
      return {
        room: this.toSnapshot(updated, participants),
        bySessionId: actor.sessionId
      };
    });
  }

  public async getRoomForParticipant(
    roomId: string,
    sessionToken: string
  ): Promise<{ room: RoomSnapshot; participant: ParticipantRecord }> {
    const participant = await this.authenticateParticipant(roomId, sessionToken);
    const room = await this.store.findRoomById(roomId);
    if (!room) {
      throw new PeerLinkError(PeerLinkErrorCode.ROOM_NOT_FOUND, 'Room not found.');
    }
    const participants = await this.store.listParticipantsByRoom(roomId);
    return { room: this.toSnapshot(room, participants), participant };
  }

  public async authenticateParticipant(
    roomId: string,
    sessionToken: string,
    tx: DataStore = this.store
  ): Promise<ParticipantRecord> {
    const participant = await tx.findParticipantByTokenHash(roomId, sha256Hex(sessionToken));
    if (!participant) {
      throw new PeerLinkError(PeerLinkErrorCode.UNAUTHORIZED, 'Invalid room session credentials.');
    }
    return participant;
  }

  public async requireActiveRoom(roomId: string, tx: DataStore = this.store): Promise<RoomRecord> {
    const room = await tx.findRoomById(roomId);
    if (!room) {
      throw new PeerLinkError(PeerLinkErrorCode.ROOM_NOT_FOUND, 'Room not found.');
    }
    if (room.status === RoomStatus.TERMINATED) {
      throw new PeerLinkError(PeerLinkErrorCode.ROOM_TERMINATED, 'Room has been terminated.');
    }
    if (room.status === RoomStatus.EXPIRED || room.expiresAt.getTime() <= Date.now()) {
      await tx.updateRoom(room.id, { status: RoomStatus.EXPIRED });
      await tx.revokeActiveInvitationsForRoom(room.id, 'expired');
      throw new PeerLinkError(PeerLinkErrorCode.ROOM_EXPIRED, 'Room has expired.');
    }
    return room;
  }

  public toSnapshot(room: RoomRecord, participants: ParticipantRecord[]): RoomSnapshot {
    return {
      roomId: room.id,
      roomCode: room.roomCode,
      status: room.status,
      createdAt: room.createdAt.toISOString(),
      expiresAt: room.expiresAt.toISOString(),
      maxExpiresAt: room.maxExpiresAt.toISOString(),
      terminatedAt: room.terminatedAt ? room.terminatedAt.toISOString() : null,
      participants: participants.map((p) => ({
        sessionId: p.sessionId,
        role: p.role,
        connectionStatus: p.connectionStatus,
        joinedAt: p.joinedAt.toISOString()
      }))
    };
  }

  private async markRoomExpired(roomId: string): Promise<void> {
    await this.store.updateRoom(roomId, { status: RoomStatus.EXPIRED });
    await this.store.revokeActiveInvitationsForRoom(roomId, 'expired');
  }
}
