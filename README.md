# PeerLink — Version 1

**Share directly. Transfer reliably. Resume where you left off.**

PeerLink is a browser-based, internet-first **peer-to-peer file transfer** platform built with **WebRTC DataChannels**, a strict **transport-independent transfer engine**, **OPFS / IndexedDB chunk persistence**, **Web Worker incremental SHA-256 verification**, and an **Express + Socket.IO + PostgreSQL** signaling backend.

---

## Visual Snapshots

### Warm Editorial Neumorphism — Light & Dark Modes

PeerLink supports **Light**, **Dark**, and **System** theme modes (`Fraunces` editorial headings + `Inter` UI/tabular numerals) with zero theme-switching impact on active transfers.

| Pairing View — Light Mode (Stone & Cream) | Pairing View — Dark Mode (Charcoal & Antique Gold) |
| :---: | :---: |
| ![Pairing View Light](docs/screenshots/pairing-light.png) | ![Pairing View Dark](docs/screenshots/pairing-dark.png) |

| Active Room & Verified Transfer — Light Mode | Active Room & Verified Transfer — Dark Mode |
| :---: | :---: |
| ![Transfer Dashboard Light](docs/screenshots/dashboard-light.png) | ![Transfer Dashboard Dark](docs/screenshots/dashboard-dark.png) |

---

## Key Capabilities

- **3 Pairing Methods with Creator Approval:** Share via **QR code** (auto-resolves LAN IP in local dev), **invitation link** (`?invite=`), or **8-character room code** (`XXXX-XXXX`), backed by 256-bit hashed single-use admission tokens (`token_hash`) and sliding-window rate limiting.
- **Transport-Independent Engine (`PeerTransport`):** Transfer scheduling, flow control, chunk ACKs, recovery, and integrity logic never import WebRTC or Socket.IO—allowing deterministic fault-injection testing via `MockPeerTransport` alongside real `WebRtcTransport`.
- **Dual SCTP Channels & Sub-Frame Segmentation:** Separates `peerlink-control` (ACKs, pause/resume, cancel) from `peerlink-data` (binary chunks) to prevent head-of-line blocking, segmenting `256 KiB` logical chunks into `<= 64 KiB` SCTP transport frames clamped to `RTCSctpTransport.maxMessageSize`.
- **Reliable ACK-After-Persist & Reload Recovery:** Receivers verify each chunk's SHA-256 and write to **OPFS** (primary) or **IndexedDB** (fallback) *before* emitting `CHUNK_ACK`. Interrupted transfers preserve persisted chunks for **24 hours**, independent of the **30-minute** temporary room expiration.
- **Zero-OOM Incremental Integrity:** Streaming whole-file SHA-256 runs inside a dedicated Web Worker (`@noble/hashes/sha256`) over `File.slice()` and OPFS/IndexedDB streams without loading full files into JS memory.
- **STUN + Ephemeral TURN Credentials:** Mints time-limited HMAC-SHA1 TURN credentials (`coturn` REST convention) server-side for approved participants only, and displays live **Direct P2P vs. TURN Relayed** route & RTT diagnostics.

---

## System Architecture

