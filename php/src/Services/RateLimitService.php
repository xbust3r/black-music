<?php
declare(strict_types=1);

namespace BlackMusic\Services;

use PDO;

final class RateLimitService
{
    public const MAX_ATTEMPTS = 5;
    public const WINDOW_SECONDS = 900; // 15 minutes
    private const CLEANUP_AGE_SECONDS = 86400; // 24 hours

    public function __construct(
        private readonly PDO $pdo,
    ) {}

    /**
     * Returns retryAfterSeconds (> 0) if any bucket is currently locked, otherwise 0.
     *
     * @param list<string> $bucketKeys
     */
    public function checkLocked(array $bucketKeys, ?int $now = null): int
    {
        $now = $now ?? time();
        $maxRetry = 0;

        $stmt = $this->pdo->prepare(
            'SELECT attempts, first_attempt_at, locked_until FROM auth_rate_limits WHERE bucket_key = ?'
        );

        foreach ($bucketKeys as $key) {
            $stmt->execute([$key]);
            $row = $stmt->fetch();
            if (!is_array($row)) {
                continue;
            }

            $lockedUntil = (int) $row['locked_until'];
            if ($lockedUntil > $now) {
                $maxRetry = max($maxRetry, $lockedUntil - $now);
            }
        }

        return $maxRetry;
    }

    /**
     * Records a failed login attempt for every bucket key and returns retryAfterSeconds if now locked.
     *
     * @param list<string> $bucketKeys
     */
    public function recordFailure(array $bucketKeys, ?int $now = null): int
    {
        $now = $now ?? time();
        $maxRetry = 0;

        $this->pdo->exec('BEGIN IMMEDIATE');
        $inTx = true;
        try {
            $selectStmt = $this->pdo->prepare(
                'SELECT attempts, first_attempt_at, locked_until FROM auth_rate_limits WHERE bucket_key = ?'
            );
            $upsertStmt = $this->pdo->prepare(
                'INSERT INTO auth_rate_limits (bucket_key, attempts, first_attempt_at, locked_until, updated_at)
                 VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(bucket_key) DO UPDATE SET
                   attempts = excluded.attempts,
                   first_attempt_at = excluded.first_attempt_at,
                   locked_until = excluded.locked_until,
                   updated_at = excluded.updated_at'
            );

            foreach ($bucketKeys as $key) {
                $selectStmt->execute([$key]);
                $row = $selectStmt->fetch();

                if (!is_array($row)) {
                    $attempts = 1;
                    $firstAttemptAt = $now;
                    $lockedUntil = 0;
                } else {
                    $existingFirst = (int) $row['first_attempt_at'];
                    $existingLocked = (int) $row['locked_until'];

                    // Reset window if previous window and lockout have fully expired
                    if ($existingLocked > $now) {
                        $attempts = ((int) $row['attempts']) + 1;
                        $firstAttemptAt = $existingFirst;
                        $lockedUntil = $existingLocked;
                    } elseif (($now - $existingFirst) >= self::WINDOW_SECONDS) {
                        $attempts = 1;
                        $firstAttemptAt = $now;
                        $lockedUntil = 0;
                    } else {
                        $attempts = ((int) $row['attempts']) + 1;
                        $firstAttemptAt = $existingFirst;
                        $lockedUntil = $attempts >= self::MAX_ATTEMPTS ? ($now + self::WINDOW_SECONDS) : 0;
                    }
                }

                $upsertStmt->execute([$key, $attempts, $firstAttemptAt, $lockedUntil, $now]);

                if ($lockedUntil > $now) {
                    $maxRetry = max($maxRetry, $lockedUntil - $now);
                }
            }

            // Best-effort cleanup of old expired rate limit records
            $pruneStmt = $this->pdo->prepare(
                'DELETE FROM auth_rate_limits WHERE updated_at < ? AND locked_until < ?'
            );
            $pruneStmt->execute([$now - self::CLEANUP_AGE_SECONDS, $now]);

            $this->pdo->exec('COMMIT');
            $inTx = false;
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

        return $maxRetry;
    }

    /**
     * Clears rate-limit counters upon successful authentication.
     *
     * @param list<string> $bucketKeys
     */
    public function clear(array $bucketKeys): void
    {
        $stmt = $this->pdo->prepare('DELETE FROM auth_rate_limits WHERE bucket_key = ?');
        foreach ($bucketKeys as $key) {
            $stmt->execute([$key]);
        }
    }
}
