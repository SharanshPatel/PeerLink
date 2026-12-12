import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().nonnegative().default(3001),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().optional(),
  TEST_DATABASE_URL: z.string().optional(),
  ROOM_TTL_MINUTES: z.coerce.number().int().positive().default(30),
  MAX_ROOM_LIFETIME_MINUTES: z.coerce.number().int().positive().default(120),
  RECOVERY_TTL_HOURS: z.coerce.number().int().positive().default(24),
  STUN_URLS: z.string().default('stun:stun.l.google.com:19302'),
  TURN_URLS: z.string().default(''),
  TURN_SHARED_SECRET: z.string().default(''),
  TURN_STATIC_USERNAME: z.string().default(''),
  TURN_STATIC_CREDENTIAL: z.string().default(''),
  TURN_CREDENTIAL_TTL: z.coerce.number().int().positive().default(3600),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_ATTEMPTS: z.coerce.number().int().positive().default(20)
});

export type ServerConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return EnvSchema.parse(env);
}
