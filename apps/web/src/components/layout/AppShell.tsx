import { useState, type ReactNode } from 'react';
import {
  AlertCircle,
  Menu,
  MonitorSmartphone,
  Network,
  ShieldCheck,
  X
} from 'lucide-react';
import type { PeerLinkClientSnapshot } from '@peerlink/core';
import { useIsMobile } from '../../hooks/useIsMobile';
import { triggerHaptic } from '../../utils/haptics';
import { ThemeToggle } from '../ui/ThemeToggle';
import { StatusBadge, type SemanticTone } from '../ui/StatusBadge';
import { Button } from '../ui/Button';

export interface AppShellProps {
  state: PeerLinkClientSnapshot;
  uiNotice: string | null;
  onDismissError: () => void;
  children: ReactNode;
}

function getTransportTone(transportState: string): SemanticTone {
  switch (transportState) {
    case 'connected':
      return 'connected';
    case 'connecting':
    case 'initializing':
    case 'reconnecting':
      return 'pending';
    case 'failed':
      return 'error';
    default:
      return 'disconnected';
  }
}

export function AppShell({ state, uiNotice, onDismissError, children }: AppShellProps) {
  const isMobile = useIsMobile();
  const [menuOpen, setMenuOpen] = useState(false);
  const errorText = uiNotice ?? state.lastError?.message ?? null;

  return (
    <div className="app-container">
      <header className="neu-panel app-header">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: isMobile ? 8 : 12,
            minWidth: 0,
            flex: isMobile ? '1 1 auto' : undefined
          }}
        >
          <div
            className="neu-card-sm"
            style={{
              width: isMobile ? 36 : 40,
              height: isMobile ? 36 : 40,
              display: 'grid',
              placeItems: 'center',
              color: 'var(--primary)',
              flexShrink: 0
            }}
            aria-hidden="true"
          >
            <Network size={isMobile ? 18 : 20} strokeWidth={1.75} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div
              className="font-editorial"
              style={{
                fontSize: isMobile ? 18 : 22,
                letterSpacing: '-0.01em',
                lineHeight: 1.1,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              PeerLink
            </div>
            {!isMobile && (
              <div className="type-caption text-muted">
                Direct WebRTC File Transfer &middot; Resumable V1
              </div>
            )}
          </div>
        </div>

        {isMobile ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <StatusBadge
              tone={getTransportTone(state.transportState)}
              label={state.transportState}
              testId="transport-status"
            />
            <button
              type="button"
              className="btn neu-button"
              data-testid="mobile-menu-btn"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              onClick={() => {
                triggerHaptic('tap');
                setMenuOpen((prev) => !prev);
              }}
              style={{ width: 48, minHeight: 48, padding: 0, flexShrink: 0 }}
            >
              {menuOpen ? <X size={20} strokeWidth={2} /> : <Menu size={20} strokeWidth={2} />}
            </button>
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
              justifyContent: 'flex-end'
            }}
          >
            <StatusBadge
              tone={state.signalingConnected ? 'connected' : 'disconnected'}
              label={state.signalingConnected ? 'Signaling online' : 'Signaling offline'}
              testId="signaling-status"
            />
            <StatusBadge
              tone={getTransportTone(state.transportState)}
              label={state.transportState}
              testId="transport-status"
            />
            <ThemeToggle />
          </div>
        )}
      </header>

      {/* Mobile Collapsible Menu Drawer (Theme & Diagnostics hidden cleanly behind menu) */}
      {isMobile && menuOpen && (
        <nav
          aria-label="PeerLink settings and diagnostics"
          className="neu-card mobile-menu-panel"
          data-testid="mobile-menu-drawer"
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <span className="type-label text-muted">Appearance</span>
            <ThemeToggle />
          </div>

          <div className="neu-inset" style={{ padding: 12, display: 'grid', gap: 8 }} data-testid="capabilities-summary">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="type-label text-muted">Signaling</span>
              <StatusBadge
                tone={state.signalingConnected ? 'connected' : 'disconnected'}
                label={state.signalingConnected ? 'Online' : 'Offline'}
                testId="signaling-status"
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="type-label text-muted">Storage</span>
              <strong className="type-body-sm">
                {state.capabilities?.storageBackend?.toUpperCase() ?? 'Detecting'}
              </strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="type-label text-muted">Route</span>
              <strong className="type-body-sm" data-testid="transport-path">
                {state.pathType}
                {state.rttMs !== undefined ? ` (${state.rttMs} ms)` : ''}
              </strong>
            </div>
          </div>

          <div className="type-caption text-muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={14} strokeWidth={1.75} style={{ color: 'var(--primary)' }} aria-hidden="true" />
            <span>DTLS-Encrypted P2P &middot; 24h Local Recovery</span>
          </div>
        </nav>
      )}

      {/* Desktop Capability & Storage Diagnostics Strip */}
      {!isMobile && (
        <div
          className="neu-card-sm"
          data-testid="capabilities-summary"
          style={{
            padding: '10px 16px',
            marginBottom: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
            <span className="type-body-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={16} strokeWidth={1.75} style={{ color: 'var(--primary)' }} aria-hidden="true" />
              DTLS-Encrypted P2P
            </span>
            <span className="type-body-sm text-muted">
              Storage: <strong>{state.capabilities?.storageBackend?.toUpperCase() ?? 'Detecting'}</strong>
            </span>
            <span className="type-body-sm text-muted">
              Path: <strong data-testid="transport-path">{state.pathType}</strong>
              {state.rttMs !== undefined ? ` (${state.rttMs} ms)` : ''}
            </span>
          </div>
          <div className="type-caption text-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <MonitorSmartphone size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>2-Device Temporary Session &middot; 24h Local Recovery</span>
          </div>
        </div>
      )}

      {state.capabilities && !state.capabilities.supported && (
        <div
          role="alert"
          className="neu-card"
          style={{
            padding: 16,
            marginBottom: 20,
            borderColor: 'var(--status-error)',
            display: 'flex',
            alignItems: 'center',
            gap: 10
          }}
        >
          <AlertCircle size={18} strokeWidth={2} style={{ color: 'var(--status-error)' }} aria-hidden="true" />
          <div>
            <strong>Unsupported Browser Capabilities:</strong>{' '}
            {state.capabilities.missingReasons.join(' ')}
          </div>
        </div>
      )}

      {errorText && (
        <div
          role="alert"
          aria-live="assertive"
          data-testid="error-banner"
          className="neu-card-sm"
          style={{
            padding: '12px 16px',
            marginBottom: 20,
            borderColor: 'var(--status-error)',
            backgroundColor: 'var(--status-error-bg)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AlertCircle size={18} strokeWidth={2} style={{ color: 'var(--status-error)', flexShrink: 0 }} aria-hidden="true" />
            <span className="type-body-sm" style={{ color: 'var(--text-body)' }}>
              {errorText}
            </span>
          </div>
          <Button variant="secondary" size="sm" onClick={onDismissError} aria-label="Dismiss error">
            <X size={14} strokeWidth={2} aria-hidden="true" />
            <span>Dismiss</span>
          </Button>
        </div>
      )}

      {children}
    </div>
  );
}
