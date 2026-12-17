# PeerLink V1 — Database, TURN & AWS Free Tier Deployment Plan

This guide answers:
1. **Database choice:** Supabase vs. Firebase (and AWS RDS).
2. **TURN setup & limitations:** Managed TURN API (**Metered.ca**) vs. Self-Hosted **`coturn`** on AWS.
3. **AWS Free Tier Deployment Plan:** How to host PeerLink live on AWS with minimal cost and zero surprise bills.

---

## 1. Database Choice: Supabase vs. Firebase

**Use Supabase (PostgreSQL) — NOT Firebase.**

| Criterion | Supabase (PostgreSQL) | Firebase (Firestore / RTDB) |
| :--- | :--- | :--- |
| **Compatibility with PeerLink** | **Native fit.** `apps/server` already uses standard `pg` + SQL migrations (`001_initial_schema.sql`) with foreign keys, partial unique indexes, and ACID transactions. | **Incompatible without rewrite.** NoSQL document store; you would have to rewrite `PostgresDataStore` and replace relational constraints/transactions. |
| **Vendor Lock-In** | **Zero.** Standard PostgreSQL connection string (`DATABASE_URL`). You can switch between Supabase, Neon, or AWS RDS with no code changes. | High SDK/data-model coupling. |
| **Free Tier Limits** | 500 MB database, pauses after 7 days of inactivity on free plan (unpauses in dashboard). | Document read/write daily caps. |

> **Important Supabase Connection Tip:**
> On Supabase's free tier, the direct database hostname (`db.<ref>.supabase.co:5432`) uses **IPv6**, whereas AWS EC2 and many hosts are **IPv4-only** by default. Always copy the **Session Pooler** URI (`...pooler.supabase.com:5432`) from Supabase → **Connect** so Node's `pg` client connects over IPv4 cleanly.

---

## 2. TURN Server Setup & Limitations (Both Options)

When both devices are on the same Wi-Fi, **STUN** (`stun:stun.l.google.com:19302`) is enough. When one device is on **mobile data (4G/5G CGNAT)** or behind a strict office/campus firewall, you need **TURN**.

### Option A: Managed TURN API — Metered.ca (Fastest Setup)

