<?php
declare(strict_types=1);

namespace BlackMusic\Services;

use PDO;

final class SecurityLogService
{
    private const MAX_RETAINED_EVENTS = 100;
    private const MAX_USER_AGENT_LENGTH = 160;
    private const MAX_IP_LENGTH = 64;
    private const MAX_EVENT_TYPE_LENGTH = 64;

    public function __construct(
        private readonly PDO $pdo,
    ) {}

    public function record(string $eventType, string $ip, string $userAgent = ''): void
    {
        $cleanType = substr(trim($eventType), 0, self::MAX_EVENT_TYPE_LENGTH);
        if ($cleanType === '') {
            $cleanType = 'unknown';
        }

        $cleanIp = substr(trim($ip), 0, self::MAX_IP_LENGTH);
        if ($cleanIp === '') {
            $cleanIp = 'unknown';
        }

        $cleanUa = self::sanitizeUserAgent($userAgent);
        $now = gmdate('Y-m-d\TH:i:s\Z');

        $stmt = $this->pdo->prepare(
            'INSERT INTO security_events (event_type, ip, user_agent, created_at)
             VALUES (?, ?, ?, ?)'
        );
        $stmt->execute([$cleanType, $cleanIp, $cleanUa, $now]);

        // Auto-prune keeping only the latest 100 security events (portable across SQLite & MySQL/MariaDB)
        $cutoffStmt = $this->pdo->prepare(
            'SELECT id FROM security_events ORDER BY id DESC LIMIT 1 OFFSET ?'
        );
        $cutoffStmt->bindValue(1, self::MAX_RETAINED_EVENTS, PDO::PARAM_INT);
        $cutoffStmt->execute();
        $cutoffId = $cutoffStmt->fetchColumn();
        if ($cutoffId !== false) {
            $pruneStmt = $this->pdo->prepare('DELETE FROM security_events WHERE id <= ?');
            $pruneStmt->execute([(int) $cutoffId]);
        }
    }

    /**
     * @return list<array{id: int, eventType: string, ip: string, userAgent: string, createdAt: string}>
     */
    public function listRecent(int $limit = 50): array
    {
        $clamped = min(max(1, $limit), self::MAX_RETAINED_EVENTS);
        $stmt = $this->pdo->prepare(
            'SELECT id, event_type, ip, user_agent, created_at
             FROM security_events
             ORDER BY id DESC
             LIMIT ?'
        );
        $stmt->execute([$clamped]);
        $rows = $stmt->fetchAll();

        $events = [];
        foreach ($rows as $row) {
            if (is_array($row)) {
                $events[] = [
                    'id' => (int) $row['id'],
                    'eventType' => (string) $row['event_type'],
                    'ip' => (string) $row['ip'],
                    'userAgent' => (string) $row['user_agent'],
                    'createdAt' => (string) $row['created_at'],
                ];
            }
        }

        return $events;
    }

    public static function sanitizeUserAgent(string $userAgent): string
    {
        $stripped = preg_replace('/[\x00-\x1F\x7F]+/', ' ', $userAgent) ?? '';
        $collapsed = preg_replace('/\s+/', ' ', trim($stripped)) ?? '';
        return mb_substr($collapsed, 0, self::MAX_USER_AGENT_LENGTH, 'UTF-8');
    }
}
