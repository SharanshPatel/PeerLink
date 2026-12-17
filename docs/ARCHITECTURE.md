# PeerLink V1 — Complete Architecture & Component Guide

This document explains **what every part of PeerLink does**, **what happens in the background** during pairing, transfer, and recovery, and **what every file, table, and environment variable is for**.

---

## 1. High-Level Mental Model

PeerLink separates **who is allowed to talk** (Backend), **how bytes move between browsers** (Transport), and **what the bytes mean and how progress survives interruptions** (Transfer, Recovery, Integrity).

```text
User Browser A (Sender) ──[1. HTTPS REST + Socket.IO Signaling]──> @peerlink/server ──> PostgreSQL (Metadata Only)
        │                                                                  │
        └─────────[2. Direct WebRTC DTLS/SCTP (or TURN Relay)]─────────────┘
                  (Encrypted file chunks NEVER touch the server or DB)
```

- **Backend (`@peerlink/server`)** only coordinates rooms, verifies approvals, issues temporary ICE/TURN credentials, and relays WebRTC handshake messages (`SDP` & `ICE`). It **never** sees or stores file bytes.
- **Browsers (`@peerlink/web` + `@peerlink/core`)** establish an encrypted `RTCPeerConnection` directly over the network (or via a TURN relay when NAT/firewalls block direct UDP), slice files with `File.slice()`, verify every chunk with SHA-256, and save chunks locally into **OPFS** or **IndexedDB**.

---

## 2. Package-by-Package Breakdown

| Package / App | Location | What It Is For |
| :--- | :--- | :--- |
| **`@peerlink/shared`** | `packages/shared` | Shared `PeerLinkError` codes, `ChunkBitset` (tracks which chunks are persisted using 1 bit per chunk + range compression `[start, end]`), unambiguous 8-character room codes (`XXXX-XXXX`), UUID binary helpers, and `sha256` utilities (`@noble/hashes`, works even on non-HTTPS LAN URLs). |
| **`@peerlink/protocol`** | `packages/protocol` | Single source of truth for state machines (`RoomStatus`, `TransferStatus`, `ParticipantConnectionStatus`), Zod-validated control messages (`TRANSFER_REQUEST`, `CHUNK_ACK`, `RECOVERY_REQUEST`, etc.), Socket.IO event schemas, and the **60-byte binary chunk frame header**. |
| **`@peerlink/transport`** | `packages/transport` | Defines the strict **`PeerTransport`** interface (`sendControl(Uint8Array)`, `sendData(Uint8Array)`). Contains **`WebRtcTransport`** (real browser WebRTC with dual channels, Perfect Negotiation, and `<= 64 KiB` SCTP frame segmentation/reassembly) and **`MockPeerTransport`** (in-memory fault-injection transport for deterministic Vitest tests). |
| **`@peerlink/integrity`** | `packages/integrity` | Dedicated Web Worker (`integrity.worker.ts`) running incremental `@noble/hashes/sha256` off the main thread. Computes per-chunk SHA-256 digests, streaming whole-file SHA-256 without loading multi-GB files into RAM, and fast 64 KiB file fingerprints (`FileFingerprint`) for reload recovery validation. |
| **`@peerlink/recovery`** | `packages/recovery` | Local persistence & 24-hour recovery retention. Uses **`OpfsChunkStorage`** (fast random-offset writes via `opfs.worker.ts` `FileSystemSyncAccessHandle`) as primary storage, **`IndexedDbChunkStorage`** as fallback, and **`RecoveryManager`** to store bitsets, `FileSystemFileHandle`s, and missing-chunk ranges in IndexedDB. |
| **`@peerlink/transfer`** | `packages/transfer` | **`TransferEngine`** — transport-agnostic chunk scheduler. Handles adaptive chunk sizing (`256 KiB` / `512 KiB` / `1 MiB`), bounded pipelining (`maxInFlight = 32`, `highWaterMark = 4 MiB`), backpressure pausing (`waitForBufferDrain`), idempotent duplicate chunk handling, `CHUNK_ACK`-after-persist, EWMA speed/ETA telemetry, and Web Lock background-tab protection. |
| **`@peerlink/core`** | `packages/core` | **`PeerLinkClient`** & **`SocketIoSignalingClient`** — coordinates REST API calls, Socket.IO room events, early SDP/ICE signal buffering, `WebRtcTransport` setup, browser capability detection, and `sessionStorage` active-room restoration on page refresh. |
| **`@peerlink/server`** | `apps/server` | Express REST API + Socket.IO signaling gateway + `RoomService` + `TurnService` + expiration sweeper. Persists room & recovery metadata to PostgreSQL (`PostgresDataStore`) or falls back to `InMemoryDataStore` if `DATABASE_URL` is unset. |
| **`@peerlink/web`** | `apps/web` | Vite + React frontend with the **Warm Editorial Neumorphism** design system (`Fraunces` + `Inter`, Light/Dark/System `ThemeProvider`, semantic CSS tokens, QR pairing, live room countdown timer, transfer cards, and Lucide outline icons). |

