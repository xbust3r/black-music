<?php
declare(strict_types=1);

namespace BlackMusic\Services;

use BlackMusic\Config;
use BlackMusic\Db\Dialect;
use BlackMusic\Http\HttpException;
use BlackMusic\Http\Response;
use PDO;

final class OAuthService
{
    public const GOOGLE_DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
    private const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
    private const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
    private const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
    private const GOOGLE_DRIVE_ABOUT_ENDPOINT = 'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)';

    private const OAUTH_STATE_TTL_SECONDS = 600; // 10 minutes
    private const MAX_PENDING_STATES = 100;
    private const TOKEN_REFRESH_BUFFER_SECONDS = 60;

    public function __construct(
        private readonly PDO $pdo,
        private readonly Config $config,
        private readonly SettingsService $settings,
        private readonly CryptoService $crypto,
    ) {}

    /**
     * @return array{clientId: string, clientSecret: string, source: string}|null
     */
    private function resolveCredentials(): ?array
    {
        $dbClientId = $this->settings->get('google_client_id');
        $dbClientSecret = $this->settings->get('google_client_secret');
        if ($dbClientId !== null && $dbClientId !== '' && $dbClientSecret !== null && $dbClientSecret !== '') {
            return [
                'clientId' => $dbClientId,
                'clientSecret' => $dbClientSecret,
                'source' => 'db',
            ];
        }

        if ($this->config->googleClientId !== null && $this->config->googleClientSecret !== null) {
            return [
                'clientId' => $this->config->googleClientId,
                'clientSecret' => $this->config->googleClientSecret,
                'source' => 'env',
            ];
        }

        return null;
    }

