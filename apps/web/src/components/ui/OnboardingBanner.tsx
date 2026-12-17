import { useState } from 'react';
import { QrCode, ShieldCheck, Upload, X } from 'lucide-react';
import { Button } from './Button';

const ONBOARDING_KEY = 'peerlink-onboarding-dismissed-v1';

export function OnboardingBanner() {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.localStorage.getItem(ONBOARDING_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(ONBOARDING_KEY, '1');
    } catch {
      // ignore
    }
  };

  return (
    <section
      className="neu-card-sm"
      aria-label="Quick introduction"
      style={{
        padding: '14px 16px',
        marginBottom: 16,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 12
      }}
    >
      <div style={{ display: 'grid', gap: 8 }}>
        <div className="type-label" style={{ color: 'var(--text-heading)', fontWeight: 600 }}>
          3-Step Direct Sharing — No Accounts Required
        </div>
        <div
          className="type-body-sm text-muted"
          style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <QrCode size={15} strokeWidth={1.75} style={{ color: 'var(--primary)' }} aria-hidden="true" />
            1. Create or scan QR
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={15} strokeWidth={1.75} style={{ color: 'var(--primary)' }} aria-hidden="true" />
            2. Approve peer
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Upload size={15} strokeWidth={1.75} style={{ color: 'var(--primary)' }} aria-hidden="true" />
            3. Send &amp; resume anytime
          </span>
        </div>
      </div>

      <Button
        variant="secondary"
        size="sm"
        aria-label="Dismiss quick guide"
        onClick={handleDismiss}
        style={{ flexShrink: 0 }}
      >
        <X size={15} strokeWidth={2} aria-hidden="true" />
      </Button>
    </section>
  );
}
