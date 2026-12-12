import { formatBytes } from '@peerlink/shared';
import type { TransferStatus } from '@peerlink/protocol';

export interface TransferProgressProps {
  transferredBytes: number;
  fileSize: number;
  percentage: number;
  status: TransferStatus;
  fileName: string;
}

export function TransferProgress({
  transferredBytes,
  fileSize,
  percentage,
  status,
  fileName
}: TransferProgressProps) {
  const clamped = Math.max(0, Math.min(100, percentage));

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          gap: 8,
          marginBottom: 6
        }}
      >
        <span className="type-body-sm tabular-nums" style={{ fontWeight: 500 }}>
          {formatBytes(transferredBytes)} / {formatBytes(fileSize)} &mdash; {clamped.toFixed(1)}%
        </span>
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-label={`Transfer progress for ${fileName}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clamped)}
      >
        <div
          className="progress-fill"
          data-status={status}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}
