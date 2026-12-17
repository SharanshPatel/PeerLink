import os from 'node:os';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { PeerLinkError, PeerLinkErrorCode, isPeerLinkError } from '@peerlink/shared';
import type { ServerConfig } from '../config.js';
import type { RoomService } from '../services/room-service.js';
import type { TurnService } from '../services/turn-service.js';
import { createRateLimiter } from './rate-limit.js';
import type { SignalingGateway } from '../signaling/gateway.js';

const ResolveCodeSchema = z.object({
  roomCode: z.string().min(4).max(16)
});

const JoinRequestSchema = z.object({
  inviteToken: z.string().min(16).max(256).optional(),
  roomCode: z.string().min(4).max(16).optional()
});

const ParticipantActionSchema = z.object({
  participantSessionId: z.string().uuid()
});

function extractBearerToken(req: Request): string {
  const auth = req.header('authorization');
  if (!auth?.startsWith('Bearer ')) {
    throw new PeerLinkError(PeerLinkErrorCode.UNAUTHORIZED, 'Missing Bearer session token.');
  }
  return auth.slice('Bearer '.length).trim();
}

export function createApiRouter(deps: {
  config: ServerConfig;
  roomService: RoomService;
  turnService: TurnService;
  getGateway: () => SignalingGateway | null;
}) {
  const router = express.Router();

  const codeLimiter = createRateLimiter({
    windowMs: deps.config.RATE_LIMIT_WINDOW_MS,
    maxAttempts: deps.config.RATE_LIMIT_MAX_ATTEMPTS,
    bucket: 'room-code'
  });

  router.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'peerlink-server' });
  });

  router.get('/network-info', (_req, res) => {
    const interfaces = os.networkInterfaces();
    const lanIps: string[] = [];
    for (const entries of Object.values(interfaces)) {
      if (!entries) continue;
      for (const entry of entries) {
        if (entry.family === 'IPv4' && !entry.internal) {
          lanIps.push(entry.address);
        }
      }
    }
    // Prefer standard private Wi-Fi/Ethernet subnets (192.168.x.x, 10.x.x.x) first
    lanIps.sort((a, b) => {
      const score = (ip: string) =>
        ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3;
      return score(a) - score(b);
    });
    res.json({ lanIps });
  });

  router.post('/rooms', async (_req, res, next) => {
    try {
      const result = await deps.roomService.createRoom();
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/rooms/resolve-code', codeLimiter, async (req, res, next) => {
    try {
      const body = ResolveCodeSchema.parse(req.body);
      const result = await deps.roomService.resolveRoomCode(body.roomCode);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/rooms/join-request', codeLimiter, async (req, res, next) => {
    try {
      const body = JoinRequestSchema.parse(req.body);
      const result = await deps.roomService.requestJoin(body);
      deps.getGateway()?.notifyJoinRequest(result.room, result.sessionId);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/rooms/:roomId', async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      const { room } = await deps.roomService.getRoomForParticipant(req.params.roomId, token);
      res.json({ room });
    } catch (err) {
      next(err);
    }
  });

  router.post('/rooms/:roomId/approve', async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      const body = ParticipantActionSchema.parse(req.body);
      const room = await deps.roomService.approveParticipant(
        req.params.roomId,
        token,
        body.participantSessionId
      );
      const updatedRoom =
        (await deps.getGateway()?.notifyApprovalResult(room, body.participantSessionId, true)) ??
        room;
      res.json({ room: updatedRoom });
    } catch (err) {
      next(err);
    }
  });

  router.post('/rooms/:roomId/reject', async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      const body = ParticipantActionSchema.parse(req.body);
      const room = await deps.roomService.rejectParticipant(
        req.params.roomId,
        token,
        body.participantSessionId
      );
      await deps.getGateway()?.notifyApprovalResult(
        room,
        body.participantSessionId,
        false,
        'Creator rejected join request.'
      );
      res.json({ room });
    } catch (err) {
      next(err);
    }
  });

  router.post('/rooms/:roomId/extend', async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      const room = await deps.roomService.extendRoom(req.params.roomId, token);
      deps.getGateway()?.broadcastRoomUpdate(room);
      res.json({ room });
    } catch (err) {
      next(err);
    }
  });

  router.post('/rooms/:roomId/terminate', async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      const { room, bySessionId } = await deps.roomService.terminateRoom(
        req.params.roomId,
        token
      );
      deps.getGateway()?.notifyRoomTerminated(room.roomId, bySessionId);
      res.json({ room });
    } catch (err) {
      next(err);
    }
  });

  router.get('/rooms/:roomId/ice-servers', async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      const participant = await deps.roomService.authenticateParticipant(req.params.roomId, token);
      if (
        participant.connectionStatus === 'pending_approval' ||
        participant.connectionStatus === 'rejected'
      ) {
        throw new PeerLinkError(
          PeerLinkErrorCode.UNAUTHORIZED,
          'Participant must be approved before receiving ICE/TURN credentials.'
        );
      }
      await deps.roomService.requireActiveRoom(req.params.roomId);
      const iceServers = deps.turnService.generateIceServers(participant.sessionId);
      res.json({ iceServers });
    } catch (err) {
      next(err);
    }
  });

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError) {
      res.status(400).json({
        code: PeerLinkErrorCode.VALIDATION_ERROR,
        message: err.issues[0]?.message ?? 'Invalid request payload'
      });
      return;
    }
    if (isPeerLinkError(err)) {
      const statusMap: Partial<Record<PeerLinkErrorCode, number>> = {
        UNAUTHORIZED: 401,
        ROOM_NOT_FOUND: 404,
        ROOM_EXPIRED: 410,
        ROOM_TERMINATED: 410,
        INVITATION_EXPIRED: 410,
        INVITATION_INVALID: 400,
        ROOM_FULL: 409,
        ROOM_EXTENSION_LIMIT: 409,
        RATE_LIMITED: 429,
        VALIDATION_ERROR: 400
      };
      res.status(statusMap[err.code] ?? 400).json({
        code: err.code,
        message: err.message
      });
      return;
    }
    res.status(500).json({
      code: 'INTERNAL_ERROR',
      message: 'Unexpected server error'
    });
  });

  return router;
}
