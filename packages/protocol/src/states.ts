import { PeerLinkError, PeerLinkErrorCode } from '@peerlink/shared';

export const RoomStatus = {
  CREATED: 'created',
  WAITING_FOR_PARTICIPANT: 'waiting_for_participant',
  PARTICIPANT_REQUESTING_ACCESS: 'participant_requesting_access',
  AWAITING_APPROVAL: 'awaiting_approval',
  CONNECTING: 'connecting',
  ACTIVE: 'active',
  DISCONNECTED: 'disconnected',
  EXPIRED: 'expired',
  TERMINATED: 'terminated'
} as const;

export type RoomStatus = (typeof RoomStatus)[keyof typeof RoomStatus];

export const ParticipantRole = {
  CREATOR: 'creator',
  PARTICIPANT: 'participant'
} as const;

export type ParticipantRole = (typeof ParticipantRole)[keyof typeof ParticipantRole];

export const ParticipantConnectionStatus = {
  PENDING_APPROVAL: 'pending_approval',
  APPROVED: 'approved',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
  REJECTED: 'rejected',
  LEFT: 'left'
} as const;

export type ParticipantConnectionStatus =
  (typeof ParticipantConnectionStatus)[keyof typeof ParticipantConnectionStatus];

export const TransferStatus = {
  WAITING_APPROVAL: 'waiting_approval',
  PREPARING: 'preparing',
  TRANSFERRING: 'transferring',
  PAUSED: 'paused',
  INTERRUPTED: 'interrupted',
  RESUMING: 'resuming',
  VERIFYING: 'verifying',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled'
} as const;

export type TransferStatus = (typeof TransferStatus)[keyof typeof TransferStatus];

const ROOM_TRANSITIONS: Record<RoomStatus, ReadonlyArray<RoomStatus>> = {
  created: ['waiting_for_participant', 'expired', 'terminated'],
  waiting_for_participant: [
    'participant_requesting_access',
    'awaiting_approval',
    'expired',
    'terminated'
  ],
  participant_requesting_access: ['awaiting_approval', 'waiting_for_participant', 'expired', 'terminated'],
  awaiting_approval: ['connecting', 'waiting_for_participant', 'expired', 'terminated'],
  connecting: ['active', 'disconnected', 'waiting_for_participant', 'expired', 'terminated'],
  active: ['disconnected', 'connecting', 'expired', 'terminated'],
  disconnected: ['connecting', 'active', 'waiting_for_participant', 'expired', 'terminated'],
  expired: [],
  terminated: []
};

const TRANSFER_TRANSITIONS: Record<TransferStatus, ReadonlyArray<TransferStatus>> = {
  waiting_approval: ['preparing', 'transferring', 'cancelled', 'failed', 'interrupted'],
  preparing: ['transferring', 'paused', 'interrupted', 'cancelled', 'failed'],
  transferring: ['paused', 'interrupted', 'verifying', 'cancelled', 'failed'],
  paused: ['transferring', 'resuming', 'interrupted', 'cancelled', 'failed'],
  interrupted: ['resuming', 'cancelled', 'failed'],
  resuming: ['transferring', 'paused', 'interrupted', 'verifying', 'cancelled', 'failed'],
  verifying: ['completed', 'failed', 'interrupted', 'cancelled'],
  completed: [],
  failed: ['resuming'],
  cancelled: []
};

export function canTransitionRoomStatus(from: RoomStatus, to: RoomStatus): boolean {
  if (from === to) return true;
  return ROOM_TRANSITIONS[from].includes(to);
}

export function assertValidRoomTransition(from: RoomStatus, to: RoomStatus): void {
  if (!canTransitionRoomStatus(from, to)) {
    throw new PeerLinkError(
      PeerLinkErrorCode.INVALID_STATE_TRANSITION,
      `Invalid room state transition: ${from} -> ${to}`
    );
  }
}

export function canTransitionTransferStatus(from: TransferStatus, to: TransferStatus): boolean {
  if (from === to) return true;
  return TRANSFER_TRANSITIONS[from].includes(to);
}

export function assertValidTransferTransition(from: TransferStatus, to: TransferStatus): void {
  if (!canTransitionTransferStatus(from, to)) {
    throw new PeerLinkError(
      PeerLinkErrorCode.INVALID_STATE_TRANSITION,
      `Invalid transfer state transition: ${from} -> ${to}`
    );
  }
}
