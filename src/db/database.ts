import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export function openDatabase(path: string): Database.Database {
  if (path !== ':memory:') {
    mkdirSync(dirname(resolve(path)), { recursive: true });
  }

  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS guild_settings (
      guild_id          TEXT PRIMARY KEY,
      review_channel_id TEXT,
      approve_role_id   TEXT
    );

    CREATE TABLE IF NOT EXISTS questions (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT    NOT NULL,
      position INTEGER NOT NULL,
      text     TEXT    NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_questions_guild ON questions (guild_id, position);

    CREATE TABLE IF NOT EXISTS applications (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id     TEXT    NOT NULL,
      user_id      TEXT    NOT NULL,
      status       TEXT    NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'approved', 'rejected')),
      answers_json TEXT    NOT NULL,
      reviewer_id  TEXT,
      reason       TEXT,
      created_at   INTEGER NOT NULL,
      reviewed_at  INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_one_pending
      ON applications (guild_id, user_id) WHERE status = 'pending';
  `);

  return db;
}
