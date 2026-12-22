import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { safeLog } from './middleware/security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Workspace root is two levels up from server/src (or server/dist)
const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(WORKSPACE_ROOT, '.env') });

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

function assertLoopbackHttpUrl(rawUrl: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ${label}: must be a valid URL`);
  }
  if (
    parsed.protocol !== 'http:' ||
    (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost')
  ) {
    throw new Error(
      `Invalid ${label}: must use http://127.0.0.1 or http://localhost (got ${parsed.origin})`
    );
  }
  return rawUrl;
}

export interface AppConfig {
  host: string;
  port: number;
  nodeEnv: string;
  dataDir: string;
  clientDistDir: string;
  clientOrigin: string;
  googleClientId: string | null;
  googleClientSecret: string | null;
  googleRedirectUri: string;
  appEncryptionKey: string | null;
}

export interface AppConfigOverrides {
  host?: string;
  port?: number;
  nodeEnv?: string;
  dataDir?: string;
  clientDistDir?: string;
  clientOrigin?: string;
  googleClientId?: string | null;
  googleClientSecret?: string | null;
  googleRedirectUri?: string;
  appEncryptionKey?: string | null;
}

export function loadConfig(overrides: AppConfigOverrides = {}): AppConfig {
  const host = (overrides.host ?? process.env.HOST ?? '127.0.0.1').trim() || '127.0.0.1';

  const rawPort = overrides.port !== undefined ? overrides.port : Number(process.env.PORT ?? 3001);
  const port = Number.isInteger(rawPort) && rawPort >= 0 && rawPort <= 65535 ? rawPort : 3001;

  const nodeEnv = overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const dataDir = overrides.dataDir
    ? path.resolve(overrides.dataDir)
    : process.env.DATA_DIR
      ? path.resolve(process.env.DATA_DIR)
      : path.join(WORKSPACE_ROOT, 'data');

  const clientDistDir = overrides.clientDistDir
    ? path.resolve(overrides.clientDistDir)
    : path.join(WORKSPACE_ROOT, 'client', 'dist');

  const defaultClientOrigin =
    nodeEnv === 'production' ? `http://127.0.0.1:${port === 0 ? 3001 : port}` : 'http://127.0.0.1:5173';
  const clientOrigin = assertLoopbackHttpUrl(
    (overrides.clientOrigin?.trim() || process.env.CLIENT_ORIGIN?.trim() || defaultClientOrigin).replace(
      /\/+$/,
      ''
    ),
    'CLIENT_ORIGIN'
  );

  const envClientId = process.env.GOOGLE_CLIENT_ID?.trim() || null;
  const envClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || null;
  const envEncryptionKey = process.env.APP_ENCRYPTION_KEY?.trim() || null;

  const googleClientId =
    overrides.googleClientId !== undefined ? overrides.googleClientId : envClientId;
  const googleClientSecret =
    overrides.googleClientSecret !== undefined ? overrides.googleClientSecret : envClientSecret;
  const appEncryptionKey =
    overrides.appEncryptionKey !== undefined ? overrides.appEncryptionKey : envEncryptionKey;

  const defaultRedirectPort = port === 0 ? 3001 : port;
  const googleRedirectUri = assertLoopbackHttpUrl(
    overrides.googleRedirectUri?.trim() ||
      process.env.GOOGLE_REDIRECT_URI?.trim() ||
      `http://127.0.0.1:${defaultRedirectPort}/api/auth/callback`,
    'GOOGLE_REDIRECT_URI'
  );

  if (!LOOPBACK_HOSTS.has(host.toLowerCase())) {
    safeLog('warn', 'Server HOST is not a loopback address; local-only privacy may be weakened', {
      host,
    });
  }

  return {
    host,
    port,
    nodeEnv,
    dataDir,
    clientDistDir,
    clientOrigin,
    googleClientId,
    googleClientSecret,
    googleRedirectUri,
    appEncryptionKey,
  };
}
