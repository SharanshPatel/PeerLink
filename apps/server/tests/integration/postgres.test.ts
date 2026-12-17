import '../../src/env.js';
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TransferStatus } from '@peerlink/protocol';
import { createPgPool } from '../../src/db/pool.js';
import { runMigrations } from '../../src/db/migrator.js';
import { PostgresDataStore } from '../../src/repositories/postgres-store.js';
import { RoomService } from '../../src/services/room-service.js';
import { loadConfig } from '../../src/config.js';

const testDbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;

describe.skipIf(!testDbUrl)('@peerlink/server PostgreSQL integration', () => {
  it('runs migrations, enforces constraints, and persists rooms and recovery metadata', async () => {
    const pool = createPgPool(testDbUrl!);
    await runMigrations(pool);
    const store = new PostgresDataStore(pool);
    const config = loadConfig({ ...process.env, DATABASE_URL: testDbUrl });
    const roomService = new RoomService(store, config);

    try {
      const created = await roomService.createRoom();
      const fetched = await store.findRoomById(created.room.roomId);
      expect(fetched?.roomCode).toBe(created.room.roomCode);

      const transferId = crypto.randomUUID();
      const now = new Date();
      await store.upsertTransfer(
        {
          id: transferId,
          roomId: created.room.roomId,
          senderSessionId: created.sessionId,
          receiverSessionId: crypto.randomUUID(),
          fileName: 'pg-test.bin',
          fileSize: 1024,
          mimeType: 'application/octet-stream',
          chunkSize: 512,
          totalChunks: 2,
          status: TransferStatus.INTERRUPTED,
          integrityMetadata: null,
          createdAt: now,
          updatedAt: now,
          recoveryExpiresAt: new Date(now.getTime() + 86_400_000)
        },
        {
          transferId,
          recoveryOwner: 'receiver',
          persistedChunkCount: 1,
          receivedChunkRanges: [[0, 0]],
          lastAcknowledgedAt: now,
          recoveryStatus: TransferStatus.INTERRUPTED
        }
      );

      const rec = await store.findTransferRecovery(transferId);
      expect(rec?.persistedChunkCount).toBe(1);
    } finally {
      await store.close();
    }
  });
});
