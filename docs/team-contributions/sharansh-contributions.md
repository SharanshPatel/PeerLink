# Sharansh Patel — Individual Contribution Breakdown (30%)

**Role:** Core WebRTC Transport, Chunked Transfer Engine, Local Recovery & SHA-256 Integrity  
**Estimated Contribution Share:** **30%** of PeerLink V1 engineering effort

---

## 1. Workspaces & Files Owned

### A. `@peerlink/transport` (`packages/transport/src/*`)
- `peer-transport.ts`: Transport-agnostic `PeerTransport` interface decoupling P2P networking from transfer state, recovery, and UI layers.
- `webrtc-transport.ts`: Dual ordered `RTCDataChannel` lifecycle (`peerlink-control` + `peerlink-data`), Perfect Negotiation SDP handling, ICE candidate queuing, dynamic SCTP `maxMessageSize` negotiation, `getStats()` path classification (`direct` vs. `relayed` + RTT), buffer drain events, and clean handler detachment on teardown/reconnect.
- `framing.ts`: Explicit segmentation and reassembly of transport payloads (`<= 64 KiB` frames) via `segmentTransportMessage` and `TransportFrameReassembler`.
- `mock-transport.ts`: Deterministic `MockPeerTransport` supporting simulated latency, disconnects, and buffer pressure for unit tests.
- `tests/transport.test.ts`: 2 unit tests covering frame segmentation/reassembly and control/data delivery + disconnect behavior.

### B. `@peerlink/transfer` (`packages/transfer/src/*`)
- `transfer-engine.ts`: Core `TransferEngine` implementing adaptive chunk sizing (`256 KiB` / `512 KiB` / `1 MiB`, plus `1 MiB` IndexedDB-mode tuning), 32-chunk in-flight pipelining, `4 MiB` high-water / `1 MiB` low-water backpressure (`waitForBufferDrain`), pause/resume/cancel, Web Locks active-transfer hold, duplicate-chunk protection, and quota-pressure eviction on accept.
- `tests/transfer.test.ts`: 5 unit tests covering multi-chunk E2E delivery, receiver-ACK-only persistence invariants, pause/resume, disconnect recovery, and corrupted-chunk rejection/retry.

### C. `@peerlink/recovery` (`packages/recovery/src/*`)
- `opfs-storage.ts` & `opfs.worker.ts`: Dedicated Web Worker using `FileSystemSyncAccessHandle` for high-throughput `.part` random-access chunk writes in Secure Contexts.
- `idb-storage.ts` & `recovery-store.ts`: Cross-browser IndexedDB chunk & metadata fallback using `{ durability: 'relaxed' }` transactions (`openRelaxedReadWriteTransaction`) to minimize flash fsync stalls on plain-HTTP LAN URLs.
- `recovery-manager.ts` & `chunk-storage.ts`: Batched checkpoint persistence, missing-range calculation, `24h` interrupted retention, `2h` unsaved completed retention, orphaned `.part`/IDB chunk sweeping, and quota-pressure completed-buffer eviction.
- `memory-storage.ts` & `tests/recovery.test.ts`: In-memory storage adapter + 2 unit tests verifying bitset missing ranges, expiry purging, orphan sweeps, and quota eviction.

### D. `@peerlink/integrity` & Live Wi-Fi Profiling (`packages/integrity/src/*`, `docs/WIFI_TRANSFER_TEST_RECORD.md`)
- `integrity-service.ts` & `integrity.worker.ts`: Dedicated Web Worker incremental SHA-256 hashing (`@noble/hashes`) per chunk and across whole streams without buffering multi-GB files in memory.
- `tests/integrity.test.ts`: Streaming chunk + whole-file SHA-256 integrity unit test.
- `docs/WIFI_TRANSFER_TEST_RECORD.md`: Authored live laptop↔phone Wi-Fi test logs (`Z649-J828`, `PHPP-9DRC`, `7UHK-QT6N`), identifying IndexedDB fsync bottlenecks (`204 KB/s` baseline) and validating the 17-file / `448.4 MB` bidirectional stress test.

---

## 2. Key Bugs Caught & Resolved

1. **Plain-HTTP IndexedDB Throughput Bottleneck (`204 KB/s` → Relaxed IDB + `1 MiB` Chunks):**  
   In Test Case 1 (`Z649-J828`), plain-HTTP LAN origins (`192.168.1.5:5173`) disabled OPFS and forced sequential default-durability IndexedDB transactions per `256 KiB` chunk. Added `{ durability: 'relaxed' }` transactions, `1 MiB` chunk sizing on `indexeddb` for `>= 8 MiB` files, and pre-write-lock SHA-256 pipelining.
2. **Stale `RTCDataChannel.onerror` During Close/Reconnect (`webrtc-transport.ts`):**  
   Closing channels during reconnect or tab drops triggered spurious `WebRTC control data channel error` banners; resolved by detaching all channel/`RTCPeerConnection` event handlers before closing and surfacing Chromium `RTCErrorEvent` details.
3. **Browser Buffer Bloat After Saving Completed Files (`recovery-manager.ts`, `transfer-engine.ts`):**  
   Added immediate `.part`/IDB chunk cleanup upon saving files, 2-hour TTL for unsaved completed transfers, orphaned OPFS file sweeping, and quota-pressure eviction.

---

## 3. Resume & Interview Story (Ready to Paste)

> "PeerLink was split into 9 workspaces (`shared`, `protocol`, `integrity`, `recovery`, `transport`, `transfer`, `core`, `server`, `web`), so we divided the work across four people: Vikram handled the Express signaling backend, PostgreSQL schema, and HMAC TURN service (`server` — 25%); Devesh handled the shared protocol/client orchestration contracts (`protocol`, `shared`, `core`) plus the Playwright 2-browser E2E and benchmark suites (25%); Ankur handled the React UI, Warm Editorial Neumorphism theme, and mobile UX (`web` — 20%); and I owned the core WebRTC `PeerTransport` layer, chunked transfer engine, OPFS/IndexedDB local recovery, and Web Worker SHA-256 integrity packages (`transport`, `transfer`, `recovery`, `integrity` — 30%). To avoid breaking each other's modules, we enforced strict interface boundaries (`PeerTransport` + Zod wire schemas) and required full 9-workspace `tsc --noEmit` checks, 8 Vitest suites (including `MockPeerTransport` fault-injection tests), PostgreSQL integration tests, and Playwright E2E flows before integrating changes. That caught transport teardown races and data-channel/protocol regressions early—and during our live 17-file, 448.4 MB bidirectional laptop-to-phone Wi-Fi stress test (`7UHK-QT6N`), adaptive chunk scaling (`256 KiB` / `512 KiB` / `1 MiB`) and incremental SHA-256 checks completed 8 mixed-type files and persisted 200/372 chunks (`~209.7 MB`) of a concurrent 389.91 MB MP4 with zero corrupted chunks."
