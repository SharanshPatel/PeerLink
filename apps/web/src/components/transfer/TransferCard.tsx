import {
  CheckCircle2,
  Download,
  File as FileIcon,
  Pause,
  Play,
  ShieldCheck,
  Upload,
  X
} from 'lucide-react';
import { TransferStatus } from '@peerlink/protocol';
import { formatBytes, formatDuration } from '@peerlink/shared';
import type { TransferSnapshot } from '@peerlink/transfer';
import { Button } from '../ui/Button';
import { StatusBadge, type SemanticTone } from '../ui/StatusBadge';
import { TransferProgress } from './TransferProgress';

export interface TransferCardProps {
  transfer: TransferSnapshot;
  isPeerConnected: boolean;
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRequestCancel: (transfer: TransferSnapshot) => void;
  onReattachFile: (id: string, file: File) => void;
  onSaveFile: (id: string) => void;
}

function getStatusTone(status: TransferStatus): SemanticTone {
  switch (status) {
    case TransferStatus.COMPLETED:
      return 'connected';
    case TransferStatus.TRANSFERRING:
    case TransferStatus.VERIFYING:
      return 'info';
    case TransferStatus.PAUSED:
    case TransferStatus.INTERRUPTED:
      return 'delayed';
    case TransferStatus.FAILED:
    case TransferStatus.CANCELLED:
      return 'error';
    default:
      return 'pending';
  }
}