```mermaid
flowchart TB
    subgraph Client["Browser Client (@peerlink/web + @peerlink/core)"]
        UI["React UI (Light / Dark / System)"]
        Engine["TransferEngine (@peerlink/transfer)<br/>256 KiB Chunks, Bounded Flow Control, EWMA Telemetry"]
        Recovery["RecoveryManager (@peerlink/recovery)<br/>OPFS Primary / IndexedDB Fallback + Bitsets"]
        Integrity["IntegrityService (@peerlink/integrity)<br/>Web Worker Incremental SHA-256"]
        TransportIF["PeerTransport Interface (@peerlink/transport)"]
        WebRTC["WebRtcTransport<br/>Dual DataChannels + <= 64 KiB SCTP Framing + Perfect Negotiation"]
        Mock["MockPeerTransport<br/>Deterministic Fault Injection for Vitest"]
        SigClient["SocketIoSignalingClient"]
    end

    subgraph Backend["Backend Server (@peerlink/server)"]
        REST["Express REST API<br/>Rooms, Invites, Rate Limiter, HMAC TURN"]
        WS["Authenticated Socket.IO Signaling Gateway"]
        Store[("PostgreSQL / InMemoryDataStore<br/>Zero File Payload Storage")]
    end

    subgraph Network["ICE Connectivity"]
        STUN["STUN Server"]
        TURN["TURN Relay Fallback"]
    end

    UI --> Engine
    Engine --> Recovery
    Engine --> Integrity
    Engine --> TransportIF
    TransportIF -. "Browser Runtime" .-> WebRTC
    TransportIF -. "Unit / Fault Tests" .-> Mock
    WebRTC <--> SigClient
    SigClient <--> WS
    UI --> REST
    REST --> Store
    WS --> Store
    WebRTC <-->|"Direct DTLS/SCTP"| WebRTC
    WebRTC <--> STUN
    WebRTC <-->|"Encrypted Relay"| TURN
```

### Monorepo Dependency Graph

```mermaid
flowchart LR
    SH["@peerlink/shared<br/>Errors, Bitset, Crypto"]
    PR["@peerlink/protocol<br/>States, Zod, 60B Frames"]
    IN["@peerlink/integrity<br/>Worker SHA-256"]
    RC["@peerlink/recovery<br/>OPFS & IndexedDB"]
    TR["@peerlink/transport<br/>PeerTransport & WebRTC"]
    TX["@peerlink/transfer<br/>TransferEngine"]
    CO["@peerlink/core<br/>PeerLinkClient"]
    SV["@peerlink/server<br/>Express + Socket.IO + pg"]
    WB["@peerlink/web<br/>React + Vite + Theme"]

    PR --> SH
    IN --> SH
    RC --> SH
    RC --> PR
    RC --> IN
    TR --> SH
    TR --> PR
    TX --> SH
    TX --> PR
    TX --> IN
    TX --> RC
    TX --> TR
    CO --> PR
    CO --> TR
    CO --> TX
    CO --> RC
    SV --> SH
    SV --> PR
    WB --> CO
    WB --> TX
```

---

## Transfer & Recovery Protocol

### Pairing, ACK-After-Persist & Reload Recovery Flow

```mermaid
sequenceDiagram
    autonumber
    actor Creator as Room Creator
    participant Server as Signaling & REST Server
    actor Peer as Room Participant

    Creator->>Server: POST /api/rooms
    Server-->>Creator: roomCode + inviteToken (only token_hash stored)
    Peer->>Server: POST /api/rooms/join-request (QR / Link / Code)
    Server-->>Creator: room:join-request
    Creator->>Server: POST /api/rooms/:id/approve
    Server-->>Peer: room:approval-result + GET /ice-servers (HMAC TURN)
    Creator<<->>Peer: SDP Offer/Answer + ICE via Socket.IO -> Dual DataChannels Open

    Creator->>Peer: TRANSFER_REQUEST (Control Channel)
    Peer-->>Creator: TRANSFER_ACCEPT
    loop Each 256 KiB Logical Chunk (<= 64 KiB SCTP Frames)
        Creator->>Peer: CHUNK_DATA (60B Header + Chunk SHA-256 + Payload)
        Note over Peer: Verify Chunk SHA-256 & persist to OPFS/IDB
        Peer-->>Creator: CHUNK_ACK (sent strictly AFTER persistence)
    end

    Note over Creator,Peer: Connection drops or browser reloads
    Creator->>Peer: Reconnect WebRTC -> RECOVERY_REQUEST (recoveryToken)
    Peer-->>Creator: RECOVERY_METADATA (persisted receivedRanges)
    Creator->>Peer: MISSING_CHUNKS -> retransmit unpersisted chunks only
    Creator->>Peer: INTEGRITY_CHECK (Whole-file streaming SHA-256)
    Peer-->>Creator: INTEGRITY_RESULT (valid: true) -> TRANSFER_COMPLETE
```

