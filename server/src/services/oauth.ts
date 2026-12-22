import crypto from 'node:crypto';
import type { AppConfig } from '../config.js';
import { AppError } from '../middleware/error.js';
import { safeLog } from '../middleware/security.js';
import { GOOGLE_DRIVE_READONLY_SCOPE, type AuthStatus } from '../types.js';
import type { SettingsService } from './settings.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_DRIVE_ABOUT_ENDPOINT =
  'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)';

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 100;
const TOKEN_REFRESH_BUFFER_MS = 60 * 1000; // refresh 60s before expiry

interface PendingOAuthState {
  codeVerifier: string;
  createdAt: number;
}

interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GoogleAboutResponse {
  user?: {
    displayName?: string;
    emailAddress?: string;
  };
}

interface ResolvedCredentials {
  clientId: string;
  clientSecret: string;
  source: 'db' | 'env';
}

export class OAuthService {
  private readonly config: AppConfig;
  private readonly settings: SettingsService;
  private readonly pendingStates = new Map<string, PendingOAuthState>();
  private refreshInFlight: Promise<string> | null = null;

  constructor(config: AppConfig, settings: SettingsService) {
    this.config = config;
    this.settings = settings;
  }

  private resolveCredentials(): ResolvedCredentials | null {
    const dbClientId = this.settings.get('client_id');
    const dbClientSecret = this.settings.get('client_secret');
    if (dbClientId && dbClientSecret) {
      return {
        clientId: dbClientId,
        clientSecret: dbClientSecret,
        source: 'db',
      };
    }

    if (this.config.googleClientId && this.config.googleClientSecret) {
      return {
        clientId: this.config.googleClientId,
        clientSecret: this.config.googleClientSecret,
        source: 'env',
      };
    }

    return null;
  }

  public getStatus(): AuthStatus {
    const creds = this.resolveCredentials();
    const dbClientId = this.settings.get('client_id');
    const dbHasSecret = this.settings.has('client_secret');

    const hasAccessToken = this.settings.has('access_token');
    const hasRefreshToken = this.settings.has('refresh_token');
    const authenticated = Boolean(creds && (hasAccessToken || hasRefreshToken));

    const userEmail = this.settings.get('user_email');
    const userName = this.settings.get('user_name');
    const user =
      authenticated && (userEmail || userName)
        ? {
            email: userEmail ?? '',
            name: userName ?? userEmail ?? 'Google User',
          }
        : null;

    const folderId = this.settings.get('selected_folder_id');
    const folderName = this.settings.get('selected_folder_name');
    const selectedFolder =
      folderId && folderName
        ? {
            id: folderId,
            name: folderName,
          }
        : null;

    return {
      configured: creds !== null,
      configSource: creds?.source ?? 'none',
      clientId: creds?.clientId ?? dbClientId ?? this.config.googleClientId ?? null,
      hasClientSecret: Boolean(creds?.clientSecret || dbHasSecret || this.config.googleClientSecret),
      authenticated,
      redirectUri: this.config.googleRedirectUri,
      user,
      selectedFolder,
    };
  }

  public saveConfig(clientIdInput: unknown, clientSecretInput: unknown): AuthStatus {
    if (typeof clientIdInput !== 'string') {
      throw new AppError(400, 'INVALID_CONFIG', 'clientId must be a string');
    }
    const clientId = clientIdInput.trim();
    if (!clientId || clientId.length > 512) {
      throw new AppError(400, 'INVALID_CONFIG', 'clientId is required and must be <= 512 characters');
    }

    const hasNewSecret = typeof clientSecretInput === 'string' && clientSecretInput.trim().length > 0;
    const hasExistingDbSecret = this.settings.has('client_secret');

    if (clientSecretInput !== undefined && typeof clientSecretInput !== 'string') {
      throw new AppError(400, 'INVALID_CONFIG', 'clientSecret must be a string');
    }

    if (!hasNewSecret && !hasExistingDbSecret) {
      throw new AppError(400, 'INVALID_CONFIG', 'clientSecret is required');
    }

    if (hasNewSecret) {
      const clientSecret = (clientSecretInput as string).trim();
      if (clientSecret.length > 512) {
        throw new AppError(400, 'INVALID_CONFIG', 'clientSecret must be <= 512 characters');
      }
      this.settings.set('client_secret', clientSecret);
    }

    this.settings.set('client_id', clientId);
    return this.getStatus();
  }

