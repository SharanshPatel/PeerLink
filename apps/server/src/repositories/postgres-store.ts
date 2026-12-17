import type {
  ParticipantConnectionStatus,
  ParticipantRole,
  RoomStatus,
  TransferStatus
} from '@peerlink/protocol';
import type { ChunkRange } from '@peerlink/shared';
import { Pool, type PoolClient } from 'pg';
import type {
  DataStore,
  InvitationRecord,
  InvitationStatus,
  ParticipantRecord,
  RoomRecord,
  TransferRecord,
  TransferRecoveryRecord
} from './interfaces.js';

type Queryable = Pick<Pool | PoolClient, 'query'>;

function mapRoom(row: Record<string, unknown>): RoomRecord {
  return {
    id: row['id'] as string,
    roomCode: row['room_code'] as string,
    creatorSessionId: row['creator_session_id'] as string,
    status: row['status'] as RoomStatus,
    createdAt: new Date(row['created_at'] as string | Date),
    expiresAt: new Date(row['expires_at'] as string | Date),
    maxExpiresAt: new Date(row['max_expires_at'] as string | Date),
    terminatedAt: row['terminated_at'] ? new Date(row['terminated_at'] as string | Date) : null
  };
}

function mapInvitation(row: Record<string, unknown>): InvitationRecord {
  return {
    id: row['id'] as string,
    roomId: row['room_id'] as string,
    tokenHash: row['token_hash'] as string,
    status: row['status'] as InvitationStatus,
    createdAt: new Date(row['created_at'] as string | Date),
    expiresAt: new Date(row['expires_at'] as string | Date),
    usedAt: row['used_at'] ? new Date(row['used_at'] as string | Date) : null
  };
}

function mapParticipant(row: Record<string, unknown>): ParticipantRecord {
  return {
    id: row['id'] as string,
    roomId: row['room_id'] as string,
    sessionId: row['session_id'] as string,
    sessionTokenHash: row['session_token_hash'] as string,
    role: row['role'] as ParticipantRole,
    connectionStatus: row['connection_status'] as ParticipantConnectionStatus,
    joinedAt: new Date(row['joined_at'] as string | Date),
    lastSeenAt: new Date(row['last_seen_at'] as string | Date)
  };
}

export class PostgresDataStore implements DataStore {
  private readonly pool: Pool;
  private readonly db: Queryable;
  private readonly ownsPool: boolean;

  constructor(pool: Pool, client?: PoolClient) {
    this.pool = pool;
    this.db = client ?? pool;
    this.ownsPool = !client;
  }

  public async withTransaction<T>(fn: (tx: DataStore) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const txStore = new PostgresDataStore(this.pool, client);
      const result = await fn(txStore);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  public async createRoom(room: RoomRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO rooms (id, room_code, creator_session_id, status, created_at, expires_at, max_expires_at, terminated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        room.id,
        room.roomCode,
        room.creatorSessionId,
        room.status,
        room.createdAt,
        room.expiresAt,
        room.maxExpiresAt,
        room.terminatedAt
      ]
    );
  }

  public async findRoomById(id: string): Promise<RoomRecord | null> {
    const res = await this.db.query('SELECT * FROM rooms WHERE id = $1', [id]);
    return res.rows[0] ? mapRoom(res.rows[0]) : null;
  }

  public async findActiveRoomByCode(roomCode: string): Promise<RoomRecord | null> {
    const res = await this.db.query(
      `SELECT * FROM rooms WHERE room_code = $1 AND status NOT IN ('expired', 'terminated') LIMIT 1`,
      [roomCode]
    );
    return res.rows[0] ? mapRoom(res.rows[0]) : null;
  }

  public async updateRoom(
    id: string,
    patch: Partial<Pick<RoomRecord, 'status' | 'expiresAt' | 'terminatedAt'>>
  ): Promise<void> {
    const sets: string[] = [];
    const values: unknown[] = [];
    let idx = 1;
    if (patch.status !== undefined) {
      sets.push(`status = $${idx++}`);
      values.push(patch.status);
    }
    if (patch.expiresAt !== undefined) {
      sets.push(`expires_at = $${idx++}`);
      values.push(patch.expiresAt);
    }
    if (patch.terminatedAt !== undefined) {
      sets.push(`terminated_at = $${idx++}`);
      values.push(patch.terminatedAt);
    }
    if (sets.length === 0) return;
    values.push(id);
    await this.db.query(`UPDATE rooms SET ${sets.join(', ')} WHERE id = $${idx}`, values);
  }

