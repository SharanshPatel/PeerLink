import { File as FileIcon } from 'lucide-react';
import type { TransferSnapshot } from '@peerlink/transfer';
import { TransferCard } from './TransferCard';

export interface TransferDashboardProps {
  transfers: TransferSnapshot[];
  isPeerConnected: boolean;
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRequestCancel: (transfer: TransferSnapshot) => void;
  onReattachFile: (id: string, file: File) => void;
  onSaveFile: (id: string) => void;
}

export function TransferDashboard({
  transfers,
  isPeerConnected,
  onAccept,
  onReject,
  onPause,
  onResume,
  onRequestCancel,
  onReattachFile,
  onSaveFile
}: TransferDashboardProps) {
  return (
    <section aria-labelledby="transfers-heading" aria-live="polite">
      <div
        style={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 14
        }}
      >
        <h2 id="transfers-heading" className="type-h3">
          Transfers &amp; Recovery
        </h2>
        <span className="type-label text-muted tabular-nums">
          {transfers.length} {transfers.length === 1 ? 'session' : 'sessions'}
        </span>
      </div>

      {transfers.length === 0 ? (
        <div className="neu-card" style={{ padding: 32, textAlign: 'center' }}>
          <FileIcon
            size={24}
            strokeWidth={1.75}
            style={{ color: 'var(--text-muted)', marginBottom: 8 }}
            aria-hidden="true"
          />
          <h3 className="type-h4" style={{ marginBottom: 6 }}>
            No active transfers yet
          </h3>
          <p className="type-body-sm text-muted" style={{ margin: 0 }}>
            Send files once connected, or reconnect to resume an eligible interrupted transfer saved locally.
          </p>
        </div>
      ) : (
        <div className="transfer-grid">
          {transfers.map((t) => (
            <TransferCard
              key={t.transferId}
              transfer={t}
              isPeerConnected={isPeerConnected}
              onAccept={onAccept}
              onReject={onReject}
              onPause={onPause}
              onResume={onResume}
              onRequestCancel={onRequestCancel}
              onReattachFile={onReattachFile}
              onSaveFile={onSaveFile}
            />
          ))}
        </div>
      )}
    </section>
  );
}
