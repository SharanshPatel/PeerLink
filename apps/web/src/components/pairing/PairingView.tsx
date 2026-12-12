import { useState } from 'react';
import { Link2, MonitorSmartphone, QrCode } from 'lucide-react';
import { Button } from '../ui/Button';
import { RoomCodeInput } from './RoomCodeInput';

export interface PairingViewProps {
  initialized: boolean;
  busyAction: string | null;
  onCreateRoom: () => void;
  onJoinByCode: (code: string) => void;
  onJoinByLink: (linkOrToken: string) => void;
}

export function PairingView({
  initialized,
  busyAction,
  onCreateRoom,
  onJoinByCode,
  onJoinByLink
}: PairingViewProps) {
  const [roomCode, setRoomCode] = useState('');
  const [inviteInput, setInviteInput] = useState('');

  return (
    <section aria-labelledby="pairing-heading" style={{ marginBottom: 32 }}>
      <div style={{ marginBottom: 20 }}>
        <h1 id="pairing-heading" className="type-h1" style={{ marginBottom: 6 }}>
          Share directly. Resume reliably.
        </h1>
        <p className="type-body-lg text-muted" style={{ margin: 0, maxWidth: 680 }}>
          Create a temporary two-device room or join an active invitation via QR code, link, or room code.
        </p>
      </div>

      <div className="pairing-grid">
        {/* Create Room */}
        <article className="neu-card" style={{ padding: 24, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <QrCode size={20} strokeWidth={1.75} style={{ color: 'var(--primary)' }} aria-hidden="true" />
              <h2 className="type-h4">Create Sharing Room</h2>
            </div>
            <p className="type-body-sm text-muted" style={{ margin: 0 }}>
              Generates a 30-minute private room with a QR code, shareable link, and short pairing code. Creator approval is required before connecting.
            </p>
          </div>
          <Button
            variant="primary"
            fullWidthMobile
            data-testid="create-room-btn"
            disabled={!initialized || busyAction !== null}
            loading={busyAction === 'create'}
            onClick={onCreateRoom}
          >
            <QrCode size={16} strokeWidth={2} aria-hidden="true" />
            <span>Create Room</span>
          </Button>
        </article>

        {/* Join via Room Code */}
        <form
          className="neu-card"
          style={{ padding: 24, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (roomCode.trim()) onJoinByCode(roomCode.trim());
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <MonitorSmartphone size={20} strokeWidth={1.75} style={{ color: 'var(--primary)' }} aria-hidden="true" />
              <h2 className="type-h4">Join with Room Code</h2>
            </div>
            <RoomCodeInput
              value={roomCode}
              onChange={setRoomCode}
              disabled={busyAction !== null}
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            fullWidthMobile
            data-testid="join-code-btn"
            disabled={!roomCode.trim() || busyAction !== null}
            loading={busyAction === 'join-code'}
          >
            <span>Request Access</span>
          </Button>
        </form>

        {/* Join via Invite Link */}
        <form
          className="neu-card"
          style={{ padding: 24, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (inviteInput.trim()) onJoinByLink(inviteInput.trim());
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <Link2 size={20} strokeWidth={1.75} style={{ color: 'var(--primary)' }} aria-hidden="true" />
              <h2 className="type-h4">Join with Invitation Link</h2>
            </div>
            <label htmlFor="invite-link-field" className="type-label text-muted" style={{ display: 'block', marginBottom: 6 }}>
              Invitation URL or Token
            </label>
            <input
              id="invite-link-field"
              type="text"
              className="input-field"
              data-testid="invite-link-input"
              placeholder="Paste invite URL or token"
              value={inviteInput}
              disabled={busyAction !== null}
              onChange={(e) => setInviteInput(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            fullWidthMobile
            data-testid="join-link-btn"
            disabled={!inviteInput.trim() || busyAction !== null}
            loading={busyAction === 'join-link'}
          >
            <Link2 size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>Connect via Link</span>
          </Button>
        </form>
      </div>
    </section>
  );
}
