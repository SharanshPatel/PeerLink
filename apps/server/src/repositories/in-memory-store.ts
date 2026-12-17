import type { ParticipantConnectionStatus } from '@peerlink/protocol';
import type {
  DataStore,
  InvitationRecord,
  InvitationStatus,
  ParticipantRecord,
  RoomRecord,
  TransferRecord,
  TransferRecoveryRecord
} from './interfaces.js';

export class InMemoryDataStore implements DataStore {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly invitations = new Map<string, InvitationRecord>();
  private readonly participants = new Map<string, ParticipantRecord>();
  private readonly transfers = new Map<string, TransferRecord>();
  private readonly recoveries = new Map<string, TransferRecoveryRecord>();

  public async withTransaction<T>(fn: (tx: DataStore) => Promise<T>): Promise<T> {
    return fn(this);
  }

  public async createRoom(room: RoomRecord): Promise<void> {
    this.rooms.set(room.id, { ...room });
  }

  public async findRoomById(id: string): Promise<RoomRecord | null> {
    const r = this.rooms.get(id);
    return r ? { ...r } : null;
  }

  public async findActiveRoomByCode(roomCode: string): Promise<RoomRecord | null> {
    for (const r of this.rooms.values()) {
      if (
        r.roomCode === roomCode &&
        r.status !== 'expired' &&
        r.status !== 'terminated'
      ) {
        return { ...r };
      }
    }
    return null;
  }

  public async updateRoom(
    id: string,
    patch: Partial<Pick<RoomRecord, 'status' | 'expiresAt' | 'terminatedAt'>>
  ): Promise<void> {
    const r = this.rooms.get(id);
    if (!r) return;
    if (patch.status !== undefined) r.status = patch.status;
    if (patch.expiresAt !== undefined) r.expiresAt = patch.expiresAt;
    if (patch.terminatedAt !== undefined) r.terminatedAt = patch.terminatedAt;
  }

  public async expireStaleRooms(now: Date): Promise<string[]> {
    const expiredIds: string[] = [];
    for (const r of this.rooms.values()) {
      if (
        r.status !== 'expired' &&
        r.status !== 'terminated' &&
        r.expiresAt.getTime() <= now.getTime()
      ) {
        r.status = 'expired';
        expiredIds.push(r.id);
        await this.revokeActiveInvitationsForRoom(r.id, 'expired');
      }
    }
    return expiredIds;
  }

  public async purgeStaleRooms(cutoff: Date): Promise<number> {
    let removed = 0;
    for (const [id, r] of this.rooms.entries()) {
      if (r.status !== 'expired' && r.status !== 'terminated') continue;
      const endedAt = (r.terminatedAt ?? r.expiresAt).getTime();
      if (endedAt > cutoff.getTime()) continue;
      const hasTransfers = Array.from(this.transfers.values()).some((t) => t.roomId === id);
      if (hasTransfers) continue;

      this.rooms.delete(id);
      for (const [invId, inv] of this.invitations.entries()) {
        if (inv.roomId === id) this.invitations.delete(invId);
      }
      for (const [pKey, p] of this.participants.entries()) {
        if (p.roomId === id) this.participants.delete(pKey);
      }
      removed++;
    }
    return removed;
  }

  public async createInvitation(invite: InvitationRecord): Promise<void> {
    this.invitations.set(invite.id, { ...invite });
  }

  public async findInvitationByTokenHash(tokenHash: string): Promise<InvitationRecord | null> {
    for (const inv of this.invitations.values()) {
      if (inv.tokenHash === tokenHash) return { ...inv };
    }
    return null;
  }

  public async findActiveInvitationByRoomId(roomId: string): Promise<InvitationRecord | null> {
    for (const inv of this.invitations.values()) {
      if (inv.roomId === roomId && inv.status === 'active') return { ...inv };
    }
    return null;
  }

  public async updateInvitation(
    id: string,
    patch: Partial<Pick<InvitationRecord, 'status' | 'usedAt' | 'expiresAt'>>
  ): Promise<void> {
    const inv = this.invitations.get(id);
    if (!inv) return;
    if (patch.status !== undefined) inv.status = patch.status;
    if (patch.usedAt !== undefined) inv.usedAt = patch.usedAt;
    if (patch.expiresAt !== undefined) inv.expiresAt = patch.expiresAt;
  }

  public async revokeActiveInvitationsForRoom(
    roomId: string,
    status: InvitationStatus
  ): Promise<void> {
    for (const inv of this.invitations.values()) {
      if (inv.roomId === roomId && inv.status === 'active') {
        inv.status = status;
      }
    }
  }

  public async createParticipant(participant: ParticipantRecord): Promise<void> {
    this.participants.set(`${participant.roomId}:${participant.sessionId}`, { ...participant });
  }

  public async listParticipantsByRoom(roomId: string): Promise<ParticipantRecord[]> {
    const list: ParticipantRecord[] = [];
    for (const p of this.participants.values()) {
      if (p.roomId === roomId) list.push({ ...p });
    }
    return list.sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime());
  }

  public async findParticipant(
    roomId: string,
    sessionId: string
  ): Promise<ParticipantRecord | null> {
    const p = this.participants.get(`${roomId}:${sessionId}`);
    return p ? { ...p } : null;
  }

  public async findParticipantByTokenHash(
    roomId: string,
    sessionTokenHash: string
  ): Promise<ParticipantRecord | null> {
    for (const p of this.participants.values()) {
      if (p.roomId === roomId && p.sessionTokenHash === sessionTokenHash) {
        return { ...p };
      }
    }
    return null;
  }

  public async updateParticipantStatus(
    roomId: string,
    sessionId: string,
    status: ParticipantConnectionStatus,
    lastSeenAt = new Date()
  ): Promise<void> {
    const p = this.participants.get(`${roomId}:${sessionId}`);
    if (!p) return;
    p.connectionStatus = status;
    p.lastSeenAt = lastSeenAt;
  }

  public async upsertTransfer(
    transfer: TransferRecord,
    recovery: TransferRecoveryRecord
  ): Promise<void> {
    this.transfers.set(transfer.id, { ...transfer });
    this.recoveries.set(recovery.transferId, { ...recovery });
  }

  public async findTransferById(id: string): Promise<TransferRecord | null> {
    const t = this.transfers.get(id);
    return t ? { ...t } : null;
  }

  public async findTransferRecovery(transferId: string): Promise<TransferRecoveryRecord | null> {
    const r = this.recoveries.get(transferId);
    return r ? { ...r } : null;
  }

  public async deleteTransfer(id: string): Promise<void> {
    this.transfers.delete(id);
    this.recoveries.delete(id);
  }

  public async purgeExpiredTransfers(now: Date): Promise<number> {
    const completedCutoffMs = now.getTime() - 60 * 60_000;
    let count = 0;
    for (const [id, t] of this.transfers.entries()) {
      const isCompletedOld =
        (t.status === 'completed' || t.status === 'cancelled') &&
        t.updatedAt.getTime() <= completedCutoffMs;
      if (t.recoveryExpiresAt.getTime() <= now.getTime() || isCompletedOld) {
        this.transfers.delete(id);
        this.recoveries.delete(id);
        count++;
      }
    }
    return count;
  }

  public async close(): Promise<void> {
    // no-op
  }
}
