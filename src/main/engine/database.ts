import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const migrations = [
  `
  CREATE TABLE items (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    title_edited INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    readable_text TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    tags_edited INTEGER NOT NULL DEFAULT 0,
    palette TEXT NOT NULL DEFAULT '[]',
    url TEXT NOT NULL,
    source TEXT NOT NULL,
    artist TEXT NOT NULL,
    artwork_url TEXT NOT NULL,
    media_ext TEXT NOT NULL DEFAULT '',
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    binned_at INTEGER,
    ai TEXT NOT NULL,
    ai_error TEXT NOT NULL DEFAULT '',
    page TEXT NOT NULL,
    text_version INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX items_newest ON items (created_at DESC, seq DESC);
  CREATE VIRTUAL TABLE item_words USING fts5(
    title, note, summary, tags, artist, source, url, readable_text,
    content='', contentless_delete=1, tokenize='porter unicode61 remove_diacritics 2', prefix='2 3'
  );
  CREATE TABLE embeddings (
    item_seq INTEGER PRIMARY KEY REFERENCES items (seq) ON DELETE CASCADE,
    model TEXT NOT NULL,
    text_version INTEGER NOT NULL,
    vector BLOB NOT NULL
  );
  CREATE TABLE boards (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE placements (
    board_id TEXT NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    item_seq INTEGER NOT NULL REFERENCES items (seq) ON DELETE CASCADE,
    x REAL NOT NULL,
    y REAL NOT NULL,
    w REAL NOT NULL,
    h REAL NOT NULL,
    z INTEGER NOT NULL,
    PRIMARY KEY (board_id, item_seq)
  );
  CREATE INDEX placements_by_item ON placements (item_seq);
  CREATE TABLE settings (name TEXT PRIMARY KEY, value BLOB NOT NULL);
  `,
  `
  DELETE FROM embeddings;
  ALTER TABLE embeddings RENAME COLUMN model TO space;
  INSERT INTO settings (name, value)
    SELECT 'libraryStartedAt', min(coalesce(min(created_at), 9e15), CAST(unixepoch('subsec') * 1000 AS INTEGER)) FROM items;
  `,
  `
  UPDATE settings SET value = json_set(value, '$.aiProvider', 'other', '$.other', json_object(
      'aiBaseUrl', value ->> '$.aiBaseUrl', 'aiModel', value ->> '$.aiModel', 'embedModel', value ->> '$.embedModel'))
    WHERE name = 'preferences' AND EXISTS (SELECT 1 FROM settings WHERE name = 'aiKey');
  UPDATE settings SET value = json_remove(value, '$.aiBaseUrl', '$.aiModel', '$.embedModel') WHERE name = 'preferences';
  UPDATE settings SET name = 'aiKey:other' WHERE name = 'aiKey';
  `
]

export function openDatabase(dir: string): DatabaseSync {
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'crumbs.db'))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;')
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (version > migrations.length) {
    db.close()
    throw new Error('This library was made by a newer version of Crumbs.')
  }
  for (let next = version; next < migrations.length; next++) {
    transaction(db, () => {
      db.exec(migrations[next])
      db.exec(`PRAGMA user_version = ${next + 1}`)
    })
  }
  return db
}

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