### Explicit Transfer State Machine

```mermaid
stateDiagram-v2
    [*] --> waiting_approval
    waiting_approval --> preparing : TRANSFER_ACCEPT
    waiting_approval --> cancelled : TRANSFER_REJECT / CANCEL
    preparing --> transferring
    transferring --> paused : TRANSFER_PAUSE
    paused --> transferring : TRANSFER_RESUME
    transferring --> interrupted : Transport Disconnect / Reload
    paused --> interrupted : Transport Disconnect / Reload
    interrupted --> resuming : RECOVERY_REQUEST
    resuming --> transferring : MISSING_CHUNKS
    transferring --> verifying : All Chunks ACKed
    verifying --> completed : SHA-256 Match
    verifying --> failed : INTEGRITY_MISMATCH
    failed --> resuming : Retry Recovery
    transferring --> cancelled : TRANSFER_CANCEL
    paused --> cancelled : TRANSFER_CANCEL
    interrupted --> cancelled : TRANSFER_CANCEL
    completed --> [*]
    cancelled --> [*]
```

---

## Database Schema (Zero File Content Storage)

PostgreSQL stores only room lifecycle, hashed invitations, participant sessions, and recovery metadata (`apps/server/src/db/migrations/001_initial_schema.sql`). File bytes remain strictly on peer devices.

```mermaid
erDiagram
    ROOMS ||--o{ INVITATIONS : has
    ROOMS ||--o{ PARTICIPANTS : admits
    ROOMS ||--o{ TRANSFERS : coordinates
    TRANSFERS ||--|| TRANSFER_RECOVERY : tracks

    ROOMS {
        uuid id PK
        varchar room_code
        uuid creator_session_id
        varchar status
        timestamptz expires_at
        timestamptz max_expires_at
        timestamptz terminated_at
    }
    INVITATIONS {
        uuid id PK
        uuid room_id FK
        char token_hash UK
        varchar status
        timestamptz expires_at
        timestamptz used_at
    }
    PARTICIPANTS {
        uuid id PK
        uuid room_id FK
        uuid session_id
        char session_token_hash
        varchar role
        varchar connection_status
    }
    TRANSFERS {
        uuid id PK
        uuid room_id FK
        text file_name
        bigint file_size
        integer chunk_size
        integer total_chunks
        varchar status
        timestamptz recovery_expires_at
    }
    TRANSFER_RECOVERY {
        uuid transfer_id PK,FK
        varchar recovery_owner
        integer persisted_chunk_count
        jsonb received_chunk_ranges
        varchar recovery_status
    }
```

---

## Performance Benchmark & Graphs

Measured on a live two-browser Chromium WebRTC session (`tests/e2e/benchmark.spec.ts`) transferring **16 MiB** random binary payloads over a **direct** P2P connection with **OPFS** persistence and **Web Worker streaming SHA-256** verification:

```mermaid
xychart-beta
    title "End-to-End Throughput by Logical Chunk Size (16 MiB, Direct WebRTC + OPFS + SHA-256)"
    x-axis ["256 KiB Chunks (Default)", "512 KiB Chunks"]
    y-axis "Throughput (MB/s)" 0 --> 5
    bar [4.03, 3.23]
```

```mermaid
xychart-beta
    title "End-to-End Transfer + Verify Duration (ms, Lower is Better)"
    x-axis ["256 KiB Chunks (Default)", "512 KiB Chunks"]
    y-axis "Duration (ms)" 0 --> 6000
    bar [3970, 4951]
```

### Measured Benchmark Results