---

## 3. What Happens in the Background (End-to-End Lifecycle)

### Phase A: Room Creation & Pairing
1. **Create Room (`POST /api/rooms`):**
   - Server generates a unique `roomCode` (e.g. `3PAC-9YKM`), a 256-bit random `inviteToken`, and a `creatorSessionToken`.
   - Only `SHA-256(inviteToken)` (`token_hash`) and `SHA-256(sessionToken)` (`session_token_hash`) are stored in PostgreSQL—plaintext tokens are never persisted.
   - Room gets a fixed **30-minute** `expiresAt` (extendable by creator up to `MAX_ROOM_LIFETIME_MINUTES=120`).
   - On desktop `localhost`, the UI calls `GET /api/network-info` to encode your PC's Wi-Fi IP into the QR code; on a deployed HTTPS domain, it uses `window.location.origin`.
2. **Join Request (`POST /api/rooms/join-request`):**
   - Participant joins via QR scan (`?invite=...`), pasted invite link, or manual room code (`POST /api/rooms/resolve-code`, protected by sliding-window IP rate limiting).
   - Server enforces **max 2 participants** (`ROOM_FULL` on a 3rd user) and puts the participant into `pending_approval`.
3. **Creator Approval (`POST /api/rooms/:roomId/approve`):**
   - Only the creator's `sessionToken` can approve. Approving marks the invite token `used` (single-use) and transitions the room to `connecting`.

### Phase B: WebRTC Connection & ICE/TURN Negotiation
1. **ICE Server Fetch (`GET /api/rooms/:roomId/ice-servers`):**
   - Blocked (`401`) until the participant is approved.
   - `TurnService` returns configured `STUN_URLS` plus either ephemeral HMAC-SHA1 TURN credentials (signed with `TURN_SHARED_SECRET`, never exposing the secret) or configured static TURN credentials.
2. **Signaling Handshake (`SocketIoSignalingClient` ↔ `SignalingGateway`):**
   - Creator (`polite = true`) creates two ordered, reliable `RTCDataChannel`s:
     - `peerlink-control`: control messages (`TRANSFER_REQUEST`, `CHUNK_ACK`, `TRANSFER_PAUSE`, etc.) so small ACKs/pauses never wait behind queued binary file chunks (eliminating head-of-line blocking).
     - `peerlink-data`: binary file chunk frames.
   - Creator sends an **SDP Offer**; Participant replies with an **SDP Answer**.
   - Both browsers gather **ICE candidates**:
     - `host`: local Wi-Fi/LAN IP (fast, works on same network)
     - `srflx`: public IP via STUN (works across standard NATs)
     - `relay`: TURN relay address (works across strict firewalls & mobile 4G/5G CGNAT)
   - `SignalingGateway` and `SocketIoSignalingClient` buffer early offers/candidates so fast HTTP/socket timing gaps never drop handshake messages.
   - Once both channels open, **DTLS** encrypts all traffic end-to-end and `getStats()` reports whether the active route is **Direct P2P** or **TURN Relayed**.

### Phase C: Chunked Transfer & ACK-After-Persist
1. **Adaptive Logical Chunk Size:**
   - `< 64 MiB`: `256 KiB`
   - `64 MiB – 512 MiB`: `512 KiB`
   - `>= 512 MiB`: `1 MiB` (`1,048,576` bytes)
   - Can be overridden via `?chunkSize=<bytes>` in the URL for benchmarking.
