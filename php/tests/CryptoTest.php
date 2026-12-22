<?php
declare(strict_types=1);

namespace BlackMusic\Tests;

use RuntimeException;

final class CryptoTest extends TestCase
{
    public function run(): void
    {
        $this->testEncryptDecryptRoundTripAndUniqueIv();
        $this->testTamperAndWrongAadDetection();
        $this->testMasterKeyPermissionsAndSettingsEncryption();
    }

    private function testEncryptDecryptRoundTripAndUniqueIv(): void
    {
        $app = $this->createTestApp();
        $crypto = $app->crypto;

        $secret = 'TEST-SECRET-super-value-12345';
        $aad = 'setting:google_client_secret';

        $enc1 = $crypto->encrypt($secret, $aad);
        $enc2 = $crypto->encrypt($secret, $aad);

        $this->assertTrue(str_starts_with($enc1, 'v1:'), 'Envelope starts with v1:');
        $this->assertSame(4, count(explode(':', $enc1)), 'Envelope has 4 colon-separated parts');
        $this->assertNotSame($enc1, $enc2, 'Fresh 12-byte IV ensures unique ciphertexts');
        $this->assertNotContains($secret, $enc1, 'Ciphertext must not leak plaintext');

        $this->assertSame($secret, $crypto->decrypt($enc1, $aad));
        $this->assertSame($secret, $crypto->decrypt($enc2, $aad));
    }

    private function testTamperAndWrongAadDetection(): void
    {
        $app = $this->createTestApp();
        $crypto = $app->crypto;

        $enc = $crypto->encrypt('refresh-token-xyz', 'setting:google_refresh_token');

        // Wrong AAD must fail GCM auth tag verification
        $this->assertThrows(RuntimeException::class, static function () use ($crypto, $enc): void {
            $crypto->decrypt($enc, 'setting:google_access_token');
        }, 'Wrong AAD rejected');

        // Tampered ciphertext byte must fail
        $parts = explode(':', $enc);
        $ctBytes = base64_decode($parts[3], true);
        $this->assertTrue(is_string($ctBytes) && strlen($ctBytes) > 0);
        $ctBytes[0] = chr(ord($ctBytes[0]) ^ 0xFF);
        $tampered = sprintf('%s:%s:%s:%s', $parts[0], $parts[1], $parts[2], base64_encode($ctBytes));

        $this->assertThrows(RuntimeException::class, static function () use ($crypto, $tampered): void {
            $crypto->decrypt($tampered, 'setting:google_refresh_token');
        }, 'Tampered ciphertext rejected');
    }

    private function testMasterKeyPermissionsAndSettingsEncryption(): void
    {
        $app = $this->createTestApp();
        $keyPath = $app->config->masterKeyPath;

        $this->assertTrue(is_file($keyPath), '.master.key was auto-generated');
        $perms = fileperms($keyPath) & 0777;
        $this->assertSame(0600, $perms, '.master.key has 0600 permissions');

        $app->settings->set('google_client_id', 'client-id-public-123');
        $app->settings->set('google_client_secret', 'top-secret-client-secret');
        $app->settings->set('google_access_token', 'ya29.access-token-secret');
        $app->settings->set('google_refresh_token', '1//refresh-token-secret');

        // Verify decrypted reads match
        $this->assertSame('client-id-public-123', $app->settings->get('google_client_id'));
        $this->assertSame('top-secret-client-secret', $app->settings->get('google_client_secret'));
        $this->assertSame('ya29.access-token-secret', $app->settings->get('google_access_token'));
        $this->assertSame('1//refresh-token-secret', $app->settings->get('google_refresh_token'));

        // Verify raw SQLite storage has encrypted envelopes and zero plaintext secrets
        $rows = $app->pdo()->query('SELECT key, value, is_encrypted FROM settings')->fetchAll();
        $byKey = [];
        foreach ($rows as $row) {
            $byKey[(string) $row['key']] = $row;
        }

        $this->assertSame(0, (int) $byKey['google_client_id']['is_encrypted']);
        foreach (['google_client_secret', 'google_access_token', 'google_refresh_token'] as $secretKey) {
            $this->assertSame(1, (int) $byKey[$secretKey]['is_encrypted'], $secretKey . ' marked encrypted');
            $rawVal = (string) $byKey[$secretKey]['value'];
            $this->assertTrue(str_starts_with($rawVal, 'v1:'), $secretKey . ' uses v1 envelope');
            $this->assertNotContains('secret', $rawVal, $secretKey . ' raw value must not contain plaintext');
        }
    }
}
