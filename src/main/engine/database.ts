import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const migrations = [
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
  `,
  `
  ALTER TABLE items ADD COLUMN file_ext TEXT NOT NULL DEFAULT '';
  ALTER TABLE items ADD COLUMN mime TEXT NOT NULL DEFAULT '';
  ALTER TABLE items ADD COLUMN file_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE items ADD COLUMN size_bytes INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE items ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE items ADD COLUMN waveform TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE items ADD COLUMN component TEXT NOT NULL DEFAULT '';
  ALTER TABLE items ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE pages (
    item_seq INTEGER NOT NULL REFERENCES items (seq) ON DELETE CASCADE,
    page INTEGER NOT NULL,
    key TEXT NOT NULL,
    ext TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    PRIMARY KEY (item_seq, page)
  );
  CREATE TABLE styles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE style_items (
    style_id TEXT NOT NULL REFERENCES styles (id) ON DELETE CASCADE,
    item_seq INTEGER NOT NULL REFERENCES items (seq) ON DELETE CASCADE,
    PRIMARY KEY (style_id, item_seq)
  );
  CREATE INDEX style_items_by_item ON style_items (item_seq);
  CREATE TABLE style_suggestions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    item_seqs TEXT NOT NULL,
    look TEXT NOT NULL,
    state TEXT NOT NULL,
    offered_at INTEGER NOT NULL,
    quiet_until INTEGER NOT NULL DEFAULT 0
  );
  DROP TABLE item_words;
  CREATE VIRTUAL TABLE item_words USING fts5(
    title, note, summary, tags, artist, source, url, readable_text, details,
    content='', contentless_delete=1, tokenize='porter unicode61 remove_diacritics 2', prefix='2 3'
  );
  INSERT INTO item_words (rowid, title, note, summary, tags, artist, source, url, readable_text, details)
    SELECT seq, title, note, summary, coalesce((SELECT group_concat(value, char(10)) FROM json_each(items.tags)), ''),
      artist, source, url, readable_text, '' FROM items;
  UPDATE settings SET value = json_remove(value, '$.shortcutCapture') WHERE name = 'preferences'
    AND lower(value ->> '$.shortcutCapture') = 'alt+shift+s' AND coalesce(value ->> '$.shortcutSearch', '') NOT LIKE '%+shift+1';
  UPDATE settings SET value = json_remove(value, '$.shortcutArea') WHERE name = 'preferences';
  INSERT INTO settings (name, value) SELECT 'preferences', '{}'
    WHERE EXISTS (SELECT 1 FROM items) AND NOT EXISTS (SELECT 1 FROM settings WHERE name = 'preferences');
  UPDATE settings SET value = json_set(value, '$.hasFinishedSetup', json('true'))
    WHERE name = 'preferences' AND EXISTS (SELECT 1 FROM items);
  `,
  `
  ALTER TABLE items ADD COLUMN local_text TEXT NOT NULL DEFAULT '';
  ALTER TABLE items ADD COLUMN local_space TEXT NOT NULL DEFAULT '';
  CREATE TABLE local_vectors (
    item_seq INTEGER NOT NULL REFERENCES items (seq) ON DELETE CASCADE,
    page INTEGER NOT NULL,
    vector BLOB NOT NULL,
    PRIMARY KEY (item_seq, page)
  );
  `,
  `
  ALTER TABLE styles ADD COLUMN suggested_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE styles ADD COLUMN suggested_description TEXT NOT NULL DEFAULT '';
  ALTER TABLE styles ADD COLUMN named_from TEXT NOT NULL DEFAULT '[]';
  UPDATE styles SET (suggested_name, suggested_description, named_from) =
    (SELECT name, description, coalesce(look -> '$.namedFrom', '["unknown"]') FROM style_suggestions
      WHERE state = 'accepted' AND (description = styles.description OR name = styles.name) LIMIT 1)
    WHERE EXISTS (SELECT 1 FROM style_suggestions
      WHERE state = 'accepted' AND (description = styles.description OR name = styles.name));
  DELETE FROM embeddings WHERE item_seq IN (SELECT seq FROM items WHERE is_private = 1);
  ALTER TABLE items ADD COLUMN thumb_ext TEXT NOT NULL DEFAULT 'jpg';
  ALTER TABLE pages ADD COLUMN thumb_ext TEXT NOT NULL DEFAULT 'jpg';
  UPDATE items SET thumb_ext = '' WHERE type = 'colour' OR media_ext = '';
  CREATE TABLE file_texts (
    item_seq INTEGER PRIMARY KEY REFERENCES items (seq) ON DELETE CASCADE,
    text TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE chats (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE chat_messages (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
    sender TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '',
    about TEXT NOT NULL DEFAULT 'null',
    attached_ids TEXT NOT NULL DEFAULT '[]',
    item_ids TEXT NOT NULL DEFAULT '[]',
    given_ids TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX chat_messages_by_chat ON chat_messages (chat_id, seq);
  CREATE TABLE chat_items (
    chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    item_id TEXT NOT NULL,
    PRIMARY KEY (chat_id, number),
    UNIQUE (chat_id, item_id)
  );
  `,
  `ALTER TABLE chat_messages ADD COLUMN changes TEXT NOT NULL DEFAULT '[]';`,
  `
  CREATE VIRTUAL TABLE shared_words USING fts5(
    title, note, summary, tags, artist, source, url, readable_text, details,
    content='', contentless_delete=1, tokenize='porter unicode61 remove_diacritics 2', prefix='2 3'
  );
  `,
  `
  CREATE TABLE views (
    item_seq INTEGER NOT NULL REFERENCES items (seq) ON DELETE CASCADE,
    space TEXT NOT NULL,
    picture TEXT NOT NULL,
    part INTEGER NOT NULL,
    area TEXT NOT NULL DEFAULT '',
    format TEXT NOT NULL,
    vector BLOB NOT NULL,
    PRIMARY KEY (item_seq, space, picture, part)
  );
  CREATE INDEX views_by_space ON views (space);
  CREATE INDEX items_to_search ON items (id, binned_at, is_private);
  CREATE TABLE index_work (
    item_seq INTEGER NOT NULL REFERENCES items (seq) ON DELETE CASCADE,
    stage TEXT NOT NULL,
    picture TEXT NOT NULL,
    version TEXT NOT NULL,
    state TEXT NOT NULL,
    tries INTEGER NOT NULL DEFAULT 0,
    error TEXT NOT NULL DEFAULT '',
    retry_at INTEGER NOT NULL DEFAULT 0,
    input TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (item_seq, stage, picture)
  );
  CREATE TABLE picture_texts (
    item_seq INTEGER NOT NULL REFERENCES items (seq) ON DELETE CASCADE,
    picture TEXT NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (item_seq, picture)
  );
  INSERT INTO views (item_seq, space, picture, part, format, vector)
    SELECT local_vectors.item_seq, 'siglip-base-224-q4/ppocr5-latin/1', coalesce(key, ''), 0, 'f32', vector
      FROM local_vectors LEFT JOIN pages ON pages.item_seq = local_vectors.item_seq AND pages.page = local_vectors.page
      WHERE local_vectors.page = 0 OR key IS NOT NULL;
  INSERT INTO index_work (item_seq, stage, picture, version, state) SELECT item_seq, 'look', picture, space, 'done' FROM views;
  INSERT INTO index_work (item_seq, stage, picture, version, state)
    SELECT item_seq, 'words', picture, 'ppocr5-latin/1', 'done' FROM views JOIN items ON seq = item_seq WHERE local_space <> '';
  INSERT INTO picture_texts (item_seq, picture, text) SELECT seq, '', local_text FROM items WHERE local_text <> '';
  DROP TABLE local_vectors;
  `,
  `
  ALTER TABLE items ADD COLUMN sound_words TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE items ADD COLUMN spoken_text TEXT NOT NULL DEFAULT '';
  CREATE TABLE sound_parts (
    item_seq INTEGER NOT NULL REFERENCES items (seq) ON DELETE CASCADE,
    part INTEGER NOT NULL,
    word TEXT NOT NULL,
    speech TEXT NOT NULL,
    PRIMARY KEY (item_seq, part)
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS agent_changes (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    agent TEXT NOT NULL,
    change TEXT NOT NULL,
    undone_at INTEGER
  );
  `,
  `
  CREATE TABLE markups (
    item_seq INTEGER NOT NULL REFERENCES items (seq) ON DELETE CASCADE,
    picture TEXT NOT NULL,
    revision INTEGER NOT NULL,
    marks TEXT NOT NULL,
    shown_key TEXT NOT NULL,
    shown_ext TEXT NOT NULL,
    shown_thumb_ext TEXT NOT NULL,
    PRIMARY KEY (item_seq, picture)
  );
  `,
  `
  ALTER TABLE items ADD COLUMN hides_part INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE items ADD COLUMN is_being_marked INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE items ADD COLUMN hide_notice TEXT NOT NULL DEFAULT '';
  ALTER TABLE items ADD COLUMN title_by TEXT NOT NULL DEFAULT 'unknown';
  ALTER TABLE items ADD COLUMN note_by TEXT NOT NULL DEFAULT 'unknown';
  ALTER TABLE items ADD COLUMN own_tags TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE items ADD COLUMN unsure_tags TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE items ADD COLUMN agent_tags TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE boards ADD COLUMN name_by TEXT NOT NULL DEFAULT 'unknown';
  ALTER TABLE boards ADD COLUMN name_sources TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE styles ADD COLUMN name_by TEXT NOT NULL DEFAULT 'unknown';
  ALTER TABLE styles ADD COLUMN name_sources TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE styles ADD COLUMN description_ai INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE chat_messages ADD COLUMN is_outdated INTEGER NOT NULL DEFAULT 0;
  CREATE TEMP TABLE written AS
    SELECT change.value AS change FROM chat_messages, json_each(changes) AS change UNION ALL SELECT change FROM agent_changes;
  CREATE TEMP TABLE written_words AS
    SELECT change ->> '$.itemId' AS item_id, change ->> '$.title' AS title, change ->> '$.note' AS note, 'ai' AS title_by, 'ai' AS note_by
      FROM written WHERE change ->> '$.what' = 'saved'
    UNION ALL SELECT edit.value ->> '$.itemId', edit.value ->> '$.after.title', edit.value ->> '$.after.note', 'mixed', iif(edit.value ->> '$.before.note' = '', 'ai', 'mixed')
      FROM written, json_each(change, '$.edits') AS edit;
  UPDATE items SET unsure_tags = tags WHERE tags_edited = 1;
  UPDATE items SET title_by = iif(title_edited, coalesce((SELECT max(w.title_by) FROM written_words AS w WHERE item_id = id AND w.title = items.title), 'unknown'), 'ai');
  UPDATE items SET note_by = iif(note = '', 'person', coalesce((SELECT max(w.note_by) FROM written_words AS w WHERE item_id = id AND w.note = items.note), 'unknown'));
  CREATE TEMP TABLE written_names AS
    SELECT change ->> '$.group.id' AS id, change ->> '$.group.name' AS name FROM written
      WHERE change ->> '$.what' = 'renamed' OR (change ->> '$.what' = 'added' AND change ->> '$.isNew');
  UPDATE boards SET name_by = 'ai' WHERE (id, name) IN (SELECT id, name FROM written_names);
  UPDATE styles SET name_by = 'ai' WHERE (id, name) IN (SELECT id, name FROM written_names) OR (suggested_name <> '' AND name = suggested_name);
  UPDATE styles SET description_ai = 1 WHERE suggested_description <> '' AND description = suggested_description;
  UPDATE styles SET name_sources = named_from;
  DROP TABLE written_names;
  DROP TABLE written_words;
  DROP TABLE written;
  `,
  `
  CREATE TABLE taken_words (
    id TEXT PRIMARY KEY,
    hidden_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    words TEXT NOT NULL
  );
  CREATE INDEX taken_words_hidden ON taken_words (hidden_id);
  CREATE INDEX taken_words_owner ON taken_words (owner_id);
  INSERT INTO taken_words (id, hidden_id, owner_id, kind, words)
    SELECT taken.value ->> '$.id', items.id, iif(taken.value ->> '$.ownerId' = '', items.id, taken.value ->> '$.ownerId'), taken.value ->> '$.kind', taken.value -> '$.words'
      FROM items, json_each(iif(hide_notice = '', '{}', hide_notice), '$.taken') AS taken ORDER BY seq, taken.key;
  DELETE FROM taken_words WHERE owner_id NOT IN (SELECT id FROM items UNION ALL SELECT id FROM boards UNION ALL SELECT id FROM styles);
  UPDATE items SET hide_notice = json_set(json_remove(hide_notice, '$.taken'), '$.left',
    iif(hide_notice ->> '$.left.places' > 0, json_array(json(hide_notice -> '$.left')), json('[]'))) WHERE hide_notice <> '';
  CREATE TRIGGER item_gone AFTER DELETE ON items BEGIN DELETE FROM taken_words WHERE owner_id = old.id; END;
  CREATE TRIGGER board_gone AFTER DELETE ON boards BEGIN DELETE FROM taken_words WHERE owner_id = old.id; END;
  CREATE TRIGGER style_gone AFTER DELETE ON styles BEGIN DELETE FROM taken_words WHERE owner_id = old.id; END;
  `
]

export function databasePath(dir: string): string {
  return join(dir, 'crumbs.db')
}

export function openDatabase(dir: string): DatabaseSync {
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(databasePath(dir))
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
  const nested = db.isTransaction
  db.exec(nested ? 'SAVEPOINT nested_work' : 'BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec(nested ? 'RELEASE nested_work' : 'COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec(nested ? 'ROLLBACK TO nested_work; RELEASE nested_work' : 'ROLLBACK')
    throw error
  }
}
