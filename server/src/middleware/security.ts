import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorResponse } from '../types.js';

const SENSITIVE_KEY_PATTERN = /secret|token|authorization|password|code_verifier|master_?key|encryption_?key/i;

export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (depth > 4) {
    return '[TRUNCATED]';
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return value
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
      .replace(/v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+/g, '[REDACTED_CIPHERTEXT]');
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeForLog(v, depth + 1);
      }
    }
    return out;
  }
  return '[UNSERIALIZABLE]';
}

export function safeLog(
  level: 'info' | 'warn' | 'error',
  message: string,
  meta?: Record<string, unknown>
): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: sanitizeForLog(message),
    ...(meta ? { meta: sanitizeForLog(meta) } : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}

function getAllowedHosts(configuredPort: number, req: Request): Set<string> {
  const activePort = configuredPort === 0 ? req.socket.localPort : configuredPort;
  const hosts = new Set<string>(['127.0.0.1:5173', 'localhost:5173']);
  if (activePort) {
    hosts.add(`127.0.0.1:${activePort}`);
    hosts.add(`localhost:${activePort}`);
  }
  return hosts;
}

function getAllowedOrigins(configuredPort: number, req: Request): Set<string> {
  const activePort = configuredPort === 0 ? req.socket.localPort : configuredPort;
  const origins = new Set<string>(['http://127.0.0.1:5173', 'http://localhost:5173']);
  if (activePort) {
    origins.add(`http://127.0.0.1:${activePort}`);
    origins.add(`http://localhost:${activePort}`);
  }
  return origins;
}

function sendForbidden(res: Response, code: string, message: string): void {
  const payload: ApiErrorResponse = { error: { code, message } };
  res.status(403).json(payload);
}

/**
 * DNS Rebinding protection: strictly allow only loopback Host headers.
 */
export function hostValidationMiddleware(configuredPort: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawHost = req.headers.host;
    if (!rawHost || typeof rawHost !== 'string') {
      sendForbidden(res, 'FORBIDDEN_HOST', 'Missing or invalid Host header');
      return;
    }

    const host = rawHost.trim().toLowerCase();
    const allowedHosts = getAllowedHosts(configuredPort, req);
    if (!allowedHosts.has(host)) {
      sendForbidden(res, 'FORBIDDEN_HOST', 'Disallowed Host header');
      return;
    }

    next();
  };
}

/**
 * Global security response headers applied to every response.
 */
export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
      "connect-src 'self'",
      "font-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ')
  );
  next();
}

/**
 * Strict CORS allowlist + Sec-Fetch-Site cross-site rejection scoped to /api
 * (keeping top-level SPA navigations and GET /api/auth/callback working after Google OAuth redirects).
 */
export function corsAndFetchSiteMiddleware(configuredPort: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const secFetchSite = req.headers['sec-fetch-site'];
    const isApiRoute = req.path === '/api' || req.path.startsWith('/api/');
    const isOAuthCallbackNavigation =
      req.method === 'GET' && req.path === '/api/auth/callback';

    if (
      isApiRoute &&
      typeof secFetchSite === 'string' &&
      secFetchSite.toLowerCase() === 'cross-site' &&
      !isOAuthCallbackNavigation
    ) {
      sendForbidden(res, 'CROSS_SITE_BLOCKED', 'Cross-site requests are not allowed');
      return;
    }

    const origin = req.headers.origin;
    if (origin !== undefined) {
      const allowedOrigins = getAllowedOrigins(configuredPort, req);
      if (typeof origin !== 'string' || !allowedOrigins.has(origin)) {
        sendForbidden(res, 'FORBIDDEN_ORIGIN', 'Origin is not allowed');
        return;
      }

      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Range, Accept-Ranges, Content-Length, Content-Type'
      );

      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }

    next();
  };
}

/**
 * Unconditionally require Content-Type: application/json on ALL mutating /api requests
 * (POST, PUT, PATCH, DELETE), even when the body is empty.
 * Defends against simple-request HTML form CSRF.
 */
export function jsonContentTypeMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    next();
    return;
  }

  const contentType = req.headers['content-type'];
  if (typeof contentType !== 'string' || !/^application\/json(\s*;|$)/i.test(contentType.trim())) {
    res.status(415).json({
      error: {
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Mutating requests must use Content-Type: application/json',
      },
    } satisfies ApiErrorResponse);
    return;
  }

  next();
}
