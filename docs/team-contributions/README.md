# PeerLink V1 — Team Contributions & Ownership Breakdown

**Project:** PeerLink V1 (Browser-based P2P Resumable File Transfer)  
**Architecture:** 9-workspace TypeScript npm monorepo (`packages/*` + `apps/*`)  
**Team Size:** 4 Engineers (**Sharansh Patel**, **Devesh**, **Vikram**, **Ankur**)

---

## 1. Ownership & Involvement Summary (100% Allocation)

| Team Member | Share | Primary Focus Area | Owned Workspaces & Artifacts |
|---|---:|---|---|
| **Sharansh Patel** | **30%** | WebRTC transport decoupling, chunked transfer engine, OPFS/IndexedDB recovery, SHA-256 integrity & Wi-Fi stress profiling | `@peerlink/transport`, `@peerlink/transfer`, `@peerlink/recovery`, `@peerlink/integrity`, `docs/WIFI_TRANSFER_TEST_RECORD.md` |
| **Devesh** | **25%** | Shared protocol contracts, client orchestration, unit suites & Playwright E2E/benchmark suite | `@peerlink/shared`, `@peerlink/protocol`, `@peerlink/core`, `apps/web/src/hooks/usePeerLink.ts`, `tests/e2e/peerlink.spec.ts`, `tests/e2e/benchmark.spec.ts` |
| **Vikram** | **25%** | Signaling backend, PostgreSQL schema, room lifecycle & TURN security | `@peerlink/server` (Express API, Socket.IO `SignalingGateway`, PostgreSQL migrations & store, `RoomService`, `TurnService`, server unit & DB integration tests) |
| **Ankur** | **20%** | Warm Editorial Neumorphism UI, Light/Dark/System theme & mobile-first UX | `@peerlink/web` (`components/*`, `theme-provider.tsx`, `styles/globals.css`, `hooks/useIsMobile.ts`, `utils/haptics.ts`) |

> **Transparency Note on Git Attribution:** Single-repo commit history in this repository was pushed under `SharanshPatel`, while this folder documents the logical four-person module division, interface boundaries, and percentage allocation for portfolio, resume, and project-review documentation.

---

## 2. How the Team Prevented Cross-Module Regressions

Because PeerLink separates transport, protocol, recovery, signaling, and UI across 9 TypeScript workspaces, changes in one package could silently break downstream consumers if left unchecked. We coordinated integration through three concrete practices:

1. **Strict Interface Boundaries:**
   - `@peerlink/transport` exposes the abstract `PeerTransport` contract so `@peerlink/transfer` (`TransferEngine`) never imports `RTCPeerConnection` or `socket.io-client` directly and can be tested deterministically with `MockPeerTransport`.
   - `@peerlink/protocol` acts as the single source of truth for Zod-validated control frames (`TRANSFER_REQUEST`, `CHUNK_ACK`, `RECOVERY_REQUEST`, `INTEGRITY_CHECK`, etc.) and binary frame codecs (`encodeChunkFrame` / `decodeChunkFrame`).
2. **Pre-Merge Workspace Verification Gate:**
   - Before integrating changes across branches/modules, all 9 workspaces were verified with:
     - `npm run build` (topological `tsc` builds + Vite bundle)
     - `npm run typecheck` (`tsc --noEmit` across all 9 workspaces)
     - `npm test` (8 Vitest suites / 23 unit tests, including `MockPeerTransport` fault-injection & storage retention tests)
     - `npm run test:integration` (PostgreSQL schema, constraints & recovery metadata tests against Supabase PostgreSQL)
     - `npm run test:e2e` (Playwright 2-browser WebRTC pairing, 128 KiB + 16 MiB pause/reload/resume, and mobile viewport tests)
3. **Live Real-Device Wi-Fi Stress Validation:**
   - Tested desktop Chrome ↔ Android Chrome over LAN Wi-Fi (`docs/WIFI_TRANSFER_TEST_RECORD.md`), including a **17-file, 448.4 MB (`448,382,544 B`)** bidirectional session (`7UHK-QT6N`) where **8 files completed with SHA-256 verification** and **200/372 chunks (`~209.7 MB`)** persisted on a concurrent **389.91 MB** video with zero integrity failures.

---

## 3. Documents in This Folder

- [`sharansh-contributions.md`](./sharansh-contributions.md) — Detailed breakdown of Sharansh Patel's **30%** ownership across WebRTC transport, chunked transfer, local recovery, integrity, and resume/interview talking points.
- [`member-breakdown.md`](./member-breakdown.md) — Detailed workspace-by-workspace breakdown for **Devesh (25%)**, **Vikram (25%)**, and **Ankur (20%)**.
