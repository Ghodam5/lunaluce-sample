'use strict';
const { DatabaseSync } = require('node:sqlite');

function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL,
      wedding_date TEXT NOT NULL DEFAULT '', groom_email TEXT NOT NULL DEFAULT '', bride_email TEXT NOT NULL DEFAULT '', stage TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS match_keys (key TEXT PRIMARY KEY, customer_id INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS orders (key TEXT PRIMARY KEY, channel TEXT NOT NULL, number TEXT NOT NULL, customer_id INTEGER NOT NULL,
      placed_at TEXT NOT NULL, total INTEGER NOT NULL, cancelled INTEGER NOT NULL, email TEXT NOT NULL, items TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS consents (email TEXT PRIMARY KEY, customer_id INTEGER NOT NULL, state TEXT NOT NULL, asked_at TEXT, answered_at TEXT) STRICT;
    CREATE TABLE IF NOT EXISTS cases (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER, order_key TEXT NOT NULL DEFAULT '',
      route TEXT NOT NULL, category TEXT NOT NULL, status TEXT NOT NULL, assignee TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT 'ja', supplier INTEGER NOT NULL DEFAULT 0, received_at TEXT NOT NULL,
      alert_seen INTEGER NOT NULL DEFAULT 0, purged_at TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS purges (case_id INTEGER NOT NULL, at TEXT NOT NULL, by TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL,
      by TEXT NOT NULL, text TEXT NOT NULL, ja TEXT NOT NULL DEFAULT '', external_id TEXT UNIQUE, state TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS options (kind TEXT NOT NULL, name TEXT NOT NULL, meaning TEXT NOT NULL DEFAULT '', PRIMARY KEY(kind, name)) STRICT;
    CREATE TABLE IF NOT EXISTS templates (name TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS faqs (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, keywords TEXT NOT NULL, answers TEXT NOT NULL,
      auto INTEGER NOT NULL DEFAULT 0, approved INTEGER NOT NULL DEFAULT 0) STRICT;
    CREATE TABLE IF NOT EXISTS digests (day TEXT PRIMARY KEY, at TEXT NOT NULL) STRICT;`);
  return db;
}

function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

module.exports = { openDb, transaction };
