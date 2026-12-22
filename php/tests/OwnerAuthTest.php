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
}