| Scenario | Chunk Size | Connect Time | Total Transfer + Verify | Throughput | Path & Storage |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **16 MiB Full Transfer** | `256 KiB` *(64 chunks, default)* | `289 ms` | `3,970 ms` | **`4.03 MB/s` (`33.81 Mbps`)** | Direct P2P · OPFS |
| **16 MiB Full Transfer** | `512 KiB` *(32 chunks)* | `160 ms` | `4,951 ms` | `3.23 MB/s` (`27.11 Mbps`) | Direct P2P · OPFS |
| **Pause + Reload + Resume** | `256 KiB` | `593 ms` *(reload + WebRTC reconnect)* | `3,988 ms` *(remaining + verify)* | **18 / 64 chunks preserved (`28.1%` skipped)** | Direct P2P · OPFS |

> **Why `256 KiB` outperformed `512 KiB`:** With an 8-chunk in-flight window and `<= 64 KiB` SCTP sub-frames, `256 KiB` chunks overlap Web Worker SHA-256 hashing and OPFS `createWritable` commits more evenly, yielding **24.8% higher end-to-end throughput** than `512 KiB` (`4.03` vs. `3.23 MB/s`).

---

## Design System & Color Tokens

Defined in [`apps/web/src/styles/globals.css`](apps/web/src/styles/globals.css) and [`apps/web/src/providers/theme-provider.tsx`](apps/web/src/providers/theme-provider.tsx):

| Token | Light Theme | Dark Theme | Role |
| :--- | :--- | :--- | :--- |
| `--bg` | `#D3D4C0` *(Stone)* | `#000000` *(Black)* | Main canvas |
| `--bg-elevated` | `#F3E4C9` *(Cream)* | `#282A3A` *(Charcoal)* | Raised `.neu-card` surfaces |
| `--primary` | `#8B5E3C` *(Earth Brown)* | `#C69749` *(Antique Gold)* | Primary accent & progress fill |
| `--primary-strong` | `#0A2947` *(Navy)* | `#C69749` *(Antique Gold)* | Primary action buttons |
| `--primary-soft` | `#F3E4C9` *(Cream)* | `#735F32` *(Olive Gold)* | Selected & active states |
| `--text-heading` | `#0A2947` *(Navy)* | `#F3E4C9` *(Cream)* | `Fraunces` headings |

---

## Project Structure

```text
PeerLink/
├── package.json                    # npm workspaces root scripts
├── tsconfig.base.json              # Strict shared TypeScript compiler config
├── playwright.config.ts            # Multi-context WebRTC E2E configuration
├── .env.example                    # Server & client environment variables
├── docs/
│   ├── ARCHITECTURE.md             # Deep dive into packages, flows, protocol & env vars
│   ├── DEPLOYMENT_AWS.md           # Supabase/TURN setup & AWS Free Tier deployment plan
│   └── screenshots/                # Light & Dark mode UI snapshots
├── packages/
│   ├── shared/                     # Errors, ChunkBitset, room-code & crypto helpers
│   ├── protocol/                   # State machines, Zod schemas, 60B binary frames
│   ├── transport/                  # PeerTransport IF, SCTP framing, WebRtcTransport, MockPeerTransport
│   ├── integrity/                  # Web Worker incremental SHA-256 & fingerprints
│   ├── recovery/                   # OPFS / IndexedDB chunk storage & 24h recovery manager
│   ├── transfer/                   # TransferEngine, backpressure pump, EWMA telemetry
│   └── core/                       # PeerLinkClient & SocketIoSignalingClient facade
├── apps/
│   ├── server/                     # Express API, Socket.IO gateway, pg/in-memory stores, HMAC TURN
│   └── web/                        # Vite + React + Warm Editorial Neumorphism UI
└── tests/e2e/
    ├── peerlink.spec.ts            # Full 2-browser pairing, transfer, reload recovery, theme & mobile E2E
    └── benchmark.spec.ts           # Chunk-size & recovery benchmark suite
```

---

## Starter Guide: How to Start & Create Your First Transfer