export function TransferCard({
  transfer: t,
  isPeerConnected,
  onAccept,
  onReject,
  onPause,
  onResume,
  onRequestCancel,
  onReattachFile,
  onSaveFile
}: TransferCardProps) {
  const DirectionIcon = t.direction === 'send' ? Upload : Download;

  return (
    <article
      className="neu-card"
      data-testid={`transfer-item-${t.fileName}`}
      style={{ padding: 20, display: 'grid', gap: 14 }}
    >
      {/* Header Row */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 12,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0, flex: 1 }}>
          <div
            className="neu-card-sm"
            style={{
              width: 38,
              height: 38,
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
              color: 'var(--primary)'
            }}
            aria-hidden="true"
          >
            <FileIcon size={18} strokeWidth={1.75} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h3 className="type-h4 truncate-filename" style={{ fontSize: 16, marginBottom: 4 }}>
              {t.fileName}
            </h3>
            <div
              className="type-caption text-muted tabular-nums"
              style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <DirectionIcon size={13} strokeWidth={1.75} aria-hidden="true" />
                {t.direction === 'send' ? 'Outgoing' : 'Incoming'}
              </span>
              <span>&middot;</span>
              <span>{formatBytes(t.fileSize)}</span>
              <span>&middot;</span>
              <span>
                Chunks {t.persistedChunks}/{t.totalChunks}
              </span>
            </div>
          </div>
        </div>

        <StatusBadge
          tone={getStatusTone(t.status)}
          label={t.status}
          testId={`transfer-status-${t.fileName}`}
        />
      </div>

      {/* Progress Bar */}
      <TransferProgress
        transferredBytes={t.transferredBytes}
        fileSize={t.fileSize}
        percentage={t.percentage}
        status={t.status}
        fileName={t.fileName}
      />

      {/* Live Telemetry Row */}
      <div
        className="neu-inset type-caption text-muted tabular-nums"
        style={{
          padding: '8px 12px',
          display: 'flex',
          gap: 16,
          flexWrap: 'wrap',
          justifyContent: 'space-between'
        }}
      >
        <span>Remaining: <strong>{formatBytes(t.remainingBytes)}</strong></span>
        <span>Current: <strong>{formatBytes(t.currentSpeedBps)}/s</strong></span>
        <span>Average: <strong>{formatBytes(t.averageSpeedBps)}/s</strong></span>
        <span>ETA: <strong>{formatDuration(t.etaSeconds ?? 0)}</strong></span>
      </div>

      {/* Integrity Digest Banner */}
      {t.verifiedSha256 && (
        <div
          className="neu-card-sm"
          data-testid={`transfer-sha-${t.fileName}`}
          style={{
            padding: '10px 12px',
            borderColor: 'var(--status-connected)',
            backgroundColor: 'var(--status-connected-bg)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap'
          }}
        >
          <ShieldCheck size={16} strokeWidth={2} style={{ color: 'var(--status-connected)' }} aria-hidden="true" />
          <span className="type-caption" style={{ fontWeight: 600 }}>
            SHA-256 Verified:
          </span>
          <code className="type-caption truncate-filename">{t.verifiedSha256}</code>
        </div>
      )}

      {/* Error Message */}
      {t.errorMessage && (
        <div
          role="status"
          className="type-body-sm"
          style={{
            padding: '8px 12px',
            borderRadius: 'var(--radius-input-sm)',
            border: '1px solid var(--status-error)',
            backgroundColor: 'var(--status-error-bg)',
            color: 'var(--status-error)'
          }}
        >
          <strong>{t.errorCode}:</strong> {t.errorMessage}
        </div>
      )}

      {/* Action Controls */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        {t.direction === 'receive' && t.status === TransferStatus.WAITING_APPROVAL && (
          <>
            <Button
              variant="primary"
              size="sm"
              data-testid={`accept-transfer-${t.fileName}`}
              onClick={() => onAccept(t.transferId)}
            >
              <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
              <span>Accept Transfer</span>
            </Button>
            <Button
              variant="destructive"
              size="sm"
              data-testid={`reject-transfer-${t.fileName}`}
              onClick={() => onReject(t.transferId)}
            >
              <X size={15} strokeWidth={2} aria-hidden="true" />
              <span>Reject</span>
            </Button>
          </>
        )}

        {t.status === TransferStatus.TRANSFERRING && (
          <Button
            variant="secondary"
            size="sm"
            data-testid={`pause-transfer-${t.fileName}`}
            onClick={() => onPause(t.transferId)}
          >
            <Pause size={15} strokeWidth={2} aria-hidden="true" />
            <span>Pause</span>
          </Button>
        )}

        {(t.status === TransferStatus.PAUSED || t.status === TransferStatus.INTERRUPTED) &&
          t.direction === 'send' &&
          t.needsSenderFileReattach && (
            <label className="type-body-sm" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>Re-select original file to resume:</span>
              <input
                type="file"
                data-testid={`reattach-file-${t.fileName}`}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onReattachFile(t.transferId, file);
                }}
              />
            </label>
          )}

        {(t.status === TransferStatus.PAUSED || t.status === TransferStatus.INTERRUPTED) &&
          !(t.direction === 'send' && t.needsSenderFileReattach) && (
            <Button
              variant="primary"
              size="sm"
              disabled={!isPeerConnected}
              data-testid={`resume-transfer-${t.fileName}`}
              onClick={() => onResume(t.transferId)}
            >
              <Play size={15} strokeWidth={2} aria-hidden="true" />
              <span>Resume</span>
            </Button>
          )}

        {t.status !== TransferStatus.COMPLETED && t.status !== TransferStatus.CANCELLED && (
          <Button
            variant="destructive"
            size="sm"
            data-testid={`cancel-transfer-${t.fileName}`}
            onClick={() => onRequestCancel(t)}
          >
            <X size={15} strokeWidth={2} aria-hidden="true" />
            <span>Cancel</span>
          </Button>
        )}

        {t.direction === 'receive' && t.status === TransferStatus.COMPLETED && (
          <Button
            variant={t.stagingCleared ? 'secondary' : 'primary'}
            size="sm"
            disabled={Boolean(t.stagingCleared)}
            data-testid={`save-transfer-${t.fileName}`}
            onClick={() => onSaveFile(t.transferId)}
          >
            {t.stagingCleared ? (
              <>
                <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
                <span>Saved &middot; Local buffer freed</span>
              </>
            ) : (
              <>
                <Download size={15} strokeWidth={2} aria-hidden="true" />
                <span>Save File</span>
              </>
            )}
          </Button>
        )}
      </div>
    </article>
  );
}
