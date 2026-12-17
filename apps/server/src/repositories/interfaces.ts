import type {
  ParticipantConnectionStatus,
  ParticipantRole,
  RoomStatus,
  TransferStatus
} from '@peerlink/protocol';
import type { ChunkRange } from '@peerlink/shared';

export interface RoomRecord {
  id: string;
  roomCode: string;
  creatorSessionId: string;
  status: RoomStatus;
  createdAt: Date;
  expiresAt: Date;
  maxExpiresAt: Date;
  terminatedAt: Date | null;
}

export type InvitationStatus = 'active' | 'used' | 'revoked' | 'expired';

export interface InvitationRecord {
  id: string;
  roomId: string;
  tokenHash: string;
  status: InvitationStatus;
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
}

export interface ParticipantRecord {
  id: string;
  roomId: string;
  sessionId: string;
  sessionTokenHash: string;
  role: ParticipantRole;
  connectionStatus: ParticipantConnectionStatus;
  joinedAt: Date;
  lastSeenAt: Date;
}

export interface TransferRecord {
  id: string;
  roomId: string;
  senderSessionId: string;
  receiverSessionId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  chunkSize: number;
  totalChunks: number;
  status: TransferStatus;
  integrityMetadata: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
  recoveryExpiresAt: Date;
}

export interface TransferRecoveryRecord {
  transferId: string;
  recoveryOwner: 'sender' | 'receiver';
  persistedChunkCount: number;
  receivedChunkRanges: ChunkRange[];
  lastAcknowledgedAt: Date | null;
  recoveryStatus: string;
}

export interface DataStore {
  withTransaction<T>(fn: (tx: DataStore) => Promise<T>): Promise<T>;

  createRoom(room: RoomRecord): Promise<void>;
  findRoomById(id: string): Promise<RoomRecord | null>;
  findActiveRoomByCode(roomCode: string): Promise<RoomRecord | null>;
  updateRoom(
    id: string,
    patch: Partial<Pick<RoomRecord, 'status' | 'expiresAt' | 'terminatedAt'>>
  ): Promise<void>;
  expireStaleRooms(now: Date): Promise<string[]>;
  purgeStaleRooms(cutoff: Date): Promise<number>;

  createInvitation(invite: InvitationRecord): Promise<void>;
  findInvitationByTokenHash(tokenHash: string): Promise<InvitationRecord | null>;
  findActiveInvitationByRoomId(roomId: string): Promise<InvitationRecord | null>;
  updateInvitation(
    id: string,
    patch: Partial<Pick<InvitationRecord, 'status' | 'usedAt' | 'expiresAt'>>
  ): Promise<void>;
  revokeActiveInvitationsForRoom(roomId: string, status: InvitationStatus): Promise<void>;

  createParticipant(participant: ParticipantRecord): Promise<void>;
  listParticipantsByRoom(roomId: string): Promise<ParticipantRecord[]>;
  findParticipant(roomId: string, sessionId: string): Promise<ParticipantRecord | null>;
  findParticipantByTokenHash(
    roomId: string,
    sessionTokenHash: string
  ): Promise<ParticipantRecord | null>;
  updateParticipantStatus(
    roomId: string,
    sessionId: string,
    status: ParticipantConnectionStatus,
    lastSeenAt?: Date
  ): Promise<void>;

  upsertTransfer(transfer: TransferRecord, recovery: TransferRecoveryRecord): Promise<void>;
  findTransferById(id: string): Promise<TransferRecord | null>;
  findTransferRecovery(transferId: string): Promise<TransferRecoveryRecord | null>;
  deleteTransfer(id: string): Promise<void>;
  purgeExpiredTransfers(now: Date): Promise<number>;

  close(): Promise<void>;
}