    /**
     * @return array<string, mixed>
     */
    public function getStatus(): array
    {
        $creds = $this->resolveCredentials();
        $dbClientId = $this->settings->get('google_client_id');
        $dbHasSecret = $this->settings->has('google_client_secret');

        $hasAccessToken = $this->settings->has('google_access_token');
        $hasRefreshToken = $this->settings->has('google_refresh_token');
        $authenticated = $creds !== null && ($hasAccessToken || $hasRefreshToken);

        $userEmail = $this->settings->get('google_user_email');
        $userName = $this->settings->get('google_user_name');
        $user = null;
        if ($authenticated && (($userEmail !== null && $userEmail !== '') || ($userName !== null && $userName !== ''))) {
            $user = [
                'email' => $userEmail ?? '',
                'name' => ($userName !== null && $userName !== '') ? $userName : ($userEmail ?? 'Google User'),
            ];
        }

        $folderId = $this->settings->get('selected_folder_id');
        $folderName = $this->settings->get('selected_folder_name');
        $selectedFolder = ($folderId !== null && $folderId !== '' && $folderName !== null && $folderName !== '')
            ? ['id' => $folderId, 'name' => $folderName]
            : null;

        return [
            'configured' => $creds !== null,
            'configSource' => $creds !== null ? $creds['source'] : 'none',
            'clientId' => $creds['clientId'] ?? $dbClientId ?? $this->config->googleClientId ?? null,
            'hasClientSecret' => ($creds !== null) || $dbHasSecret || ($this->config->googleClientSecret !== null),
            'authenticated' => $authenticated,
            'redirectUri' => $this->config->googleRedirectUri,
            'user' => $user,
            'selectedFolder' => $selectedFolder,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function saveConfig(mixed $clientIdInput, mixed $clientSecretInput): array
    {
        if (!is_string($clientIdInput)) {
            throw new HttpException(400, 'INVALID_CONFIG', 'clientId must be a string');
        }
        $clientId = trim($clientIdInput);
        if ($clientId === '' || strlen($clientId) > 512) {
            throw new HttpException(400, 'INVALID_CONFIG', 'clientId is required and must be <= 512 characters');
        }

        if ($clientSecretInput !== null && !is_string($clientSecretInput)) {
            throw new HttpException(400, 'INVALID_CONFIG', 'clientSecret must be a string');
        }

        $hasNewSecret = is_string($clientSecretInput) && trim($clientSecretInput) !== '';
        $hasExistingDbSecret = $this->settings->has('google_client_secret');

        if (!$hasNewSecret && !$hasExistingDbSecret) {
            throw new HttpException(400, 'INVALID_CONFIG', 'clientSecret is required');
        }

        if ($hasNewSecret) {
            $clientSecret = trim((string) $clientSecretInput);
            if (strlen($clientSecret) > 512) {
                throw new HttpException(400, 'INVALID_CONFIG', 'clientSecret must be <= 512 characters');
            }
            $this->settings->set('google_client_secret', $clientSecret);
        }

        $this->settings->set('google_client_id', $clientId);
        return $this->getStatus();
    }

    public function generateAuthUrl(int $ownerId): string
    {
        $creds = $this->resolveCredentials();
        if ($creds === null) {
            throw new HttpException(400, 'OAUTH_NOT_CONFIGURED', 'Google OAuth credentials are not configured yet');
        }

        $redirectUri = $this->config->googleRedirectUri;
        if ($redirectUri === '') {
            throw new HttpException(
                400,
                'APP_URL_NOT_CONFIGURED',
                'APP_URL or GOOGLE_REDIRECT_URI must be configured in storage/.env (https:// required in production)'
            );
        }

        $this->pruneExpiredStates();

        $state = self::base64UrlEncode(random_bytes(32));
        $codeVerifier = self::base64UrlEncode(random_bytes(32));
        $codeChallenge = self::base64UrlEncode(hash('sha256', $codeVerifier, true));

        $now = time();
        $expiresAt = $now + self::OAUTH_STATE_TTL_SECONDS;
        $verifierEnc = $this->crypto->encrypt($codeVerifier, 'oauth_state:' . $state);

        $stmt = $this->pdo->prepare(
            'INSERT INTO oauth_states (state, owner_id, code_verifier_enc, created_at, expires_at)
             VALUES (?, ?, ?, ?, ?)'
        );
        $stmt->execute([$state, $ownerId, $verifierEnc, $now, $expiresAt]);

        $params = http_build_query([
            'client_id' => $creds['clientId'],
            'redirect_uri' => $redirectUri,
            'response_type' => 'code',
            'scope' => self::GOOGLE_DRIVE_READONLY_SCOPE,
            'access_type' => 'offline',
            'prompt' => 'consent',
            'state' => $state,
            'code_challenge' => $codeChallenge,
            'code_challenge_method' => 'S256',
        ], '', '&', PHP_QUERY_RFC3986);

        return self::GOOGLE_AUTH_ENDPOINT . '?' . $params;
    }

    /**
     * Atomically consumes a single-use OAuth state bound to owner_id and returns the PKCE code_verifier.
     * Uses BEGIN IMMEDIATE + SELECT + DELETE + COMMIT for full SQLite 3.26+ compatibility on cPanel.
     */
    public function consumeState(string $state, int $ownerId): string
    {
        if ($state === '' || strlen($state) > 256) {
            throw new HttpException(400, 'INVALID_OAUTH_STATE', 'Missing or invalid OAuth state parameter');
        }

        Dialect::beginWriteTransaction($this->pdo);
        $inTx = true;
        try {
            $forUpdate = Dialect::forUpdate($this->pdo);
            $select = $this->pdo->prepare(
                "SELECT state, owner_id, code_verifier_enc, expires_at
                 FROM oauth_states
                 WHERE state = ?{$forUpdate}"
            );
            $select->execute([$state]);
            $row = $select->fetch();

            // Always delete immediately inside the write lock so state can NEVER be replayed
            $del = $this->pdo->prepare('DELETE FROM oauth_states WHERE state = ?');
            $del->execute([$state]);

            Dialect::commitWriteTransaction($this->pdo);
            $inTx = false;
        } catch (\Throwable $e) {
            if ($inTx) {
                Dialect::rollbackWriteTransaction($this->pdo);
            }
            throw $e;
        }

        if (!is_array($row)) {
            throw new HttpException(400, 'INVALID_OAUTH_STATE', 'Unknown or already used OAuth state');
        }

        if ((int) $row['owner_id'] !== $ownerId) {
            throw new HttpException(400, 'INVALID_OAUTH_STATE', 'OAuth state does not match active owner session');
        }

        if ((int) $row['expires_at'] < time()) {
            throw new HttpException(400, 'INVALID_OAUTH_STATE', 'OAuth state has expired');
        }

        return $this->crypto->decrypt((string) $row['code_verifier_enc'], 'oauth_state:' . $state);
    }

    public function exchangeCode(string $code, string $codeVerifier): void
    {
        $creds = $this->resolveCredentials();
        if ($creds === null) {
            throw new HttpException(400, 'OAUTH_NOT_CONFIGURED', 'Google OAuth credentials are not configured');
        }

        $redirectUri = $this->config->googleRedirectUri;
        if ($redirectUri === '') {
            throw new HttpException(400, 'APP_URL_NOT_CONFIGURED', 'GOOGLE_REDIRECT_URI is not configured');
        }

        $formBody = http_build_query([
            'code' => $code,
            'client_id' => $creds['clientId'],
            'client_secret' => $creds['clientSecret'],
            'redirect_uri' => $redirectUri,
            'grant_type' => 'authorization_code',
            'code_verifier' => $codeVerifier,
        ], '', '&', PHP_QUERY_RFC3986);

        $res = $this->curlPostForm(self::GOOGLE_TOKEN_ENDPOINT, $formBody);
        $data = json_decode($res['body'], true);
        if (!is_array($data)) {
            $data = [];
        }

        if ($res['status'] < 200 || $res['status'] >= 300 || empty($data['access_token']) || !is_string($data['access_token'])) {
            Response::logError('OAuth token exchange failed', [
                'status' => $res['status'],
                'oauthError' => is_string($data['error'] ?? null) ? $data['error'] : 'unknown',
            ], $this->config->errorLogPath);
            throw new HttpException(502, 'OAUTH_EXCHANGE_FAILED', 'Failed to exchange OAuth authorization code');
        }

        $this->settings->set('google_access_token', $data['access_token']);
        if (!empty($data['refresh_token']) && is_string($data['refresh_token'])) {
            $this->settings->set('google_refresh_token', $data['refresh_token']);
        }

        $expiresInSec = isset($data['expires_in']) && is_numeric($data['expires_in']) ? (int) $data['expires_in'] : 3600;
        $expiryTs = time() + max(60, $expiresInSec);
        $this->settings->set('google_token_expiry', (string) $expiryTs);

        $this->fetchAndSaveUserInfo($data['access_token']);
    }

    public function getValidAccessToken(bool $forceRefresh = false): string
    {
        $accessToken = $this->settings->get('google_access_token');
        $refreshToken = $this->settings->get('google_refresh_token');
        $expiryRaw = $this->settings->get('google_token_expiry');
        $expiryTs = $expiryRaw !== null && is_numeric($expiryRaw) ? (int) $expiryRaw : 0;

        if (($accessToken === null || $accessToken === '') && ($refreshToken === null || $refreshToken === '')) {
            throw new HttpException(401, 'NOT_AUTHENTICATED', 'Google Drive is not connected');
        }

        if (
            !$forceRefresh &&
            $accessToken !== null &&
            $accessToken !== '' &&
            $expiryTs > (time() + self::TOKEN_REFRESH_BUFFER_SECONDS)
        ) {
            return $accessToken;
        }

        if ($refreshToken === null || $refreshToken === '') {
            if (!$forceRefresh && $accessToken !== null && $accessToken !== '') {
                return $accessToken;
            }
            $this->clearTokens();
            throw new HttpException(401, 'TOKEN_EXPIRED', 'Google session expired. Please reconnect.');
        }

        return $this->performTokenRefresh($refreshToken);
    }

    /**
     * @return array<string, mixed>
     */
    public function logout(bool $clearCredentials = false): array
    {
        $tokenToRevoke = $this->settings->get('google_refresh_token') ?? $this->settings->get('google_access_token');
        if ($tokenToRevoke !== null && $tokenToRevoke !== '') {
            try {
                $formBody = http_build_query(['token' => $tokenToRevoke], '', '&', PHP_QUERY_RFC3986);
                $this->curlPostForm(self::GOOGLE_REVOKE_ENDPOINT, $formBody);
            } catch (\Throwable) {
                Response::logError('Best-effort Google token revocation failed', [], $this->config->errorLogPath);
            }
        }

        $this->clearTokens();
        if ($clearCredentials) {
            $this->settings->deleteMany(['google_client_id', 'google_client_secret']);
        }

        return $this->getStatus();
    }

    public function clearTokens(): void
    {
        $this->settings->deleteMany([
            'google_access_token',
            'google_refresh_token',
            'google_token_expiry',
            'google_user_email',
            'google_user_name',
        ]);
    }

    private function performTokenRefresh(string $refreshToken): string
    {
        $creds = $this->resolveCredentials();
        if ($creds === null) {
            $this->clearTokens();
            throw new HttpException(401, 'OAUTH_NOT_CONFIGURED', 'Google OAuth credentials are missing');
        }

        $formBody = http_build_query([
            'client_id' => $creds['clientId'],
            'client_secret' => $creds['clientSecret'],
            'refresh_token' => $refreshToken,
            'grant_type' => 'refresh_token',
        ], '', '&', PHP_QUERY_RFC3986);

        $res = $this->curlPostForm(self::GOOGLE_TOKEN_ENDPOINT, $formBody);
        $data = json_decode($res['body'], true);
        if (!is_array($data)) {
            $data = [];
        }

        if ($res['status'] < 200 || $res['status'] >= 300 || empty($data['access_token']) || !is_string($data['access_token'])) {
            if (($data['error'] ?? null) === 'invalid_grant') {
                Response::logError('Refresh token invalid_grant; clearing stored tokens', [], $this->config->errorLogPath);
                $this->clearTokens();
                throw new HttpException(401, 'TOKEN_REVOKED', 'Google Drive session expired or was revoked. Please reconnect.');
            }
            Response::logError('OAuth token refresh failed', [
                'status' => $res['status'],
                'oauthError' => is_string($data['error'] ?? null) ? $data['error'] : 'unknown',
            ], $this->config->errorLogPath);
            throw new HttpException(502, 'TOKEN_REFRESH_FAILED', 'Failed to refresh Google access token');
        }

        $this->settings->set('google_access_token', $data['access_token']);
        if (!empty($data['refresh_token']) && is_string($data['refresh_token'])) {
            $this->settings->set('google_refresh_token', $data['refresh_token']);
        }

        $expiresInSec = isset($data['expires_in']) && is_numeric($data['expires_in']) ? (int) $data['expires_in'] : 3600;
        $this->settings->set('google_token_expiry', (string) (time() + max(60, $expiresInSec)));

        return $data['access_token'];
    }

    private function fetchAndSaveUserInfo(string $accessToken): void
    {
        $ch = curl_init(self::GOOGLE_DRIVE_ABOUT_ENDPOINT);
        if ($ch === false) {
            return;
        }

        $curlOpts = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPGET => true,
            CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $accessToken],
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => 15,
        ];
        if (defined('CURLOPT_PROTOCOLS_STR')) {
            $curlOpts[CURLOPT_PROTOCOLS_STR] = 'https';
        } else {
            $curlOpts[CURLOPT_PROTOCOLS] = CURLPROTO_HTTPS;
        }
        curl_setopt_array($ch, $curlOpts);

        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        unset($ch);

        if (!is_string($body) || $status < 200 || $status >= 300) {
            return;
        }

        $data = json_decode($body, true);
        if (!is_array($data) || !isset($data['user']) || !is_array($data['user'])) {
            return;
        }

        if (!empty($data['user']['emailAddress']) && is_string($data['user']['emailAddress'])) {
            $this->settings->set('google_user_email', $data['user']['emailAddress']);
        }
        if (!empty($data['user']['displayName']) && is_string($data['user']['displayName'])) {
            $this->settings->set('google_user_name', $data['user']['displayName']);
        }
    }

