<?php
declare(strict_types=1);

namespace BlackMusic\Services;

use PDO;

final class SettingsService
{
    private const ENCRYPTED_KEYS = [
        'google_client_secret' => true,
        'google_access_token' => true,
        'google_refresh_token' => true,
        'client_secret' => true,
        'access_token' => true,
        'refresh_token' => true,
    ];

    public function __construct(
        private readonly PDO $pdo,
        private readonly CryptoService $crypto,
    ) {}

    public function isEncryptedKey(string $key): bool
    {
        return isset(self::ENCRYPTED_KEYS[$key]);
    }

    public function get(string $key): ?string
    {
        $stmt = $this->pdo->prepare('SELECT value, is_encrypted FROM settings WHERE key = ?');
        $stmt->execute([$key]);
        $row = $stmt->fetch();

        if (!is_array($row)) {
            return null;
        }

        $value = (string) $row['value'];
        $isEncrypted = ((int) $row['is_encrypted']) === 1;

        if ($isEncrypted) {
            return $this->crypto->decrypt($value, 'setting:' . $key);
        }

        return $value;
    }

    public function has(string $key): bool
    {
        $stmt = $this->pdo->prepare('SELECT 1 FROM settings WHERE key = ?');
        $stmt->execute([$key]);
        return $stmt->fetchColumn() !== false;
    }

    public function set(string $key, string $value): void
    {
        $shouldEncrypt = $this->isEncryptedKey($key);
        $storedValue = $shouldEncrypt
            ? $this->crypto->encrypt($value, 'setting:' . $key)
            : $value;
        $now = gmdate('Y-m-d\TH:i:s\Z');

        $stmt = $this->pdo->prepare(
            'INSERT INTO settings (key, value, is_encrypted, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET
               value = excluded.value,
               is_encrypted = excluded.is_encrypted,
               updated_at = excluded.updated_at'
        );
        $stmt->execute([$key, $storedValue, $shouldEncrypt ? 1 : 0, $now]);
    }

    public function delete(string $key): void
    {
        $stmt = $this->pdo->prepare('DELETE FROM settings WHERE key = ?');
        $stmt->execute([$key]);
    }

    /**
     * @param list<string> $keys
     */
    public function deleteMany(array $keys): void
    {
        if ($keys === []) {
            return;
        }

        $stmt = $this->pdo->prepare('DELETE FROM settings WHERE key = ?');
        foreach ($keys as $key) {
            $stmt->execute([$key]);
        }
    }
}
