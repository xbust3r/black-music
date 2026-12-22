<?php
declare(strict_types=1);

namespace BlackMusic\Services;

use BlackMusic\Config;
use BlackMusic\Db\Database;
use BlackMusic\Http\HttpException;
use PDO;

final class OwnerAuthService
{
    public const USERNAME_REGEX = '/^[a-zA-Z0-9._-]{3,40}$/';
    public const MIN_PASSWORD_LENGTH = 10;
    public const MAX_PASSWORD_BYTES = 128;
    public const MAX_BCRYPT_PASSWORD_BYTES = 72;
    public const IDLE_TIMEOUT_SECONDS = 86400;     // 24 hours
    public const ABSOLUTE_TIMEOUT_SECONDS = 604800; // 7 days
    private const SESSION_VERSION_KEY = 'owner_session_version';

    private static ?string $dummyHash = null;

    public function __construct(
        private readonly PDO $pdo,
        private readonly Config $config,
        private readonly RateLimitService $rateLimiter,
        private readonly SettingsService $settings,
        private readonly SecurityLogService $securityLog,
    ) {}

    public function hasOwner(): bool
    {
        $stmt = $this->pdo->query('SELECT 1 FROM owners WHERE id = 1');
        return $stmt !== false && $stmt->fetchColumn() !== false;
    }

    public function getSessionVersion(): int
    {
        $raw = $this->settings->get(self::SESSION_VERSION_KEY);
        if ($raw === null || !is_numeric($raw)) {
            return 1;
        }
        $ver = (int) $raw;
        return $ver >= 1 ? $ver : 1;
    }

    /**
     * Atomically increments owner_session_version in settings, invalidating all older sessions globally.
     */
    public function bumpSessionVersion(): int
    {
        $this->pdo->exec('BEGIN IMMEDIATE');
        $inTx = true;
        try {
            $stmt = $this->pdo->prepare('SELECT value FROM settings WHERE key = ?');
            $stmt->execute([self::SESSION_VERSION_KEY]);
            $raw = $stmt->fetchColumn();
            $current = ($raw !== false && is_numeric($raw) && (int) $raw >= 1) ? (int) $raw : 1;
            $next = $current + 1;
            $now = gmdate('Y-m-d\TH:i:s\Z');

            $upsert = $this->pdo->prepare(
                'INSERT INTO settings (key, value, is_encrypted, updated_at)
                 VALUES (?, ?, 0, ?)
                 ON CONFLICT(key) DO UPDATE SET
                   value = excluded.value,
                   is_encrypted = 0,
                   updated_at = excluded.updated_at'
            );
            $upsert->execute([self::SESSION_VERSION_KEY, (string) $next, $now]);

            $this->pdo->exec('COMMIT');
            $inTx = false;
            return $next;
        } catch (\Throwable $e) {
            if ($inTx) {
                try {
                    $this->pdo->exec('ROLLBACK');
                } catch (\Throwable) {
                    // Ignore rollback error if transaction already closed
                }
            }
            throw $e;
        }
    }

    /**
     * @return array{setupRequired: bool, authenticated: bool, username: ?string, csrfToken: ?string}
     */
    public function getStatus(bool $isHttps): array
    {
        $hasOwner = $this->hasOwner();
        if (!$hasOwner) {
            return [
                'setupRequired' => true,
                'authenticated' => false,
                'username' => null,
                'csrfToken' => null,
            ];
        }

        $ownerId = $this->getAuthenticatedOwnerId($isHttps);
        if ($ownerId === null) {
            return [
                'setupRequired' => false,
                'authenticated' => false,
                'username' => null,
                'csrfToken' => null,
            ];
        }

        $username = isset($_SESSION['owner_username']) && is_string($_SESSION['owner_username'])
            ? $_SESSION['owner_username']
            : null;
        $csrfToken = isset($_SESSION['csrf_token']) && is_string($_SESSION['csrf_token'])
            ? $_SESSION['csrf_token']
            : null;

        return [
            'setupRequired' => false,
            'authenticated' => true,
            'username' => $username,
            'csrfToken' => $csrfToken,
        ];
    }

