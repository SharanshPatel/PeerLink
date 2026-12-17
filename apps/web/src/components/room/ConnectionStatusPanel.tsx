import { useEffect, useState } from 'react';
import { Clock, Network, RefreshCw, Trash2 } from 'lucide-react';
import { ParticipantRole, type RoomSnapshot } from '@peerlink/protocol';
import type { TransportPathType, TransportState } from '@peerlink/transport';
import { Button } from '../ui/Button';
import { StatusBadge, type SemanticTone } from '../ui/StatusBadge';
import { RoomCreationPanel } from '../pairing/RoomCreationPanel';
import { ParticipantApprovalPanel } from '../pairing/ParticipantApprovalPanel';

export interface ConnectionStatusPanelProps {
  room: RoomSnapshot;
  role: ParticipantRole | null;
  inviteUrl: string | null;
  qrDataUrl: string | null;
  pendingApprovalSessionId: string | null;
  transportState: TransportState;
  pathType: TransportPathType;
  rttMs?: number | undefined;
  busyAction: string | null;
  onApproveParticipant: (sessionId: string) => void;
  onRejectParticipant: (sessionId: string) => void;
  onExtendRoom: () => void;
  onReconnectWebRtc: () => void;
  onRequestTerminate: () => void;
}

function pathLabel(pathType: TransportPathType): string {
  if (pathType === 'direct') return 'Direct Peer-to-Peer';
  if (pathType === 'relayed') return 'TURN Relayed (Encrypted)';
  return 'Path Negotiating';
}

function roomTone(status: string): SemanticTone {
  if (status === 'active') return 'connected';
  if (status === 'expired' || status === 'terminated') return 'error';
  if (status === 'disconnected') return 'disconnected';
  return 'pending';
}

function formatCountdown(remainingMs: number): string {
  if (remainingMs <= 0) return '00:00 (Expired)';
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function ConnectionStatusPanel({
  room,
  role,
  inviteUrl,
  qrDataUrl,
  pendingApprovalSessionId,
  transportState,
  pathType,
  rttMs,
  busyAction,
  onApproveParticipant,
  onRejectParticipant,
  onExtendRoom,
  onReconnectWebRtc,
  onRequestTerminate
}: ConnectionStatusPanelProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [room.expiresAt]);

  const remainingMs = Math.max(0, Date.parse(room.expiresAt) - nowMs);
  const isExpiringSoon = remainingMs > 0 && remainingMs <= 5 * 60_000;
  const isExpired = remainingMs <= 0 || room.status === 'expired';
  return (
    <aside className="neu-card" style={{ padding: 24 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 14
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div className="type-caption text-muted">Active Room</div>
          <h2
            className="type-h2 tabular-nums"
            data-testid="room-code-display"
            style={{
              letterSpacing: '0.05em',
              whiteSpace: 'nowrap',
              fontSize: 'clamp(20px, 5.2vw, 26px)'
            }}
          >
            {room.roomCode}
          </h2>
          <div className="type-caption text-muted">
            Role: <strong>{role === ParticipantRole.CREATOR ? 'Room Creator' : 'Participant'}</strong>
          </div>
        </div>
        <StatusBadge tone={roomTone(room.status)} label={room.status} testId="room-status" />
      </div>

      {/* Connection & Expiration Metrics */}
      <div className="neu-inset" style={{ padding: 12, marginBottom: 14, display: 'grid', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span className="type-label text-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Network size={14} strokeWidth={1.75} aria-hidden="true" />
            WebRTC Route
          </span>
          <span className="type-body-sm" style={{ fontWeight: 500 }}>
            {transportState === 'connected' ? pathLabel(pathType) : transportState}
            {rttMs !== undefined ? ` · ${rttMs} ms` : ''}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span className="type-label text-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
            Time Remaining
          </span>
          <span
            className="type-body-sm tabular-nums"
            data-testid="room-expires"
            style={{
              fontWeight: 600,
              color: isExpired
                ? 'var(--status-error)'
                : isExpiringSoon
                  ? 'var(--status-delayed)'
                  : 'var(--text-body)'
            }}
          >
            {formatCountdown(remainingMs)}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span className="type-label text-muted">Participants</span>
          <span className="type-body-sm tabular-nums">{room.participants.length} / 2</span>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {role === ParticipantRole.CREATOR && (
          <Button
            variant="secondary"
            size="sm"
            data-testid="extend-room-btn"
            disabled={busyAction !== null}
            onClick={onExtendRoom}
          >
            <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>Extend +30m</span>
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          data-testid="reconnect-webrtc-btn"
          disabled={busyAction !== null}
          onClick={onReconnectWebRtc}
        >
          <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>Reconnect</span>
        </Button>
        <Button
          variant="destructive"
          size="sm"
          data-testid="terminate-room-btn"
          disabled={busyAction !== null}
          onClick={onRequestTerminate}
        >
          <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>Terminate</span>
        </Button>
      </div>

      {role === ParticipantRole.CREATOR && inviteUrl && (
        <RoomCreationPanel
          roomCode={room.roomCode}
          inviteUrl={inviteUrl}
          qrDataUrl={qrDataUrl}
        />
      )}

      {role === ParticipantRole.CREATOR && pendingApprovalSessionId && (
        <ParticipantApprovalPanel
          participantSessionId={pendingApprovalSessionId}
          busy={busyAction !== null}
          onApprove={() => onApproveParticipant(pendingApprovalSessionId)}
          onReject={() => onRejectParticipant(pendingApprovalSessionId)}
        />
      )}
    </aside>
  );
}
