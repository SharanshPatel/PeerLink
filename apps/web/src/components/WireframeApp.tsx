import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ParticipantRole, TransferStatus } from '@peerlink/protocol';
import { formatBytes, formatDuration } from '@peerlink/shared';
import { usePeerLink } from '../hooks/usePeerLink';

export function WireframeApp() {
  const { client, state } = usePeerLink();
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [inviteLinkInput, setInviteLinkInput] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [uiNotice, setUiNotice] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const autoJoinedInviteRef = useRef<string | null>(null);

  const inviteUrl =
    state.inviteToken && typeof window !== 'undefined'
      ? `${window.location.origin}/?invite=${encodeURIComponent(state.inviteToken)}`
      : null;

  // Generate QR code whenever creator has an invite URL
  useEffect(() => {
    if (!inviteUrl) {
      setQrDataUrl(null);
      return;
    }
    void QRCode.toDataURL(inviteUrl, { width: 200, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(null));
  }, [inviteUrl]);

  // Auto-join if opened with ?invite=<token>
  useEffect(() => {
    if (!state.initialized || state.room || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get('invite');
    if (token && autoJoinedInviteRef.current !== token) {
      autoJoinedInviteRef.current = token;
      void client.joinByInviteToken(token).catch((err) => {
        setUiNotice(err instanceof Error ? err.message : 'Failed to join via invitation link');
      });
    }
  }, [client, state.initialized, state.room]);

  const runAction = async (label: string, fn: () => Promise<unknown>) => {
    setBusyAction(label);
    setUiNotice(null);
    try {
      await fn();
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleJoinLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = inviteLinkInput.trim();
    if (!raw) return;
    let token = raw;
    try {
      const parsed = new URL(raw);
      token = parsed.searchParams.get('invite') ?? raw;
    } catch {
      // Raw token entered directly
    }
    await runAction('join-link', () => client.joinByInviteToken(token));
  };

  const handleJoinCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomCodeInput.trim()) return;
    await runAction('join-code', () => client.joinByRoomCode(roomCodeInput.trim()));
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    await runAction('send-files', () => client.sendFiles(files));
  };

  const isPeerConnected = state.transportState === 'connected';

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 960, margin: '24px auto', padding: '0 16px' }}>
      <header style={{ borderBottom: '1px solid #ccc', paddingBottom: 12, marginBottom: 16 }}>
        <h1>PeerLink V1 — Infrastructure Wireframe</h1>
        <p data-testid="capabilities-summary">
          Storage Backend: <strong>{state.capabilities?.storageBackend ?? 'detecting...'}</strong> |{' '}
          WebRTC: <strong>{state.capabilities?.webRtc ? 'Supported' : 'Unsupported'}</strong> |{' '}
          Signaling: <strong data-testid="signaling-status">{state.signalingConnected ? 'Connected' : 'Disconnected'}</strong> |{' '}
          P2P Transport: <strong data-testid="transport-status">{state.transportState}</strong> (
          <span data-testid="transport-path">{state.pathType}</span>
          {state.rttMs !== undefined ? `, ${state.rttMs} ms` : ''})
        </p>
        {state.capabilities && !state.capabilities.supported && (
          <div role="alert" style={{ border: '1px solid red', padding: 8 }}>
            Unsupported browser: {state.capabilities.missingReasons.join(' ')}
          </div>
        )}
        {(state.lastError || uiNotice) && (
          <div role="alert" data-testid="error-banner" style={{ border: '1px solid #b00', padding: 8, marginTop: 8 }}>
            <strong>Error:</strong> {uiNotice ?? state.lastError?.message}
            <button
              type="button"
              style={{ marginLeft: 12 }}
              onClick={() => {
                setUiNotice(null);
                client.clearError();
              }}
            >
              Dismiss
            </button>
          </div>
        )}
      </header>

      {/* Pairing / Room Setup */}
      {!state.room ? (
        <section style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          <div style={{ border: '1px solid #aaa', padding: 12 }}>
            <h2>Create Temporary Room</h2>
            <p>Creates a 30-minute two-device sharing room with QR, invite link, and room code.</p>
            <button
              type="button"
              data-testid="create-room-btn"
              disabled={busyAction !== null || !state.initialized}
              onClick={() => void runAction('create', () => client.createRoom())}
            >
              Create Room
            </button>
          </div>

          <form onSubmit={(e) => void handleJoinCodeSubmit(e)} style={{ border: '1px solid #aaa', padding: 12 }}>
            <h2>Join via Room Code</h2>
            <input
              type="text"
              data-testid="room-code-input"
              placeholder="e.g. ABCD-EFGH"
              value={roomCodeInput}
              onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
            />
            <button type="submit" data-testid="join-code-btn" disabled={busyAction !== null}>
              Join with Code
            </button>
          </form>

          <form onSubmit={(e) => void handleJoinLinkSubmit(e)} style={{ border: '1px solid #aaa', padding: 12 }}>
            <h2>Join via Invitation Link / Token</h2>
            <input
              type="text"
              data-testid="invite-link-input"
              placeholder="Paste invite URL or token"
              value={inviteLinkInput}
              onChange={(e) => setInviteLinkInput(e.target.value)}
            />
            <button type="submit" data-testid="join-link-btn" disabled={busyAction !== null}>
              Join with Link
            </button>
          </form>
        </section>
      ) : (
        <section style={{ border: '1px solid #aaa', padding: 12, marginBottom: 16 }}>
          <h2>
            Room: <span data-testid="room-code-display">{state.room.roomCode}</span> ({state.role})
          </h2>
          <p>
            Room Status: <strong data-testid="room-status">{state.room.status}</strong> | Expires:{' '}
            <span data-testid="room-expires">{new Date(state.room.expiresAt).toLocaleTimeString()}</span>
          </p>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            {state.role === ParticipantRole.CREATOR && (
              <button
                type="button"
                data-testid="extend-room-btn"
                onClick={() => void runAction('extend', () => client.extendRoom())}
              >
                Extend Room (+30m)
              </button>
            )}
            <button
              type="button"
              data-testid="reconnect-webrtc-btn"
              onClick={() => void runAction('reconnect', () => client.reconnectPeerTransport())}
            >
              Reconnect P2P
            </button>
            <button
              type="button"
              data-testid="terminate-room-btn"
              onClick={() => void runAction('terminate', () => client.terminateRoom())}
            >
              Terminate Room
            </button>
          </div>

          {state.role === ParticipantRole.CREATOR && inviteUrl && (
            <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid #ddd', paddingTop: 12 }}>
              {qrDataUrl && <img src={qrDataUrl} alt="Room invitation QR code" data-testid="invite-qr" width={140} height={140} />}
              <div>
                <div>
                  <strong>Invitation Link:</strong>{' '}
                  <code data-testid="invite-url-text">{inviteUrl}</code>
                </div>
                <button
                  type="button"
                  data-testid="copy-invite-btn"
                  onClick={() => void navigator.clipboard?.writeText(inviteUrl)}
                >
                  Copy Invite Link
                </button>
              </div>
            </div>
          )}

          {state.role === ParticipantRole.CREATOR && state.pendingApprovalSessionId && (
            <div data-testid="approval-panel" style={{ border: '2px solid #000', padding: 12, marginTop: 12 }}>
              <strong>Participant Requesting Access:</strong>{' '}
              <code>{state.pendingApprovalSessionId}</code>
              <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  data-testid="approve-participant-btn"
                  onClick={() =>
                    void runAction('approve', () =>
                      client.approveParticipant(state.pendingApprovalSessionId!)
                    )
                  }
                >
                  Approve Participant
                </button>
                <button
                  type="button"
                  data-testid="reject-participant-btn"
                  onClick={() =>
                    void runAction('reject', () =>
                      client.rejectParticipant(state.pendingApprovalSessionId!)
                    )
                  }
                >
                  Reject
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* File Selection */}
      {state.room && (
        <section
          data-testid="file-drop-zone"
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (isPeerConnected) {
              void handleFilesSelected(e.dataTransfer.files);
            }
          }}
          style={{
            border: dragActive ? '2px dashed #000' : '1px solid #aaa',
            padding: 16,
            marginBottom: 16
          }}
        >
          <h2>Send Files</h2>
          <p>{isPeerConnected ? 'Select or drop files to transfer over WebRTC.' : 'Waiting for WebRTC P2P connection before sending new files...'}</p>
          <input
            type="file"
            multiple
            data-testid="file-input"
            disabled={!isPeerConnected}
            onChange={(e) => {
              void handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
          />
        </section>
      )}

      {/* Transfer Dashboard & Recovery List */}
      <section>
        <h2>Transfers & Recoverable Sessions ({state.transfers.length})</h2>
        {state.transfers.length === 0 ? (
          <p>No active or recoverable transfers.</p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 12 }}>
            {state.transfers.map((t) => (
              <li
                key={t.transferId}
                data-testid={`transfer-item-${t.fileName}`}
                style={{ border: '1px solid #999', padding: 12 }}
              >
                <div>
                  <strong>{t.fileName}</strong> ({t.direction.toUpperCase()}) —{' '}
                  <span data-testid={`transfer-status-${t.fileName}`}>{t.status}</span>
                </div>
                <div style={{ fontVariantNumeric: 'tabular-nums', margin: '6px 0' }}>
                  {formatBytes(t.transferredBytes)} / {formatBytes(t.fileSize)} (
                  {t.percentage.toFixed(1)}%) | Remaining: {formatBytes(t.remainingBytes)} | Chunks:{' '}
                  {t.persistedChunks}/{t.totalChunks} | Speed: {formatBytes(t.currentSpeedBps)}/s
                  (avg {formatBytes(t.averageSpeedBps)}/s) | ETA: {formatDuration(t.etaSeconds ?? 0)}
                </div>

                {t.verifiedSha256 && (
                  <div data-testid={`transfer-sha-${t.fileName}`}>
                    SHA-256 Verified: <code>{t.verifiedSha256}</code>
                  </div>
                )}
                {t.errorMessage && (
                  <div style={{ color: '#b00' }}>
                    Error ({t.errorCode}): {t.errorMessage}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                  {t.direction === 'receive' && t.status === TransferStatus.WAITING_APPROVAL && (
                    <>
                      <button
                        type="button"
                        data-testid={`accept-transfer-${t.fileName}`}
                        onClick={() => void runAction('accept', () => client.acceptTransfer(t.transferId))}
                      >
                        Accept Incoming Transfer
                      </button>
                      <button
                        type="button"
                        data-testid={`reject-transfer-${t.fileName}`}
                        onClick={() => void runAction('reject-tx', () => client.rejectTransfer(t.transferId))}
                      >
                        Reject
                      </button>
                    </>
                  )}

                  {t.status === TransferStatus.TRANSFERRING && (
                    <button
                      type="button"
                      data-testid={`pause-transfer-${t.fileName}`}
                      onClick={() => void runAction('pause', () => client.pauseTransfer(t.transferId))}
                    >
                      Pause
                    </button>
                  )}

                  {(t.status === TransferStatus.PAUSED || t.status === TransferStatus.INTERRUPTED) &&
                    t.direction === 'send' &&
                    t.needsSenderFileReattach && (
                      <label>
                        Re-select original file to resume:{' '}
                        <input
                          type="file"
                          data-testid={`reattach-file-${t.fileName}`}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              void runAction('reattach', () =>
                                client.attachSenderFileForRecovery(t.transferId, f)
                              );
                            }
                          }}
                        />
                      </label>
                    )}

                  {(t.status === TransferStatus.PAUSED || t.status === TransferStatus.INTERRUPTED) &&
                    !(t.direction === 'send' && t.needsSenderFileReattach) && (
                      <button
                        type="button"
                        data-testid={`resume-transfer-${t.fileName}`}
                        disabled={!isPeerConnected}
                        onClick={() => void runAction('resume', () => client.resumeTransfer(t.transferId))}
                      >
                        Resume
                      </button>
                    )}

                  {t.status !== TransferStatus.COMPLETED &&
                    t.status !== TransferStatus.CANCELLED && (
                      <button
                        type="button"
                        data-testid={`cancel-transfer-${t.fileName}`}
                        onClick={() => void runAction('cancel', () => client.cancelTransfer(t.transferId))}
                      >
                        Cancel
                      </button>
                    )}

                  {t.direction === 'receive' && t.status === TransferStatus.COMPLETED && (
                    <button
                      type="button"
                      data-testid={`save-transfer-${t.fileName}`}
                      onClick={() => void runAction('save', () => client.saveCompletedTransfer(t.transferId))}
                    >
                      Save File
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
