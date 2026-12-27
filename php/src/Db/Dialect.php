<?php
declare(strict_types=1);

namespace BlackMusic\Db;

use PDO;

/**
 * Lightweight SQL dialect helper for dual SQLite / MySQL (MariaDB) support over PDO.
 * Keeps zero external dependencies and full PHP 8.2–8.5 compatibility.
 */
final class Dialect
{
    public static function driver(PDO $pdo): string
    {
        $name = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);
        return is_string($name) ? strtolower($name) : 'sqlite';
    }

    public static function isMysql(PDO $pdo): bool
    {
        return self::driver($pdo) === 'mysql';
    }

    public static function isSqlite(PDO $pdo): bool
    {
        return self::driver($pdo) === 'sqlite';
    }

    /**
     * Begins an atomic write transaction.
     * - SQLite: BEGIN IMMEDIATE acquires the write lock upfront to prevent SQLITE_BUSY upgrades.
     * - MySQL/MariaDB: standard InnoDB transaction (paired with SELECT ... FOR UPDATE).
     */
    public static function beginWriteTransaction(PDO $pdo): void
    {
        if (self::isSqlite($pdo)) {
            $pdo->exec('BEGIN IMMEDIATE');
            return;
        }
        $pdo->beginTransaction();
    }

    public static function commitWriteTransaction(PDO $pdo): void
    {
        if (self::isSqlite($pdo)) {
            $pdo->exec('COMMIT');
            return;
        }
        if ($pdo->inTransaction()) {
            $pdo->commit();
        }
    }

    public static function rollbackWriteTransaction(PDO $pdo): void
    {
        try {
            if (self::isSqlite($pdo)) {
                $pdo->exec('ROLLBACK');
                return;
            }
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
        } catch (\Throwable) {
            // Ignore rollback errors if the transaction is already closed
        }
    }

    /**
     * Row-level write lock clause for InnoDB inside write transactions.
     */
    public static function forUpdate(PDO $pdo): string
    {
        return self::isMysql($pdo) ? ' FOR UPDATE' : '';
    }

    /**
     * Case-insensitive collation suffix.
     * MySQL/MariaDB columns already use utf8mb4_unicode_ci (case- & accent-insensitive).
     */
    public static function collateNocase(PDO $pdo): string
    {
        return self::isSqlite($pdo) ? ' COLLATE NOCASE' : '';
    }

    /**
     * Portable INSERT IGNORE prefix.
     */
    public static function insertIgnore(PDO $pdo): string
    {
        return self::isMysql($pdo) ? 'INSERT IGNORE INTO' : 'INSERT OR IGNORE INTO';
    }

    /**
     * Builds a portable upsert clause compatible with SQLite 3.24+, MySQL 5.7/8.0/8.4, and MariaDB 10/11.
     *
     * @param list<string> $updateAssignments Column names (e.g. ['value', 'updated_at']) or raw "col = expr" overrides
     * @param array<string, string> $literalOverrides Map of column => literal SQL expression (e.g. ['is_encrypted' => '0'])
     */
    public static function upsertClause(
        PDO $pdo,
        string $conflictColumn,
        array $updateColumns,
        array $literalOverrides = [],
    ): string {
        $isMysql = self::isMysql($pdo);
        $parts = [];

        foreach ($updateColumns as $col) {
            $quotedCol = self::quoteIdent($col);
            if ($isMysql) {
                $parts[] = "{$quotedCol} = VALUES({$quotedCol})";
            } else {
                $parts[] = "{$quotedCol} = excluded.{$quotedCol}";
            }
        }

        foreach ($literalOverrides as $col => $expr) {
            $quotedCol = self::quoteIdent($col);
            $parts[] = "{$quotedCol} = {$expr}";
        }

        if ($isMysql) {
            return 'ON DUPLICATE KEY UPDATE ' . implode(', ', $parts);
        }

        $quotedConflict = self::quoteIdent($conflictColumn);
        return "ON CONFLICT({$quotedConflict}) DO UPDATE SET " . implode(', ', $parts);
    }

    /**
     * Quotes an identifier with backticks (valid in both SQLite and MySQL/MariaDB).
     */
    public static function quoteIdent(string $ident): string
    {
        return '`' . str_replace('`', '``', $ident) . '`';
    }
}