2. **Sender Pipeline:**
   - Reads slices with `file.slice(start, end)` (zero full-file RAM buffering).
   - Computes per-chunk SHA-256 in `integrity.worker.ts` and prepends a **60-byte binary header** (`PL` magic, version, type, 16B UUID, `chunkIndex`, `payloadLength`, 32B `chunkSha256`).
   - `WebRtcTransport` segments each logical chunk into **`<= 64 KiB` SCTP transport frames** (clamped to `RTCSctpTransport.maxMessageSize`) and reassembles them cleanly on the receiver.
   - Pauses reads automatically via `waitForBufferDrain` when `bufferedAmount > 4 MiB`.
3. **Receiver Pipeline (Critical Reliability Rule):**
   - Validates `transferId`, `chunkIndex` bounds, byte length, and per-chunk SHA-256 (`CHUNK_RETRY` if corrupt).
   - Ignores duplicate chunks safely without corrupting storage.
   - Writes payload via **OPFS `FileSystemSyncAccessHandle`** worker (`opfs.worker.ts`) at byte offset `chunkIndex * chunkSize` (or `IndexedDbChunkStorage` if OPFS is unavailable).
   - **Only after persistence succeeds**, emits `CHUNK_ACK` over `peerlink-control`.

### Phase D: Interruption, Page Reload & Integrity Verification
1. **Pause / Disconnect / Page Reload:**
   - `RecoveryManager` checkpoints the `ChunkBitset` in IndexedDB every 32 chunks / 1,000 ms and flushes immediately on pause, disconnect, or verify.
   - On page reload, `sessionStorage` restores an active non-expired room session and `TransferEngine.hydrateFromRecovery()` restores eligible transfers (retaining local chunks for **24 hours**, independent of the 30-minute room expiry).
   - Sender re-attaches the original file (verified via 64 KiB `FileFingerprint`) and sends `RECOVERY_REQUEST`; receiver replies with `RECOVERY_METADATA` (`receivedRanges`), and sender retransmits **only missing chunks**.
2. **Final Whole-File SHA-256:**
   - Once all chunks are ACKed, sender streams the original file incrementally through `integrity.worker.ts` and sends `INTEGRITY_CHECK`.
   - Receiver streams its persisted OPFS/IndexedDB file through `integrity.worker.ts`, compares digests, and marks the transfer `completed` only on an exact match.

---

## 4. Environment Variables Reference

| Variable | Side | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `PORT` | Server | `3001` | HTTP & Socket.IO listening port |
| `CLIENT_ORIGIN` | Server | `http://localhost:5173` | Allowed frontend CORS origin(s) (comma-separated in prod) |
| `DATABASE_URL` | Server | *(empty)* | PostgreSQL connection string; omit for `InMemoryDataStore` |
| `TEST_DATABASE_URL` | Server | *(empty)* | PostgreSQL URL for `npm run test:integration` |
| `SESSION_SIGNING_SECRET` | Server | — | Secret key for server environment config |
| `ROOM_TTL_MINUTES` | Server | `30` | Fixed room duration before expiration |
| `MAX_ROOM_LIFETIME_MINUTES` | Server | `120` | Maximum lifetime allowed via creator `Extend` actions |
| `RECOVERY_TTL_HOURS` | Server | `24` | Retention window for recovery metadata & local chunks |
| `STUN_URLS` | Server | `stun:stun.l.google.com:19302` | Comma-separated STUN servers |
| `TURN_URLS` | Server | *(empty)* | Comma-separated `turn:` / `turns:` relay URLs |
| `TURN_SHARED_SECRET` | Server | *(empty)* | Secret for ephemeral HMAC-SHA1 TURN credentials (`coturn`) |
| `TURN_STATIC_USERNAME` | Server | *(empty)* | Static TURN username (e.g., Metered.ca) |
| `TURN_STATIC_CREDENTIAL` | Server | *(empty)* | Static TURN password/credential |
| `TURN_CREDENTIAL_TTL` | Server | `3600` | Lifetime (seconds) for ephemeral HMAC TURN credentials |
| `VITE_API_URL` | Web | `window.location.origin` | Backend REST base URL |
| `VITE_SIGNALING_URL` | Web | `VITE_API_URL` | Backend Socket.IO URL |
| `VITE_DEFAULT_CHUNK_SIZE_BYTES` | Web | *(auto-scaling)* | Fixed chunk size override (`16384`–`1048576`) |