    /**
     * @return array{status: int, body: string}
     */
    private function curlPostForm(string $url, string $formBody): array
    {
        $ch = curl_init($url);
        if ($ch === false) {
            throw new HttpException(502, 'UPSTREAM_ERROR', 'Failed to initialize HTTPS client');
        }

        $curlOpts = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $formBody,
            CURLOPT_HTTPHEADER => ['Content-Type: application/x-www-form-urlencoded'],
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => 20,
        ];
        if (defined('CURLOPT_PROTOCOLS_STR')) {
            $curlOpts[CURLOPT_PROTOCOLS_STR] = 'https';
        } else {
            $curlOpts[CURLOPT_PROTOCOLS] = CURLPROTO_HTTPS;
        }
        curl_setopt_array($ch, $curlOpts);

        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $errno = curl_errno($ch);
        unset($ch);

        if ($errno !== 0 || !is_string($body)) {
            Response::logError('HTTPS POST to Google OAuth failed', ['curlErrno' => $errno], $this->config->errorLogPath);
            throw new HttpException(502, 'UPSTREAM_NETWORK_ERROR', 'Failed to reach Google OAuth servers');
        }

        return ['status' => $status, 'body' => $body];
    }

    private function pruneExpiredStates(): void
    {
        $now = time();
        $stmt = $this->pdo->prepare('DELETE FROM oauth_states WHERE expires_at < ?');
        $stmt->execute([$now]);

        // Cap total pending states to prevent DB bloat (portable across SQLite & MySQL/MariaDB)
        $countStmt = $this->pdo->query('SELECT COUNT(*) FROM oauth_states');
        $count = $countStmt !== false ? (int) $countStmt->fetchColumn() : 0;
        if ($count >= self::MAX_PENDING_STATES) {
            $excess = ($count - self::MAX_PENDING_STATES) + 1;
            $selectOld = $this->pdo->prepare(
                'SELECT state FROM oauth_states ORDER BY created_at ASC LIMIT ?'
            );
            $selectOld->bindValue(1, $excess, PDO::PARAM_INT);
            $selectOld->execute();
            $statesToDelete = [];
            foreach ($selectOld->fetchAll() as $row) {
                if (is_array($row) && isset($row['state'])) {
                    $statesToDelete[] = (string) $row['state'];
                }
            }
            if ($statesToDelete !== []) {
                $placeholders = implode(', ', array_fill(0, count($statesToDelete), '?'));
                $trim = $this->pdo->prepare("DELETE FROM oauth_states WHERE state IN ({$placeholders})");
                $trim->execute($statesToDelete);
            }
        }
    }

    public static function base64UrlEncode(string $binary): string
    {
        return rtrim(strtr(base64_encode($binary), '+/', '-_'), '=');
    }
}
