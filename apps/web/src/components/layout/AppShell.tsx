import { AlertCircle, MonitorSmartphone, Network, ShieldCheck, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PeerLinkClientSnapshot } from '@peerlink/core';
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
  const errorText = uiNotice ?? state.lastError?.message ?? null;

  return (
    <div className="app-container">
      <header className="neu-panel app-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            className="neu-card-sm"
            style={{
              width: 40,
              height: 40,
              display: 'grid',
              placeItems: 'center',
              color: 'var(--primary)'
            }}
            aria-hidden="true"
          >
            <Network size={20} strokeWidth={1.75} />
          </div>
          <div>
            <div
              className="font-editorial"
              style={{ fontSize: 22, letterSpacing: '-0.01em', lineHeight: 1.1 }}
            >
              PeerLink
            </div>
            <div className="type-caption text-muted">
              Direct WebRTC File Transfer &middot; Resumable V1
            </div>
          </div>
        </div>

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
      </header>

      {/* Capability & Storage Diagnostics Strip */}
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
