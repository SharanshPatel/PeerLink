import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, File as FileIcon, Layers, Menu, Save, Upload } from 'lucide-react';
import { TransferStatus } from '@peerlink/protocol';
import type { TransferSnapshot } from '@peerlink/transfer';
import { TransferCard } from './TransferCard';

export type TransferFilterMode = 'all' | 'sending' | 'receiving' | 'to_save';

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

function isReceivingInFlight(t: TransferSnapshot): boolean {
  return (
    t.direction === 'receive' &&
    t.status !== TransferStatus.COMPLETED &&
    t.status !== TransferStatus.CANCELLED
  );
}

function isToBeSaved(t: TransferSnapshot): boolean {
  return (
    t.direction === 'receive' &&
    t.status === TransferStatus.COMPLETED &&
    !t.stagingCleared
  );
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
  const [filter, setFilter] = useState<TransferFilterMode>('all');
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (menuWrapperRef.current && !menuWrapperRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const counts = useMemo(() => {
    let sending = 0;
    let receiving = 0;
    let toSave = 0;
    for (const t of transfers) {
      if (t.direction === 'send') sending++;
      else if (isReceivingInFlight(t)) receiving++;
      else if (isToBeSaved(t)) toSave++;
    }
    return { all: transfers.length, sending, receiving, to_save: toSave };
  }, [transfers]);

  const filteredTransfers = useMemo(() => {
    switch (filter) {
      case 'sending':
        return transfers.filter((t) => t.direction === 'send');
      case 'receiving':
        return transfers.filter(isReceivingInFlight);
      case 'to_save':
        return transfers.filter(isToBeSaved);
      default:
        return transfers;
    }
  }, [transfers, filter]);

  const filterOptions: Array<{
    key: TransferFilterMode;
    label: string;
    count: number;
    icon: typeof Layers;
  }> = [
    { key: 'all', label: 'All', count: counts.all, icon: Layers },
    { key: 'sending', label: 'Sending', count: counts.sending, icon: Upload },
    { key: 'receiving', label: 'Receiving', count: counts.receiving, icon: Download },
    { key: 'to_save', label: 'To Be Saved', count: counts.to_save, icon: Save }
  ];

  const activeOption = filterOptions.find((o) => o.key === filter) ?? filterOptions[0]!;

  return (
    <section aria-labelledby="transfers-heading" aria-live="polite">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 14,
          flexWrap: 'wrap'
        }}
      >
        <h2 id="transfers-heading" className="type-h3">
          Transfers &amp; Recovery
        </h2>

        <div className="filter-menu-wrapper" ref={menuWrapperRef}>
          <span className="type-label text-muted tabular-nums">
            {filter === 'all'
              ? `${counts.all} ${counts.all === 1 ? 'session' : 'sessions'}`
              : `${activeOption.label}: ${activeOption.count} of ${counts.all}`}
          </span>

          <button
            type="button"
            className="btn neu-button btn-sm"
            data-testid="transfers-filter-menu-btn"
            aria-label="Filter transfers"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((prev) => !prev)}
            style={{ minWidth: 44, minHeight: 44, padding: '0 10px' }}
          >
            <Menu size={18} strokeWidth={2} aria-hidden="true" />
            <span className="type-caption">{activeOption.label}</span>
          </button>

          {menuOpen && (
            <div
              role="menu"
              aria-label="Filter transfers by status"
              className="filter-menu-popover"
              data-testid="transfers-filter-menu"
            >
              {filterOptions.map((opt) => {
                const Icon = opt.icon;
                const selected = filter === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    data-testid={`transfers-filter-${opt.key}`}
                    className="filter-menu-item"
                    onClick={() => {
                      setFilter(opt.key);
                      setMenuOpen(false);
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Icon size={15} strokeWidth={1.9} aria-hidden="true" />
                      <span>{opt.label}</span>
                    </span>
                    <span className="filter-count-pill tabular-nums">{opt.count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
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
      ) : filteredTransfers.length === 0 ? (
        <div className="neu-card" style={{ padding: 28, textAlign: 'center' }}>
          <p className="type-body-sm text-muted" style={{ margin: '0 0 12px' }}>
            No files in <strong>{activeOption.label}</strong> right now.
          </p>
          <button
            type="button"
            className="btn neu-button btn-sm"
            onClick={() => setFilter('all')}
          >
            Show All ({counts.all})
          </button>
        </div>
      ) : (
        <div className="transfer-grid">
          {filteredTransfers.map((t) => (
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
