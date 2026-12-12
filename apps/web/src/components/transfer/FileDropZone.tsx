import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '../ui/Button';

export interface FileDropZoneProps {
  connected: boolean;
  onSelectFiles: (files: FileList | null) => void;
}

export function FileDropZone({ connected, onSelectFiles }: FileDropZoneProps) {
  const [dragActive, setDragActive] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  return (
    <section
      className="neu-card"
      style={{ padding: 24, marginBottom: 20 }}
      aria-labelledby="send-files-heading"
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
        <div>
          <h2 id="send-files-heading" className="type-h3">
            Send Files
          </h2>
          <p className="type-body-sm text-muted" style={{ margin: '4px 0 0' }}>
            {connected
              ? 'Files transfer directly via encrypted WebRTC chunks with SHA-256 verification.'
              : 'Waiting for WebRTC peer connection before starting new transfers.'}
          </p>
        </div>
      </div>

      <div
        className="drop-zone"
        data-testid="file-drop-zone"
        data-active={dragActive ? 'true' : 'false'}
        onDragOver={(e) => {
          e.preventDefault();
          if (connected) setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (connected) {
            onSelectFiles(e.dataTransfer.files);
          }
        }}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          data-testid="file-input"
          disabled={!connected}
          className="sr-only"
          id="peerlink-file-picker"
          onChange={(e) => {
            onSelectFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <Upload
          size={24}
          strokeWidth={1.75}
          style={{ color: connected ? 'var(--primary)' : 'var(--text-muted)', marginBottom: 8 }}
          aria-hidden="true"
        />
        <p className="type-body" style={{ margin: '0 0 12px', fontWeight: 500 }}>
          {dragActive
            ? 'Drop files to initiate transfer'
            : connected
              ? 'Drag and drop files here, or browse from your device'
              : 'Connect a peer device to enable file selection'}
        </p>
        <Button
          variant="primary"
          disabled={!connected}
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={16} strokeWidth={2} aria-hidden="true" />
          <span>Choose Files</span>
        </Button>
      </div>
    </section>
  );
}
