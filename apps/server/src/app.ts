import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { loadConfig, type ServerConfig } from './config.js';
import { createPgPool } from './db/pool.js';
import { runMigrations } from './db/migrator.js';
import type { DataStore } from './repositories/interfaces.js';
import { InMemoryDataStore } from './repositories/in-memory-store.js';
import { PostgresDataStore } from './repositories/postgres-store.js';
import { RoomService } from './services/room-service.js';
import { TurnService } from './services/turn-service.js';
import { createApiRouter } from './http/routes.js';
import { createOriginValidator } from './http/cors.js';
import { SignalingGateway } from './signaling/gateway.js';

export interface PeerLinkServerInstance {
  app: express.Express;
  httpServer: http.Server;
  store: DataStore;
  roomService: RoomService;
  turnService: TurnService;
  gateway: SignalingGateway;
  runSweep: (
    now?: Date
  ) => Promise<{ expiredRooms: string[]; purgedTransfers: number; purgedRooms: number }>;
  close: () => Promise<void>;
}

export async function createPeerLinkServer(options?: {
  config?: ServerConfig;
  store?: DataStore;
  sweepIntervalMs?: number;
}): Promise<PeerLinkServerInstance> {
  const config = options?.config ?? loadConfig();

  let store: DataStore;
  if (options?.store) {
    store = options.store;
  } else if (config.DATABASE_URL) {
    const pool = createPgPool(config.DATABASE_URL);
    await runMigrations(pool);
    store = new PostgresDataStore(pool);
  } else {
    store = new InMemoryDataStore();
  }

  const roomService = new RoomService(store, config);
  const turnService = new TurnService(config);

  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
  const originValidator = createOriginValidator(config.CLIENT_ORIGIN);
  app.use(
    cors({
      origin: originValidator,
      credentials: false
    })
  );
  app.use(express.json({ limit: '256kb' }));

  let gateway: SignalingGateway | null = null;

  app.use(
    '/api',
    createApiRouter({
      config,
      roomService,
      turnService,
      getGateway: () => gateway
    })
  );

  const httpServer = http.createServer(app);
  gateway = new SignalingGateway(httpServer, {
    clientOrigin: config.CLIENT_ORIGIN,
    roomService,
    store
  });

  const runSweep = async (now = new Date()) => {
    const expiredRooms = await store.expireStaleRooms(now);
    for (const roomId of expiredRooms) {
      gateway?.notifyRoomExpired(roomId);
    }
    const purgedTransfers = await store.purgeExpiredTransfers(now);
    const purgedRooms = await store.purgeStaleRooms(new Date(now.getTime() - 24 * 60 * 60_000));
    return { expiredRooms, purgedTransfers, purgedRooms };
  };

  await runSweep().catch(() => undefined);

  const sweepTimer = setInterval(() => {
    void runSweep().catch(() => undefined);
  }, options?.sweepIntervalMs ?? 30_000);
  sweepTimer.unref();

  return {
    app,
    httpServer,
    store,
    roomService,
    turnService,
    gateway,
    runSweep,
    close: async () => {
      clearInterval(sweepTimer);
      await gateway?.close();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
      await store.close();
    }
  };
}
