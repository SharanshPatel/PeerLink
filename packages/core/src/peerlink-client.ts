import { IntegrityService } from '@peerlink/integrity';
import {
  ParticipantRole,
  RoomStatus,
  type RoomSnapshot,
  type TransferSyncState
} from '@peerlink/protocol';
import {
  RecoveryManager,
  createBrowserChunkStorage,
  type ChunkStorageAdapter,
  type StorageQuotaInfo
} from '@peerlink/recovery';
import { PeerLinkError, PeerLinkErrorCode } from '@peerlink/shared';
import { TransferEngine, type TransferSnapshot } from '@peerlink/transfer';
import {
  WebRtcTransport,
  type PeerTransport,
  type TransportPathType,
  type TransportState,
  type Unsubscribe
} from '@peerlink/transport';
import { PeerLinkApiClient, SocketIoSignalingClient } from './signaling-client.js';

export interface BrowserCapabilities {
  webRtc: boolean;
  dataChannel: boolean;
  indexedDb: boolean;
  opfs: boolean;
  fileSystemAccess: boolean;
  webWorker: boolean;
  storageBackend: 'opfs' | 'indexeddb' | 'memory';
  supported: boolean;
  missingReasons: string[];
}

export interface SessionCredentials {
  roomId: string;
  sessionId: string;
  sessionToken: string;
  role: ParticipantRole;
  inviteToken?: string | undefined;
}

export interface PeerLinkClientSnapshot {
  initialized: boolean;
  capabilities: BrowserCapabilities | null;
  quota: StorageQuotaInfo | null;
  room: RoomSnapshot | null;
  role: ParticipantRole | null;
  sessionId: string | null;
  inviteToken: string | null;
  pendingApprovalSessionId: string | null;
  signalingConnected: boolean;
  transportState: TransportState;
  pathType: TransportPathType;
  rttMs?: number | undefined;
  transfers: TransferSnapshot[];
  lastError: { code: string; message: string } | null;
}

const SESSION_STORAGE_KEY = 'peerlink.activeSession.v1';
const RECOVERY_SWEEP_INTERVAL_MS = 15 * 60 * 1000;

export class PeerLinkClient {
  private readonly api: PeerLinkApiClient;
  private readonly signaling = new SocketIoSignalingClient();
  private readonly signalingUrl: string;
  private readonly integrity = new IntegrityService();
  private readonly defaultChunkSizeBytes?: number | undefined;

  private storage: ChunkStorageAdapter | null = null;
  private recovery: RecoveryManager | null = null;
  private transport: PeerTransport | null = null;
  private engine: TransferEngine | null = null;

  private credentials: SessionCredentials | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private recoverySweepTimer: ReturnType<typeof setInterval> | null = null;
  private webrtcConnecting = false;
  private initPromise: Promise<void> | null = null;
  private cachedIceServers: { roomId: string; servers: Awaited<ReturnType<PeerLinkApiClient['getIceServers']>>['iceServers']; fetchedAt: number } | null = null;
  private readonly lastSyncedTransfer = new Map<string, { status: string; atMs: number }>();
  private readonly listeners = new Set<(snap: PeerLinkClientSnapshot) => void>();

  private state: PeerLinkClientSnapshot = {
    initialized: false,
    capabilities: null,
    quota: null,
    room: null,
    role: null,
    sessionId: null,
    inviteToken: null,
    pendingApprovalSessionId: null,
    signalingConnected: false,
    transportState: 'idle',
    pathType: 'unknown',
    transfers: [],
    lastError: null
  };

  constructor(options: {
    apiUrl: string;
    signalingUrl: string;
    defaultChunkSizeBytes?: number | undefined;
  }) {
    this.api = new PeerLinkApiClient(options.apiUrl);
    this.signalingUrl = options.signalingUrl;
    this.defaultChunkSizeBytes = options.defaultChunkSizeBytes;
  }