    /**
     * Atomic first-run owner creation (enforced by SQLite CHECK (id = 1)).
     *
     * @return array{setupRequired: bool, authenticated: bool, username: ?string, csrfToken: ?string}
     */
    public function setupOwner(
        mixed $usernameInput,
        mixed $passwordInput,
        bool $isHttps,
        string $clientIp = '127.0.0.1',
        string $userAgent = '',
    ): array {
        if ($this->hasOwner()) {
            throw new HttpException(409, 'OWNER_ALREADY_CONFIGURED', 'Owner account is already configured');
        }

        $username = $this->validateUsername($usernameInput);
        $password = $this->validatePassword($passwordInput, 'INVALID_PASSWORD');

        $hash = password_hash($password, $this->passwordAlgo());
        $now = gmdate('Y-m-d\TH:i:s\Z');

        $stmt = $this->pdo->prepare(
            'INSERT OR IGNORE INTO owners (id, username, password_hash, created_at, updated_at)
             VALUES (1, ?, ?, ?, ?)'
        );
        $stmt->execute([$username, $hash, $now, $now]);

        if ($stmt->rowCount() === 0) {
            throw new HttpException(409, 'OWNER_ALREADY_CONFIGURED', 'Owner account is already configured');
        }

        if (!$this->settings->has(self::SESSION_VERSION_KEY)) {
            $this->settings->set(self::SESSION_VERSION_KEY, '1');
        }

        $this->establishOwnerSession(1, $username, $isHttps);
        $this->securityLog->record('owner_setup', $clientIp, $userAgent);

        return [
            'setupRequired' => false,
            'authenticated' => true,
            'username' => $username,
            'csrfToken' => (string) $_SESSION['csrf_token'],
        ];
    }

    /**
     * Rate-limited, constant-time owner login.
     *
     * @return array{setupRequired: bool, authenticated: bool, username: ?string, csrfToken: ?string}
     */
    public function login(
        mixed $usernameInput,
        mixed $passwordInput,
        string $clientIp,
        bool $isHttps,
        string $userAgent = '',
    ): array {
        if (!is_string($usernameInput) || !is_string($passwordInput)) {
            throw new HttpException(400, 'INVALID_CREDENTIALS_INPUT', 'Username and password must be strings');
        }

        $username = trim($usernameInput);
        if ($username === '' || strlen($username) > 120 || $passwordInput === '' || strlen($passwordInput) > self::MAX_PASSWORD_BYTES) {
            $this->securityLog->record('login_failed', $clientIp, $userAgent);
            throw new HttpException(401, 'INVALID_CREDENTIALS', 'Invalid username or password');
        }

        $buckets = [
            'ip:' . $clientIp,
            'acct:' . strtolower($username),
        ];

        $retryAfter = $this->rateLimiter->checkLocked($buckets);
        if ($retryAfter > 0) {
            // Do not log repeated 429 probes to avoid flushing the 100-event audit log (Astra L1)
            throw new HttpException(
                429,
                'TOO_MANY_REQUESTS',
                'Too many failed login attempts. Please wait before trying again.',
                ['Retry-After' => (string) $retryAfter]
            );
        }

        $stmt = $this->pdo->query('SELECT id, username, password_hash FROM owners WHERE id = 1');
        $owner = $stmt !== false ? $stmt->fetch() : false;

        $usernameMatches = is_array($owner)
            && hash_equals(strtolower((string) $owner['username']), strtolower($username));
        $hashToVerify = $usernameMatches
            ? (string) $owner['password_hash']
            : self::dummyPasswordHash($this->passwordAlgo());

        // Always execute password_verify for constant-time resistance to username enumeration
        $passwordValid = password_verify($passwordInput, $hashToVerify);

        if (!$usernameMatches || !$passwordValid || !is_array($owner)) {
            $lockedRetry = $this->rateLimiter->recordFailure($buckets);
            if ($lockedRetry > 0) {
                $this->securityLog->record('login_locked', $clientIp, $userAgent);
                throw new HttpException(
                    429,
                    'TOO_MANY_REQUESTS',
                    'Too many failed login attempts. Please wait before trying again.',
                    ['Retry-After' => (string) $lockedRetry]
                );
            }
            $this->securityLog->record('login_failed', $clientIp, $userAgent);
            throw new HttpException(401, 'INVALID_CREDENTIALS', 'Invalid username or password');
        }

        $this->rateLimiter->clear($buckets);

        // Transparently upgrade hash if algorithm parameters improved
        $algo = $this->passwordAlgo();
        if (password_needs_rehash((string) $owner['password_hash'], $algo)) {
            $newHash = password_hash($passwordInput, $algo);
            $upd = $this->pdo->prepare('UPDATE owners SET password_hash = ?, updated_at = ? WHERE id = 1');
            $upd->execute([$newHash, gmdate('Y-m-d\TH:i:s\Z')]);
        }

        $storedUsername = (string) $owner['username'];
        $this->establishOwnerSession(1, $storedUsername, $isHttps);
        $this->securityLog->record('login_success', $clientIp, $userAgent);

        return [
            'setupRequired' => false,
            'authenticated' => true,
            'username' => $storedUsername,
            'csrfToken' => (string) $_SESSION['csrf_token'],
        ];
    }

