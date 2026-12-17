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
- **Final Completion Outcome:** *(Pending confirmation of completion duration / SHA-256 save check on phone; ready for Test Case 2 re-test with fixes applied.)*
