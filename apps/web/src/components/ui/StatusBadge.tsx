import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Info,
  PauseCircle,
  WifiOff
} from 'lucide-react';

export type SemanticTone =
  | 'connected'
  | 'pending'
  | 'delayed'
  | 'error'
  | 'disconnected'
  | 'info';

export interface StatusBadgeProps {
  tone: SemanticTone;
  label: string;
  testId?: string;
}

export function StatusBadge({ tone, label, testId }: StatusBadgeProps) {
  const Icon =
    tone === 'connected'
      ? CheckCircle2
      : tone === 'error'
        ? AlertCircle
        : tone === 'delayed'
          ? PauseCircle
          : tone === 'disconnected'
            ? WifiOff
            : tone === 'info'
              ? Info
              : Clock;

  return (
    <span className={`status-pill status-${tone}`}>
      <span className="status-dot" aria-hidden="true" />
      <Icon size={14} strokeWidth={2} aria-hidden="true" />
      <span data-testid={testId}>{label}</span>
    </span>
  );
}
