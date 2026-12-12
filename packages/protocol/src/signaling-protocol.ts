import { z } from 'zod';
import type { ParticipantConnectionStatus, ParticipantRole, RoomStatus, TransferStatus } from './states.js';
import type { ChunkRange } from '@peerlink/shared';

export interface IceServerConfig {
  urls: string | string[];
  username?: string | undefined;
  credential?: string | undefined;
}

export interface RoomSnapshot {
  roomId: string;
  roomCode: string;
  status: RoomStatus;
  createdAt: string;
  expiresAt: string;
  maxExpiresAt: string;
  terminatedAt: string | null;
  participants: Array<{
    sessionId: string;
    role: ParticipantRole;
    connectionStatus: ParticipantConnectionStatus;
    joinedAt: string;
  }>;
}

export const RtcOfferPayloadSchema = z.object({
  roomId: z.string().uuid(),
  sdp: z.object({
    type: z.enum(['offer', 'answer', 'pranswer', 'rollback']),
    sdp: z.string().optional()
  })
});

export const RtcIceCandidatePayloadSchema = z.object({
  roomId: z.string().uuid(),
  candidate: z.object({
    candidate: z.string(),
    sdpMid: z.string().nullable().optional(),
    sdpMLineIndex: z.number().int().nullable().optional(),
    usernameFragment: z.string().nullable().optional()
  })
});

export const TransferSyncPayloadSchema = z.object({
  roomId: z.string().uuid(),
  transferId: z.string().uuid(),
  senderSessionId: z.string().uuid(),
  receiverSessionId: z.string().uuid(),
  fileName: z.string().min(1).max(512),
  fileSize: z.number().int().nonnegative(),
  mimeType: z.string().max(255),
  chunkSize: z.number().int().positive(),
  totalChunks: z.number().int().nonnegative(),
  status: z.string(),
  persistedChunkCount: z.number().int().nonnegative(),
  receivedChunkRanges: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])),
  recoveryExpiresAt: z.string().datetime(),
  integrityMetadata: z.record(z.unknown()).optional()
});

export type RtcDescriptionSignal = z.infer<typeof RtcOfferPayloadSchema>['sdp'];
export type RtcIceCandidateSignal = z.infer<typeof RtcIceCandidatePayloadSchema>['candidate'];

export interface TransferSyncState {
  roomId: string;
  transferId: string;
  senderSessionId: string;
  receiverSessionId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  chunkSize: number;
  totalChunks: number;
  status: TransferStatus;
  persistedChunkCount: number;
  receivedChunkRanges: ChunkRange[];
  recoveryExpiresAt: string;
  integrityMetadata?: Record<string, unknown> | undefined;
}

export interface SignalingServerToClientEvents {
  'room:state-update': (room: RoomSnapshot) => void;
  'room:join-request': (payload: {
    roomId: string;
    participantSessionId: string;
    requestedAt: string;
  }) => void;
  'room:approval-result': (payload: {
    roomId: string;
    approved: boolean;
    reason?: string;
  }) => void;
  'room:expired': (payload: { roomId: string; expiredAt: string }) => void;
  'room:terminated': (payload: { roomId: string; terminatedAt: string; bySessionId: string }) => void;
  'rtc:offer': (payload: { fromSessionId: string; sdp: RtcDescriptionSignal }) => void;
  'rtc:answer': (payload: { fromSessionId: string; sdp: RtcDescriptionSignal }) => void;
  'rtc:ice-candidate': (payload: {
    fromSessionId: string;
    candidate: RtcIceCandidateSignal;
  }) => void;
  'signaling:error': (payload: { code: string; message: string }) => void;
}

export interface SignalingClientToServerEvents {
  'room:subscribe': (
    payload: { roomId: string },
    ack?: (res: { ok: boolean; room?: RoomSnapshot; error?: string }) => void
  ) => void;
  'rtc:offer': (payload: { roomId: string; sdp: RtcDescriptionSignal }) => void;
  'rtc:answer': (payload: { roomId: string; sdp: RtcDescriptionSignal }) => void;
  'rtc:ice-candidate': (payload: { roomId: string; candidate: RtcIceCandidateSignal }) => void;
  'transfer:sync-state': (payload: TransferSyncState) => void;
}
