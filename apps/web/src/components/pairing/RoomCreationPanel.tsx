import { useState } from 'react';
import { Check, Copy, QrCode } from 'lucide-react';
import { triggerHaptic } from '../../utils/haptics';
import { Button } from '../ui/Button';

export interface RoomCreationPanelProps {
  roomCode: string;
  inviteUrl: string;
  qrDataUrl: string | null;
}

export function RoomCreationPanel({ roomCode, inviteUrl, qrDataUrl }: RoomCreationPanelProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(inviteUrl);
      triggerHaptic('success');
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div className="neu-card-sm" style={{ padding: 16, marginTop: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <QrCode size={16} strokeWidth={1.75} style={{ color: 'var(--primary)' }} aria-hidden="true" />
        <h3 className="type-h4" style={{ fontSize: 16 }}>
          Invite Second Device
        </h3>
      </div>

      <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        {qrDataUrl && (
          <div
            className="neu-inset"
            style={{
              padding: 8,
              backgroundColor: '#FFFFFF',
              borderRadius: 'var(--radius-card-sm)'
            }}
          >
            <img
              src={qrDataUrl}
              alt={`QR invitation for room ${roomCode}`}
              data-testid="invite-qr"
              width={136}
              height={136}
              style={{ display: 'block' }}
            />
          </div>
        )}

        <div style={{ flex: 1, minWidth: 200 }}>
          <div className="type-caption text-muted" style={{ marginBottom: 4 }}>
            Invitation Link
          </div>
          <div
            className="neu-inset type-body-sm"
            style={{
              padding: '8px 10px',
              marginBottom: 10,
              overflowWrap: 'anywhere',
              fontSize: 12
            }}
          >
            <code data-testid="invite-url-text">{inviteUrl}</code>
          </div>
          <Button
            variant="secondary"
            size="sm"
            fullWidthMobile
            data-testid="copy-invite-btn"
            onClick={() => void handleCopy()}
          >
            {copied ? (
              <>
                <Check size={14} strokeWidth={2} aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>Copy Link</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
