# PeerLink V1 — Teammate Work Breakdown (Devesh, Vikram & Ankur — 70%)

This document details the engineering scope owned by **Devesh (25%)**, **Vikram (25%)**, and **Ankur (20%)** across PeerLink's remaining workspaces.

---

## 1. Devesh — Protocol Contracts, Client Orchestration & E2E Test Suite (25%)

**Owned Workspaces & Suites:** `@peerlink/shared`, `@peerlink/protocol`, `@peerlink/core`, `apps/web/src/hooks/usePeerLink.ts`, `tests/e2e/peerlink.spec.ts`, `tests/e2e/benchmark.spec.ts`

### Modules & Responsibilities
- **Shared Primitives (`packages/shared/src/*`):**
  - `bitset.ts`: `ChunkBitset` and range compression (`toReceivedRanges`, `toMissingRanges`, `expandMissingIndices`).
  - `errors.ts`, `crypto-utils.ts`, `formatting.ts`: Unified `PeerLinkError` / `PeerLinkErrorCode` taxonomy, token/UUID helpers, and UI byte/duration formatters.
- **Versioned Wire Protocol (`packages/protocol/src/*`):**
  - `transfer-protocol.ts`: Zod-validated control messages (`TRANSFER_REQUEST`, `TRANSFER_ACCEPT`, `CHUNK_ACK`, `RECOVERY_REQUEST`, `INTEGRITY_CHECK`, etc.).
  - `signaling-protocol.ts`, `states.ts`, `binary-frame.ts`: Typed Socket.IO signaling payloads, explicit room/participant/transfer state enums, and compact binary frame encoding/decoding.
- **Client Orchestrator & React Bridge (`packages/core/src/*`, `apps/web/src/hooks/usePeerLink.ts`):**
  - `peerlink-client.ts`: `PeerLinkClient` coordinating API pairing, signaling, ICE setup, `TransferEngine`, `RecoveryManager`, reload session restoration, RTT/path stats polling, and 15-minute retention sweep intervals.
  - `signaling-client.ts`: REST client (`PeerLinkApiClient`) + `SocketIoSignalingClient` buffering early offers/answers/ICE candidates before transport initialization.
- **E2E & Regression Suites (`tests/e2e/*`, package tests):**
  - `tests/shared.test.ts` (5 tests), `tests/protocol.test.ts` (4 tests), `tests/core.test.ts` (1 test).
  - `tests/e2e/peerlink.spec.ts`: Full 2-browser Chromium WebRTC E2E flow covering pairing, approval, 128 KiB verified transfer, pause + page reload + file re-attach + 16 MiB resume recovery, theme toggle, and `375x812` mobile viewport checks.
  - `tests/e2e/benchmark.spec.ts`: `256 KiB` vs. `512 KiB` throughput benchmark and reload recovery timing checks.

---

## 2. Vikram — Backend Signaling, PostgreSQL Persistence & TURN Security (25%)

**Owned Workspace:** `@peerlink/server` (`apps/server/*`)

### Modules & Responsibilities
- **HTTP API & Security Controls (`src/http/`):**
  - `routes.ts`: Room creation, rate-limited `room_code` resolution, single-use invitation admission, participant approval/rejection, room extension (`+30m` up to `MAX_ROOM_LIFETIME_MINUTES`), room termination, `/api/network-info` LAN IP discovery, and `/api/rooms/:roomId/ice-servers`.
  - `rate-limit.ts` & `cors.ts`: Brute-force throttling on room codes and configurable LAN/origin CORS validation.
- **Real-Time Signaling (`src/signaling/gateway.ts`):**
  - Room-authorized Socket.IO gateway relaying SDP offers/answers and ICE candidates, buffering signals for reconnecting tabs, syncing transfer recovery metadata, and promoting approved participants (`connecting` → `active`).
- **Database & Retention Policies (`src/db/`, `src/repositories/`, `src/app.ts`):**
  - `001_initial_schema.sql` & `migrator.ts`: PostgreSQL tables for `rooms`, `invitations` (SHA-256 `token_hash`), `participants`, `transfers`, and `transfer_recovery`.
  - `postgres-store.ts` & `in-memory-store.ts`: Dual `DataStore` adapters for live PostgreSQL and zero-dependency unit runs.
  - Background & startup cleanup sweeps (`runSweep`): expires stale rooms at `30 min`, prunes completed/cancelled transfer metadata (`1h` / immediate), retains interrupted recovery records for `24h`, and deletes stale empty rooms after `24h`.
- **TURN Integration (`src/services/turn-service.ts`, `room-service.ts`):**
  - Issues ephemeral HMAC-SHA1 TURN credentials (`TURN_SHARED_SECRET`) or static TURN credentials without leaking server secrets to clients.
- **Tests:** `tests/unit/server.test.ts` (3 tests) & `tests/integration/postgres.test.ts` (live PostgreSQL schema/migration check).

---

## 3. Ankur — Frontend UI, Design System & Mobile-First Experience (20%)

**Owned Workspace:** `@peerlink/web` (`apps/web/src/components/*`, `providers/*`, `styles/*`, `utils/*`)

### Modules & Responsibilities
- **Design System & Theme Architecture (`src/styles/globals.css`, `src/providers/theme-provider.tsx`, `src/components/ui/*`):**
  - Implemented the **Warm Editorial Neumorphism** system with `Fraunces` (headings) and `Inter` (UI/tabular telemetry), Light (`#D3D4C0` / `#F3E4C9` / `#0A2947` / `#8B5E3C`) and Dark (`#000000` / `#282A3A` / `#735F32` / `#C69749`) tokens, and persistent `System` theme resolution.
  - Built accessible reusable components: `Button`, `StatusBadge`, `ConfirmDialog`, `ThemeToggle`, `SkeletonDashboard`, and `OnboardingBanner`.
- **Pairing, Room & Transfer Components (`src/components/pairing/*`, `room/*`, `transfer/*`):**
  - `PairingView`, `RoomCreationPanel` (QR code + copy link + live countdown timer), `RoomCodeInput` (auto-uppercase entry), and `ParticipantApprovalPanel`.
  - `ConnectionStatusPanel` displaying `direct`/`relayed` path, RTT, and active browser storage backend (`OPFS` / `INDEXEDDB`).
  - `FileDropZone`, `TransferProgress`, `TransferCard` (real-time speed, ETA, SHA-256 verification banner, save/buffer-freed button), and `TransferDashboard` (filter hamburger menu for `All`, `Sending`, `Receiving`, `To Be Saved`).
- **Mobile-First Layout & Feedback (`src/components/layout/AppShell.tsx`, `hooks/useIsMobile.ts`, `utils/haptics.ts`):**
  - Dedicated mobile top bar + drawer menu, segmented Create/Join tabs, `>= 48px` thumb-zone bottom bar (`Transfers`, `Send Files`, `Room & QR`), and vibration haptics.
