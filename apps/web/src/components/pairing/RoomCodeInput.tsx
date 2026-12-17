import { ClipboardPaste } from 'lucide-react';
import { normalizeRoomCode } from '@peerlink/shared';
import { triggerHaptic } from '../../utils/haptics';

export interface RoomCodeInputProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

export function RoomCodeInput({ value, onChange, disabled }: RoomCodeInputProps) {
  const handlePasteButton = async () => {
    try {
      const text = await navigator.clipboard?.readText();
      if (text) {
        triggerHaptic('tap');
        onChange(normalizeRoomCode(text));
      }
    } catch {
      // Clipboard read permission denied
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <label htmlFor="room-code-field" className="type-label text-muted">
          8-Character Room Code
        </label>
        {typeof navigator !== 'undefined' && Boolean(navigator.clipboard?.readText) && (
          <button
            type="button"
            className="type-caption"
            onClick={() => void handlePasteButton()}
            disabled={disabled}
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
        id="room-code-field"
        type="text"
        inputMode="text"
        enterKeyHint="go"
        autoCapitalize="characters"
        autoCorrect="off"
        data-testid="room-code-input"
        className="input-field input-room-code"
        placeholder="ABCD-EFGH"
        maxLength={9}
        value={value}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '');
          onChange(raw);
        }}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData('text');
          if (pasted) {
            e.preventDefault();
            onChange(normalizeRoomCode(pasted));
          }
        }}
      />
    </div>
  );
}
