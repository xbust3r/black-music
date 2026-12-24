<?php
declare(strict_types=1);

namespace BlackMusic\Tests;

use BlackMusic\Http\HttpException;
use BlackMusic\Services\OwnerAuthService;
use PDOException;

final class OwnerAuthTest extends TestCase
{
    public function run(): void
    {
        $this->testSingleOwnerSetupAndSchemaConstraint();
        $this->testLoginBruteForceRateLimitingAndRecovery();
        $this->testSessionIdleAndAbsoluteTimeouts();
        $this->testPasswordRotationAndGlobalSessionRevocation();
        $this->testSecurityLogSanitizationAndPruning();
        $this->testRememberMePersistentSessionsAndRotation();
    }

    private function testSingleOwnerSetupAndSchemaConstraint(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();
        $auth = $app->ownerAuth;

        $initial = $auth->getStatus(false);
        $this->assertTrue($initial['setupRequired']);
        $this->assertFalse($initial['authenticated']);
        $this->assertSame(null, $initial['username']);
        $this->assertSame(null, $initial['csrfToken']);

        // Reject weak password & bad username
        $e1 = $this->assertThrows(HttpException::class, static function () use ($auth): void {
            $auth->setupOwner('owner', 'short99', false);
        });
        $this->assertSame(400, $e1->statusCode);

        $e2 = $this->assertThrows(HttpException::class, static function () use ($auth): void {
            $auth->setupOwner('ab', 'StrongPassword!2026', false);
        });
        $this->assertSame(400, $e2->statusCode);

        // Reject '@' to match SECURITY_PHP.md & OwnerAuthGate.tsx regex /^[a-zA-Z0-9._-]{3,40}$/
        $eAt = $this->assertThrows(HttpException::class, static function () use ($auth): void {
            $auth->setupOwner('owner@black.music', 'StrongPassword!2026', false);
        });
        $this->assertSame(400, $eAt->statusCode);
        $this->assertSame('INVALID_USERNAME', $eAt->errorCode);

        // Verify unauthenticated cookie check is false when no session cookie is present
        $this->assertFalse($auth->hasSessionCookie(false));
        $this->assertFalse($auth->hasSessionCookie(true));

        // First-run setup succeeds
        $created = $auth->setupOwner('owner_admin', 'StrongPassword!2026', false);
        $this->assertFalse($created['setupRequired']);
        $this->assertTrue($created['authenticated']);
        $this->assertSame('owner_admin', $created['username']);
        $this->assertTrue(is_string($created['csrfToken']) && strlen($created['csrfToken']) === 64);

        // Second setup rejected with 409
        $e3 = $this->assertThrows(HttpException::class, static function () use ($auth): void {
            $auth->setupOwner('attacker', 'AnotherStrongPass!2026', false);
        });
        $this->assertSame(409, $e3->statusCode);
        $this->assertSame('OWNER_ALREADY_CONFIGURED', $e3->errorCode);

        // SQLite CHECK (id = 1) prevents inserting a second owner row directly
        $this->assertThrows(PDOException::class, static function () use ($app): void {
            $stmt = $app->pdo()->prepare(
                'INSERT INTO owners (id, username, password_hash, created_at, updated_at) VALUES (2, ?, ?, ?, ?)'
            );
            $stmt->execute(['second', 'hash', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z']);
        }, 'SQLite CHECK (id = 1) must reject id=2');
    }

    private function testLoginBruteForceRateLimitingAndRecovery(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();
        $auth = $app->ownerAuth;

        $auth->setupOwner('admin_user', 'CorrectHorseBatteryStaple!99', false);
        $auth->logout(false);

        $statusAfterLogout = $auth->getStatus(false);
        $this->assertFalse($statusAfterLogout['setupRequired']);
        $this->assertFalse($statusAfterLogout['authenticated']);
        $this->assertSame(null, $statusAfterLogout['username']);
        $this->assertSame(null, $statusAfterLogout['csrfToken']);

        // 4 failed attempts return 401 INVALID_CREDENTIALS
        for ($i = 1; $i <= 4; $i++) {
            $err = $this->assertThrows(HttpException::class, static function () use ($auth): void {
                $auth->login('admin_user', 'WrongPassword!12345', '203.0.113.10', false);
            });
            $this->assertSame(401, $err->statusCode, 'Attempt ' . $i . ' returns 401');
            $this->assertSame('INVALID_CREDENTIALS', $err->errorCode);
        }

        // 5th failed attempt triggers 429 TOO_MANY_REQUESTS with Retry-After
        $err5 = $this->assertThrows(HttpException::class, static function () use ($auth): void {
            $auth->login('admin_user', 'WrongPassword!12345', '203.0.113.10', false);
        });
        $this->assertSame(429, $err5->statusCode, '5th attempt triggers 429');
        $this->assertSame('TOO_MANY_REQUESTS', $err5->errorCode);
        $this->assertTrue(isset($err5->headers['Retry-After']) && (int) $err5->headers['Retry-After'] > 0);

        // Even valid credentials from locked IP or locked account are blocked while locked
        // and repeated 429 probes must NOT flood security_events with extra login_locked rows (Astra L1)
        $lockedCountBefore = (int) $app->pdo()->query("SELECT COUNT(*) FROM security_events WHERE event_type = 'login_locked'")->fetchColumn();
        $this->assertSame(1, $lockedCountBefore, 'Exactly 1 login_locked recorded on lockout trigger');

        $errLocked = $this->assertThrows(HttpException::class, static function () use ($auth): void {
            $auth->login('admin_user', 'CorrectHorseBatteryStaple!99', '203.0.113.10', false);
        });
        $this->assertSame(429, $errLocked->statusCode);

        $lockedCountAfter = (int) $app->pdo()->query("SELECT COUNT(*) FROM security_events WHERE event_type = 'login_locked'")->fetchColumn();
        $this->assertSame(1, $lockedCountAfter, 'Repeated 429 probe does not add duplicate login_locked event');

        // Clear rate limit buckets and verify login succeeds & rotates CSRF token
        $app->rateLimiter->clear(['ip:203.0.113.10', 'acct:admin_user']);
        $loggedIn = $auth->login('admin_user', 'CorrectHorseBatteryStaple!99', '203.0.113.10', false);
        $this->assertTrue($loggedIn['authenticated']);
        $this->assertSame('admin_user', $loggedIn['username']);
        $this->assertTrue($auth->verifyCsrfToken($loggedIn['csrfToken']));
        $this->assertFalse($auth->verifyCsrfToken('wrong-csrf-token'));
    }

    private function testSessionIdleAndAbsoluteTimeouts(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();
        $auth = $app->ownerAuth;

        $auth->setupOwner('timeout_owner', 'SuperSecurePassphrase!2026', false);
        $now = time();

        // Active right now
        $this->assertSame(1, $auth->getAuthenticatedOwnerId(false, $now + 60));

        // Expired after 24h idle
        $this->assertSame(
            null,
            $auth->getAuthenticatedOwnerId(false, $now + 60 + OwnerAuthService::IDLE_TIMEOUT_SECONDS + 1),
            'Session expires after 24h idle'
        );

        // Login again and verify 7d absolute timeout even if active recently
        $auth->login('timeout_owner', 'SuperSecurePassphrase!2026', '127.0.0.1', false);
        $_SESSION['last_activity'] = $now + OwnerAuthService::ABSOLUTE_TIMEOUT_SECONDS;
        $this->assertSame(
            null,
            $auth->getAuthenticatedOwnerId(false, $now + OwnerAuthService::ABSOLUTE_TIMEOUT_SECONDS + 5),
            'Session expires after 7d absolute lifetime'
        );
    }

    private function testPasswordRotationAndGlobalSessionRevocation(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();
        $auth = $app->ownerAuth;

        $setup = $auth->setupOwner('owner_p0', 'InitialStrongPass!2026', false, '198.51.100.1', 'Mozilla/5.0');
        $this->assertSame(1, $auth->getSessionVersion());
        $oldCsrf = (string) $setup['csrfToken'];

        // Wrong current password -> 401
        $eWrong = $this->assertThrows(HttpException::class, static function () use ($auth): void {
            $auth->changePassword('WrongCurrentPass!99', 'BrandNewPassphrase!2026', '198.51.100.1', false, 'UA');
        });
        $this->assertSame(401, $eWrong->statusCode);
        $this->assertSame('INVALID_CREDENTIALS', $eWrong->errorCode);

        // Weak new password -> 400 WEAK_PASSWORD
        $eWeak = $this->assertThrows(HttpException::class, static function () use ($auth): void {
            $auth->changePassword('InitialStrongPass!2026', 'short123', '198.51.100.1', false, 'UA');
        });
        $this->assertSame(400, $eWeak->statusCode);
        $this->assertSame('WEAK_PASSWORD', $eWeak->errorCode);

        // Identical new password -> 400 WEAK_PASSWORD
        $eSame = $this->assertThrows(HttpException::class, static function () use ($auth): void {
            $auth->changePassword('InitialStrongPass!2026', 'InitialStrongPass!2026', '198.51.100.1', false, 'UA');
        });
        $this->assertSame(400, $eSame->statusCode);
        $this->assertSame('WEAK_PASSWORD', $eSame->errorCode);

        // Valid rotation -> bumps session version, rotates CSRF, keeps caller authenticated
        $rotated = $auth->changePassword('InitialStrongPass!2026', 'RotatedSuperSecret!2026', '198.51.100.1', false, 'UA');
        $this->assertTrue($rotated['authenticated']);
        $this->assertSame(2, $auth->getSessionVersion());
        $this->assertNotSame($oldCsrf, $rotated['csrfToken'], 'CSRF token rotated on password change');
        $this->assertSame(2, $_SESSION['session_version']);

        // Simulate another device holding old session_version = 1 -> invalidated!
        $_SESSION['session_version'] = 1;
        $this->assertSame(null, $auth->getAuthenticatedOwnerId(false), 'Old session_version invalidated');

        // Old password no longer works; new password works
        $eOld = $this->assertThrows(HttpException::class, static function () use ($auth): void {
            $auth->login('owner_p0', 'InitialStrongPass!2026', '198.51.100.2', false, 'UA');
        });
        $this->assertSame(401, $eOld->statusCode);

        $relogin = $auth->login('owner_p0', 'RotatedSuperSecret!2026', '198.51.100.2', false, 'UA');
        $this->assertTrue($relogin['authenticated']);
        $csrfBeforeRevoke = (string) $relogin['csrfToken'];

        // Revoke all other sessions (keepCurrent = true)
        $revKeep = $auth->revokeAllSessions(true, '198.51.100.2', false, 'UA');
        $this->assertTrue($revKeep['authenticated']);
        $this->assertSame(3, $auth->getSessionVersion());
        $this->assertNotSame($csrfBeforeRevoke, $revKeep['csrfToken']);
        $this->assertSame(1, $auth->getAuthenticatedOwnerId(false), 'Current session remains valid');

        // Revoke all sessions including current (keepCurrent = false)
        $revAll = $auth->revokeAllSessions(false, '198.51.100.2', false, 'UA');
        $this->assertSame(['ok' => true], $revAll);
        $this->assertSame(4, $auth->getSessionVersion());
        $this->assertSame(null, $auth->getAuthenticatedOwnerId(false), 'Current session logged out');
    }

    private function testSecurityLogSanitizationAndPruning(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();
        $log = $app->securityLog;

        $dirtyUa = "Mozilla/5.0\r\n\t\x00Evil" . str_repeat('A', 200);
        $log->record('login_success', '203.0.113.5', $dirtyUa);
        $first = $log->listRecent(1);
        $this->assertSame(1, count($first));
        $this->assertSame('login_success', $first[0]['eventType']);
        $this->assertSame('203.0.113.5', $first[0]['ip']);
        $this->assertTrue(mb_strlen($first[0]['userAgent'], 'UTF-8') === 160, 'UA truncated to 160 chars');
        $this->assertNotContains("\r", $first[0]['userAgent']);
        $this->assertNotContains("\n", $first[0]['userAgent']);

        // Record 115 more events -> auto-pruned to max 100 rows
        for ($i = 1; $i <= 115; $i++) {
            $log->record('event_' . $i, '198.51.100.9', 'Agent/' . $i);
        }

        $totalInDb = (int) $app->pdo()->query('SELECT COUNT(*) FROM security_events')->fetchColumn();
        $this->assertSame(100, $totalInDb, 'security_events pruned to latest 100 rows');

        $latest = $log->listRecent(100);
        $this->assertSame(100, count($latest));
        $this->assertSame('event_115', $latest[0]['eventType'], 'Newest event returned first');
        $this->assertSame('event_16', $latest[99]['eventType'], 'Oldest retained event is #16');
    }

    private function testRememberMePersistentSessionsAndRotation(): void
    {
        $this->resetSession();
        unset($_COOKIE['bm_remember'], $_COOKIE['__Host-bm_remember']);
        $app = $this->createTestApp();
        $auth = $app->ownerAuth;

        // 1. Unauthenticated request with NO cookies creates 0 session files
        $beforeSetup = $auth->getStatus(false);
        $this->assertTrue($beforeSetup['setupRequired']);
        $this->assertFalse($beforeSetup['rememberMe']);
        $sessFiles = array_diff(scandir($app->config->sessionsDir) ?: [], ['.', '..']);
        $this->assertSame(0, count($sessFiles), 'Unauthenticated status with no cookies creates 0 session files');

        // Setup WITH rememberMe: true issues a valid remember token (Clia LOW-2)
        $setupRem = $auth->setupOwner('rem_owner', 'StrongPassphrase!2026', false, '198.51.100.10', 'PWA/1.0', true);
        $this->assertTrue($setupRem['authenticated']);
        $this->assertTrue($setupRem['rememberMe']);
        $setupCookie = $auth->getLastIssuedRememberCookie();
        $this->assertTrue(is_string($setupCookie) && preg_match('/^[a-f0-9]{32}:[a-f0-9]{64}$/', $setupCookie) === 1, 'setupOwner(rememberMe: true) issues valid remember token');
        $_COOKIE['bm_remember'] = $setupCookie;
        $auth->logout(false);

        // Unauthenticated check after logout still creates 0 session files
        $this->resetSession();
        $sessFilesCleared = array_diff(scandir($app->config->sessionsDir) ?: [], ['.', '..']);
        $this->assertSame(0, count($sessFilesCleared), 'Zero session files after logout');
        $this->assertSame(null, $auth->getAuthenticatedOwnerId(false));
        $sessFilesAfterUnauth = array_diff(scandir($app->config->sessionsDir) ?: [], ['.', '..']);
        $this->assertSame(0, count($sessFilesAfterUnauth), 'Zero session files created on unauthenticated check');

        // 2. Login with rememberMe: true stores SHA-256 hash (NEVER raw validator) & issues selector:validator
        $login = $auth->login('rem_owner', 'StrongPassphrase!2026', '198.51.100.10', false, 'PWA/1.0', true);
        $this->assertTrue($login['authenticated']);
        $this->assertTrue($login['rememberMe']);
        $csrf1 = (string) $login['csrfToken'];

        $cookie1 = $auth->getLastIssuedRememberCookie();
        $this->assertTrue(is_string($cookie1) && preg_match('/^([a-f0-9]{32}):([a-f0-9]{64})$/', $cookie1, $m1) === 1);
        $selector1 = $m1[1];
        $validator1 = $m1[2];

        $row1 = $app->pdo()->query("SELECT * FROM remember_tokens WHERE selector = '{$selector1}'")->fetch();
        $this->assertTrue(is_array($row1), 'remember_tokens row inserted');
        $this->assertSame(hash('sha256', $validator1), $row1['validator_hash'], 'SHA-256 hash stored');
        $this->assertNotSame($validator1, $row1['validator_hash'], 'Raw validator never stored');
        $this->assertSame(1, (int) $row1['session_version']);
        $this->assertSame(null, $row1['rotated_at'], 'Unrotated token has rotated_at = NULL');

        // 3. Simulate browser/PWA restart (PHP session wiped) -> remember cookie transparently re-auths & rotates!
        $this->resetSession();
        $_COOKIE['bm_remember'] = $cookie1;
        $statusRestored = $auth->getStatus(false, '198.51.100.10', 'PWA/1.0');
        $this->assertTrue($statusRestored['authenticated'], 'Auto re-authenticated via remember cookie');
        $this->assertTrue($statusRestored['rememberMe']);
        $this->assertSame('rem_owner', $statusRestored['username']);
        $this->assertNotSame($csrf1, $statusRestored['csrfToken'], 'Fresh CSRF token issued on remember re-auth');

        $cookie2 = $auth->getLastIssuedRememberCookie();
        $this->assertTrue(is_string($cookie2) && $cookie2 !== $cookie1, 'Selector/validator rotated on use');

        // 3b. Concurrent parallel request with cookie1 WITHIN 15s grace window succeeds WITHOUT rotating/clearing! (Clia HIGH-1)
        $this->resetSession();
        $_COOKIE['bm_remember'] = $cookie1;
        $graceAuth = $auth->getAuthenticatedOwnerId(false, null, '198.51.100.10', 'PWA/1.0');
        $this->assertSame(1, $graceAuth, 'Concurrent request within 15s grace window succeeds');
        $this->assertSame($cookie2, $auth->getLastIssuedRememberCookie(), 'Grace-window reuse does NOT rotate again or clear cookie');
        $this->assertSame($cookie1, $_COOKIE['bm_remember'] ?? null, 'Grace-window reuse does NOT clear cookie');

        // 3c. Replay of rotated cookie1 AFTER 15s grace window fails, deletes row, and logs remember_token_invalid!
        $app->pdo()->prepare('UPDATE remember_tokens SET rotated_at = ? WHERE selector = ?')
            ->execute([time() - 20, $selector1]);
        $this->resetSession();
        $_COOKIE['bm_remember'] = $cookie1;
        $this->assertSame(null, $auth->getAuthenticatedOwnerId(false, null, '198.51.100.99', 'Attacker/1.0'), 'Replay past 15s grace window rejected');
        $oldStillExists = (int) $app->pdo()->query("SELECT COUNT(*) FROM remember_tokens WHERE selector = '{$selector1}'")->fetchColumn();
        $this->assertSame(0, $oldStillExists, 'Post-grace replayed token deleted');
        $invalidLogs1 = (int) $app->pdo()->query("SELECT COUNT(*) FROM security_events WHERE event_type = 'remember_token_invalid'")->fetchColumn();
        $this->assertSame(1, $invalidLogs1, 'Post-grace replay logged remember_token_invalid');

        // 3d. Valid selector + WRONG validator immediately deletes row and logs remember_token_invalid (Astra L2)
        [$selector2] = explode(':', $cookie2, 2);
        $wrongValidator = bin2hex(random_bytes(32));
        $this->resetSession();
        $_COOKIE['bm_remember'] = $selector2 . ':' . $wrongValidator;
        $this->assertSame(null, $auth->getAuthenticatedOwnerId(false, null, '198.51.100.88', 'Forger/1.0'), 'Wrong validator rejected');
        $sel2Exists = (int) $app->pdo()->query("SELECT COUNT(*) FROM remember_tokens WHERE selector = '{$selector2}'")->fetchColumn();
        $this->assertSame(0, $sel2Exists, 'Compromised selector deleted on wrong validator');
        $invalidLogs2 = (int) $app->pdo()->query("SELECT COUNT(*) FROM security_events WHERE event_type = 'remember_token_invalid'")->fetchColumn();
        $this->assertSame(2, $invalidLogs2, 'Wrong validator logged remember_token_invalid');

        // 4. Fresh login with rememberMe: true, add second device token, test password rotation + revokeAllSessions
        $this->resetSession();
        $auth->login('rem_owner', 'StrongPassphrase!2026', '198.51.100.10', false, 'PWA/1.0', true);
        $cookie3 = (string) $auth->getLastIssuedRememberCookie();

        // Insert a second device's remember token directly
        $otherSelector = bin2hex(random_bytes(16));
        $otherValidator = bin2hex(random_bytes(32));
        $app->pdo()->prepare(
            'INSERT INTO remember_tokens (selector, validator_hash, owner_id, session_version, expires_at, created_at)
             VALUES (?, ?, 1, 1, ?, ?)'
        )->execute([$otherSelector, hash('sha256', $otherValidator), time() + 86400, gmdate('Y-m-d\TH:i:s\Z')]);

        // Password change wipes all old remember tokens & re-issues one with session_version=2 for current device
        $auth->changePassword('StrongPassphrase!2026', 'RotatedPassphrase!2026', '198.51.100.10', false, 'PWA/1.0');
        $otherExists = (int) $app->pdo()->query("SELECT COUNT(*) FROM remember_tokens WHERE selector = '{$otherSelector}'")->fetchColumn();
        $this->assertSame(0, $otherExists, 'Other device remember token wiped on password change');

        $cookieAfterPw = (string) $auth->getLastIssuedRememberCookie();
        $this->assertTrue($cookieAfterPw !== '' && $cookieAfterPw !== $cookie3);
        [$selPw] = explode(':', $cookieAfterPw, 2);
        $pwTokenVersion = (int) $app->pdo()->query("SELECT session_version FROM remember_tokens WHERE selector = '{$selPw}'")->fetchColumn();
        $this->assertSame(2, $pwTokenVersion, 'Re-issued remember token stamped with new session_version=2');

        // revokeAllSessions(keepCurrent: true) wipes old tokens and re-issues version=3 for current remembered device
        $revKeep = $auth->revokeAllSessions(true, '198.51.100.10', false, 'PWA/1.0');
        $this->assertTrue($revKeep['authenticated']);
        $this->assertTrue($revKeep['rememberMe']);
        $cookieAfterRevKeep = (string) $auth->getLastIssuedRememberCookie();
        [$selRev] = explode(':', $cookieAfterRevKeep, 2);
        $revTokenVersion = (int) $app->pdo()->query("SELECT session_version FROM remember_tokens WHERE selector = '{$selRev}'")->fetchColumn();
        $this->assertSame(3, $revTokenVersion);

        // revokeAllSessions(keepCurrent: false) wipes ALL remember tokens and logs out
        $auth->revokeAllSessions(false, '198.51.100.10', false, 'PWA/1.0');
        $countAfterRevAll = (int) $app->pdo()->query('SELECT COUNT(*) FROM remember_tokens')->fetchColumn();
        $this->assertSame(0, $countAfterRevAll, 'All remember tokens wiped on revokeAllSessions(false)');

        // 5. Expired remember token is rejected & deleted with 0 session files created
        $expSelector = bin2hex(random_bytes(16));
        $expValidator = bin2hex(random_bytes(32));
        $app->pdo()->prepare(
            'INSERT INTO remember_tokens (selector, validator_hash, owner_id, session_version, expires_at, created_at)
             VALUES (?, ?, 1, ?, ?, ?)'
        )->execute([$expSelector, hash('sha256', $expValidator), $auth->getSessionVersion(), time() - 60, gmdate('Y-m-d\TH:i:s\Z')]);

        $this->resetSession();
        $_COOKIE['bm_remember'] = $expSelector . ':' . $expValidator;
        $this->assertSame(null, $auth->getAuthenticatedOwnerId(false), 'Expired remember token rejected');
        $expStillExists = (int) $app->pdo()->query("SELECT COUNT(*) FROM remember_tokens WHERE selector = '{$expSelector}'")->fetchColumn();
        $this->assertSame(0, $expStillExists, 'Expired remember token deleted');

        // 6. Logout revokes active remember token
        $auth->login('rem_owner', 'RotatedPassphrase!2026', '198.51.100.10', false, 'PWA/1.0', true);
        $cookieLogout = (string) $auth->getLastIssuedRememberCookie();
        $_COOKIE['bm_remember'] = $cookieLogout;
        $auth->logout(false);
        $countAfterLogout = (int) $app->pdo()->query('SELECT COUNT(*) FROM remember_tokens')->fetchColumn();
        $this->assertSame(0, $countAfterLogout, 'Remember token deleted on logout');
        unset($_COOKIE['bm_remember'], $_COOKIE['__Host-bm_remember']);
    }
}