**How to get & configure:**
1. Create a free account at [metered.ca](https://www.metered.ca/tools/openrelay/) → **TURN Server** → **Developers / Credentials**.
2. Copy the STUN/TURN URLs (standard UDP port `80`/`3478` and TLS `443` for restrictive firewalls), **Username**, and **Credential**.
3. Set these environment variables on `@peerlink/server`:
   ```env
   STUN_URLS=stun:stun.relay.metered.ca:80,stun:stun.l.google.com:19302
   TURN_URLS=turn:global.relay.metered.ca:80,turn:global.relay.metered.ca:80?transport=tcp,turn:global.relay.metered.ca:443,turns:global.relay.metered.ca:443?transport=tcp
   TURN_STATIC_USERNAME=<your-metered-username>
   TURN_STATIC_CREDENTIAL=<your-metered-credential>
   ```
   *(PeerLink's `TurnService` also works with static credentials from Cloudflare Calls TURN or Twilio if you swap providers.)*

**Limitations of Free Managed TURN:**
- **Monthly bandwidth cap:** Free tier includes **50 GB/month** of relayed traffic. A single 5 GB transfer over TURN uses 10% of the monthly quota (direct P2P transfers use **0 GB** of TURN quota).
- **Shared public servers:** Latency and throughput depend on shared regional load; large transfers may be throttled compared to a dedicated relay.
- **Static credentials:** Credentials rotate manually unless fetched dynamically via provider REST API.

---

### Option B: Self-Hosted `coturn` on AWS EC2 (Full Control + Ephemeral HMAC)

PeerLink's `TurnService` already implements the **`coturn` REST ephemeral HMAC-SHA1 credential standard**, keeping `TURN_SHARED_SECRET` strictly on the backend and giving browsers 1-hour expiring credentials.

**How to install & configure on Ubuntu EC2:**
1. Install `coturn`:
   ```bash
   sudo apt update && sudo apt install -y coturn
   ```
2. Generate a strong secret:
   ```bash
   openssl rand -hex 32
   ```
3. Configure `/etc/turnserver.conf`:
   ```ini
   listening-port=3478
   tls-listening-port=5349
   fingerprint
   use-auth-secret
   static-auth-secret=<YOUR_GENERATED_SECRET>
   realm=peerlink.yourdomain.com
   min-port=49152
   max-port=65535
   no-loopback-peers
   no-multicast-peers
   ```
4. Enable and start `coturn`:
   ```bash
   sudo sed -i 's/#TURNSERVER_ENABLED=1/TURNSERVER_ENABLED=1/' /etc/default/coturn
   sudo systemctl enable --now coturn
   ```
5. Set in `@peerlink/server` environment variables:
   ```env
   STUN_URLS=stun:<EC2_PUBLIC_IP>:3478,stun:stun.l.google.com:19302
   TURN_URLS=turn:<EC2_PUBLIC_IP>:3478?transport=udp,turn:<EC2_PUBLIC_IP>:3478?transport=tcp
   TURN_SHARED_SECRET=<YOUR_GENERATED_SECRET>
   TURN_CREDENTIAL_TTL=3600
   ```

**Limitations of Self-Hosted `coturn` on AWS Free Tier:**
- **AWS Data Egress Cap:** AWS Free Tier includes **100 GB/month** outbound internet transfer across all services. Every byte relayed through `coturn` counts as AWS outbound egress (above 100 GB costs ~\$0.09/GB).
- **Single-region latency & CPU:** Running `coturn` + Node.js on one `t2.micro` / `t3.micro` (1 vCPU, 1 GB RAM) handles light demo traffic fine, but heavy multi-GB TURN relays will saturate its shared network burst credits and CPU.
- **Port blocking on strict Wi-Fi:** Standard port `3478` can be blocked on some corporate networks unless `turns:` on TCP `443` is exposed on a dedicated IP/domain.

---

## 3. AWS Free Tier Deployment Plan (Live Demo Architecture)

Because PeerLink needs **persistent WebSockets (Socket.IO)**, **HTTPS** (required by browsers for WebRTC, OPFS, `crypto.randomUUID`, and camera QR scanning), and **optional TURN**, the cleanest AWS Free Tier setup is **one single EC2 instance + Caddy (HTTPS) + Supabase Free Tier**—avoiding expensive AWS services like ALB (\$16+/mo), NAT Gateway (\$32+/mo), or Elastic Beanstalk extras.

```text
Internet Users (PC & Phone)
   │
   ├── HTTPS (443) ──> Caddy Reverse Proxy (EC2)
   │                      ├── /*           ──> Static apps/web/dist
   │                      ├── /api/*       ──> Node.js :3001 (@peerlink/server)
   │                      └── /socket.io/* ──> Node.js :3001 (WebSockets)
   │                                              └──> Supabase PostgreSQL (Session Pooler)
   │
   └── STUN/TURN (3478 + 49152-65535 UDP) ──> coturn (optional on EC2) or Metered.ca
```

### Step-by-Step AWS Deployment Checklist

#### Step 1: Launch AWS Free Tier EC2 Instance
1. Go to **AWS Console → EC2 → Launch Instance**:
   - **OS:** Ubuntu 24.04 LTS
   - **Instance type:** `t2.micro` or `t3.micro` *(marked "Free tier eligible" — 750 hours/month free for 12 months)*
   - **Storage:** 20–30 GB `gp3` (up to 30 GB EBS is free tier eligible)
2. Configure **Security Group (Inbound Rules)**:
   - `22` (TCP) — SSH (restrict to *My IP*)
   - `80` (TCP) — HTTP (0.0.0.0/0, for Caddy Let's Encrypt redirect)
   - `443` (TCP) — HTTPS (0.0.0.0/0)
   - *(Only if self-hosting `coturn` on EC2)*: `3478` (TCP + UDP) and `49152–65535` (UDP)

#### Step 2: Free Domain Name for Automatic HTTPS
Let's Encrypt / Caddy needs a domain name (cannot issue certs for raw IPs easily):
- Register a free subdomain on **DuckDNS** (e.g. `my-peerlink.duckdns.org`) or **No-IP** and point its `A` record to your EC2 Public IP.

#### Step 3: Install Node.js 22+, Caddy, and PM2 on EC2
```bash
# Install Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git caddy

# Install PM2 to keep the server alive across reboots
sudo npm install -g pm2
```

#### Step 4: Clone, Build & Configure PeerLink
```bash
git clone <your-repo-url> /opt/peerlink
cd /opt/peerlink
npm ci
npm run build
```

> **Pre-deploy note on `apps/server`:** Before running compiled `node apps/server/dist/index.js` with `DATABASE_URL` set, ensure `apps/server/src/db/migrations/001_initial_schema.sql` is copied into `apps/server/dist/db/migrations/` (e.g., `cp -r apps/server/src/db/migrations apps/server/dist/db/`).

Create `/opt/peerlink/.env`:
```env
PORT=3001
CLIENT_ORIGIN=https://my-peerlink.duckdns.org
SESSION_SIGNING_SECRET=<long-random-hex-secret>
DATABASE_URL=<supabase-session-pooler-uri>
ROOM_TTL_MINUTES=30
MAX_ROOM_LIFETIME_MINUTES=120
RECOVERY_TTL_HOURS=24
STUN_URLS=stun:stun.l.google.com:19302
TURN_URLS=<metered-or-ec2-turn-urls>
TURN_STATIC_USERNAME=<if-using-metered>
TURN_STATIC_CREDENTIAL=<if-using-metered>
TURN_SHARED_SECRET=<if-using-coturn>
TURN_CREDENTIAL_TTL=3600
```

Start with PM2:
```bash
pm2 start apps/server/dist/index.js --name peerlink-server --cwd /opt/peerlink
pm2 save
pm2 startup
```

#### Step 5: Configure Caddy (`/etc/caddy/Caddyfile`)
Caddy serves the built React app (`apps/web/dist`), proxies `/api` + `/socket.io` on the **same HTTPS origin**, and auto-renews SSL certificates:
```caddyfile
my-peerlink.duckdns.org {
    handle /api/* {
        reverse_proxy 127.0.0.1:3001
    }
    handle /socket.io/* {
        reverse_proxy 127.0.0.1:3001
    }
    handle {
        root * /opt/peerlink/apps/web/dist
        try_files {path} /index.html
        file_server
    }
}
```
Reload Caddy: `sudo systemctl reload caddy`.

---

## 4. AWS Free Tier Limitations & Billing Guardrails

1. **12-Month Limit:** EC2 `t2.micro` / `t3.micro` (750 hrs/mo) and RDS Free Tier expire after **12 months** from AWS account creation, after which standard hourly rates apply (~$8–$15/mo).
2. **100 GB/Month Outbound Data Limit:** Direct WebRTC traffic between users uses **0 AWS bandwidth**, **but** serving the web bundle + any `coturn`-relayed transfers count toward AWS's 100 GB/month free egress. Using **Metered.ca** (or **Cloudflare Pages** for `apps/web`) saves your AWS egress quota.
3. **1 GB RAM Limit on `t2.micro`/`t3.micro`:** Add a 1 GB swap file (`sudo fallocate -l 1G /swapfile`) before running `npm ci` + `vite build` on EC2 so `vite` doesn't OOM during build (or build locally/in GitHub Actions and rsync `dist/`).
4. **Always Set an AWS Budget Alert:** In **AWS Billing → Budgets**, create a **Zero-Spend / \$1 Monthly Cost Budget** email alert so you are notified immediately if free-tier thresholds are ever crossed.
