import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export interface UserRow {
  id: number;
  telegram_user_id: string;
  first_name: string;
  last_name: string;
  username: string;
  phone_number: string;
  created_at: string;
}

export interface SessionRow {
  token_hash: string;
  user_id: number;
  created_at: string;
  expires_at: string;
}

export type Db = Database.Database;

export function openDb(databaseUrl: string): Db {
  const file = databaseUrl === ':memory:' ? databaseUrl : resolve(databaseUrl);
  if (file !== ':memory:') {
    mkdirSync(dirname(file), { recursive: true });
  }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      telegram_user_id TEXT NOT NULL UNIQUE,
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      username TEXT NOT NULL DEFAULT '',
      phone_number TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      expires_at TEXT NOT NULL
    );

    -- Telegram MTProto session string, AES-256-GCM encrypted at rest.
    CREATE TABLE IF NOT EXISTS telegram_sessions (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      encrypted_session TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `);
  return db;
}

export function upsertUser(
  db: Db,
  user: {
    telegramUserId: string;
    firstName: string;
    lastName: string;
    username: string;
    phoneNumber: string;
  }
): UserRow {
  db.prepare(
    `INSERT INTO users (telegram_user_id, first_name, last_name, username, phone_number)
     VALUES (@telegramUserId, @firstName, @lastName, @username, @phoneNumber)
     ON CONFLICT(telegram_user_id) DO UPDATE SET
       first_name = excluded.first_name,
       last_name = excluded.last_name,
       username = excluded.username,
       phone_number = excluded.phone_number`
  ).run(user);
  return db
    .prepare('SELECT * FROM users WHERE telegram_user_id = ?')
    .get(user.telegramUserId) as UserRow;
}

const SESSION_TTL_DAYS = 30;

export function createSession(db: Db, tokenHash: string, userId: number): void {
  const expires = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'
  ).run(tokenHash, userId, expires);
}

export function findLiveSession(db: Db, tokenHash: string): SessionRow | undefined {
  const row = db
    .prepare('SELECT * FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as SessionRow | undefined;
  if (!row) return undefined;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return undefined;
  }
  return row;
}

export function deleteSession(db: Db, tokenHash: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function getUserById(db: Db, id: number): UserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
}

export function saveTelegramSession(db: Db, userId: number, encryptedSession: string): void {
  db.prepare(
    `INSERT INTO telegram_sessions (user_id, encrypted_session)
     VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       encrypted_session = excluded.encrypted_session,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
  ).run(userId, encryptedSession);
}

export function getTelegramSession(db: Db, userId: number): string | undefined {
  const row = db
    .prepare('SELECT encrypted_session FROM telegram_sessions WHERE user_id = ?')
    .get(userId) as { encrypted_session: string } | undefined;
  return row?.encrypted_session;
}

export function deleteTelegramSession(db: Db, userId: number): void {
  db.prepare('DELETE FROM telegram_sessions WHERE user_id = ?').run(userId);
}
