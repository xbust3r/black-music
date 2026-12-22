import type { DatabaseSync } from 'node:sqlite';
import type { CryptoService } from './crypto.js';

export type SettingKey =
  | 'client_id'
  | 'client_secret'
  | 'access_token'
  | 'refresh_token'
  | 'token_expiry'
  | 'user_email'
  | 'user_name'
  | 'selected_folder_id'
  | 'selected_folder_name'
  | 'last_sync_at';

const ENCRYPTED_KEYS: ReadonlySet<SettingKey> = new Set([
  'client_secret',
  'access_token',
  'refresh_token',
]);

interface SettingRow {
  key: string;
  value: string;
  is_encrypted: number;
  updated_at: string;
}

export class SettingsService {
  private readonly db: DatabaseSync;
  private readonly crypto: CryptoService;

  constructor(db: DatabaseSync, cryptoService: CryptoService) {
    this.db = db;
    this.crypto = cryptoService;
  }

  private getAad(key: SettingKey): string {
    return `setting:${key}`;
  }

  public set(key: SettingKey, value: string): void {
    const shouldEncrypt = ENCRYPTED_KEYS.has(key);
    const storedValue = shouldEncrypt ? this.crypto.encrypt(value, this.getAad(key)) : value;
    const now = new Date().toISOString();

    const stmt = this.db.prepare(
      `INSERT INTO settings (key, value, is_encrypted, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         is_encrypted = excluded.is_encrypted,
         updated_at = excluded.updated_at`
    );
    stmt.run(key, storedValue, shouldEncrypt ? 1 : 0, now);
  }

  public get(key: SettingKey): string | null {
    const stmt = this.db.prepare(
      'SELECT key, value, is_encrypted, updated_at FROM settings WHERE key = ?'
    );
    const row = stmt.get(key) as SettingRow | undefined;
    if (!row) {
      return null;
    }

    if (ENCRYPTED_KEYS.has(key) || row.is_encrypted === 1) {
      return this.crypto.decrypt(row.value, this.getAad(key));
    }

    return row.value;
  }

  public has(key: SettingKey): boolean {
    const stmt = this.db.prepare('SELECT 1 AS present FROM settings WHERE key = ?');
    const row = stmt.get(key) as { present: number } | undefined;
    return Boolean(row);
  }

  public delete(key: SettingKey): void {
    const stmt = this.db.prepare('DELETE FROM settings WHERE key = ?');
    stmt.run(key);
  }

  public deleteMany(keys: SettingKey[]): void {
    const stmt = this.db.prepare('DELETE FROM settings WHERE key = ?');
    for (const key of keys) {
      stmt.run(key);
    }
  }
}
