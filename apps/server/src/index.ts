import 'dotenv/config';
import { createPeerLinkServer } from './app.js';
import { loadConfig } from './config.js';

async function main() {
  const config = loadConfig();
  const server = await createPeerLinkServer({ config });
  server.httpServer.listen(config.PORT, () => {
    const mode = config.DATABASE_URL ? 'PostgreSQL' : 'InMemory (set DATABASE_URL for PostgreSQL)';
    console.log(`PeerLink server listening on http://localhost:${config.PORT} [${mode}]`);
  });

  const shutdown = async () => {
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('Failed to start PeerLink server:', err);
  process.exit(1);
});
