import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureSecureDataDir } from '../db/database.js';

const ENVELOPE_VERSION = 'v1';
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const KEY_LENGTH_BYTES = 32;
const HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;

export interface CryptoServiceOptions {
  dataDir: string;
  envEncryptionKey?: string | null;
}

export class CryptoService {
  private readonly masterKey: Buffer;
  public readonly keyFilePath: string | null;

  constructor(options: CryptoServiceOptions) {
    ensureSecureDataDir(options.dataDir);

    if (options.envEncryptionKey !== undefined && options.envEncryptionKey !== null && options.envEncryptionKey !== '') {
      const trimmed = options.envEncryptionKey.trim();
      if (!HEX_64_REGEX.test(trimmed)) {
        throw new Error(
          'Invalid APP_ENCRYPTION_KEY: must be exactly 64 hexadecimal characters (32 bytes).'
        );
      }
      const keyBuf = Buffer.from(trimmed, 'hex');
      if (keyBuf.length !== KEY_LENGTH_BYTES) {
        throw new Error('Invalid APP_ENCRYPTION_KEY: decoded key must be 32 bytes.');
      }
      this.masterKey = keyBuf;
      this.keyFilePath = null;
      return;
    }

    const keyPath = path.join(options.dataDir, '.master.key');
    this.keyFilePath = keyPath;

    if (!fs.existsSync(keyPath)) {
      const generatedHex = crypto.randomBytes(KEY_LENGTH_BYTES).toString('hex');
      try {
        fs.writeFileSync(keyPath, generatedHex, { flag: 'wx', mode: 0o600, encoding: 'utf8' });
      } catch (err) {
        const nodeErr = err as NodeJS.ErrnoException;
        if (nodeErr.code !== 'EEXIST') {
          throw err;
        }
      }
    }

    // Enforce 0o600 on every load
    fs.chmodSync(keyPath, 0o600);
    const rawHex = fs.readFileSync(keyPath, 'utf8').trim();
    if (!HEX_64_REGEX.test(rawHex)) {
      throw new Error('Corrupted master key file: expected 64 hexadecimal characters.');
    }
    const decoded = Buffer.from(rawHex, 'hex');
    if (decoded.length !== KEY_LENGTH_BYTES) {
      throw new Error('Corrupted master key file: decoded key must be 32 bytes.');
    }
    this.masterKey = decoded;
  }

  /**
   * Encrypt plaintext using AES-256-GCM with a fresh 12-byte random IV and AAD bound to purpose.
   * Returns envelope: v1:<iv_b64>:<tag_b64>:<ct_b64>
   */
  public encrypt(plaintext: string, purpose: string): string {
    if (!purpose) {
      throw new Error('Encryption purpose (AAD) is required');
    }
    const iv = crypto.randomBytes(IV_LENGTH_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv, {
      authTagLength: AUTH_TAG_LENGTH_BYTES,
    });
    cipher.setAAD(Buffer.from(purpose, 'utf8'));

    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return [
      ENVELOPE_VERSION,
      iv.toString('base64'),
      authTag.toString('base64'),
      ciphertext.toString('base64'),
    ].join(':');
  }

  /**
   * Decrypt AES-256-GCM envelope. Fails closed on malformed envelope, wrong AAD, or tampered bytes.
   */
  public decrypt(envelope: string, purpose: string): string {
    if (!purpose) {
      throw new Error('Decryption purpose (AAD) is required');
    }
    const parts = envelope.split(':');
    if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
      throw new Error('Invalid ciphertext envelope format');
    }

    const iv = Buffer.from(parts[1], 'base64');
    const authTag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');

    if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
      throw new Error('Invalid IV or authentication tag length');
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', this.masterKey, iv, {
      authTagLength: AUTH_TAG_LENGTH_BYTES,
    });
    decipher.setAAD(Buffer.from(purpose, 'utf8'));
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plaintext.toString('utf8');
  }
}
