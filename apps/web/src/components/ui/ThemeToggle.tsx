import { Laptop, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemeMode } from '../../providers/theme-provider';

const OPTIONS: Array<{ mode: ThemeMode; label: string; Icon: typeof Sun }> = [
  { mode: 'light', label: 'Light', Icon: Sun },
  { mode: 'dark', label: 'Dark', Icon: Moon },
  { mode: 'system', label: 'System', Icon: Laptop }
];

export function ThemeToggle() {
  const { mode, setMode } = useTheme();

  return (
    <div
      className="neu-inset"
      role="group"
      aria-label="Color theme"
      data-testid="theme-selector"
      style={{
        display: 'inline-flex',
        padding: 4,
        gap: 4,
        borderRadius: 'var(--radius-button)'
      }}
    >
      {OPTIONS.map(({ mode: itemMode, label, Icon }) => {
        const active = mode === itemMode;
        return (
          <button
            key={itemMode}
            type="button"
            data-testid={`theme-btn-${itemMode}`}
            aria-pressed={active}
            onClick={() => setMode(itemMode)}
            className={`btn btn-sm ${active ? 'neu-selected' : ''}`}
            style={{
              minHeight: 30,
              padding: '0 10px',
              borderRadius: 'var(--radius-input-sm)',
              borderColor: active ? 'var(--primary)' : 'transparent',
              backgroundColor: active ? 'var(--primary-soft)' : 'transparent',
              color: 'var(--text-heading)',
              boxShadow: active ? 'var(--sh-pressed)' : 'none'
            }}
          >
            <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
