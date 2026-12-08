const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = path.join(__dirname, '../data/blog.db');

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    initSchema();
  }
  return db;
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      username TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'friend',
      verified INTEGER NOT NULL DEFAULT 0,
      verify_token TEXT,
      verify_expires INTEGER,
      reset_token TEXT,
      reset_expires INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS invite_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      used_by INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      FOREIGN KEY(used_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content TEXT NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS diaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL UNIQUE,
      content TEXT NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS guestbook (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      username TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS pdfs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      file_size INTEGER,
      uploaded_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS music_folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS music (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      title TEXT,
      artist TEXT,
      album TEXT,
      duration REAL,
      cover_filename TEXT,
      file_size INTEGER,
      uploaded_at INTEGER NOT NULL DEFAULT (unixepoch()),
      folder_id INTEGER REFERENCES music_folders(id) ON DELETE SET NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS tools (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      icon_url TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS drive_folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_id INTEGER REFERENCES drive_folders(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      physical_path TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS drive_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folder_id INTEGER NOT NULL REFERENCES drive_folders(id) ON DELETE CASCADE,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      uploaded_at INTEGER NOT NULL DEFAULT (unixepoch()),
      download_count INTEGER NOT NULL DEFAULT 0,
      estimated_seconds INTEGER
    );

    -- Insert default invite codes
    INSERT OR IGNORE INTO invite_codes (code) VALUES ('4572095');

    -- Insert default announcement
    INSERT OR IGNORE INTO announcements (id, content) VALUES (1, '欢迎来到我的小窝 ✨');

    -- 网盘根目录
    INSERT OR IGNORE INTO drive_folders (id, parent_id, name, physical_path, sort_order, created_at) VALUES (1, NULL, '根目录', '.', 0, unixepoch());
  `);
  ensureDriveRoot();
  migrateMusicFolders();
}

function ensureDriveRoot() {
  const row = db.prepare('SELECT id FROM drive_folders WHERE id = 1').get();
  if (!row) {
    db.prepare(
      'INSERT INTO drive_folders (id, parent_id, name, physical_path, sort_order, created_at) VALUES (1, NULL, ?, ?, 0, unixepoch())'
    ).run('根目录', '.');
  }
}

function migrateMusicFolders() {
  const tableInfo = db.prepare("PRAGMA table_info(music)").all();
  const hasFolderId = tableInfo.some(c => c.name === 'folder_id');
  if (!hasFolderId) {
    db.exec(`
      ALTER TABLE music ADD COLUMN folder_id INTEGER;
      ALTER TABLE music ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
    `);
  }
}

module.exports = { getDb };
