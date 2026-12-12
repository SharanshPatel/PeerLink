export const PeerLinkErrorCode = {
  SIGNALING_UNAVAILABLE: 'SIGNALING_UNAVAILABLE',
  INVITATION_INVALID: 'INVITATION_INVALID',
  INVITATION_EXPIRED: 'INVITATION_EXPIRED',
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  ROOM_EXPIRED: 'ROOM_EXPIRED',
  ROOM_TERMINATED: 'ROOM_TERMINATED',
  ROOM_FULL: 'ROOM_FULL',
  ROOM_EXTENSION_LIMIT: 'ROOM_EXTENSION_LIMIT',
  UNAUTHORIZED: 'UNAUTHORIZED',
  RATE_LIMITED: 'RATE_LIMITED',
  CONNECTION_FAILED: 'CONNECTION_FAILED',
  NETWORK_DISCONNECTED: 'NETWORK_DISCONNECTED',
  STORAGE_UNAVAILABLE: 'STORAGE_UNAVAILABLE',
  ORIGINAL_FILE_UNAVAILABLE: 'ORIGINAL_FILE_UNAVAILABLE',
  INVALID_CHUNK: 'INVALID_CHUNK',
  INTEGRITY_MISMATCH: 'INTEGRITY_MISMATCH',
  UNSUPPORTED_BROWSER: 'UNSUPPORTED_BROWSER',
  INVALID_STATE_TRANSITION: 'INVALID_STATE_TRANSITION',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  TRANSFER_REJECTED: 'TRANSFER_REJECTED',
  TRANSFER_CANCELLED: 'TRANSFER_CANCELLED',
  RECOVERY_UNAVAILABLE: 'RECOVERY_UNAVAILABLE'
} as const;

export type PeerLinkErrorCode =
  (typeof PeerLinkErrorCode)[keyof typeof PeerLinkErrorCode];

export class PeerLinkError extends Error {
  public readonly code: PeerLinkErrorCode;
  public readonly recoverable: boolean;
  public readonly details?: Record<string, unknown> | undefined;

  constructor(
    code: PeerLinkErrorCode,
    message: string,
    options?: {
      recoverable?: boolean;
      cause?: unknown;
      details?: Record<string, unknown>;
    }
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'PeerLinkError';
    this.code = code;
    this.recoverable = options?.recoverable ?? false;
    this.details = options?.details;
  }
}

export function isPeerLinkError(err: unknown): err is PeerLinkError {
  return err instanceof PeerLinkError;
}