  private pruneExpiredStates(): void {
    const now = Date.now();
    for (const [state, entry] of this.pendingStates.entries()) {
      if (now - entry.createdAt > OAUTH_STATE_TTL_MS) {
        this.pendingStates.delete(state);
      }
    }
    while (this.pendingStates.size >= MAX_PENDING_STATES) {
      const oldestKey = this.pendingStates.keys().next().value;
      if (!oldestKey) break;
      this.pendingStates.delete(oldestKey);
    }
  }

  public generateAuthUrl(): string {
    const creds = this.resolveCredentials();
    if (!creds) {
      throw new AppError(
        400,
        'OAUTH_NOT_CONFIGURED',
        'Google OAuth credentials are not configured yet'
      );
    }

    this.pruneExpiredStates();

    const state = crypto.randomBytes(32).toString('base64url');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    this.pendingStates.set(state, {
      codeVerifier,
      createdAt: Date.now(),
    });

    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: this.config.googleRedirectUri,
      response_type: 'code',
      scope: GOOGLE_DRIVE_READONLY_SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
  }

  /**
   * Consume and validate a single-use OAuth state nonce.
   * Always deletes the state immediately to prevent replay attacks.
   */
  public consumeState(state: unknown): string {
    if (typeof state !== 'string' || state.length === 0 || state.length > 256) {
      throw new AppError(400, 'INVALID_OAUTH_STATE', 'Missing or invalid OAuth state parameter');
    }

    const entry = this.pendingStates.get(state);
    this.pendingStates.delete(state);

    if (!entry) {
      throw new AppError(400, 'INVALID_OAUTH_STATE', 'Unknown or already used OAuth state');
    }

    if (Date.now() - entry.createdAt > OAUTH_STATE_TTL_MS) {
      throw new AppError(400, 'INVALID_OAUTH_STATE', 'OAuth state has expired');
    }

    return entry.codeVerifier;
  }

  public async exchangeCode(code: string, codeVerifier: string): Promise<void> {
    const creds = this.resolveCredentials();
    if (!creds) {
      throw new AppError(
        400,
        'OAUTH_NOT_CONFIGURED',
        'Google OAuth credentials are not configured'
      );
    }

    const body = new URLSearchParams({
      code,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      redirect_uri: this.config.googleRedirectUri,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    });

    const tokenRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    const tokenData = (await tokenRes.json().catch(() => ({}))) as GoogleTokenResponse;
    if (!tokenRes.ok || !tokenData.access_token) {
      safeLog('warn', 'OAuth token exchange failed', {
        status: tokenRes.status,
        oauthError: tokenData.error ?? 'unknown',
      });
      throw new AppError(502, 'OAUTH_EXCHANGE_FAILED', 'Failed to exchange OAuth authorization code');
    }

    this.settings.set('access_token', tokenData.access_token);
    if (tokenData.refresh_token) {
      this.settings.set('refresh_token', tokenData.refresh_token);
    }

    const expiresInSec = typeof tokenData.expires_in === 'number' ? tokenData.expires_in : 3600;
    const expiryMs = Date.now() + expiresInSec * 1000;
    this.settings.set('token_expiry', String(expiryMs));

    await this.fetchAndSaveUserInfo(tokenData.access_token);
  }

