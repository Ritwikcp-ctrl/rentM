import 'dotenv/config';
import { disconnectPrisma } from '@compute/db';
import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { reapStaleWorkersAndLeases } from './modules/scheduler/reaper.js';

const config = loadConfig();
const app = createApp(config);

const server = app.listen(config.port, '127.0.0.1', () => {
  console.log(`@compute/api listening on http://127.0.0.1:${config.port}`);
});

const reaperTimer = setInterval(() => {
  void reapStaleWorkersAndLeases(
    config.workerOfflineThresholdSec,
    new Date(),
    config.workerHeartbeatIntervalSec,
    config.maxMissedHeartbeats,
  ).catch((err) => {
    console.error('Heartbeat reaper tick failed:', err);
  });
}, config.workerHeartbeatIntervalSec * 1000);
reaperTimer.unref();

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down @compute/api...`);
  clearInterval(reaperTimer);
  server.close(async () => {
    await disconnectPrisma();
    process.exit(0);
  });
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
