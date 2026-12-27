<?php
declare(strict_types=1);

namespace BlackMusic\Services;

use BlackMusic\Config;
use BlackMusic\Db\Database;
use BlackMusic\Db\Dialect;
use BlackMusic\Http\HttpException;
use PDO;

final class OwnerAuthService
{
    public const USERNAME_REGEX = '/^[a-zA-Z0-9._-]{3,40}$/';
    public const MIN_PASSWORD_LENGTH = 10;
    public const MAX_PASSWORD_BYTES = 128;
    public const MAX_BCRYPT_PASSWORD_BYTES = 72;
    public const IDLE_TIMEOUT_SECONDS = 86400;        // 24 hours
    public const ABSOLUTE_TIMEOUT_SECONDS = 604800;   // 7 days
    public const REMEMBER_ME_TTL_SECONDS = 2592000;   // 30 days
    public const REMEMBER_ROTATION_GRACE_SECONDS = 15;
    private const MAX_REMEMBER_TOKENS = 10;
    private const REMEMBER_COOKIE_REGEX = '/^([a-f0-9]{32}):([a-f0-9]{64})$/';
    private const SESSION_VERSION_KEY = 'owner_session_version';

    private static ?string $dummyHash = null;
    private ?string $lastIssuedRememberCookie = null;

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
        Dialect::beginWriteTransaction($this->pdo);
        $inTx = true;
        try {
            $forUpdate = Dialect::forUpdate($this->pdo);
            $stmt = $this->pdo->prepare("SELECT value FROM settings WHERE `key` = ?{$forUpdate}");
            $stmt->execute([self::SESSION_VERSION_KEY]);
            $raw = $stmt->fetchColumn();
            $current = ($raw !== false && is_numeric($raw) && (int) $raw >= 1) ? (int) $raw : 1;
            $next = $current + 1;
            $now = gmdate('Y-m-d\TH:i:s\Z');

            $upsertClause = Dialect::upsertClause(
                $this->pdo,
                'key',
                ['value', 'updated_at'],
                ['is_encrypted' => '0']
            );
            $upsert = $this->pdo->prepare(
                "INSERT INTO settings (`key`, value, is_encrypted, updated_at)
                 VALUES (?, ?, 0, ?)
                 {$upsertClause}"
            );
            $upsert->execute([self::SESSION_VERSION_KEY, (string) $next, $now]);

            Dialect::commitWriteTransaction($this->pdo);
            $inTx = false;
            return $next;
        } catch (\Throwable $e) {
            if ($inTx) {
                Dialect::rollbackWriteTransaction($this->pdo);
            }
            throw $e;
        }
    }

    /**
     * @return array{setupRequired: bool, authenticated: bool, username: ?string, csrfToken: ?string, rememberMe: bool}
     */
    public function getStatus(bool $isHttps, string $clientIp = '', string $userAgent = ''): array
    {
        $hasOwner = $this->hasOwner();
        if (!$hasOwner) {
            return [
                'setupRequired' => true,
                'authenticated' => false,
                'username' => null,
                'csrfToken' => null,
                'rememberMe' => false,
            ];
        }

        $ownerId = $this->getAuthenticatedOwnerId($isHttps, null, $clientIp, $userAgent);
        if ($ownerId === null) {
            return [
                'setupRequired' => false,
                'authenticated' => false,
                'username' => null,
                'csrfToken' => null,
                'rememberMe' => false,
            ];
        }

        $username = isset($_SESSION['owner_username']) && is_string($_SESSION['owner_username'])
            ? $_SESSION['owner_username']
            : null;
        $csrfToken = isset($_SESSION['csrf_token']) && is_string($_SESSION['csrf_token'])
            ? $_SESSION['csrf_token']
            : null;
        $rememberMe = ($_SESSION['remember_me'] ?? false) === true;

        return [
            'setupRequired' => false,
            'authenticated' => true,
            'username' => $username,
            'csrfToken' => $csrfToken,
            'rememberMe' => $rememberMe,
        ];
    }

    /**
     * Atomic first-run owner creation (enforced by SQLite CHECK (id = 1)).
     *
     * @return array{setupRequired: bool, authenticated: bool, username: ?string, csrfToken: ?string, rememberMe: bool}
     */
    public function setupOwner(
        mixed $usernameInput,
        mixed $passwordInput,
        bool $isHttps,
        string $clientIp = '127.0.0.1',
        string $userAgent = '',
        bool $rememberMe = false,
    ): array {
        if ($this->hasOwner()) {
            throw new HttpException(409, 'OWNER_ALREADY_CONFIGURED', 'Owner account is already configured');
        }

        $username = $this->validateUsername($usernameInput);
        $password = $this->validatePassword($passwordInput, 'INVALID_PASSWORD');

        $hash = password_hash($password, $this->passwordAlgo());
        $now = gmdate('Y-m-d\TH:i:s\Z');

        $insertIgnore = Dialect::insertIgnore($this->pdo);
        $stmt = $this->pdo->prepare(
            "{$insertIgnore} owners (id, username, password_hash, created_at, updated_at)
             VALUES (1, ?, ?, ?, ?)"
        );
        $stmt->execute([$username, $hash, $now, $now]);

        if ($stmt->rowCount() === 0) {
            throw new HttpException(409, 'OWNER_ALREADY_CONFIGURED', 'Owner account is already configured');
        }

        if (!$this->settings->has(self::SESSION_VERSION_KEY)) {
            $this->settings->set(self::SESSION_VERSION_KEY, '1');
        }

        $this->establishOwnerSession(1, $username, $isHttps, null, $rememberMe);
        $this->securityLog->record('owner_setup', $clientIp, $userAgent);

        return [
            'setupRequired' => false,
            'authenticated' => true,
            'username' => $username,
            'csrfToken' => (string) $_SESSION['csrf_token'],
            'rememberMe' => $rememberMe,
        ];
    }

    /**
     * Rate-limited, constant-time owner login with optional 30-day Remember Me persistent token.
     *
     * @return array{setupRequired: bool, authenticated: bool, username: ?string, csrfToken: ?string, rememberMe: bool}
     */
    public function login(
        mixed $usernameInput,
        mixed $passwordInput,
        string $clientIp,
        bool $isHttps,
        string $userAgent = '',
        bool $rememberMe = false,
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
        $this->establishOwnerSession(1, $storedUsername, $isHttps, null, $rememberMe);
        $this->securityLog->record('login_success', $clientIp, $userAgent);

        return [
            'setupRequired' => false,
            'authenticated' => true,
            'username' => $storedUsername,
            'csrfToken' => (string) $_SESSION['csrf_token'],
            'rememberMe' => $rememberMe,
        ];
    }

    /**
     * Rotates the owner password, increments owner_session_version (invalidating all other sessions
     * and all remember_tokens), regenerates the current session ID & CSRF token, and re-issues
     * a fresh remember token for the current device if it was remembered.
     *
     * @return array{setupRequired: bool, authenticated: bool, username: ?string, csrfToken: ?string, rememberMe: bool}
     */
    public function changePassword(
        mixed $currentPasswordInput,
        mixed $newPasswordInput,
        string $clientIp,
        bool $isHttps,
        string $userAgent = '',
    ): array {
        $this->requireAuthenticated($isHttps);
        $wasRemembered = ($_SESSION['remember_me'] ?? false) === true;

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
        $this->pdo->exec('DELETE FROM remember_tokens');

        $this->establishOwnerSession(1, $username, $isHttps, $newVersion, $wasRemembered);
        $this->rateLimiter->clear($buckets);
        $this->securityLog->record('password_changed', $clientIp, $userAgent);

        return [
            'setupRequired' => false,
            'authenticated' => true,
            'username' => $username,
            'csrfToken' => (string) $_SESSION['csrf_token'],
            'rememberMe' => $wasRemembered,
        ];
    }

    /**
     * Global session revocation by bumping owner_session_version and wiping all remember_tokens.
     * When $keepCurrent is true, re-stamps and regenerates the caller's session (and re-issues a
     * remember token if the current device had rememberMe enabled); otherwise logs out all sessions.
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
        $wasRemembered = ($_SESSION['remember_me'] ?? false) === true;

        $newVersion = $this->bumpSessionVersion();
        $this->pdo->exec('DELETE FROM remember_tokens');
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

        $this->establishOwnerSession(1, $username, $isHttps, $newVersion, $wasRemembered);

        return [
            'setupRequired' => false,
            'authenticated' => true,
            'username' => $username,
            'csrfToken' => (string) $_SESSION['csrf_token'],
            'rememberMe' => $wasRemembered,
        ];
    }

    public function logout(bool $isHttps): void
    {
        // Always revoke & expire any remember token on this device
        $this->revokeCurrentRememberCookie($isHttps);
        $this->destroyPhpSessionOnly($isHttps);
    }

    /**
     * Validates active owner session + idle/absolute expiry + session version (or falls back to
     * OWASP selector/validator Remember Me cookie with sliding rotation).
     * Throws 401 OWNER_AUTH_REQUIRED if unauthenticated.
     */
    public function requireAuthenticated(bool $isHttps, string $clientIp = '', string $userAgent = ''): int
    {
        $ownerId = $this->getAuthenticatedOwnerId($isHttps, null, $clientIp, $userAgent);
        if ($ownerId === null) {
            throw new HttpException(401, 'OWNER_AUTH_REQUIRED', 'Authentication required');
        }
        return $ownerId;
    }

    /**
     * Returns authenticated owner_id (1) or null if unauthenticated / expired / globally revoked.
     * NEVER creates a PHP session file when neither a valid session cookie nor a valid remember cookie is present.
     */
    public function getAuthenticatedOwnerId(
        bool $isHttps,
        ?int $now = null,
        string $clientIp = '',
        string $userAgent = '',
    ): ?int {
        $now = $now ?? time();
        $hasActiveOrStoredSession = $this->hasExistingPhpSession($isHttps);

        if ($hasActiveOrStoredSession) {
            $this->ensureSessionStarted($isHttps);

            $ownerId = $_SESSION['owner_id'] ?? null;
            if (is_int($ownerId) && $ownerId === 1) {
                $sessionVersion = (int) ($_SESSION['session_version'] ?? 0);
                if ($sessionVersion !== $this->getSessionVersion()) {
                    $this->logout($isHttps);
                    return null;
                }

                $loginAt = isset($_SESSION['login_at']) && is_int($_SESSION['login_at']) ? $_SESSION['login_at'] : 0;
                $lastActivity = isset($_SESSION['last_activity']) && is_int($_SESSION['last_activity']) ? $_SESSION['last_activity'] : 0;
                $isRemembered = ($_SESSION['remember_me'] ?? false) === true;

                $maxIdle = $isRemembered ? self::REMEMBER_ME_TTL_SECONDS : self::IDLE_TIMEOUT_SECONDS;
                $maxAbsolute = $isRemembered ? self::REMEMBER_ME_TTL_SECONDS : self::ABSOLUTE_TIMEOUT_SECONDS;

                $idleExpired = ($now - $lastActivity) > $maxIdle;
                $absoluteExpired = ($now - $loginAt) > $maxAbsolute;

                if ($loginAt > 0 && $lastActivity > 0 && !$idleExpired && !$absoluteExpired) {
                    if (!isset($_SESSION['csrf_token']) || !is_string($_SESSION['csrf_token']) || strlen($_SESSION['csrf_token']) < 32) {
                        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
                    }
                    $_SESSION['last_activity'] = $now;
                    return $ownerId;
                }

                // Active PHP session expired -> clear PHP session before attempting remember cookie fallback
                $this->destroyPhpSessionOnly($isHttps);
            }
        }

        // No valid PHP session: attempt transparent sliding-rotation re-auth ONLY if remember cookie exists
        if ($this->hasRememberCookie($isHttps)) {
            return $this->tryAuthenticateFromRememberCookie($isHttps, $now, $clientIp, $userAgent);
        }

        return null;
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

    public function hasRememberCookie(bool $isHttps): bool
    {
        $cookieName = $this->rememberCookieName($isHttps);
        return isset($_COOKIE[$cookieName]) && is_string($_COOKIE[$cookieName]) && $_COOKIE[$cookieName] !== '';
    }

    public function sessionName(bool $isHttps): string
    {
        return $isHttps ? '__Host-bm_session' : 'bm_session';
    }

    public function rememberCookieName(bool $isHttps): string
    {
        return $isHttps ? '__Host-bm_remember' : 'bm_remember';
    }

    /**
     * Returns the most recently issued remember cookie value in this process (useful for automated tests).
     */
    public function getLastIssuedRememberCookie(): ?string
    {
        return $this->lastIssuedRememberCookie;
    }

    /**
     * OWASP Selector/Validator Remember Me verification with BEGIN IMMEDIATE (SQLite 3.26+ compatible)
     * and 15-second rotated_at concurrency grace window for parallel PWA startup requests.
     */
    private function tryAuthenticateFromRememberCookie(
        bool $isHttps,
        int $now,
        string $clientIp = '',
        string $userAgent = '',
    ): ?int {
        $cookieName = $this->rememberCookieName($isHttps);
        $rawCookie = isset($_COOKIE[$cookieName]) && is_string($_COOKIE[$cookieName])
            ? trim($_COOKIE[$cookieName])
            : '';

        if (preg_match(self::REMEMBER_COOKIE_REGEX, $rawCookie, $matches) !== 1) {
            $this->clearRememberCookie($isHttps);
            return null;
        }

        $selector = $matches[1];
        $validator = $matches[2];
        $effectiveIp = $clientIp !== ''
            ? $clientIp
            : (is_string($_SERVER['REMOTE_ADDR'] ?? null) && $_SERVER['REMOTE_ADDR'] !== '' ? $_SERVER['REMOTE_ADDR'] : 'unknown');
        $effectiveUa = $userAgent !== ''
            ? $userAgent
            : (is_string($_SERVER['HTTP_USER_AGENT'] ?? null) ? $_SERVER['HTTP_USER_AGENT'] : '');

        $graceCutoff = $now - self::REMEMBER_ROTATION_GRACE_SECONDS;
        $currentVersion = $this->getSessionVersion();

        $action = 'invalid';
        $shouldLogInvalid = false;
        $ownerId = 0;
        $tokenVersion = 0;
        $username = '';

        Dialect::beginWriteTransaction($this->pdo);
        $inTx = true;
        try {
            $forUpdate = Dialect::forUpdate($this->pdo);
            $stmt = $this->pdo->prepare(
                "SELECT selector, validator_hash, owner_id, session_version, expires_at, rotated_at
                 FROM remember_tokens
                 WHERE selector = ?{$forUpdate}"
            );
            $stmt->execute([$selector]);
            $row = $stmt->fetch();

            if (!is_array($row)) {
                $action = 'missing';
            } else {
                $ownerId = (int) $row['owner_id'];
                $expiresAt = (int) $row['expires_at'];
                $tokenVersion = (int) $row['session_version'];
                $expectedHash = (string) $row['validator_hash'];
                $rotatedAt = $row['rotated_at'] !== null ? (int) $row['rotated_at'] : null;
                $validatorOk = hash_equals($expectedHash, hash('sha256', $validator));

                if ($ownerId !== 1 || $expiresAt <= $now || $tokenVersion !== $currentVersion || !$validatorOk) {
                    $del = $this->pdo->prepare('DELETE FROM remember_tokens WHERE selector = ?');
                    $del->execute([$selector]);
                    $action = 'invalid';
                    // Log theft/forgery attempt when selector exists but validator mismatches (Astra L2)
                    if (!$validatorOk) {
                        $shouldLogInvalid = true;
                    }
                } elseif ($rotatedAt !== null && $rotatedAt < $graceCutoff) {
                    // Replay past 15s concurrency grace window -> delete & audit log!
                    $del = $this->pdo->prepare('DELETE FROM remember_tokens WHERE selector = ?');
                    $del->execute([$selector]);
                    $action = 'invalid';
                    $shouldLogInvalid = true;
                } else {
                    $ownerStmt = $this->pdo->prepare('SELECT username FROM owners WHERE id = ?');
                    $ownerStmt->execute([$ownerId]);
                    $fetchedUser = $ownerStmt->fetchColumn();

                    if (!is_string($fetchedUser) || $fetchedUser === '') {
                        $del = $this->pdo->prepare('DELETE FROM remember_tokens WHERE selector = ?');
                        $del->execute([$selector]);
                        $action = 'invalid';
                    } elseif ($rotatedAt === null) {
                        // First valid request: mark rotated_at for 15s grace window & rotate token after commit
                        $upd = $this->pdo->prepare('UPDATE remember_tokens SET rotated_at = ? WHERE selector = ?');
                        $upd->execute([$now, $selector]);
                        $username = $fetchedUser;
                        $action = 'rotate';
                    } else {
                        // Concurrent parallel request within 15s grace window: accept WITHOUT re-rotating or clearing
                        $username = $fetchedUser;
                        $action = 'grace';
                    }
                }
            }

            // Clean up any other stale rotated tokens and expired rows
            $prune = $this->pdo->prepare(
                'DELETE FROM remember_tokens
                 WHERE expires_at <= ?
                    OR (rotated_at IS NOT NULL AND rotated_at < ?)'
            );
            $prune->execute([$now, $graceCutoff]);

            Dialect::commitWriteTransaction($this->pdo);
            $inTx = false;
        } catch (\Throwable $e) {
            if ($inTx) {
                Dialect::rollbackWriteTransaction($this->pdo);
            }
            throw $e;
        }

        if ($action === 'rotate') {
            $this->establishOwnerSession($ownerId, $username, $isHttps, $tokenVersion, true, true);
            return $ownerId;
        }

        if ($action === 'grace') {
            $this->establishOwnerSession($ownerId, $username, $isHttps, $tokenVersion, true, false);
            return $ownerId;
        }

        if ($shouldLogInvalid) {
            $this->securityLog->record('remember_token_invalid', $effectiveIp, $effectiveUa);
        }

        $this->clearRememberCookie($isHttps);
        return null;
    }

    private function issueRememberToken(int $ownerId, int $sessionVersion, bool $isHttps): void
    {
        $now = time();
        $expiresAt = $now + self::REMEMBER_ME_TTL_SECONDS;
        $graceCutoff = $now - self::REMEMBER_ROTATION_GRACE_SECONDS;
        $selector = bin2hex(random_bytes(16));  // 32 hex chars
        $validator = bin2hex(random_bytes(32)); // 64 hex chars
        $validatorHash = hash('sha256', $validator);
        $createdAt = gmdate('Y-m-d\TH:i:s\Z', $now);

        $pruneExpired = $this->pdo->prepare(
            'DELETE FROM remember_tokens
             WHERE expires_at <= ?
                OR (rotated_at IS NOT NULL AND rotated_at < ?)'
        );
        $pruneExpired->execute([$now, $graceCutoff]);

        $insert = $this->pdo->prepare(
            'INSERT INTO remember_tokens (selector, validator_hash, owner_id, session_version, expires_at, created_at, rotated_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL)'
        );
        $insert->execute([$selector, $validatorHash, $ownerId, $sessionVersion, $expiresAt, $createdAt]);

        // Keep at most MAX_REMEMBER_TOKENS (10) active unrotated device tokens (portable across SQLite & MySQL/MariaDB)
        $excessStmt = $this->pdo->prepare(
            'SELECT selector FROM remember_tokens
             WHERE rotated_at IS NULL
             ORDER BY expires_at DESC, created_at DESC, selector DESC
             LIMIT 1000 OFFSET ?'
        );
        $excessStmt->bindValue(1, self::MAX_REMEMBER_TOKENS, PDO::PARAM_INT);
        $excessStmt->execute();
        $selectorsToPrune = [];
        foreach ($excessStmt->fetchAll() as $row) {
            if (is_array($row) && isset($row['selector'])) {
                $selectorsToPrune[] = (string) $row['selector'];
            }
        }
        if ($selectorsToPrune !== []) {
            $placeholders = implode(', ', array_fill(0, count($selectorsToPrune), '?'));
            $pruneExcess = $this->pdo->prepare("DELETE FROM remember_tokens WHERE selector IN ({$placeholders})");
            $pruneExcess->execute($selectorsToPrune);
        }

        $cookieValue = $selector . ':' . $validator;
        $this->lastIssuedRememberCookie = $cookieValue;

        if (PHP_SAPI !== 'cli' && !headers_sent()) {
            setcookie($this->rememberCookieName($isHttps), $cookieValue, [
                'expires' => $expiresAt,
                'path' => '/',
                'domain' => '',
                'secure' => $isHttps,
                'httponly' => true,
                'samesite' => 'Lax',
            ]);
        }
    }

    private function revokeCurrentRememberCookie(bool $isHttps): void
    {
        $cookieName = $this->rememberCookieName($isHttps);
        $rawCookie = isset($_COOKIE[$cookieName]) && is_string($_COOKIE[$cookieName])
            ? trim($_COOKIE[$cookieName])
            : '';

        if (preg_match(self::REMEMBER_COOKIE_REGEX, $rawCookie, $matches) === 1) {
            $del = $this->pdo->prepare('DELETE FROM remember_tokens WHERE selector = ?');
            $del->execute([$matches[1]]);
        }

        $this->clearRememberCookie($isHttps);
    }

    private function clearRememberCookie(bool $isHttps): void
    {
        $cookieName = $this->rememberCookieName($isHttps);
        $this->lastIssuedRememberCookie = null;
        unset($_COOKIE[$cookieName]);

        if (PHP_SAPI !== 'cli' && !headers_sent()) {
            setcookie($cookieName, '', [
                'expires' => time() - 42000,
                'path' => '/',
                'domain' => '',
                'secure' => $isHttps,
                'httponly' => true,
                'samesite' => 'Lax',
            ]);
        }
    }

    private function destroyPhpSessionOnly(bool $isHttps): void
    {
        if ($this->hasExistingPhpSession($isHttps)) {
            $this->ensureSessionStarted($isHttps);
        }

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

    private function hasExistingPhpSession(bool $isHttps): bool
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            return true;
        }
        if (PHP_SAPI !== 'cli') {
            return $this->hasSessionCookie($isHttps);
        }
        $sid = session_id();
        return $sid !== '' && is_file($this->config->sessionsDir . '/sess_' . $sid);
    }

    private function establishOwnerSession(
        int $ownerId,
        string $username,
        bool $isHttps,
        ?int $sessionVersion = null,
        bool $rememberMe = false,
        bool $issueNewRememberToken = true,
    ): void {
        $this->ensureSessionStarted($isHttps, $rememberMe);
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_regenerate_id(true);
        }

        $effectiveVersion = $sessionVersion ?? $this->getSessionVersion();
        $now = time();
        $_SESSION = [
            'owner_id' => $ownerId,
            'owner_username' => $username,
            'login_at' => $now,
            'last_activity' => $now,
            'session_version' => $effectiveVersion,
            'remember_me' => $rememberMe,
            'csrf_token' => bin2hex(random_bytes(32)),
        ];

        if ($rememberMe) {
            // Keep the PHP session cookie warm for 30 days alongside the sliding remember token
            if (PHP_SAPI !== 'cli' && !headers_sent() && session_status() === PHP_SESSION_ACTIVE) {
                setcookie($this->sessionName($isHttps), session_id(), [
                    'expires' => $now + self::REMEMBER_ME_TTL_SECONDS,
                    'path' => '/',
                    'domain' => '',
                    'secure' => $isHttps,
                    'httponly' => true,
                    'samesite' => 'Lax',
                ]);
            }
            if ($issueNewRememberToken) {
                $this->issueRememberToken($ownerId, $effectiveVersion, $isHttps);
            }
        } else {
            // Clear any stale remember cookie when logging in without rememberMe
            if ($this->hasRememberCookie($isHttps)) {
                $this->revokeCurrentRememberCookie($isHttps);
            } else {
                $this->lastIssuedRememberCookie = null;
            }
        }
    }

    private function ensureSessionStarted(bool $isHttps, bool $rememberMe = false): void
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            return;
        }

        Database::ensurePrivateDir($this->config->sessionsDir);

        $gcMax = $rememberMe ? self::REMEMBER_ME_TTL_SECONDS : self::IDLE_TIMEOUT_SECONDS;
        @ini_set('session.use_strict_mode', '1');
        @ini_set('session.use_trans_sid', '0');
        @ini_set('session.gc_maxlifetime', (string) $gcMax);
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
                'lifetime' => $rememberMe ? self::REMEMBER_ME_TTL_SECONDS : 0,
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
