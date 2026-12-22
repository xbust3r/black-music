<?php
declare(strict_types=1);

namespace BlackMusic\Services;

use BlackMusic\Config;
use BlackMusic\Db\Database;
use RuntimeException;

final class CryptoService
{
    private const CIPHER = 'aes-256-gcm';
    private const ENVELOPE_VERSION = 'v1';
    private const IV_LENGTH = 12;
    private const TAG_LENGTH = 16;

    private string $keyBytes;

    public function __construct(Config $config)
    {
        $this->keyBytes = $this->resolveMasterKey($config);
    }

    public function encrypt(string $plaintext, string $aad = ''): string
    {
        $iv = random_bytes(self::IV_LENGTH);
        $tag = '';

        $ciphertext = openssl_encrypt(
            $plaintext,
            self::CIPHER,
            $this->keyBytes,
            OPENSSL_RAW_DATA,
            $iv,
            $tag,
            $aad,
            self::TAG_LENGTH
        );

        if ($ciphertext === false || strlen($tag) !== self::TAG_LENGTH) {
            throw new RuntimeException('AES-256-GCM encryption failed');
        }

        return sprintf(
            '%s:%s:%s:%s',
            self::ENVELOPE_VERSION,
            base64_encode($iv),
            base64_encode($tag),
            base64_encode($ciphertext)
        );
    }

    public function decrypt(string $envelope, string $aad = ''): string
    {
        $parts = explode(':', $envelope);
        if (count($parts) !== 4 || $parts[0] !== self::ENVELOPE_VERSION) {
            throw new RuntimeException('Invalid ciphertext envelope format');
        }

        $iv = base64_decode($parts[1], true);
        $tag = base64_decode($parts[2], true);
        $ciphertext = base64_decode($parts[3], true);

        if (
            $iv === false ||
            $tag === false ||
            $ciphertext === false ||
            strlen($iv) !== self::IV_LENGTH ||
            strlen($tag) !== self::TAG_LENGTH
        ) {
            throw new RuntimeException('Malformed ciphertext envelope components');
        }

        $plaintext = openssl_decrypt(
            $ciphertext,
            self::CIPHER,
            $this->keyBytes,
            OPENSSL_RAW_DATA,
            $iv,
            $tag,
            $aad
        );

        if ($plaintext === false) {
            throw new RuntimeException('AES-256-GCM authentication or decryption failed');
        }

        return $plaintext;
    }

    private function resolveMasterKey(Config $config): string
    {
        if ($config->appEncryptionKey !== null) {
            $raw = hex2bin($config->appEncryptionKey);
            if ($raw === false || strlen($raw) !== 32) {
                throw new RuntimeException('Invalid APP_ENCRYPTION_KEY length');
            }
            return $raw;
        }

        Database::ensurePrivateDir($config->storageDir);
        $path = $config->masterKeyPath;

        if (is_file($path)) {
            return $this->readKeyFile($path);
        }

        // Atomically create .master.key with exclusive lock ('xb') to avoid races
        $hexKey = bin2hex(random_bytes(32));
        $fp = @fopen($path, 'xb');
        if ($fp !== false) {
            try {
                @chmod($path, 0600);
                fwrite($fp, $hexKey . "\n");
                fflush($fp);
            } finally {
                fclose($fp);
            }
            @chmod($path, 0600);
            $raw = hex2bin($hexKey);
            if ($raw === false) {
                throw new RuntimeException('Failed to decode generated master key');
            }
            return $raw;
        }

        // Another concurrent request created the file first — read it
        if (is_file($path)) {
            return $this->readKeyFile($path);
        }

        throw new RuntimeException('Unable to create or read master encryption key');
    }

    private function readKeyFile(string $path): string
    {
        @chmod($path, 0600);
        $contents = @file_get_contents($path);
        if ($contents === false) {
            throw new RuntimeException('Unable to read master encryption key file');
        }

        $hex = trim($contents);
        if (preg_match('/^[a-fA-F0-9]{64}$/', $hex) !== 1) {
            throw new RuntimeException('Corrupted master encryption key file');
        }

        $raw = hex2bin($hex);
        if ($raw === false || strlen($raw) !== 32) {
            throw new RuntimeException('Invalid master encryption key bytes');
        }

        return $raw;
    }
}
