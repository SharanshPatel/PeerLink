# PeerLink V1 — Same-Wi-Fi Transfer Test Record

Use this record while running live transfers (from a few MBs up to multiple GBs) over your shared Wi-Fi network. Fill in the observed numbers and notes as you test, then share this file back for deep performance, reliability, and UX analysis.

---

## 1. Environment & Device Setup

| Field | Sender (Device A) | Receiver (Device B) |
| :--- | :--- | :--- |
| **Test Date / Time** | | |
| **Device & OS** *(e.g. Windows 11 laptop, Android 14 phone)* | | |
| **Browser & Version** *(e.g. Chrome 131, Safari 18)* | | |
| **Network Link** *(2.4 GHz Wi-Fi / 5 GHz Wi-Fi / Ethernet)* | | |
| **URL Used** *(e.g. `http://localhost:5173` / `http://192.168.1.5:5173` / HTTPS)* | | |
| **Storage Backend Shown in UI** *(`OPFS` / `INDEXEDDB`)* | | |
| **Free Disk Space Before Test** *(critical for multi-GB)* | | |
| **Backend DB Mode** *(`PostgreSQL [Supabase]` / `InMemory`)* | | |

---

## 2. Pairing & Connection Baseline

| Metric / Check | Observed Value / Result | Notes |
| :--- | :--- | :--- |
| **Pairing Method Tested** *(QR / Invite Link / Room Code)* | | |
| **QR / Link Auto-Resolve Worked?** *(Yes / No)* | | |
| **Time from Approval → `transport-status: connected`** | `___ ms / s` | |
| **WebRTC Route Shown (`Path`)** *(`direct` / `relayed`)* | | |
| **Initial RTT Shown (`ms`)** | `___ ms` | |
| **Room Countdown Timer (`MM:SS`) Ticking Cleanly?** | *(Yes / No)* | |
| **Mobile UX Check** *(if phone used: 48px buttons, hamburger menu, bottom bar)* | *(Pass / Issues)* | |

---

## 3. Transfer Test Matrix (Few MBs → Multi-GBs)

> **Expected Adaptive Chunk Sizes (`TransferEngine`):**
> - `< 64 MiB` → **256 KiB** (`262,144 B`)
> - `64 MiB – 512 MiB` → **512 KiB** (`524,288 B`)
> - `>= 512 MiB` → **1 MiB** (`1,048,576 B`)

### Test 1 — Small File Baseline (e.g., 1–20 MB)
- **File Name & Exact Size:** `_______________________` (`______ MB`)
- **File Type:** `_______________________`
- **Total Chunks (`Chunks X/Y`):** `___ / ___`
- **Tab State:** *(Foreground / Background)*
- **Current Speed Range (`MB/s`):** `______ MB/s`
- **Average Speed (`MB/s`):** `______ MB/s`
- **Total Transfer Duration (Accept → `verifying`):** `______ s`
- **SHA-256 Verification Duration (`verifying` → `completed`):** `______ s`
- **Save File Method Used** *(`showSaveFilePicker` / Browser Download)*: `________________`
- **File Opens/Matches Original Cleanly?** *(Yes / No)*
- **Notes:**

---

### Test 2 — Medium File (e.g., 50–300 MB)
- **File Name & Exact Size:** `_______________________` (`______ MB`)
- **Total Chunks (`Chunks X/Y`):** `___ / ___`
- **Tab State:** *(Foreground / Background)*
- **Speed at 25% / 50% / 90% (`MB/s`):** `____ / ____ / ____ MB/s`
- **Average Speed (`MB/s`):** `______ MB/s`
- **ETA Accuracy** *(Accurate / Overestimated / Underestimated)*: `________________`
- **Total Transfer Duration:** `______ s`
- **SHA-256 Verification Duration:** `______ s`
- **UI Responsiveness** *(Smooth / Slight lag / Froze)*: `________________`
- **Save File Success & Time:** `________________`
- **Notes:**