Follow these steps to boot PeerLink locally and complete a two-device transfer:

### 1. Start the Servers
```bash
npm install
npm run build
npm run dev
```
This starts both:
- **Frontend (`@peerlink/web`):** `http://localhost:5173/` (and your Wi-Fi IP, e.g. `http://192.168.x.x:5173/`)
- **Signaling & API (`@peerlink/server`):** `http://localhost:3001` (defaults to `InMemoryDataStore` if `DATABASE_URL` is unset)

### 2. Create a Room & Pair Two Devices
1. **On Device A (Creator):** Open `http://localhost:5173/` and click **Create Room**. PeerLink generates a 30-minute room with an 8-character code (`XXXX-XXXX`), a shareable invite URL, and a QR code (using your PC's Wi-Fi IP automatically when opened from `localhost`).
2. **On Device B (Participant):** Open PeerLink in a second browser window (or scan the QR code from a phone on the same Wi-Fi) and join using the **QR code**, **Invitation Link**, or **8-character Room Code**.
3. **Approve Access:** On Device A, click **Approve** in the *Participant Requesting Access* panel. Both devices immediately negotiate WebRTC (`peerlink-control` + `peerlink-data`) and display **`connected`**.

### 3. Transfer, Pause & Recover
1. Drop or choose one or more files in **Send Files** (either device can send or receive).
2. Click **Accept Transfer** on the receiving device.
3. Use **Pause**, **Resume**, or test a browser reload mid-transfer—re-attach the original file on the sender and PeerLink resumes only the missing chunks before running whole-file SHA-256 verification.

> **Further Reading:**
> - [**Full Technical Architecture & Lifecycle Guide**](docs/ARCHITECTURE.md) — Deep explanation of every package, protocol message, OPFS/IndexedDB storage, and environment variable.
> - [**Database, TURN & AWS Free Tier Deployment Plan**](docs/DEPLOYMENT_AWS.md) — Step-by-step guide for Supabase PostgreSQL, Metered.ca / `coturn` TURN relays, and hosting live on AWS Free Tier.

---

## Getting Started (Environment & Database Setup)

### Prerequisites
- **Node.js** `>= 22.0.0` (`npm >= 10.0.0`)
- *(Optional)* **PostgreSQL** connection string (`DATABASE_URL`) — if omitted in development, `@peerlink/server` automatically runs with `InMemoryDataStore`

### Installation & Local Development

```bash
# 1. Install all monorepo dependencies
npm install

# 2. (Optional) Configure environment variables
cp .env.example .env

# 3. Build all workspace packages
npm run build

# 4. Run database migrations (only required when DATABASE_URL is set)
npm run db:migrate

# 5. Start both signaling server (:3001) and Vite frontend (:5173, LAN-enabled)
npm run dev
```

Open `http://localhost:5173/` on your desktop. When creating a room from `localhost`, PeerLink automatically detects your PC's Wi-Fi IP via `/api/network-info` and embeds it into the QR code and invite link for instant mobile pairing on the same LAN.

---

## Testing & Verification

| Suite | Command | Coverage |
| :--- | :--- | :--- |
| **Typecheck** | `npm run typecheck` | Strict `tsc --noEmit` across all 9 workspaces |
| **Unit & Fault Tests** | `npm test` | **8 test files, 22 Vitest tests** (`shared`, `protocol`, `integrity`, `recovery`, `transport`, `transfer`, `core`, `server`) |
| **PostgreSQL Integration** | `npm run test:integration` | Migrations, constraints, and recovery persistence against `TEST_DATABASE_URL` |
| **End-to-End Browser** | `npm run test:e2e` | Chromium 2-browser WebRTC transfer, pause/reload/recovery, theme switching, and `375x812` mobile layout |
| **Performance Benchmark** | `npx playwright test benchmark.spec.ts --reporter=list` | 256 KiB vs. 512 KiB throughput, connect latency, and reload recovery savings |
