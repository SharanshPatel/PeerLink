import { normalizeRoomCode } from '@peerlink/shared';

export interface RoomCodeInputProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

export function RoomCodeInput({ value, onChange, disabled }: RoomCodeInputProps) {
  return (
    <div>
      <label htmlFor="room-code-field" className="type-label text-muted" style={{ display: 'block', marginBottom: 6 }}>
        8-Character Room Code
      </label>
      <input
        id="room-code-field"
        type="text"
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