  private async fetchAndSaveUserInfo(accessToken: string): Promise<void> {
    try {
      const aboutRes = await fetch(GOOGLE_DRIVE_ABOUT_ENDPOINT, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (!aboutRes.ok) {
        safeLog('warn', 'Failed to fetch Drive user profile', { status: aboutRes.status });
        return;
      }
      const data = (await aboutRes.json()) as GoogleAboutResponse;
      if (data.user?.emailAddress) {
        this.settings.set('user_email', data.user.emailAddress);
      }
      if (data.user?.displayName) {
        this.settings.set('user_name', data.user.displayName);
      }
    } catch {
      safeLog('warn', 'Network error while fetching Drive user profile');
    }
  }

  public clearTokens(): void {
    this.settings.deleteMany([
      'access_token',
      'refresh_token',
      'token_expiry',
      'user_email',
      'user_name',
    ]);
  }

  public async getValidAccessToken(forceRefresh = false): Promise<string> {
    const accessToken = this.settings.get('access_token');
    const refreshToken = this.settings.get('refresh_token');
    const expiryRaw = this.settings.get('token_expiry');
    const expiryMs = expiryRaw ? Number(expiryRaw) : 0;

    if (!accessToken && !refreshToken) {
      throw new AppError(401, 'NOT_AUTHENTICATED', 'Google Drive is not connected');
    }

    if (
      !forceRefresh &&
      accessToken &&
      Number.isFinite(expiryMs) &&
      expiryMs > Date.now() + TOKEN_REFRESH_BUFFER_MS
    ) {
      return accessToken;
    }

    if (!refreshToken) {
      if (!forceRefresh && accessToken) {
        return accessToken;
      }
      this.clearTokens();
      throw new AppError(401, 'TOKEN_EXPIRED', 'Google session expired. Please reconnect.');
    }

    if (!this.refreshInFlight) {
      this.refreshInFlight = this.performTokenRefresh(refreshToken).finally(() => {
        this.refreshInFlight = null;
      });
    }

    return this.refreshInFlight;
  }

  private async performTokenRefresh(refreshToken: string): Promise<string> {
    const creds = this.resolveCredentials();
    if (!creds) {
      this.clearTokens();
      throw new AppError(401, 'OAUTH_NOT_CONFIGURED', 'Google OAuth credentials are missing');
    }

    const body = new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });

    const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    const data = (await res.json().catch(() => ({}))) as GoogleTokenResponse;

    if (!res.ok || !data.access_token) {
      if (data.error === 'invalid_grant') {
        safeLog('warn', 'Refresh token invalid_grant; clearing stored tokens');
        this.clearTokens();
        throw new AppError(
          401,
          'TOKEN_REVOKED',
          'Google Drive session expired or was revoked. Please reconnect.'
        );
      }
      safeLog('warn', 'OAuth token refresh failed', {
        status: res.status,
        oauthError: data.error ?? 'unknown',
      });
      throw new AppError(502, 'TOKEN_REFRESH_FAILED', 'Failed to refresh Google access token');
    }

    this.settings.set('access_token', data.access_token);
    if (data.refresh_token) {
      this.settings.set('refresh_token', data.refresh_token);
    }

    const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
    this.settings.set('token_expiry', String(Date.now() + expiresInSec * 1000));

    return data.access_token;
  }

  public async logout(clearCredentials = false): Promise<AuthStatus> {
    const tokenToRevoke =
      this.settings.get('refresh_token') ?? this.settings.get('access_token');

    if (tokenToRevoke) {
      try {
        const body = new URLSearchParams({ token: tokenToRevoke });
        await fetch(GOOGLE_REVOKE_ENDPOINT, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: body.toString(),
        });
      } catch {
        safeLog('warn', 'Best-effort Google token revocation failed');
      }
    }

    this.clearTokens();
    if (clearCredentials) {
      this.settings.deleteMany(['client_id', 'client_secret']);
    }

    return this.getStatus();
  }
}
