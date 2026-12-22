import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_SQL } from './schema.js';

export function ensureSecureDataDir(dataDir: string): void {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dataDir, 0o700);
}

export function openDatabase(dataDir: string): DatabaseSync {
  ensureSecureDataDir(dataDir);
  const dbPath = path.join(dataDir, 'black-music.db');

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec(SCHEMA_SQL);

  // Protect database file permissions (0o600)
  try {
    if (fs.existsSync(dbPath)) {
      fs.chmodSync(dbPath, 0o600);
    }
    const walPath = `${dbPath}-wal`;
    if (fs.existsSync(walPath)) {
      fs.chmodSync(walPath, 0o600);
    }
    const shmPath = `${dbPath}-shm`;
    if (fs.existsSync(shmPath)) {
      fs.chmodSync(shmPath, 0o600);
    }
  } catch {
    // Ignore permission errors on non-POSIX filesystems
  }

  return db;
}