  public async expireStaleRooms(now: Date): Promise<string[]> {
    const res = await this.db.query<{ id: string }>(
      `UPDATE rooms
       SET status = 'expired'
       WHERE status NOT IN ('expired', 'terminated') AND expires_at <= $1
       RETURNING id`,
      [now]
    );
    const ids = res.rows.map((r) => r.id);
    if (ids.length > 0) {
      await this.db.query(
        `UPDATE invitations SET status = 'expired' WHERE room_id = ANY($1::uuid[]) AND status = 'active'`,
        [ids]
      );
    }
    return ids;
  }

  public async purgeStaleRooms(cutoff: Date): Promise<number> {
    const res = await this.db.query(
      `DELETE FROM rooms r
       WHERE r.status IN ('expired', 'terminated')
         AND COALESCE(r.terminated_at, r.expires_at) <= $1
         AND NOT EXISTS (SELECT 1 FROM transfers t WHERE t.room_id = r.id)`,
      [cutoff]
    );
    return res.rowCount ?? 0;
  }

  public async createInvitation(invite: InvitationRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO invitations (id, room_id, token_hash, status, created_at, expires_at, used_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        invite.id,
        invite.roomId,
        invite.tokenHash,
        invite.status,
        invite.createdAt,
        invite.expiresAt,
        invite.usedAt
      ]
    );
  }

  public async findInvitationByTokenHash(tokenHash: string): Promise<InvitationRecord | null> {
    const res = await this.db.query('SELECT * FROM invitations WHERE token_hash = $1 LIMIT 1', [
      tokenHash
    ]);
    return res.rows[0] ? mapInvitation(res.rows[0]) : null;
  }

  public async findActiveInvitationByRoomId(roomId: string): Promise<InvitationRecord | null> {
    const res = await this.db.query(
      `SELECT * FROM invitations WHERE room_id = $1 AND status = 'active' LIMIT 1`,
      [roomId]
    );
    return res.rows[0] ? mapInvitation(res.rows[0]) : null;
  }

  public async updateInvitation(
    id: string,
    patch: Partial<Pick<InvitationRecord, 'status' | 'usedAt' | 'expiresAt'>>
  ): Promise<void> {
    const sets: string[] = [];
    const values: unknown[] = [];
    let idx = 1;
    if (patch.status !== undefined) {
      sets.push(`status = $${idx++}`);
      values.push(patch.status);
    }
    if (patch.usedAt !== undefined) {
      sets.push(`used_at = $${idx++}`);
      values.push(patch.usedAt);
    }
    if (patch.expiresAt !== undefined) {
      sets.push(`expires_at = $${idx++}`);
      values.push(patch.expiresAt);
    }
    if (sets.length === 0) return;
    values.push(id);
    await this.db.query(`UPDATE invitations SET ${sets.join(', ')} WHERE id = $${idx}`, values);
  }

  public async revokeActiveInvitationsForRoom(
    roomId: string,
    status: InvitationStatus
  ): Promise<void> {
    await this.db.query(
      `UPDATE invitations SET status = $1 WHERE room_id = $2 AND status = 'active'`,
      [status, roomId]
    );
  }

  public async createParticipant(participant: ParticipantRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO participants (id, room_id, session_id, session_token_hash, role, connection_status, joined_at, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        participant.id,
        participant.roomId,
        participant.sessionId,
        participant.sessionTokenHash,
        participant.role,
        participant.connectionStatus,
        participant.joinedAt,
        participant.lastSeenAt
      ]
    );
  }

  public async listParticipantsByRoom(roomId: string): Promise<ParticipantRecord[]> {
    const res = await this.db.query(
      `SELECT * FROM participants WHERE room_id = $1 ORDER BY joined_at ASC`,
      [roomId]
    );
    return res.rows.map(mapParticipant);
  }

  public async findParticipant(
    roomId: string,
    sessionId: string
  ): Promise<ParticipantRecord | null> {
    const res = await this.db.query(
      `SELECT * FROM participants WHERE room_id = $1 AND session_id = $2 LIMIT 1`,
      [roomId, sessionId]
    );
    return res.rows[0] ? mapParticipant(res.rows[0]) : null;
  }

  public async findParticipantByTokenHash(
    roomId: string,
    sessionTokenHash: string
  ): Promise<ParticipantRecord | null> {
    const res = await this.db.query(
      `SELECT * FROM participants WHERE room_id = $1 AND session_token_hash = $2 LIMIT 1`,
      [roomId, sessionTokenHash]
    );
    return res.rows[0] ? mapParticipant(res.rows[0]) : null;
  }

  public async updateParticipantStatus(
    roomId: string,
    sessionId: string,
    status: ParticipantConnectionStatus,
    lastSeenAt = new Date()
  ): Promise<void> {
    await this.db.query(
      `UPDATE participants SET connection_status = $1, last_seen_at = $2
       WHERE room_id = $3 AND session_id = $4`,
      [status, lastSeenAt, roomId, sessionId]
    );
  }

  public async upsertTransfer(
    transfer: TransferRecord,
    recovery: TransferRecoveryRecord
  ): Promise<void> {
    await this.db.query(
      `INSERT INTO transfers (
        id, room_id, sender_session_id, receiver_session_id, file_name, file_size,
        mime_type, chunk_size, total_chunks, status, integrity_metadata, created_at, updated_at, recovery_expires_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        integrity_metadata = COALESCE(EXCLUDED.integrity_metadata, transfers.integrity_metadata),
        updated_at = EXCLUDED.updated_at,
        recovery_expires_at = EXCLUDED.recovery_expires_at`,
      [
        transfer.id,
        transfer.roomId,
        transfer.senderSessionId,
        transfer.receiverSessionId,
        transfer.fileName,
        transfer.fileSize,
        transfer.mimeType,
        transfer.chunkSize,
        transfer.totalChunks,
        transfer.status,
        transfer.integrityMetadata ? JSON.stringify(transfer.integrityMetadata) : null,
        transfer.createdAt,
        transfer.updatedAt,
        transfer.recoveryExpiresAt
      ]
    );

    await this.db.query(
      `INSERT INTO transfer_recovery (
        transfer_id, recovery_owner, persisted_chunk_count, received_chunk_ranges, last_acknowledged_at, recovery_status
      ) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (transfer_id) DO UPDATE SET
        persisted_chunk_count = EXCLUDED.persisted_chunk_count,
        received_chunk_ranges = EXCLUDED.received_chunk_ranges,
        last_acknowledged_at = EXCLUDED.last_acknowledged_at,
        recovery_status = EXCLUDED.recovery_status`,
      [
        recovery.transferId,
        recovery.recoveryOwner,
        recovery.persistedChunkCount,
        JSON.stringify(recovery.receivedChunkRanges),
        recovery.lastAcknowledgedAt,
        recovery.recoveryStatus
      ]
    );
  }

  public async findTransferById(id: string): Promise<TransferRecord | null> {
    const res = await this.db.query('SELECT * FROM transfers WHERE id = $1 LIMIT 1', [id]);
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row['id'] as string,
      roomId: row['room_id'] as string,
      senderSessionId: row['sender_session_id'] as string,
      receiverSessionId: row['receiver_session_id'] as string,
      fileName: row['file_name'] as string,
      fileSize: Number(row['file_size']),
      mimeType: row['mime_type'] as string,
      chunkSize: Number(row['chunk_size']),
      totalChunks: Number(row['total_chunks']),
      status: row['status'] as TransferStatus,
      integrityMetadata: (row['integrity_metadata'] as Record<string, unknown> | null) ?? null,
      createdAt: new Date(row['created_at'] as string | Date),
      updatedAt: new Date(row['updated_at'] as string | Date),
      recoveryExpiresAt: new Date(row['recovery_expires_at'] as string | Date)
    };
  }

  public async findTransferRecovery(transferId: string): Promise<TransferRecoveryRecord | null> {
    const res = await this.db.query(
      'SELECT * FROM transfer_recovery WHERE transfer_id = $1 LIMIT 1',
      [transferId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      transferId: row['transfer_id'] as string,
      recoveryOwner: row['recovery_owner'] as 'sender' | 'receiver',
      persistedChunkCount: Number(row['persisted_chunk_count']),
      receivedChunkRanges: (row['received_chunk_ranges'] as ChunkRange[]) ?? [],
      lastAcknowledgedAt: row['last_acknowledged_at']
        ? new Date(row['last_acknowledged_at'] as string | Date)
        : null,
      recoveryStatus: row['recovery_status'] as string
    };
  }

  public async deleteTransfer(id: string): Promise<void> {
    await this.db.query('DELETE FROM transfers WHERE id = $1', [id]);
  }

  public async purgeExpiredTransfers(now: Date): Promise<number> {
    const completedCutoff = new Date(now.getTime() - 60 * 60_000);
    const res = await this.db.query(
      `DELETE FROM transfers
       WHERE recovery_expires_at <= $1
          OR (status IN ('completed', 'cancelled') AND updated_at <= $2)`,
      [now, completedCutoff]
    );
    return res.rowCount ?? 0;
  }

  public async close(): Promise<void> {
    if (this.ownsPool) {
      await this.pool.end();
    }
  }
}
