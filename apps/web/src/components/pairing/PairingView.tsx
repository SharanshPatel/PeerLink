import { useState } from 'react';
import { ClipboardPaste, Link2, MonitorSmartphone, QrCode } from 'lucide-react';
import { useIsMobile } from '../../hooks/useIsMobile';
import { triggerHaptic } from '../../utils/haptics';
import { Button } from '../ui/Button';
import { RoomCodeInput } from './RoomCodeInput';

export interface PairingViewProps {
  initialized: boolean;
  busyAction: string | null;
  mobileTab?: 'create' | 'join';
  onMobileTabChange?: (tab: 'create' | 'join') => void;
  onCreateRoom: () => void;
  onJoinByCode: (code: string) => void;
  onJoinByLink: (linkOrToken: string) => void;
}

export function PairingView({
  initialized,
  busyAction,
  mobileTab = 'create',
  onMobileTabChange,
  onCreateRoom,
  onJoinByCode,
  onJoinByLink
}: PairingViewProps) {
  const isMobile = useIsMobile();
  const [roomCode, setRoomCode] = useState('');
  const [inviteInput, setInviteInput] = useState('');
  const [joinMethod, setJoinMethod] = useState<'code' | 'link'>('code');

  const handlePasteLink = async () => {
    try {
      const text = await navigator.clipboard?.readText();
      if (text) {
        triggerHaptic('tap');
        setInviteInput(text.trim());
      }
    } catch {
      // Clipboard read not granted
    }
  };

  if (isMobile) {
    return (
      <section aria-labelledby="pairing-heading" style={{ marginBottom: 24 }}>
        <div style={{ marginBottom: 16 }}>
          <h1 id="pairing-heading" className="type-h1" style={{ marginBottom: 6 }}>
            Share directly.
          </h1>
          <p className="type-body text-muted" style={{ margin: 0 }}>
            Start a private room to send, or join a peer with a code or link.
          </p>
        </div>

        {/* Dedicated Mobile Primary Task Switcher */}
        <div
          className="segmented-control"
          role="tablist"
          aria-label="Pairing mode"
          style={{ marginBottom: 16 }}
        >
          <button
            type="button"
            role="tab"
            className="segmented-tab"
            aria-selected={mobileTab === 'create'}
            onClick={() => {
              triggerHaptic('tap');
              onMobileTabChange?.('create');
            }}
          >
            <QrCode size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>Create Room</span>
          </button>
          <button
            type="button"
            role="tab"
            className="segmented-tab"
            aria-selected={mobileTab === 'join'}
            onClick={() => {
              triggerHaptic('tap');
              onMobileTabChange?.('join');
            }}
          >
            <MonitorSmartphone size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>Join Room</span>
          </button>
        </div>

        {mobileTab === 'create' ? (
          <article className="neu-card" style={{ padding: 20, display: 'grid', gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <QrCode size={22} strokeWidth={1.75} style={{ color: 'var(--primary)' }} aria-hidden="true" />
              <h2 className="type-h4">Create Sharing Room</h2>
            </div>
            <p className="type-body text-muted" style={{ margin: 0 }}>
              Generates a 30-minute private room with a scannable QR code and short room code. Nothing is uploaded to cloud storage.
            </p>
            <Button
              variant="primary"
              fullWidthMobile
              data-testid="create-room-btn"
              disabled={!initialized || busyAction !== null}
              loading={busyAction === 'create'}
              onClick={onCreateRoom}
            >
              <QrCode size={18} strokeWidth={2} aria-hidden="true" />
              <span>Create Room</span>
            </Button>
          </article>
        ) : (
          <div className="neu-card" style={{ padding: 20, display: 'grid', gap: 16 }}>
            <div className="segmented-control" role="tablist" aria-label="Join method">
              <button
                type="button"
                role="tab"
                className="segmented-tab"
                aria-selected={joinMethod === 'code'}
                onClick={() => {
                  triggerHaptic('tap');
                  setJoinMethod('code');
                }}
              >
                <MonitorSmartphone size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>Room Code</span>
              </button>
              <button
                type="button"
                role="tab"
                className="segmented-tab"
                aria-selected={joinMethod === 'link'}
                onClick={() => {
                  triggerHaptic('tap');
                  setJoinMethod('link');
                }}
              >
                <Link2 size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>Invite Link</span>
              </button>
            </div>

            {joinMethod === 'code' ? (
              <form
                style={{ display: 'grid', gap: 14 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (roomCode.trim()) onJoinByCode(roomCode.trim());
                }}
              >
                <RoomCodeInput
                  value={roomCode}
                  onChange={setRoomCode}
                  disabled={busyAction !== null}
                />
                <Button
                  type="submit"
                  variant="primary"
                  fullWidthMobile
                  data-testid="join-code-btn"
                  disabled={!roomCode.trim() || busyAction !== null}
                  loading={busyAction === 'join-code'}
                >
                  <span>Request Access</span>
                </Button>
              </form>
            ) : (
              <form
                style={{ display: 'grid', gap: 14 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (inviteInput.trim()) onJoinByLink(inviteInput.trim());
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <label htmlFor="invite-link-field" className="type-label text-muted">
                      Invitation URL or Token
                    </label>
                    {typeof navigator !== 'undefined' && Boolean(navigator.clipboard?.readText) && (
                      <button
                        type="button"
                        className="type-caption"
                        onClick={() => void handlePasteLink()}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--text-link)',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '4px 6px'
                        }}
                      >
                        <ClipboardPaste size={13} strokeWidth={2} aria-hidden="true" />
                        <span>Paste</span>
                      </button>
                    )}
                  </div>
                  <input
                    id="invite-link-field"
                    type="url"
                    inputMode="url"
                    enterKeyHint="go"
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
                  variant="primary"
                  fullWidthMobile
                  data-testid="join-link-btn"
                  disabled={!inviteInput.trim() || busyAction !== null}
                  loading={busyAction === 'join-link'}
                >
                  <Link2 size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>Connect via Link</span>
                </Button>
              </form>
            )}
          </div>
        )}
      </section>
    );
  }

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
              type="url"
              inputMode="url"
              enterKeyHint="go"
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
