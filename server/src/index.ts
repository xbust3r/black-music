import { createApp } from './app.js';
import { safeLog } from './middleware/security.js';

const instance = createApp();
const { app, config, close } = instance;

// Enforce strict loopback binding by default
const listenHost = config.host || '127.0.0.1';
const listenPort = config.port;

const server = app.listen(listenPort, listenHost, () => {
  safeLog('info', 'Black Music server listening', {
    url: `http://${listenHost}:${listenPort}`,
    env: config.nodeEnv,
  });
});

function shutdown(signal: string): void {
  safeLog('info', 'Shutting down Black Music server', { signal });
  server.close(() => {
    close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
