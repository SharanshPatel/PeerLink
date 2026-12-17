import crypto from 'node:crypto';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { PeerLinkErrorCode, sha256Hex } from '@peerlink/shared';
import { TransferStatus } from '@peerlink/protocol';
import { createPeerLinkServer, type PeerLinkServerInstance } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';

describe('@peerlink/server', () => {
  const servers: PeerLinkServerInstance[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()!.close();
    }
  });

  async function bootServer(overrides?: Record<string, string>) {
    const config = loadConfig({
      PORT: '0',
      CLIENT_ORIGIN: 'http://localhost:5173',
      ROOM_TTL_MINUTES: '30',
      MAX_ROOM_LIFETIME_MINUTES: '60',
      RATE_LIMIT_MAX_ATTEMPTS: '5',
      RATE_LIMIT_WINDOW_MS: '60000',
      STUN_URLS: 'stun:stun.l.google.com:19302',
      TURN_URLS: 'turn:turn.example.com:3478?transport=udp',
      TURN_SHARED_SECRET: 'super-secret-turn-key',
      TURN_CREDENTIAL_TTL: '3600',
      ...overrides
    });
    const srv = await createPeerLinkServer({ config, sweepIntervalMs: 600_000 });
    servers.push(srv);
    return srv;
  }

  it('creates rooms with hashed invite tokens, enforces approval, room limit, and issues HMAC TURN credentials', async () => {
    const srv = await bootServer();

    const createRes = await request(srv.app).post('/api/rooms').expect(201);
    const { room, inviteToken, sessionId: creatorSessionId, sessionToken: creatorToken } =
      createRes.body;

    expect(room.roomCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const storedInvite = await srv.store.findInvitationByTokenHash(sha256Hex(inviteToken));
    expect(storedInvite).not.toBeNull();
    expect(storedInvite?.status).toBe('active');

    // Code lookup does not expose creator session details
    const resolveRes = await request(srv.app)
      .post('/api/rooms/resolve-code')
      .send({ roomCode: room.roomCode })
      .expect(200);
    expect(resolveRes.body.roomId).toBe(room.roomId);
    expect(resolveRes.body.creatorSessionId).toBeUndefined();

    // Participant joins via invite token -> pending approval
    const joinRes = await request(srv.app)
      .post('/api/rooms/join-request')
      .send({ inviteToken })
      .expect(201);
    const participantSessionId = joinRes.body.sessionId as string;
    const participantToken = joinRes.body.sessionToken as string;

    // Cannot fetch ICE/TURN servers before creator approves
    await request(srv.app)
      .get(`/api/rooms/${room.roomId}/ice-servers`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(401);

    // Third user cannot join full room
    const thirdRes = await request(srv.app)
      .post('/api/rooms/join-request')
      .send({ roomCode: room.roomCode })
      .expect(409);
    expect(thirdRes.body.code).toBe(PeerLinkErrorCode.ROOM_FULL);

    // Creator approves participant
    await request(srv.app)
      .post(`/api/rooms/${room.roomId}/approve`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ participantSessionId })
      .expect(200);

    // Approved participant receives ephemeral HMAC-SHA1 TURN credentials without secret leak
    const iceRes = await request(srv.app)
      .get(`/api/rooms/${room.roomId}/ice-servers`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(200);

    expect(JSON.stringify(iceRes.body)).not.toContain('super-secret-turn-key');
    const turnEntry = iceRes.body.iceServers.find((s: { username?: string }) => s.username);
    expect(turnEntry).toBeDefined();
    const expectedCred = crypto
      .createHmac('sha1', 'super-secret-turn-key')
      .update(turnEntry.username)
      .digest('base64');
    expect(turnEntry.credential).toBe(expectedCred);
    expect(creatorSessionId).toBeTruthy();
  });

  it('rate-limits repeated room-code attempts', async () => {
    const srv = await bootServer({ RATE_LIMIT_MAX_ATTEMPTS: '3' });
    for (let i = 0; i < 3; i++) {
      await request(srv.app)
        .post('/api/rooms/resolve-code')
        .send({ roomCode: 'AAAA-BBBB' })
        .expect(404);
    }
    const limited = await request(srv.app)
      .post('/api/rooms/resolve-code')
      .send({ roomCode: 'AAAA-BBBB' })
      .expect(429);
    expect(limited.body.code).toBe(PeerLinkErrorCode.RATE_LIMITED);
  });

  it('extends rooms up to max lifetime and keeps 24h transfer recovery independent of room expiry', async () => {
    const srv = await bootServer({ ROOM_TTL_MINUTES: '30', MAX_ROOM_LIFETIME_MINUTES: '60' });
    const createRes = await request(srv.app).post('/api/rooms').expect(201);
    const { room, sessionId, sessionToken } = createRes.body;

    // First 30m extension succeeds (30 -> 60m)
    await request(srv.app)
      .post(`/api/rooms/${room.roomId}/extend`)
      .set('Authorization', `Bearer ${sessionToken}`)
      .expect(200);

    // Second extension exceeds max 60m lifetime
    const overMax = await request(srv.app)
      .post(`/api/rooms/${room.roomId}/extend`)
      .set('Authorization', `Bearer ${sessionToken}`)
      .expect(409);
    expect(overMax.body.code).toBe(PeerLinkErrorCode.ROOM_EXTENSION_LIMIT);

    // Seed transfer recovery record with 24h TTL
    const transferId = crypto.randomUUID();
    const now = Date.now();
    await srv.store.upsertTransfer(
      {
        id: transferId,
        roomId: room.roomId,
        senderSessionId: sessionId,
        receiverSessionId: crypto.randomUUID(),
        fileName: 'video.mp4',
        fileSize: 5_000_000,
        mimeType: 'video/mp4',
        chunkSize: 262_144,
        totalChunks: 20,
        status: TransferStatus.INTERRUPTED,
        integrityMetadata: null,
        createdAt: new Date(now),
        updatedAt: new Date(now),
        recoveryExpiresAt: new Date(now + 24 * 60 * 60_000)
      },
      {
        transferId,
        recoveryOwner: 'receiver',
        persistedChunkCount: 8,
        receivedChunkRanges: [[0, 7]],
        lastAcknowledgedAt: new Date(now),
        recoveryStatus: TransferStatus.INTERRUPTED
      }
    );

    // Advance clock 2 hours -> room expires, transfer recovery remains intact!
    const twoHoursLater = new Date(now + 2 * 60 * 60_000);
    const sweep1 = await srv.runSweep(twoHoursLater);
    expect(sweep1.expiredRooms).toContain(room.roomId);
    expect(sweep1.purgedTransfers).toBe(0);
    expect(await srv.store.findTransferById(transferId)).not.toBeNull();

    // Advance clock 24h 30m -> transfer recovery expires, room is still <24h past its 1h expiry
    const twentyFourHalfHoursLater = new Date(now + 24.5 * 60 * 60_000);
    const sweep2 = await srv.runSweep(twentyFourHalfHoursLater);
    expect(sweep2.purgedTransfers).toBe(1);
    expect(sweep2.purgedRooms).toBe(0);
    expect(await srv.store.findTransferById(transferId)).toBeNull();
    expect(await srv.store.findRoomById(room.roomId)).not.toBeNull();

    // Advance clock 26 hours -> stale expired room (>24h past expiry with 0 transfers) is hard-deleted
    const twentySixHoursLater = new Date(now + 26 * 60 * 60_000);
    const sweep3 = await srv.runSweep(twentySixHoursLater);
    expect(sweep3.purgedRooms).toBe(1);
    expect(await srv.store.findRoomById(room.roomId)).toBeNull();
  });
});
