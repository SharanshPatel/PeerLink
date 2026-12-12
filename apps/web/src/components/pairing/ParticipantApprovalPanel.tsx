import { CheckCircle2, UserCheck, X } from 'lucide-react';
import { Button } from '../ui/Button';

export interface ParticipantApprovalPanelProps {
  participantSessionId: string;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
}

export function ParticipantApprovalPanel({
  participantSessionId,
  busy,
  onApprove,
  onReject
}: ParticipantApprovalPanelProps) {
  return (
    <div
      data-testid="approval-panel"
      className="neu-selected"
      role="region"
      aria-label="Participant approval request"
      style={{
        padding: 16,
        marginTop: 14,
        borderRadius: 'var(--radius-card-sm)'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <UserCheck size={18} strokeWidth={1.75} style={{ color: 'var(--primary)' }} aria-hidden="true" />
        <h3 className="type-h4" style={{ fontSize: 16 }}>
          Participant Requesting Access
        </h3>
      </div>
      <p className="type-body-sm text-muted" style={{ margin: '0 0 12px' }}>
        Session <code className="tabular-nums">{participantSessionId.slice(0, 8)}...</code> wants to join this room (max 2 participants).
      </p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          data-testid="approve-participant-btn"
          onClick={onApprove}
        >
          <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
          <span>Approve</span>
        </Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={busy}
          data-testid="reject-participant-btn"
          onClick={onReject}
        >
          <X size={15} strokeWidth={2} aria-hidden="true" />
          <span>Reject</span>
        </Button>
      </div>
    </div>
  );
}
