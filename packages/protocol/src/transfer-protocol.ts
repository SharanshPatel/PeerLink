import { z } from 'zod';
import { PeerLinkErrorCode } from '@peerlink/shared';

export const PROTOCOL_VERSION = 1 as const;
export const DEFAULT_CHUNK_SIZE_BYTES = 262_144; // 256 KiB
export const BENCHMARK_CHUNK_SIZE_BYTES = 524_288; // 512 KiB
export const MAX_ALLOWED_CHUNK_SIZE_BYTES = 1_048_576; // 1 MiB ceiling

const chunkRangeSchema = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]);
const sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/i);
const uuidSchema = z.string().uuid();

const baseMessage = {
  version: z.literal(PROTOCOL_VERSION),
  transferId: uuidSchema
};

export const TransferRequestMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('TRANSFER_REQUEST'),
  fileName: z.string().min(1).max(512),
  fileSize: z.number().int().nonnegative(),
  mimeType: z.string().max(255),
  chunkSize: z.number().int().positive().max(MAX_ALLOWED_CHUNK_SIZE_BYTES),
  totalChunks: z.number().int().nonnegative(),
  lastModified: z.number().nonnegative().optional(),
  recoveryToken: z.string().min(16).max(128),
  recoveryExpiresAt: z.string().datetime()
});

export const TransferAcceptMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('TRANSFER_ACCEPT')
});

export const TransferRejectMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('TRANSFER_REJECT'),
  reason: z.string().max(256).optional()
});

export const TransferPauseMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('TRANSFER_PAUSE')
});

export const TransferResumeMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('TRANSFER_RESUME')
});

export const TransferCancelMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('TRANSFER_CANCEL'),
  reason: z.string().max(256).optional()
});

export const FileMetadataMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('FILE_METADATA'),
  fileName: z.string().min(1).max(512),
  fileSize: z.number().int().nonnegative(),
  mimeType: z.string().max(255),
  chunkSize: z.number().int().positive().max(MAX_ALLOWED_CHUNK_SIZE_BYTES),
  totalChunks: z.number().int().nonnegative(),
  lastModified: z.number().nonnegative().optional()
});

export const FileMetadataAckMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('FILE_METADATA_ACK')
});

export const ChunkAckMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('CHUNK_ACK'),
  chunkIndex: z.number().int().nonnegative()
});

export const ChunkRetryMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('CHUNK_RETRY'),
  chunkIndex: z.number().int().nonnegative(),
  reason: z.string().max(256)
});

export const RecoveryRequestMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('RECOVERY_REQUEST'),
  recoveryToken: z.string().min(16).max(128),
  fileName: z.string().min(1).max(512),
  fileSize: z.number().int().nonnegative(),
  chunkSize: z.number().int().positive(),
  totalChunks: z.number().int().nonnegative()
});

export const RecoveryMetadataMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('RECOVERY_METADATA'),
  accepted: z.boolean(),
  persistedChunkCount: z.number().int().nonnegative(),
  receivedRanges: z.array(chunkRangeSchema),
  reason: z.string().max(256).optional()
});

export const MissingChunksMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('MISSING_CHUNKS'),
  missingRanges: z.array(chunkRangeSchema)
});

export const RecoveryCompleteMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('RECOVERY_COMPLETE')
});

export const IntegrityCheckMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('INTEGRITY_CHECK'),
  fileSha256: sha256HexSchema,
  totalBytes: z.number().int().nonnegative()
});

export const IntegrityResultMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('INTEGRITY_RESULT'),
  valid: z.boolean(),
  computedSha256: sha256HexSchema.optional(),
  reason: z.string().max(256).optional()
});

export const TransferCompleteMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('TRANSFER_COMPLETE')
});

export const TransferFailedMessageSchema = z.object({
  ...baseMessage,
  type: z.literal('TRANSFER_FAILED'),
  errorCode: z.nativeEnum(PeerLinkErrorCode),
  message: z.string().max(512)
});

export const ControlMessageSchema = z.discriminatedUnion('type', [
  TransferRequestMessageSchema,
  TransferAcceptMessageSchema,
  TransferRejectMessageSchema,
  TransferPauseMessageSchema,
  TransferResumeMessageSchema,
  TransferCancelMessageSchema,
  FileMetadataMessageSchema,
  FileMetadataAckMessageSchema,
  ChunkAckMessageSchema,
  ChunkRetryMessageSchema,
  RecoveryRequestMessageSchema,
  RecoveryMetadataMessageSchema,
  MissingChunksMessageSchema,
  RecoveryCompleteMessageSchema,
  IntegrityCheckMessageSchema,
  IntegrityResultMessageSchema,
  TransferCompleteMessageSchema,
  TransferFailedMessageSchema
]);

export type ControlMessage = z.infer<typeof ControlMessageSchema>;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeControlMessage(msg: ControlMessage): Uint8Array {
  return encoder.encode(JSON.stringify(msg));
}

export function decodeControlMessage(bytes: Uint8Array): ControlMessage {
  const raw = decoder.decode(bytes);
  const parsed: unknown = JSON.parse(raw);
  return ControlMessageSchema.parse(parsed);
}
