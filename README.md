# PeerLink V1

**Share directly. Transfer reliably. Resume where you left off.**

PeerLink is a browser-to-browser **resumable peer-to-peer file transfer** application built as a **9-workspace TypeScript monorepo**. Devices pair via QR code, invitation link, or room code, negotiate encrypted **WebRTC DataChannels**, persist file chunks locally in **OPFS / IndexedDB** *before* acknowledging delivery, and verify reconstructed files with **Web Worker incremental SHA-256**—without ever uploading file payloads to cloud storage.

---

## Key Highlights

- **Strict Transport Decoupling:** Transfer scheduling, recovery, and integrity depend only on the abstract `PeerTransport` interface—never directly on WebRTC or Socket.IO—enabling deterministic fault-injection testing with `MockPeerTransport`.
- **Reliable Chunking & Recovery:** Splits files into `256 KiB`–`1 MiB` logical chunks over `<= 64 KiB` SCTP frames, separates `peerlink-control` from `peerlink-data` channels, and preserves interrupted chunks locally for **24 hours** (independent of **30-minute** room expiration).
- **Verified End-to-End:** Passes `tsc --noEmit` across all **9 workspaces**, **23 Vitest unit tests** (`8` suites), **PostgreSQL integration tests**, **Playwright 2-browser WebRTC E2E recovery tests**, and a live **17-file, 448.4 MB** bidirectional laptop-to-phone Wi-Fi stress test.

| Light Mode (Stone & Cream) | Dark Mode (Charcoal & Antique Gold) |
| :---: | :---: |
| ![PeerLink Dashboard Light](docs/screenshots/dashboard-light.png) | ![PeerLink Dashboard Dark](docs/screenshots/dashboard-dark.png) |

---

## Architecture Summary

```mermaid
flowchart LR
    UI["@peerlink/web<br/>React 19 · Neumorphic UI"] --> Core["@peerlink/core<br/>PeerLinkClient"]
    Core --> Transfer["@peerlink/transfer<br/>32-Chunk Pipeline & Flow Control"]
    Transfer --> Recovery["@peerlink/recovery<br/>OPFS Worker / IndexedDB"]
    Transfer --> Integrity["@peerlink/integrity<br/>Web Worker SHA-256"]
    Transfer --> Transport["@peerlink/transport<br/>PeerTransport Interface"]
    Transport -. "Runtime" .-> WebRTC["WebRtcTransport<br/>Dual DataChannels + ICE/STUN/TURN"]
    Transport -. "Tests" .-> Mock["MockPeerTransport"]
    Core <-->|"Socket.IO + REST"| Server["@peerlink/server<br/>Express · SignalingGateway · HMAC TURN"]
    Server --> DB[("PostgreSQL / InMemory<br/>Metadata Only")]
```

### 9-Workspace Structure

| Workspace | Responsibility |
|---|---|
| `packages/shared` | Error taxonomy (`PeerLinkError`), `ChunkBitset` range compression, formatting & token helpers |
| `packages/protocol` | Versioned Zod signaling/control schemas, state enums, compact binary chunk frames |
| `packages/transport` | `PeerTransport` contract, `WebRtcTransport` (`<= 64 KiB` SCTP framing, stats), `MockPeerTransport` |
| `packages/integrity` | Dedicated Web Worker incremental SHA-256 hashing (`@noble/hashes`) & file fingerprinting |
| `packages/recovery` | OPFS `SyncAccessHandle` worker, relaxed-durability IndexedDB fallback, orphan/quota sweeps |
| `packages/transfer` | `TransferEngine` adaptive chunking (`256 KiB`–`1 MiB`), backpressure (`4 MiB` HWM), pause/resume |
| `packages/core` | `PeerLinkClient` & `SocketIoSignalingClient` orchestration + session restoration |
| `apps/server` | Express REST API, Socket.IO `SignalingGateway`, PostgreSQL migrations/store, ephemeral TURN credentials |
| `apps/web` | Vite + React UI (`Fraunces` + `Inter`, Light/Dark/System themes, mobile thumb-zone nav, transfer filters) |

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React, TypeScript, Vite, custom CSS tokens (Warm Editorial Neumorphism), Lucide icons, `qrcode` |
| **Backend & Signaling** | Node.js (`>= 22`), Express, Socket.IO, Zod, HMAC-SHA1 TURN credential generator (`coturn` compatible) |
| **P2P Networking** | WebRTC `RTCPeerConnection`, dual ordered `RTCDataChannel`s (DTLS/SCTP), ICE / STUN / TURN |
| **Persistence & Integrity** | PostgreSQL (`pg`, optional `InMemoryDataStore` fallback), OPFS `FileSystemSyncAccessHandle`, IndexedDB, Web Crypto / `@noble/hashes` |
| **Testing** | Vitest, Supertest, Playwright (multi-browser WebRTC E2E & throughput benchmarks) |

---

## Quick Setup

### Prerequisites
- **Node.js `>= 22.0.0`** and **npm `>= 10.0.0`**
- *(Optional)* **PostgreSQL** (`DATABASE_URL` in `.env`) — omit to run immediately with the built-in `InMemoryDataStore`

### 1. Install, Build & Run
```bash
# Install monorepo dependencies
npm install

# (Optional) Configure PostgreSQL / TURN variables; works out-of-the-box without it
cp .env.example .env

# Build all 9 workspaces
npm run build

# Run PostgreSQL migrations (only if DATABASE_URL is set)
npm run db:migrate

# Start Express signaling server (:3001) + Vite web app (:5173, LAN-accessible)
npm run dev
```
Open `http://localhost:5173/`, click **Create Room**, and connect a second browser tab or phone on the same Wi-Fi using the generated QR code, link, or 8-character room code.

### 2. Verification Commands
```bash
npm run typecheck         # TypeScript check across all 9 workspaces
npm test                  # 8 Vitest suites (23 unit & fault-injection tests)
npm run test:integration  # PostgreSQL migration & persistence test (requires TEST_DATABASE_URL / DATABASE_URL)
npm run test:e2e          # Playwright 2-browser WebRTC pairing, pause/reload recovery & mobile tests
```

---

## Additional Documentation

- [**Architecture & Protocol Deep Dive**](docs/ARCHITECTURE.md) — Internal interfaces, wire protocol, and storage lifecycle
- [**Deployment & TURN Setup (AWS / Supabase)**](docs/DEPLOYMENT_AWS.md) — Production database, TURN relay, and AWS hosting plan
- [**Live Wi-Fi Stress Test Record**](docs/WIFI_TRANSFER_TEST_RECORD.md) — Real laptop ↔ phone benchmarks and 17-file (`448.4 MB`) transfer log
- [**Team Contributions Breakdown**](docs/team-contributions/README.md) — Four-engineer workspace ownership (`Sharansh 30%`, `Devesh 25%`, `Vikram 25%`, `Ankur 20%`)
