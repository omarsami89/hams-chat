import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.resolve(__dirname, '../data');

let mode = 'sqlite';
let sqliteDb = null;
let pgPool = null;

function toSqliteQuery(sql) {
  // Convert $1, $2, ... PostgreSQL placeholders to ? for SQLite
  return sql.replace(/\$\d+/g, '?');
}

export async function initDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });

  const databaseUrl = process.env.DATABASE_URL || '';
  if (databaseUrl.startsWith('postgres://') || databaseUrl.startsWith('postgresql://')) {
    mode = 'postgres';
    pgPool = new pg.Pool({ connectionString: databaseUrl });
    await pgPool.query('SELECT 1');
    console.log('[DB] Connected to PostgreSQL');
  } else {
    mode = 'sqlite';
    const { DatabaseSync } = await import('node:sqlite');
    const dbPath = path.join(DATA_DIR, 'hams.db');
    sqliteDb = new DatabaseSync(dbPath);
    sqliteDb.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    console.log(`[DB] Connected to SQLite at ${dbPath}`);
  }

  await runMigrations();
}

export function getDataDir() {
  return DATA_DIR;
}

export async function queryAll(sql, params = []) {
  if (mode === 'postgres') {
    const res = await pgPool.query(sql, params);
    return res.rows;
  }
  const stmt = sqliteDb.prepare(toSqliteQuery(sql));
  return stmt.all(...params);
}

export async function queryOne(sql, params = []) {
  const rows = await queryAll(sql, params);
  return rows[0] || null;
}

export async function execute(sql, params = []) {
  if (mode === 'postgres') {
    const res = await pgPool.query(sql, params);
    return { changes: res.rowCount };
  }
  const stmt = sqliteDb.prepare(toSqliteQuery(sql));
  const res = stmt.run(...params);
  return { changes: res.changes };
}

async function runMigrations() {
  const statements = [
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      disabled INTEGER NOT NULL DEFAULT 0,
      public_key TEXT NOT NULL,
      key_fingerprint TEXT NOT NULL,
      key_backup TEXT,
      avatar_color TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS passkeys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      credential_id TEXT UNIQUE NOT NULL,
      public_key TEXT NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      transports TEXT,
      device_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      name TEXT,
      description TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      key_version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS invites (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      created_by TEXT NOT NULL REFERENCES users(id),
      note TEXT,
      auto_room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
      max_uses INTEGER NOT NULL DEFAULT 1,
      use_count INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      used_by TEXT REFERENCES users(id),
      used_at TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS room_members (
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member',
      wrapped_key TEXT,
      joined_at TEXT NOT NULL,
      last_read_at TEXT,
      PRIMARY KEY (room_id, user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id),
      msg_type TEXT NOT NULL DEFAULT 'text',
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      key_version INTEGER NOT NULL DEFAULT 1,
      reply_to_id TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_messages_room_created ON messages (room_id, created_at)`,
    `CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      uploader_id TEXT NOT NULL REFERENCES users(id),
      storage_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT UNIQUE NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS user_visibility (
      viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (viewer_id, target_id)
    )`
  ];

  for (const sql of statements) {
    await execute(sql);
  }

  // Backwards-compatible column migrations for existing PostgreSQL & SQLite databases
  const alterStatements = [
    `ALTER TABLE users ADD COLUMN visibility_mode TEXT NOT NULL DEFAULT 'all'`,
    `ALTER TABLE users ADD COLUMN hidden_from_others INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE invites ADD COLUMN restricted_to_creator INTEGER NOT NULL DEFAULT 0`
  ];
  for (const sql of alterStatements) {
    try {
      await execute(sql);
    } catch {
      // Column already exists
    }
  }
}
