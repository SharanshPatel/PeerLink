CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rooms (
  id UUID PRIMARY KEY,
  room_code VARCHAR(16) NOT NULL,
  creator_session_id UUID NOT NULL,
  status VARCHAR(40) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  max_expires_at TIMESTAMPTZ NOT NULL,
  terminated_at TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rooms_active_code
  ON rooms (room_code)
  WHERE status NOT IN ('expired', 'terminated');

CREATE TABLE IF NOT EXISTS invitations (
  id UUID PRIMARY KEY,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  status VARCHAR(24) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_invitations_room_id ON invitations (room_id);

CREATE TABLE IF NOT EXISTS participants (
  id UUID PRIMARY KEY,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  session_id UUID NOT NULL,
  session_token_hash CHAR(64) NOT NULL,
  role VARCHAR(20) NOT NULL,
  connection_status VARCHAR(32) NOT NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (room_id, session_id)
);

CREATE INDEX IF NOT EXISTS idx_participants_room_id ON participants (room_id);

CREATE TABLE IF NOT EXISTS transfers (
  id UUID PRIMARY KEY,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  sender_session_id UUID NOT NULL,
  receiver_session_id UUID NOT NULL,
  file_name TEXT NOT NULL,
  file_size BIGINT NOT NULL,
  mime_type TEXT NOT NULL,
  chunk_size INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  status VARCHAR(32) NOT NULL,
  integrity_metadata JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  recovery_expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_transfers_recovery_expires ON transfers (recovery_expires_at);

CREATE TABLE IF NOT EXISTS transfer_recovery (
  transfer_id UUID PRIMARY KEY REFERENCES transfers(id) ON DELETE CASCADE,
  recovery_owner VARCHAR(20) NOT NULL,
  persisted_chunk_count INTEGER NOT NULL DEFAULT 0,
  received_chunk_ranges JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_acknowledged_at TIMESTAMPTZ NULL,
  recovery_status VARCHAR(32) NOT NULL
);

-- Lock down Supabase PostgREST public API; PeerLink server connects via privileged postgres DATABASE_URL.
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE transfer_recovery ENABLE ROW LEVEL SECURITY;