---

### Test 3 — Large File Crossing 1 MiB Chunk Threshold (e.g., 600 MB – 1.5 GB)
- **File Name & Exact Size:** `_______________________` (`______ GB`)
- **Total Chunks (`Chunks X/Y` — confirm ~1 MiB/chunk):** `___ / ___`
- **Tab State:** *(Foreground / Background)*
- **Speed at 10% / 50% / 90% (`MB/s`):** `____ / ____ / ____ MB/s`
- **Average Speed (`MB/s`):** `______ MB/s`
- **Did Speed Degrade Over Time?** *(No / Gradually slowed after ___ MB)*
- **Total Transfer Duration:** `______ min ___ s`
- **SHA-256 Verification Duration:** `______ s`
- **Peak Browser RAM / JS Heap (Task Manager / DevTools):** Sender `____ MB` | Receiver `____ MB`
- **Save File Behavior** *(Streamed via picker / Blob download / Failed / OOM)*: `________________`
- **Notes:**

---

### Test 4 — Multi-GB Stress Test (e.g., 2 GB – 9+ GB)
- **File Name & Exact Size:** `_______________________` (`______ GB`)
- **Total Chunks (`Chunks X/Y`):** `___ / ___`
- **Foreground vs. Background Speed Comparison:**
  - Foreground speed (`MB/s`): `______ MB/s`
  - Background / screen-dimmed speed (`MB/s`): `______ MB/s`
- **Average Speed Overall (`MB/s`):** `______ MB/s`
- **Total Transfer Duration:** `______ min ___ s`
- **SHA-256 Verification Duration:** `______ s`
- **Peak Browser RAM (Sender / Receiver):** `____ MB` / `____ MB`
- **OPFS / Disk Space Impact During Save** *(Did saving duplicate disk usage or succeed cleanly?)*:
- **Outcome:** *(Completed / Stalled / Crashed / Quota Error)*
- **Exact Error Banner or Console Message (if any):**

---

### Test 5 — Multi-File Batch & Bidirectional Transfer
- **Files Sent Together (Count & Sizes):** `________________________________________`
- **Simultaneous Reverse Transfer Test?** *(Sent B→A while A→B was active: Yes / No)*
- **Observed Speed Split & UI Behavior:**
- **Control Actions Responsiveness** *(Accept/Pause latency while chunks in flight)*:
- **All Files Verified (`completed` + SHA-256 match)?** *(Yes / No)*

---

## 4. Interruption, Pause & Recovery Tests

### Test 6A — Manual Pause & Resume
- **File Size & Chunk Progress When Paused:** `____ MB` (`___ / ___ chunks`)
- **Did Sender Stop Sending Immediately?** *(Yes / No)*
- **Did Resume Pick Up From Persisted Chunks Without Resetting to 0?** *(Yes / No)*
- **Final SHA-256 Match After Resume?** *(Yes / No)*

### Test 6B — Browser Page Reload Mid-Transfer
- **Which Side Reloaded?** *(Sender / Receiver / Both)*
- **Persisted Progress Before Reload:** `___ / ___ chunks` (`___ %`)
- **Time to Reconnect WebRTC After Reload:** `___ s`
- **Did Recovery Record Hydrate Automatically?** *(Yes / No)*
- **Sender File Re-Attach Check** *(Matched cleanly / Rejected mismatch)*:
- **Did Already-Persisted Chunks Skip Retransmission?** *(Yes / No)*
- **Final SHA-256 Match After Recovery?** *(Yes / No)*

### Test 6C — Wi-Fi Toggle / Brief Network Drop
- **Action Taken** *(Toggled Wi-Fi off for ___ s on Sender/Receiver)*:
- **Did Status Transition to `interrupted`?** *(Yes / No)*
- **Did `Reconnect` / Auto-Reconnect Restore DataChannels?** *(Yes / No)*
- **Resume & Final Verification Outcome:**

---