    /**
     * Rotates the owner password, increments owner_session_version (invalidating all other sessions),
     * regenerates the current session ID & CSRF token, and logs the security event.
     *
     * @return array{setupRequired: bool, authenticated: bool, username: ?string, csrfToken: ?string}
     */
    public function changePassword(
        mixed $currentPasswordInput,
        mixed $newPasswordInput,
        string $clientIp,
        bool $isHttps,
        string $userAgent = '',
    ): array {
        $this->requireAuthenticated($isHttps);

        if (!is_string($currentPasswordInput) || $currentPasswordInput === '' || strlen($currentPasswordInput) > self::MAX_PASSWORD_BYTES) {
            throw new HttpException(400, 'INVALID_PASSWORD', 'Current password must be a non-empty string');
        }

        $stmt = $this->pdo->query('SELECT id, username, password_hash FROM owners WHERE id = 1');
        $owner = $stmt !== false ? $stmt->fetch() : false;
        if (!is_array($owner)) {
            throw new HttpException(401, 'OWNER_AUTH_REQUIRED', 'Authentication required');
        }

        $username = (string) $owner['username'];
        $buckets = [
            'pwchange:ip:' . $clientIp,
            'pwchange:acct:' . strtolower($username),
        ];

        $retryAfter = $this->rateLimiter->checkLocked($buckets);
        if ($retryAfter > 0) {
            throw new HttpException(
                429,
                'TOO_MANY_REQUESTS',
                'Too many failed password change attempts. Please wait before trying again.',
                ['Retry-After' => (string) $retryAfter]
            );
        }

        if (!password_verify($currentPasswordInput, (string) $owner['password_hash'])) {
            $lockedRetry = $this->rateLimiter->recordFailure($buckets);
            $this->securityLog->record('password_change_failed', $clientIp, $userAgent);
            if ($lockedRetry > 0) {
                throw new HttpException(
                    429,
                    'TOO_MANY_REQUESTS',
                    'Too many failed password change attempts. Please wait before trying again.',
                    ['Retry-After' => (string) $lockedRetry]
                );
            }
            throw new HttpException(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
        }

        $newPassword = $this->validatePassword($newPasswordInput, 'WEAK_PASSWORD');
        if (hash_equals($currentPasswordInput, $newPassword)) {
            throw new HttpException(400, 'WEAK_PASSWORD', 'New password must differ from current password');
        }

        $newHash = password_hash($newPassword, $this->passwordAlgo());
        $now = gmdate('Y-m-d\TH:i:s\Z');
        $upd = $this->pdo->prepare('UPDATE owners SET password_hash = ?, updated_at = ? WHERE id = 1');
        $upd->execute([$newHash, $now]);

        $newVersion = $this->bumpSessionVersion();
        $this->establishOwnerSession(1, $username, $isHttps, $newVersion);
        $this->rateLimiter->clear($buckets);
        $this->securityLog->record('password_changed', $clientIp, $userAgent);

        return [
            'setupRequired' => false,
            'authenticated' => true,
            'username' => $username,
            'csrfToken' => (string) $_SESSION['csrf_token'],
        ];
    }

    /**
     * Global session revocation by bumping owner_session_version.
     * When $keepCurrent is true, re-stamps and regenerates the caller's session; otherwise logs out all sessions.
     *
     * @return array<string, mixed>
     */
    public function revokeAllSessions(
        bool $keepCurrent,
        string $clientIp,
        bool $isHttps,
        string $userAgent = '',
    ): array {
        $this->requireAuthenticated($isHttps);

        $newVersion = $this->bumpSessionVersion();
        $this->securityLog->record('sessions_revoked', $clientIp, $userAgent);

        if (!$keepCurrent) {
            $this->logout($isHttps);
            return ['ok' => true];
        }

        $username = isset($_SESSION['owner_username']) && is_string($_SESSION['owner_username'])
            ? $_SESSION['owner_username']
            : null;
        if ($username === null) {
            $stmt = $this->pdo->query('SELECT username FROM owners WHERE id = 1');
            $fetched = $stmt !== false ? $stmt->fetchColumn() : false;
            $username = is_string($fetched) ? $fetched : 'owner';
        }

        $this->establishOwnerSession(1, $username, $isHttps, $newVersion);

        return [
            'setupRequired' => false,
            'authenticated' => true,
            'username' => $username,
            'csrfToken' => (string) $_SESSION['csrf_token'],
        ];
    }

    public function logout(bool $isHttps): void
    {
        $this->ensureSessionStarted($isHttps);

        $_SESSION = [];

        if (PHP_SAPI !== 'cli' && !headers_sent()) {
            setcookie($this->sessionName($isHttps), '', [
                'expires' => time() - 42000,
                'path' => '/',
                'domain' => '',
                'secure' => $isHttps,
                'httponly' => true,
                'samesite' => 'Lax',
            ]);
        }

        if (session_status() === PHP_SESSION_ACTIVE) {
            @session_destroy();
        }
    }

    /**
     * Validates active owner session + idle/absolute expiry + session version. Throws 401 OWNER_AUTH_REQUIRED if invalid.
     */
    public function requireAuthenticated(bool $isHttps): int
    {
        $ownerId = $this->getAuthenticatedOwnerId($isHttps);
        if ($ownerId === null) {
            throw new HttpException(401, 'OWNER_AUTH_REQUIRED', 'Authentication required');
        }
        return $ownerId;
    }

    /**
     * Returns authenticated owner_id (1) or null if unauthenticated / expired / globally revoked.
     */
    public function getAuthenticatedOwnerId(bool $isHttps, ?int $now = null): ?int
    {
        // Clia HIGH-1: Never create session files or emit Set-Cookie on unauthenticated HTTP requests without a cookie
        if (PHP_SAPI !== 'cli' && session_status() !== PHP_SESSION_ACTIVE) {
            if (!$this->hasSessionCookie($isHttps)) {
                return null;
            }
        }

        $this->ensureSessionStarted($isHttps);

        $ownerId = $_SESSION['owner_id'] ?? null;
        if (!is_int($ownerId) || $ownerId !== 1) {
            return null;
        }

        // Verify session_version against owner_session_version for global revocation
        $sessionVersion = (int) ($_SESSION['session_version'] ?? 0);
        if ($sessionVersion !== $this->getSessionVersion()) {
            $this->logout($isHttps);
            return null;
        }

        $now = $now ?? time();
        $loginAt = isset($_SESSION['login_at']) && is_int($_SESSION['login_at']) ? $_SESSION['login_at'] : 0;
        $lastActivity = isset($_SESSION['last_activity']) && is_int($_SESSION['last_activity']) ? $_SESSION['last_activity'] : 0;

        $idleExpired = ($now - $lastActivity) > self::IDLE_TIMEOUT_SECONDS;
        $absoluteExpired = ($now - $loginAt) > self::ABSOLUTE_TIMEOUT_SECONDS;

        if ($loginAt <= 0 || $lastActivity <= 0 || $idleExpired || $absoluteExpired) {
            $this->logout($isHttps);
            return null;
        }

        // Ensure CSRF token exists in valid session
        if (!isset($_SESSION['csrf_token']) || !is_string($_SESSION['csrf_token']) || strlen($_SESSION['csrf_token']) < 32) {
            $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
        }

        $_SESSION['last_activity'] = $now;
        return $ownerId;
    }

    public function currentOwnerId(): ?int
    {
        $ownerId = $_SESSION['owner_id'] ?? null;
        return is_int($ownerId) && $ownerId === 1 ? 1 : null;
    }

    public function verifyCsrfToken(?string $headerToken): bool
    {
        if ($headerToken === null || $headerToken === '') {
            return false;
        }
        $sessionToken = $_SESSION['csrf_token'] ?? null;
        if (!is_string($sessionToken) || $sessionToken === '') {
            return false;
        }
        return hash_equals($sessionToken, $headerToken);
    }

    /**
     * Releases the exclusive PHP session file lock before any long-running I/O (streaming, sync, Drive calls).
     */
    public function releaseSessionLock(): void
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_write_close();
        }
    }

    public function hasSessionCookie(bool $isHttps): bool
    {
        $cookieName = $this->sessionName($isHttps);
        return isset($_COOKIE[$cookieName]) && is_string($_COOKIE[$cookieName]) && $_COOKIE[$cookieName] !== '';
    }

    public function sessionName(bool $isHttps): string
    {
        return $isHttps ? '__Host-bm_session' : 'bm_session';
    }

    private function establishOwnerSession(int $ownerId, string $username, bool $isHttps, ?int $sessionVersion = null): void
    {
        $this->ensureSessionStarted($isHttps);
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_regenerate_id(true);
        }

        $now = time();
        $_SESSION = [
            'owner_id' => $ownerId,
            'owner_username' => $username,
            'login_at' => $now,
            'last_activity' => $now,
            'session_version' => $sessionVersion ?? $this->getSessionVersion(),
            'csrf_token' => bin2hex(random_bytes(32)),
        ];
    }

    private function ensureSessionStarted(bool $isHttps): void
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            return;
        }

        Database::ensurePrivateDir($this->config->sessionsDir);

        @ini_set('session.use_strict_mode', '1');
        @ini_set('session.use_trans_sid', '0');
        @ini_set('session.gc_maxlifetime', (string) self::IDLE_TIMEOUT_SECONDS);
        @ini_set('session.cookie_httponly', '1');
        @ini_set('session.cookie_samesite', 'Lax');
        @ini_set('session.cookie_secure', $isHttps ? '1' : '0');

        if (PHP_SAPI === 'cli') {
            // Allow native file-backed sessions to run cleanly in CLI tests without emitting Set-Cookie headers
            @ini_set('session.use_cookies', '0');
            @ini_set('session.use_only_cookies', '0');
            @ini_set('session.cache_limiter', '');
        } else {
            @ini_set('session.use_only_cookies', '1');
            session_set_cookie_params([
                'lifetime' => 0,
                'path' => '/',
                'domain' => '',
                'secure' => $isHttps,
                'httponly' => true,
                'samesite' => 'Lax',
            ]);
        }

        session_save_path($this->config->sessionsDir);
        session_name($this->sessionName($isHttps));
        session_start();
    }

    private function validateUsername(mixed $input): string
    {
        if (!is_string($input)) {
            throw new HttpException(400, 'INVALID_USERNAME', 'Username must be a string');
        }
        $trimmed = trim($input);
        if (preg_match(self::USERNAME_REGEX, $trimmed) !== 1) {
            throw new HttpException(
                400,
                'INVALID_USERNAME',
                'Username must be 3-40 characters using only letters, numbers, ., _, or -'
            );
        }
        return $trimmed;
    }

    private function validatePassword(mixed $input, string $errorCode): string
    {
        if (!is_string($input)) {
            throw new HttpException(400, $errorCode, 'Password must be a string');
        }

        $charLen = mb_strlen($input, 'UTF-8');
        $byteLen = strlen($input);
        $maxBytes = defined('PASSWORD_ARGON2ID') ? self::MAX_PASSWORD_BYTES : self::MAX_BCRYPT_PASSWORD_BYTES;

        if ($charLen < self::MIN_PASSWORD_LENGTH) {
            throw new HttpException(
                400,
                $errorCode,
                'Password must be at least 10 characters long'
            );
        }

        if ($byteLen > $maxBytes) {
            throw new HttpException(
                400,
                $errorCode,
                sprintf('Password must be at most %d bytes', $maxBytes)
            );
        }

        return $input;
    }

    private function passwordAlgo(): string|int
    {
        return defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT;
    }

    private static function dummyPasswordHash(string|int $algo): string
    {
        if (self::$dummyHash === null) {
            self::$dummyHash = password_hash('BlackMusicDummyPassword!2026#ConstTime', $algo);
        }
        return self::$dummyHash;
    }
}
