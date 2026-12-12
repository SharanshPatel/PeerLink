import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { TransferSnapshot } from '@peerlink/transfer';
import { usePeerLink } from '../hooks/usePeerLink';
import { AppShell } from './layout/AppShell';
import { PairingView } from './pairing/PairingView';
import { ConnectionStatusPanel } from './room/ConnectionStatusPanel';
import { FileDropZone } from './transfer/FileDropZone';
import { TransferDashboard } from './transfer/TransferDashboard';
import { ConfirmDialog } from './ui/ConfirmDialog';

export function PeerLinkApp() {
  const { client, state } = usePeerLink();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [lanIp, setLanIp] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [uiNotice, setUiNotice] = useState<string | null>(null);
  const [confirmTerminateOpen, setConfirmTerminateOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<TransferSnapshot | null>(null);
  const autoJoinedInviteRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const host = window.location.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') return;
    const apiBase = import.meta.env.VITE_API_URL || '';
    fetch(`${apiBase}/api/network-info`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { lanIps?: string[] } | null) => {
        if (data?.lanIps?.[0]) {
          setLanIp(data.lanIps[0]);
        }
      })
      .catch(() => undefined);
  }, []);

  const shareOrigin = (() => {
    if (typeof window === 'undefined') return '';
    const { hostname, port, protocol, origin } = window.location;
    if ((hostname === 'localhost' || hostname === '127.0.0.1') && lanIp) {
      return `${protocol}//${lanIp}${port ? `:${port}` : ''}`;
    }
    return origin;
  })();

  const inviteUrl =
    state.inviteToken && shareOrigin
      ? `${shareOrigin}/?invite=${encodeURIComponent(state.inviteToken)}`
      : null;

  useEffect(() => {
    if (!inviteUrl) {
      setQrDataUrl(null);
      return;
    }
    void QRCode.toDataURL(inviteUrl, {
      width: 200,
      margin: 1,
      color: { dark: '#0A2947', light: '#FFFFFF' }
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(null));
  }, [inviteUrl]);

  useEffect(() => {
    if (!state.initialized || state.room || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get('invite');
    if (token && autoJoinedInviteRef.current !== token) {
      autoJoinedInviteRef.current = token;
      void client.joinByInviteToken(token).catch((err) => {
        setUiNotice(err instanceof Error ? err.message : 'Failed to join via invitation link.');
      });
    }
  }, [client, state.initialized, state.room]);

  const runAction = async (label: string, fn: () => Promise<unknown>) => {
    setBusyAction(label);
    setUiNotice(null);
    try {
      await fn();
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleJoinByLink = (raw: string) => {
    let token = raw;
    try {
      const parsed = new URL(raw);
      token = parsed.searchParams.get('invite') ?? raw;
    } catch {
      // Raw token entered directly
    }
    void runAction('join-link', () => client.joinByInviteToken(token));
  };

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    void runAction('send-files', () => client.sendFiles(files));
  };

  const isPeerConnected = state.transportState === 'connected';

  return (
    <AppShell
      state={state}
      uiNotice={uiNotice}
      onDismissError={() => {
        setUiNotice(null);
        client.clearError();
      }}
    >
      {!state.room ? (
        <>
          <PairingView
            initialized={state.initialized}
            busyAction={busyAction}
            onCreateRoom={() => void runAction('create', () => client.createRoom())}
            onJoinByCode={(code) =>
              void runAction('join-code', () => client.joinByRoomCode(code))
            }
            onJoinByLink={handleJoinByLink}
          />
          {state.transfers.length > 0 && (
            <TransferDashboard
              transfers={state.transfers}
              isPeerConnected={isPeerConnected}
              onAccept={(id) => void runAction('accept', () => client.acceptTransfer(id))}
              onReject={(id) => void runAction('reject-tx', () => client.rejectTransfer(id))}
              onPause={(id) => void runAction('pause', () => client.pauseTransfer(id))}
              onResume={(id) => void runAction('resume', () => client.resumeTransfer(id))}
              onRequestCancel={(t) => setCancelTarget(t)}
              onReattachFile={(id, file) =>
                void runAction('reattach', () => client.attachSenderFileForRecovery(id, file))
              }
              onSaveFile={(id) =>
                void runAction('save', () => client.saveCompletedTransfer(id))
              }
            />
          )}
        </>
      ) : (
        <div className="dashboard-grid">
          <ConnectionStatusPanel
            room={state.room}
            role={state.role}
            inviteUrl={inviteUrl}
            qrDataUrl={qrDataUrl}
            pendingApprovalSessionId={state.pendingApprovalSessionId}
            transportState={state.transportState}
            pathType={state.pathType}
            rttMs={state.rttMs}
            busyAction={busyAction}
            onApproveParticipant={(sid) =>
              void runAction('approve', () => client.approveParticipant(sid))
            }
            onRejectParticipant={(sid) =>
              void runAction('reject', () => client.rejectParticipant(sid))
            }
            onExtendRoom={() => void runAction('extend', () => client.extendRoom())}
            onReconnectWebRtc={() =>
              void runAction('reconnect', () => client.reconnectPeerTransport())
            }
            onRequestTerminate={() => setConfirmTerminateOpen(true)}
          />

          <div>
            <FileDropZone
              connected={isPeerConnected}
              onSelectFiles={handleFilesSelected}
            />
            <TransferDashboard
              transfers={state.transfers}
              isPeerConnected={isPeerConnected}
              onAccept={(id) => void runAction('accept', () => client.acceptTransfer(id))}
              onReject={(id) => void runAction('reject-tx', () => client.rejectTransfer(id))}
              onPause={(id) => void runAction('pause', () => client.pauseTransfer(id))}
              onResume={(id) => void runAction('resume', () => client.resumeTransfer(id))}
              onRequestCancel={(t) => setCancelTarget(t)}
              onReattachFile={(id, file) =>
                void runAction('reattach', () => client.attachSenderFileForRecovery(id, file))
              }
              onSaveFile={(id) =>
                void runAction('save', () => client.saveCompletedTransfer(id))
              }
            />
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmTerminateOpen}
        title="Terminate Sharing Room?"
        description="Terminating this room will close the active peer connection and invalidate all pending invitations. Eligible interrupted transfers remain stored locally for 24 hours."
        confirmLabel="Terminate Room"
        destructive
        onCancel={() => setConfirmTerminateOpen(false)}
        onConfirm={() => {
          setConfirmTerminateOpen(false);
          void runAction('terminate', () => client.terminateRoom());
        }}
      />

      <ConfirmDialog
        open={cancelTarget !== null}
        title="Cancel File Transfer?"
        description={
          cancelTarget
            ? `Cancelling "${cancelTarget.fileName}" will delete any locally persisted recovery chunks for this transfer.`
            : ''
        }
        confirmLabel="Cancel Transfer"
        destructive
        onCancel={() => setCancelTarget(null)}
        onConfirm={() => {
          const target = cancelTarget;
          setCancelTarget(null);
          if (target) {
            void runAction('cancel', () => client.cancelTransfer(target.transferId));
          }
        }}
      />
    </AppShell>
  );
}
