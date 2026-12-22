import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CryptoService } from '../services/crypto.js';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'black-music-crypto-test-'));
}

describe('CryptoService (AES-256-GCM)', () => {
  it('encrypts and decrypts roundtrip with v1 envelope and unique IVs', () => {
    const dir = makeTempDir();
    try {
      const cryptoService = new CryptoService({ dataDir: dir });
      const secret = 'TEST-SECRET-oauth-value-12345';

      const ct1 = cryptoService.encrypt(secret, 'setting:client_secret');
      const ct2 = cryptoService.encrypt(secret, 'setting:client_secret');

      assert.ok(ct1.startsWith('v1:'), 'ciphertext should use v1 envelope');
      assert.ok(ct2.startsWith('v1:'), 'second ciphertext should use v1 envelope');
      assert.notEqual(ct1, ct2, 'identical plaintext must produce distinct ciphertexts');

      const iv1 = ct1.split(':')[1];
      const iv2 = ct2.split(':')[1];
      assert.notEqual(iv1, iv2, 'IVs must be unique on every encrypt call');
      assert.equal(Buffer.from(iv1, 'base64').length, 12, 'IV must be 12 bytes');

      assert.equal(cryptoService.decrypt(ct1, 'setting:client_secret'), secret);
      assert.equal(cryptoService.decrypt(ct2, 'setting:client_secret'), secret);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects tampered ciphertext and tampered auth tag', () => {
    const dir = makeTempDir();
    try {
      const cryptoService = new CryptoService({ dataDir: dir });
      const ct = cryptoService.encrypt('my-refresh-token', 'setting:refresh_token');
      const [ver, iv, tag, payload] = ct.split(':');

      // Flip a bit in ciphertext payload
      const payloadBuf = Buffer.from(payload, 'base64');
      payloadBuf[0] ^= 0xff;
      const tamperedPayload = [ver, iv, tag, payloadBuf.toString('base64')].join(':');
      assert.throws(() => {
        cryptoService.decrypt(tamperedPayload, 'setting:refresh_token');
      });

      // Flip a bit in auth tag
      const tagBuf = Buffer.from(tag, 'base64');
      tagBuf[0] ^= 0x01;
      const tamperedTag = [ver, iv, tagBuf.toString('base64'), payload].join(':');
      assert.throws(() => {
        cryptoService.decrypt(tamperedTag, 'setting:refresh_token');
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects AAD purpose mismatch', () => {
    const dir = makeTempDir();
    try {
      const cryptoService = new CryptoService({ dataDir: dir });
      const ct = cryptoService.encrypt('token-value', 'setting:access_token');

      assert.throws(() => {
        cryptoService.decrypt(ct, 'setting:refresh_token');
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces 0o700 permissions on dataDir and 0o600 on .master.key', () => {
    const dir = makeTempDir();
    try {
      const cryptoService = new CryptoService({ dataDir: dir });
      assert.ok(cryptoService.keyFilePath, 'keyFilePath should be created when env key is absent');

      const dirMode = fs.statSync(dir).mode & 0o777;
      const keyMode = fs.statSync(cryptoService.keyFilePath).mode & 0o777;

      assert.equal(dirMode, 0o700, 'data directory must be mode 0o700');
      assert.equal(keyMode, 0o600, '.master.key must be mode 0o600');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('validates APP_ENCRYPTION_KEY length and hex format', () => {
    const dir = makeTempDir();
    try {
      assert.throws(() => {
        new CryptoService({ dataDir: dir, envEncryptionKey: 'not-a-valid-hex-key' });
      });

      const validHex = 'a'.repeat(64);
      const svc = new CryptoService({ dataDir: dir, envEncryptionKey: validHex });
      assert.equal(svc.keyFilePath, null);
      const encrypted = svc.encrypt('hello', 'setting:client_secret');
      assert.equal(svc.decrypt(encrypted, 'setting:client_secret'), 'hello');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