  public subscribe(listener: (snap: PeerLinkClientSnapshot) => void): Unsubscribe {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  public getSnapshot(): PeerLinkClientSnapshot {
    return {
      ...this.state,
      transfers: [...this.state.transfers]
    };
  }

  public initialize(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.doInitialize().catch((err) => {
      this.initPromise = null;
      throw err;
    });
    return this.initPromise;
  }

  private async doInitialize(): Promise<void> {
    if (this.state.initialized) return;

    const storage = await createBrowserChunkStorage();
    this.storage = storage;
    this.recovery = new RecoveryManager({
      storage,
      integrity: this.integrity
    });

    const capabilities = this.detectCapabilities(storage.backend);
    const quota = await storage.getQuotaInfo().catch(() => null);

    this.transport = new WebRtcTransport();
    this.bindTransportEvents(this.transport);

    this.engine = new TransferEngine({
      transport: this.transport,
      recovery: this.recovery,
      integrity: this.integrity,
      defaultChunkSizeBytes: this.defaultChunkSizeBytes
    });

    this.engine.subscribe((transfers) => {
      this.state.transfers = transfers;
      void this.syncTransfersToBackend(transfers);
      this.emit();
    });

    await this.engine.hydrateFromRecovery();

    this.recoverySweepTimer = setInterval(() => {
      void this.engine?.purgeExpiredTransfers().catch(() => undefined);
    }, RECOVERY_SWEEP_INTERVAL_MS);

    this.state.initialized = true;
    this.state.capabilities = capabilities;
    this.state.quota = quota;
    this.emit();

    await this.tryRestoreActiveSession();
  }

  public async createRoom(): Promise<void> {
    this.clearError();
    const res = await this.api.createRoom();
    this.credentials = {
      roomId: res.room.roomId,
      sessionId: res.sessionId,
      sessionToken: res.sessionToken,
      role: ParticipantRole.CREATOR,
      inviteToken: res.inviteToken
    };
    this.persistSessionCredentials(this.credentials);

    this.state.room = res.room;
    this.state.role = ParticipantRole.CREATOR;
    this.state.sessionId = res.sessionId;
    this.state.inviteToken = res.inviteToken;
    this.state.pendingApprovalSessionId = null;
    this.emit();

    this.connectSignaling();
  }

  public async joinByInviteToken(inviteToken: string): Promise<void> {
    this.clearError();
    const res = await this.api.requestJoin({ inviteToken });
    this.credentials = {
      roomId: res.room.roomId,
      sessionId: res.sessionId,
      sessionToken: res.sessionToken,
      role: ParticipantRole.PARTICIPANT,
      inviteToken
    };
    this.persistSessionCredentials(this.credentials);

    this.state.room = res.room;
    this.state.role = ParticipantRole.PARTICIPANT;
    this.state.sessionId = res.sessionId;
    this.state.inviteToken = inviteToken;
    this.emit();

    this.connectSignaling();
  }

  public async joinByRoomCode(roomCode: string): Promise<void> {
    this.clearError();
    await this.api.resolveRoomCode(roomCode);
    const res = await this.api.requestJoin({ roomCode });
    this.credentials = {
      roomId: res.room.roomId,
      sessionId: res.sessionId,
      sessionToken: res.sessionToken,
      role: ParticipantRole.PARTICIPANT
    };
    this.persistSessionCredentials(this.credentials);

    this.state.room = res.room;
    this.state.role = ParticipantRole.PARTICIPANT;
    this.state.sessionId = res.sessionId;
    this.state.inviteToken = null;
    this.emit();

    this.connectSignaling();
  }

  public async approveParticipant(participantSessionId: string): Promise<void> {
    if (!this.credentials) return;
    this.clearError();
    const res = await this.api.approveParticipant(
      this.credentials.roomId,
      participantSessionId,
      this.credentials.sessionToken
    );
    this.state.room = res.room;
    this.state.pendingApprovalSessionId = null;
    this.emit();
    await this.maybeEstablishWebRtc(res.room);
  }

  public async rejectParticipant(participantSessionId: string): Promise<void> {
    if (!this.credentials) return;
    this.clearError();
    const res = await this.api.rejectParticipant(
      this.credentials.roomId,
      participantSessionId,
      this.credentials.sessionToken
    );
    this.state.room = res.room;
    this.state.pendingApprovalSessionId = null;
    this.emit();
  }

  public async extendRoom(): Promise<void> {
    if (!this.credentials) return;
    this.clearError();
    const res = await this.api.extendRoom(
      this.credentials.roomId,
      this.credentials.sessionToken
    );
    this.state.room = res.room;
    this.emit();
  }

  public async terminateRoom(): Promise<void> {
    if (!this.credentials) return;
    await this.api
      .terminateRoom(this.credentials.roomId, this.credentials.sessionToken)
      .catch(() => undefined);
    await this.leaveRoomLocal();
  }

  public async leaveRoomLocal(): Promise<void> {
    this.stopStatsPolling();
    this.signaling.disconnect();
    await this.transport?.close();
    this.webrtcConnecting = false;
    this.credentials = null;
    this.clearPersistedSessionCredentials();
    this.state.room = null;
    this.state.role = null;
    this.state.sessionId = null;
    this.state.inviteToken = null;
    this.state.pendingApprovalSessionId = null;
    this.state.signalingConnected = false;
    this.state.pathType = 'unknown';
    this.state.rttMs = undefined;
    this.emit();
  }

  public async reconnectPeerTransport(): Promise<void> {
    if (!this.state.room || !this.credentials) return;
    this.webrtcConnecting = false;
    await this.transport?.close();
    await this.maybeEstablishWebRtc(this.state.room);
  }

  public async sendFiles(
    files: File[],
    options?: { chunkSize?: number | undefined }
  ): Promise<string[]> {
    const engine = this.requireEngine();
    const ids: string[] = [];
    for (const file of files) {
      ids.push(await engine.sendFile(file, options));
    }
    return ids;
  }

  public async acceptTransfer(transferId: string): Promise<void> {
    await this.requireEngine().acceptTransfer(transferId);
  }

  public async rejectTransfer(transferId: string): Promise<void> {
    await this.requireEngine().rejectTransfer(transferId);
  }

  public async pauseTransfer(transferId: string): Promise<void> {
    await this.requireEngine().pauseTransfer(transferId);
  }

  public async resumeTransfer(transferId: string): Promise<void> {
    await this.requireEngine().resumeTransfer(transferId);
  }

  public async cancelTransfer(transferId: string): Promise<void> {
    await this.requireEngine().cancelTransfer(transferId);
  }

  public async attachSenderFileForRecovery(transferId: string, file: File): Promise<void> {
    await this.requireEngine().attachSenderFileForRecovery(transferId, file);
  }

  public async saveCompletedTransfer(transferId: string): Promise<void> {
    const engine = this.requireEngine();
    const snap = engine.getSnapshot(transferId);
    if (!snap) return;

    const pickerWindow = window as Window & {
      showSaveFilePicker?: (opts: { suggestedName: string }) => Promise<FileSystemFileHandle>;
    };

    if (typeof pickerWindow.showSaveFilePicker === 'function') {
      try {
        const handle = await pickerWindow.showSaveFilePicker({ suggestedName: snap.fileName });
        await engine.saveReceivedToFileHandle(transferId, handle);
        await engine.markTransferSavedAndCleanup(transferId);
        this.state.quota = (await this.storage?.getQuotaInfo().catch(() => null)) ?? this.state.quota;
        this.emit();
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }

    const blob = await engine.exportReceivedBlob(transferId);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = snap.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    const cleanupNow = this.storage?.backend !== 'opfs';
    if (cleanupNow) {
      await engine.markTransferSavedAndCleanup(transferId);
      this.state.quota = (await this.storage?.getQuotaInfo().catch(() => null)) ?? this.state.quota;
      this.emit();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } else {
      // OPFS blobs slice the backing .part file, so clean up after download stream finishes
      setTimeout(() => {
        URL.revokeObjectURL(url);
        void engine.markTransferSavedAndCleanup(transferId).then(async () => {
          this.state.quota =
            (await this.storage?.getQuotaInfo().catch(() => null)) ?? this.state.quota;
          this.emit();
        });
      }, 60_000);
    }
  }

  public clearError(): void {
    this.state.lastError = null;
    this.emit();
  }

  public dispose(): void {
    this.stopStatsPolling();
    if (this.recoverySweepTimer) {
      clearInterval(this.recoverySweepTimer);
      this.recoverySweepTimer = null;
    }
    this.signaling.disconnect();
    this.engine?.dispose();
    void this.transport?.dispose();
    this.integrity.dispose();
    this.listeners.clear();
  }

  private connectSignaling(): void {
    if (!this.credentials) return;
    const creds = this.credentials;

    this.signaling.connect({
      signalingUrl: this.signalingUrl,
      roomId: creds.roomId,
      sessionId: creds.sessionId,
      sessionToken: creds.sessionToken,
      role: creds.role,
      onRoomUpdate: (room) => {
        this.state.room = room;
        const pending = room.participants.find(
          (p) => p.role === ParticipantRole.PARTICIPANT && p.connectionStatus === 'pending_approval'
        );
        this.state.pendingApprovalSessionId = pending?.sessionId ?? null;

        const other = room.participants.find(
          (p) => p.sessionId !== this.credentials?.sessionId
        );
        if (
          other?.connectionStatus === 'disconnected' &&
          !this.webrtcConnecting &&
          this.transport &&
          this.transport.getState() !== 'idle' &&
          this.transport.getState() !== 'closed'
        ) {
          void this.transport.close();
        }

        this.emit();
        void this.maybeEstablishWebRtc(room);
      },
      onJoinRequest: (payload) => {
        this.state.pendingApprovalSessionId = payload.participantSessionId;
        this.emit();
      },
      onApprovalResult: (payload) => {
        if (!payload.approved) {
          this.state.lastError = {
            code: PeerLinkErrorCode.UNAUTHORIZED,
            message: payload.reason ?? 'Room creator rejected the join request.'
          };
          void this.leaveRoomLocal();
        }
      },
      onRoomExpired: () => {
        this.state.lastError = {
          code: PeerLinkErrorCode.ROOM_EXPIRED,
          message:
            'Temporary room expired. Any eligible interrupted transfers remain saved locally for recovery in a new room.'
        };
        if (this.state.room) {
          this.state.room = { ...this.state.room, status: RoomStatus.EXPIRED };
        }
        this.stopStatsPolling();
        this.signaling.disconnect();
        void this.transport?.close();
        this.clearPersistedSessionCredentials();
        this.emit();
      },
      onRoomTerminated: () => {
        this.state.lastError = {
          code: PeerLinkErrorCode.ROOM_TERMINATED,
          message: 'Room was terminated.'
        };
        void this.leaveRoomLocal();
      },
      onError: (err) => {
        this.state.lastError = err;
        this.emit();
      },
      onSocketStatusChange: (connected) => {
        this.state.signalingConnected = connected;
        this.emit();
      }
    });
  }

  private async maybeEstablishWebRtc(room: RoomSnapshot): Promise<void> {
    if (!this.credentials || !this.transport) return;
    if (this.webrtcConnecting) return;

    const myParticipant = room.participants.find(
      (p) => p.sessionId === this.credentials?.sessionId
    );
    const otherParticipant = room.participants.find(
      (p) => p.sessionId !== this.credentials?.sessionId
    );

    const bothReady =
      myParticipant &&
      otherParticipant &&
      otherParticipant.connectionStatus !== 'pending_approval' &&
      otherParticipant.connectionStatus !== 'rejected' &&
      (room.status === RoomStatus.CONNECTING ||
        room.status === RoomStatus.ACTIVE ||
        room.status === RoomStatus.DISCONNECTED);

    if (!bothReady) return;
    if (
      this.transport.getState() === 'connected' ||
      this.transport.getState() === 'connecting'
    ) {
      return;
    }

    this.webrtcConnecting = true;
    try {
      const currentTransportState = this.transport.getState();
      if (currentTransportState !== 'idle' && currentTransportState !== 'closed') {
        await this.transport.close();
      }

      const now = Date.now();
      let iceServers =
        this.cachedIceServers &&
        this.cachedIceServers.roomId === this.credentials.roomId &&
        now - this.cachedIceServers.fetchedAt < 300_000
          ? this.cachedIceServers.servers
          : null;

      if (!iceServers) {
        const res = await this.api.getIceServers(
          this.credentials.roomId,
          this.credentials.sessionToken
        );
        iceServers = res.iceServers;
        this.cachedIceServers = {
          roomId: this.credentials.roomId,
          servers: iceServers,
          fetchedAt: now
        };
      }

      await this.transport.initialize({
        role: this.credentials.role,
        iceServers,
        signaling: this.signaling
      });
      await this.transport.connect();
      this.startStatsPolling();
    } catch (err) {
      this.state.lastError = {
        code: err instanceof PeerLinkError ? err.code : PeerLinkErrorCode.CONNECTION_FAILED,
        message: err instanceof Error ? err.message : 'Failed to establish WebRTC connection.'
      };
      this.emit();
    } finally {
      this.webrtcConnecting = false;
    }
  }

  private bindTransportEvents(transport: PeerTransport): void {
    transport.onStateChange((next) => {
      this.state.transportState = next;
      if (next === 'connected') {
        this.startStatsPolling();
      } else if (next === 'disconnected' || next === 'closed' || next === 'failed') {
        this.stopStatsPolling();
      }
      this.emit();
    });

    transport.onError((err) => {
      this.state.lastError = { code: err.code, message: err.message };
      this.emit();
    });
  }

  private startStatsPolling(): void {
    this.stopStatsPolling();
    const poll = async () => {
      if (!this.transport) return;
      const stats = await this.transport.getStats();
      this.state.pathType = stats.pathType;
      this.state.rttMs = stats.rttMs;
      this.emit();
    };
    void poll();
    this.statsTimer = setInterval(() => {
      void poll();
    }, 2_000);
  }

  private stopStatsPolling(): void {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  private async syncTransfersToBackend(transfers: TransferSnapshot[]): Promise<void> {
    if (!this.credentials || !this.state.room) return;
    const peer = this.state.room.participants.find(
      (p) => p.sessionId !== this.credentials?.sessionId
    );
    if (!peer) return;

    const now = Date.now();
    for (const t of transfers) {
      if (t.status === 'waiting_approval' && t.direction === 'receive') continue;

      const prev = this.lastSyncedTransfer.get(t.transferId);
      if (prev && prev.status === t.status && t.status === 'transferring' && now - prev.atMs < 2_000) {
        continue;
      }
      this.lastSyncedTransfer.set(t.transferId, { status: t.status, atMs: now });

      const senderSessionId =
        t.direction === 'send' ? this.credentials.sessionId : peer.sessionId;
      const receiverSessionId =
        t.direction === 'receive' ? this.credentials.sessionId : peer.sessionId;

      const ranges = this.recovery
        ? await this.recovery.getReceivedAndMissingRanges(t.transferId).catch(() => null)
        : null;

      const payload: TransferSyncState = {
        roomId: this.credentials.roomId,
        transferId: t.transferId,
        senderSessionId,
        receiverSessionId,
        fileName: t.fileName,
        fileSize: t.fileSize,
        mimeType: t.mimeType,
        chunkSize: t.chunkSize,
        totalChunks: t.totalChunks,
        status: t.status,
        persistedChunkCount: t.persistedChunks,
        receivedChunkRanges: ranges?.receivedRanges ?? [],
        recoveryExpiresAt: t.recoveryExpiresAt
      };
      this.signaling.syncTransferState(payload);
    }
  }

  private async tryRestoreActiveSession(): Promise<void> {
    if (typeof sessionStorage === 'undefined') return;
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return;

    try {
      const saved = JSON.parse(raw) as SessionCredentials;
      const { room } = await this.api.getRoom(saved.roomId, saved.sessionToken);
      if (room.status === RoomStatus.EXPIRED || room.status === RoomStatus.TERMINATED) {
        this.clearPersistedSessionCredentials();
        return;
      }
      this.credentials = saved;
      this.state.room = room;
      this.state.role = saved.role;
      this.state.sessionId = saved.sessionId;
      this.state.inviteToken = saved.inviteToken ?? null;
      this.emit();
      this.connectSignaling();
    } catch {
      this.clearPersistedSessionCredentials();
    }
  }

  private persistSessionCredentials(creds: SessionCredentials): void {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(creds));
  }

  private clearPersistedSessionCredentials(): void {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  }

  private detectCapabilities(
    storageBackend: 'opfs' | 'indexeddb' | 'memory'
  ): BrowserCapabilities {
    const webRtc = typeof RTCPeerConnection !== 'undefined';
    const dataChannel =
      webRtc && typeof RTCPeerConnection.prototype.createDataChannel === 'function';
    const indexedDb = typeof indexedDB !== 'undefined';
    const opfs = storageBackend === 'opfs';
    const fileSystemAccess =
      typeof window !== 'undefined' &&
      'showSaveFilePicker' in window &&
      'showOpenFilePicker' in window;
    const webWorker = typeof Worker !== 'undefined';

    const missingReasons: string[] = [];
    if (!webRtc || !dataChannel) missingReasons.push('WebRTC DataChannel is unavailable.');
    if (!indexedDb && !opfs) missingReasons.push('Browser persistent storage (IndexedDB/OPFS) is unavailable.');

    return {
      webRtc,
      dataChannel,
      indexedDb,
      opfs,
      fileSystemAccess,
      webWorker,
      storageBackend,
      supported: missingReasons.length === 0,
      missingReasons
    };
  }

  private requireEngine(): TransferEngine {
    if (!this.engine) {
      throw new PeerLinkError(
        PeerLinkErrorCode.INVALID_STATE_TRANSITION,
        'PeerLinkClient must be initialized first.'
      );
    }
    return this.engine;
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const cb of this.listeners) {
      cb(snap);
    }
  }
}
