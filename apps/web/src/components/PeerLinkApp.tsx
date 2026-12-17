import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ArrowLeftRight, QrCode, Upload } from 'lucide-react';
import type { TransferSnapshot } from '@peerlink/transfer';
import { usePeerLink } from '../hooks/usePeerLink';
import { useIsMobile } from '../hooks/useIsMobile';
import { triggerHaptic } from '../utils/haptics';
import { AppShell } from './layout/AppShell';
import { PairingView } from './pairing/PairingView';
import { ParticipantApprovalPanel } from './pairing/ParticipantApprovalPanel';
import { ConnectionStatusPanel } from './room/ConnectionStatusPanel';
import { FileDropZone } from './transfer/FileDropZone';
import { TransferDashboard } from './transfer/TransferDashboard';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { OnboardingBanner } from './ui/OnboardingBanner';
import { SkeletonDashboard } from './ui/SkeletonDashboard';

export function PeerLinkApp() {
  const { client, state } = usePeerLink();
  const isMobile = useIsMobile();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [lanIp, setLanIp] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [uiNotice, setUiNotice] = useState<string | null>(null);
  const [confirmTerminateOpen, setConfirmTerminateOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<TransferSnapshot | null>(null);
  const [mobilePairingTab, setMobilePairingTab] = useState<'create' | 'join'>('create');
  const [mobileRoomTab, setMobileRoomTab] = useState<'room' | 'transfers'>('room');
  const prevConnectedRef = useRef(false);
  const autoJoinedInviteRef = useRef<string | null>(null);
  const quickPickInputRef = useRef<HTMLInputElement | null>(null);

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
      ? `${shareOrigin}${window.location.pathname}?invite=${encodeURIComponent(state.inviteToken)}`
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
        triggerHaptic('error');
        setUiNotice(err instanceof Error ? err.message : 'Failed to join via invitation link.');
      });
    }
  }, [client, state.initialized, state.room]);

  // Automatically bring Transfers into focus on mobile as soon as WebRTC connects
  useEffect(() => {
    const isNowConnected = state.transportState === 'connected';
    if (isNowConnected && !prevConnectedRef.current) {
      triggerHaptic('success');
      setMobileRoomTab('transfers');
    }
    prevConnectedRef.current = isNowConnected;
  }, [state.transportState]);

  // Haptic alert when a participant requests approval
  useEffect(() => {
    if (state.pendingApprovalSessionId) {
      triggerHaptic('success');
    }
  }, [state.pendingApprovalSessionId]);

  const runAction = async (label: string, fn: () => Promise<unknown>) => {
    triggerHaptic('tap');
    setBusyAction(label);
    setUiNotice(null);
    try {
      await fn();
    } catch (err) {
      triggerHaptic('error');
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
    if (isMobile) setMobileRoomTab('transfers');
    void runAction('send-files', () => client.sendFiles(files));
  };

  const isPeerConnected = state.transportState === 'connected';

  const transferSection = (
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
      onSaveFile={(id) => void runAction('save', () => client.saveCompletedTransfer(id))}
    />
  );

  return (
    <AppShell
      state={state}
      uiNotice={uiNotice}
      onDismissError={() => {
        setUiNotice(null);
        client.clearError();
      }}
    >
      {!state.initialized ? (
        <SkeletonDashboard />
      ) : !state.room ? (
        <>
          <OnboardingBanner />
          <PairingView
            initialized={state.initialized}
            busyAction={busyAction}
            mobileTab={mobilePairingTab}
            onMobileTabChange={setMobilePairingTab}
            onCreateRoom={() => void runAction('create', () => client.createRoom())}
            onJoinByCode={(code) =>
              void runAction('join-code', () => client.joinByRoomCode(code))
            }
            onJoinByLink={handleJoinByLink}
          />
          {state.transfers.length > 0 && transferSection}
        </>
      ) : isMobile ? (
        <>
          {/* Surface pending approval immediately on mobile regardless of active tab */}
          {state.pendingApprovalSessionId && mobileRoomTab !== 'room' && (
            <div style={{ marginBottom: 16 }}>
              <ParticipantApprovalPanel
                participantSessionId={state.pendingApprovalSessionId}
                busy={busyAction !== null}
                onApprove={() =>
                  void runAction('approve', () =>
                    client.approveParticipant(state.pendingApprovalSessionId!)
                  )
                }
                onReject={() =>
                  void runAction('reject', () =>
                    client.rejectParticipant(state.pendingApprovalSessionId!)
                  )
                }
              />
            </div>
          )}

          {mobileRoomTab === 'room' ? (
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
          ) : (
            <div>
              <FileDropZone
                connected={isPeerConnected}
                onSelectFiles={handleFilesSelected}
              />
              {transferSection}
            </div>
          )}

          {/* Hidden quick picker for sticky thumb-zone Send button */}
          <input
            ref={quickPickInputRef}
            type="file"
            multiple
            className="sr-only"
            disabled={!isPeerConnected}
            onChange={(e) => {
              handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
          />

          {/* Sticky Thumb-Zone Bottom Bar */}
          <nav className="mobile-bottom-nav" aria-label="Room actions">
            <button
              type="button"
              className="mobile-nav-item"
              data-active={mobileRoomTab === 'transfers' ? 'true' : 'false'}
              onClick={() => {
                triggerHaptic('tap');
                setMobileRoomTab('transfers');
              }}
            >
              <ArrowLeftRight size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>Transfers ({state.transfers.length})</span>
            </button>

            <button
              type="button"
              className="mobile-nav-item mobile-nav-item-primary"
              disabled={!isPeerConnected}
              onClick={() => {
                triggerHaptic('tap');
                quickPickInputRef.current?.click();
              }}
            >
              <Upload size={18} strokeWidth={2} aria-hidden="true" />
              <span>Send Files</span>
            </button>

            <button
              type="button"
              className="mobile-nav-item"
              data-active={mobileRoomTab === 'room' ? 'true' : 'false'}
              onClick={() => {
                triggerHaptic('tap');
                setMobileRoomTab('room');
              }}
            >
              <QrCode size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>Room &amp; QR</span>
            </button>
          </nav>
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
            {transferSection}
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