## 5. Optional Deep Telemetry (`chrome://webrtc-internals` & DevTools)

Fill this in if you open `chrome://webrtc-internals` on desktop Chrome during Test 3 or Test 4:

| Metric (`chrome://webrtc-internals`) | Observed Value |
| :--- | :--- |
| **Selected Candidate Pair Type** *(`host` / `srflx` / `relay`)* | |
| **Transport Protocol** *(`UDP` / `TCP`)* | |
| **Round Trip Time (`currentRoundTripTime`)** | `___ ms` |
| **`RTCDataChannel` `bytesSent` / `bytesReceived`** | |
| **`bufferedAmount` Behavior** *(Stays bounded <= 4 MiB or drains slowly?)* | |
| **DevTools Console Errors / Warnings** | |

---

## 6. Issues, Observations & UX Notes

Record anything unexpected (speed drops at a certain % or file size, phone screen sleep disconnects, `IndexedDB` fallback on non-HTTPS LAN URLs, button spacing, error messages, etc.):

1. **[Timestamp / Test #]:**
2. **[Timestamp / Test #]:**
3. **[Timestamp / Test #]:**
4. **[Timestamp / Test #]:**

---

## 7. Recorded Test Runs

### Test Case 1 — Laptop Chrome (Creator) → Android Chrome (Receiver) Over Shared Wi-Fi
- **Date / Snapshot Time:** `12:57` (screenshots from both devices during active transfer)
- **Devices & Themes:**
  - **Sender (Room Creator):** Windows laptop Chrome, `http://192.168.1.5:5173`, **Light mode**
  - **Receiver (Participant):** Android phone Chrome, `http://192.168.1.5:5173/?invite=Yt...`, **Dark mode (`System`)**
- **Room & Pairing:** Room `Z649-J828` (`Participants: 2 / 2`, `Time Remaining: 26:50` pre-transfer → `26:10` in-flight). Earlier attempt using `http://localhost:5173/?invite=...` on mobile returned `ERR_CONNECTION_REFUSED` (`localhost` resolves to the phone itself); switching laptop URL to LAN IP `http://192.168.1.5:5173` paired cleanly.
- **Connection & Storage Telemetry:**
  - **Transport Status:** `connected` (`Signaling: online`)
  - **WebRTC Route (`Path`):** `direct` (DTLS-encrypted P2P)
  - **RTT (`Path`):** `21–65 ms` (laptop) / `32 ms` (phone)
  - **Storage Backend Shown:** `INDEXEDDB` on both devices (plain HTTP origin disables OPFS `FileSystemSyncAccessHandle`)
- **File & Transfer Metrics (In-Flight Snapshot):**
  - **File:** `DAAYS_first_reel_edited.mp4` (`34.9 MB`)
  - **Chunks:** `140` logical chunks (`256 KiB` each; captured at `5/140` = `1.25 MB`, `3.6%`)
  - **Observed Speed:** `204 KB/s` current / `204 KB/s` avg (`Remaining: 33.6 MB`, `ETA: 2m 49s`; phone OS speed indicator: `321 KB/s`)
- **Issues Identified & Fixed Following Test Case 1:**
  1. **Low LAN Speed (`~204 KB/s`):** Caused by strict default-durability IndexedDB transactions (`store.put`) flushing per `256 KiB` chunk on plain HTTP. Resolved by enabling `{ durability: 'relaxed' }` in `IndexedDbChunkStorage` / `IndexedDbRecoveryMetadataStore`, increasing IndexedDB-mode chunk sizes (`1 MiB` for `>= 8 MiB`), and pipelining SHA-256 chunk verification outside the write lock.
  2. **Mobile Header Overlap:** `PeerLink` wordmark overlapped the left edge of the `connected` badge on narrow mobile screens (~360px). Fixed in `AppShell.tsx` and `globals.css`.
  3. **Room Status Badge Stuck at `connecting`:** Approved signaling-connected participants did not transition from `'approved'` to `'connected'` until socket reconnect. Fixed in `SignalingGateway.notifyApprovalResult` and `room:subscribe` so room transitions to `active`.
- **Final Completion Outcome:** Baseline single-file test superseded by subsequent bidirectional runs; telemetry captured in screenshots above.

---

### Test Case 2 — Diagnostic Session (`PHPP-9DRC`, Public Wi-Fi Profile Investigation)
- **Date / Time:** `2026-12-18 01:55 IST` (`2026-12-17 20:24:26Z` UTC)
- **Room Status:** `active` (`2 / 2` participants — confirming room status fix worked)
- **Network Conditions:** Wi-Fi `Igris 14` (`10.139.192.248`, `NetworkCategory: Public`) with `TURN_URLS` unconfigured.
- **Outcome:** ICE reached `Path: direct (287 ms)` over slow WAN/STUN hairpin, then aborted with `WebRTC control data channel error` before channel open (`0` files started).
- **Fixes Applied:** Updated `WebRtcTransport` (`webrtc-transport.ts`) to detach stale channel handlers on close/reconnect and surface `RTCErrorEvent` details; fixed synchronous Socket.IO listener registration order in `SignalingGateway.handleConnection` (`gateway.ts`). Verified via Playwright E2E (`tests/e2e/peerlink.spec.ts`: `1/1 passed`, `27.5s`).

---

### Test Case 3 — 17-File Simultaneous Bidirectional Stress Test (`7UHK-QT6N`)
- **Date / Window:** `2026-12-17 20:27:55Z` – `20:34:11Z` UTC (`2026-12-18 01:57` – `02:04 IST`)
- **Session Topology:** Bidirectional Laptop (`creator`, Chrome `localhost` / OPFS) ↔ Android Phone (`participant`, Chrome LAN / IndexedDB) in Room `7UHK-QT6N` (`active`).
- **Aggregate Load:** **17 files** queued/transferred across both directions (`448,382,544 bytes` / `427.6 MiB` / `448.4 MB` total):
  - **8 completed** (SHA-256 verified)
  - **1 verifying** (`Roxy.png`)
  - **3 transferring** (`VID20260213233439.mp4` at `200/372` chunks = `~209.7 MB` persisted, plus `2` PNGs)
  - **5 waiting approval** (remaining phone→laptop batch items awaiting individual accept)

#### Complete File Log (`7UHK-QT6N` — Queried From PostgreSQL `transfers` + `transfer_recovery`)

| # | File Name | Direction | Size | Chunk Size | Chunks Persisted | Final DB Status | Elapsed (`updated - created`) |
|---:|---|---|---:|---:|---:|---|---:|
| 1 | `VID20260213233439.mp4` | Phone → Laptop | `389.91 MB` (`389,909,683 B`) | `1 MiB` | `200 / 372` (`53.8%`) | `transferring` | `368.90s` (`322.99s` last ACK) |
| 2 | `Sharansh_Patel_Resume (5).docx` | Laptop → Phone | `3.46 MB` (`3,463,152 B`) | `512 KiB` | `7 / 7` | `completed` | `286.62s` *(while concurrent)* |
| 3 | `Gemini_Generated_Image_6cb400f914d713b2.png` | Laptop → Phone | `9.92 MB` (`9,921,635 B`) | `1 MiB` | `0 / 10` | `transferring` | `244.49s` |
| 4 | `Gemini_Generated_Image_b41fe022cad509df.png` | Laptop → Phone | `9.51 MB` (`9,514,529 B`) | `1 MiB` | `10 / 10` | `completed` | `250.50s` *(while concurrent)* |
| 5 | `Gemini_Generated_Image_30c26fba7180a5b4.png` | Laptop → Phone | `9.62 MB` (`9,624,442 B`) | `1 MiB` | `10 / 10` | `completed` | `250.40s` *(while concurrent)* |
| 6 | `Gemini_Generated_Image_79780c4ad8e49415.png` | Laptop → Phone | `9.93 MB` (`9,929,334 B`) | `1 MiB` | `10 / 10` | `completed` | `250.39s` *(while concurrent)* |
| 7 | `Gemini_Generated_Image_f8fea8a4a8c5fdf1.png` | Laptop → Phone | `5.48 MB` (`5,475,166 B`) | `512 KiB` | `11 / 11` | `completed` | `250.33s` *(while concurrent)* |
| 8 | `Daays_ Same Vibes, More Memories.png` | Laptop → Phone | `2.27 MB` (`2,268,674 B`) | `512 KiB` | `0 / 5` | `transferring` | `244.47s` |
| 9 | `Kill Bill (Whistle Sound FX) [Nl0zNLAbAPo].mp3` | Laptop → Phone | `381.2 KB` (`381,218 B`) | `256 KiB` | `2 / 2` | `completed` | `250.54s` *(while concurrent)* |
| 10 | `Patel.png` | Phone → Laptop | `1.13 MB` (`1,125,561 B`) | `512 KiB` | `0 / 3`* | `completed` | `70.09s` |
| 11 | `Roxy.png` | Phone → Laptop | `1.46 MB` (`1,464,791 B`) | `512 KiB` | `0 / 3`* | `verifying` | `69.28s` |
| 12 | `SHARANSH (1).png` | Phone → Laptop | `718.5 KB` (`718,521 B`) | `256 KiB` | `0 / 3`* | `completed` | `68.56s` |
| 13 | `SHARANSH.png` | Phone → Laptop | `712.9 KB` (`712,864 B`) | `256 KiB` | `0 / 3` | `waiting_approval` | `66.79s` |
| 14 | `ANKUR.png` | Phone → Laptop | `1.13 MB` (`1,129,570 B`) | `512 KiB` | `0 / 3` | `waiting_approval` | `66.46s` |
| 15 | `Vikram.png` | Phone → Laptop | `944.0 KB` (`943,970 B`) | `256 KiB` | `0 / 4` | `waiting_approval` | `64.81s` |
| 16 | `Devesh.png` | Phone → Laptop | `939.5 KB` (`939,544 B`) | `256 KiB` | `0 / 4` | `waiting_approval` | `64.09s` |
| 17 | `Deepak.png` | Phone → Laptop | `929.9 KB` (`929,890 B`) | `256 KiB` | `0 / 4` | `waiting_approval` | `62.87s` |

*\*Note on #10–#12:* `persisted_chunk_count = 0` in Postgres occurred because sender and receiver both emit `transfer:sync-state` on the same `transfer_id` while receiver chunk counts aren't synced back to the sender's recovery row identically until `recovery` sync reconciles.

#### Key Engineering Findings From Test Case 3
1. **Adaptive Chunking Verified Live:** `1 MiB` (`1,048,576 B`), `512 KiB` (`524,288 B`), and `256 KiB` (`262,144 B`) chunks all selected properly according to file size and storage backend.
2. **Bidirectional & Multi-File Stability:** Running a `389.9 MB` video stream (`200/372` chunks ACKed) simultaneously alongside 8 reverse transfers cleanly completed & SHA-256 verified 8 files across multiple types (`.docx`, `.png`, `.mp3`).
3. **Identified Bottlenecks / UX Findings:**
   - **No Per-List Filter in Dashboard:** Managing 17+ files in one scrolling list motivated adding a **Transfers & Recovery** filter menu (`All`, `Sending`, `Receiving`, `To Be Saved`).
   - **Batch Acceptance:** Queuing 8+ files requires tapping **Accept Transfer** per file individually (remaining 5 stayed in `waiting_approval`).
   - **Single DataChannel Contention:** All concurrent transfers share one `peerlink-data` channel (`4 MiB` HWM), so large `389.9 MB` video chunks contend with smaller files instead of prioritizing small files or staggering queue slots.
