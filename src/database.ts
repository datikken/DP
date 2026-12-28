import { app } from 'electron';
import { randomUUID } from 'node:crypto';

import * as fs from 'fs';
import * as path from 'path';
import { Database } from 'node-sqlite3-wasm';
import bcrypt from 'bcryptjs';
import type {
  AiMessage,
  AiConversationListResult,
  AiConversationResult,
  AiMessageListResult,
  AuthResult,
  Board,
  BoardCreateInput,
  BoardDeleteResult,
  BoardListResult,
  BoardReorderResult,
  BoardResult,
  BoardUpdateInput,
  Conversation,
  Folder,
  FolderDeleteResult,
  FolderListResult,
  FolderResult,
  KanbanColumn,
  KanbanColumnCreateInput,
  KanbanColumnDeleteResult,
  KanbanColumnListResult,
  KanbanColumnReorderResult,
  KanbanColumnResult,
  KanbanColumnUpdateInput,
  Link,
  LinkCreateInput,
  LinkDeleteResult,
  LinkListResult,
  LinkResult,
  LinkUpdateInput,
  Note,
  NoteCreateInput,
  NoteDeleteResult,
  NoteListResult,
  NoteResult,
  NoteStatus,
  NoteUpdateInput,
  ToolCall,
} from './types';
import {
  BOARD_NAME_MAX,
  FOLDER_NAME_MAX,
  KANBAN_COLUMN_NAME_MAX,
  NOTE_CONTENT_MAX,
  NOTE_NAME_MAX,
  NOTE_STATUSES,
  NOTE_STATUS_DEFAULT,
} from './types';
import { validateUrl } from './validation';

let db: Database | null = null;

interface UserRow {
  id: string;
  username: string;
  password_hash: string;
}

const LINK_COLUMNS =
  'id, user_id, url, name, http_status, last_check, created_at, updated_at, pinned, position';

/**
 * Ordering used everywhere a list of links is returned: pinned links first,
 * then by manual position, with id as a stable tiebreaker.
 */
const LINK_ORDER = 'pinned DESC, position ASC, id ASC';

/** Tables included in a SQL backup, in export order (parents before children). */
const BACKUP_TABLES = ['users', 'folders', 'links', 'boards', 'kanban_columns', 'notes'] as const;

/**
 * Tables every backup must contain. `folders` and `kanban_columns` are
 * deliberately absent so backups created before those features existed still
 * import (their notes are then un-filed / in the Backlog).
 */
const REQUIRED_BACKUP_TABLES: ReadonlyArray<string> = ['users', 'links', 'notes'];

export function initDatabase(): Database {
  const dbPath = path.join(app.getPath('userData'), 'app.db');
  db = new Database(dbPath);

  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

        CREATE TABLE IF NOT EXISTS links (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      url TEXT NOT NULL,
      name TEXT,
      http_status INTEGER,
      last_check TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

        CREATE INDEX IF NOT EXISTS idx_links_user_id ON links(user_id);

    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      parent_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (parent_id) REFERENCES folders(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_folders_user_id ON folders(user_id);
    CREATE INDEX IF NOT EXISTS idx_folders_parent_id ON folders(parent_id);

    CREATE TABLE IF NOT EXISTS boards (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_boards_user ON boards(user_id, position);

    CREATE TABLE IF NOT EXISTS kanban_columns (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      board_id TEXT NOT NULL,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_kanban_columns_user ON kanban_columns(user_id, position);
    CREATE INDEX IF NOT EXISTS idx_kanban_columns_board ON kanban_columns(board_id, position);

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      folder_id TEXT,
      board_id TEXT,
      kanban_column_id TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE SET NULL,
      FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE SET NULL,
      FOREIGN KEY (kanban_column_id) REFERENCES kanban_columns(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notes_user_id ON notes(user_id);
    CREATE INDEX IF NOT EXISTS idx_notes_user_updated ON notes(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT,
      source_note_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      images TEXT,
      tool_calls TEXT,
      tool_call_id TEXT,
      tool_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at ASC, id ASC);
  `);

  migrateLinksUrlShortNullable();
  migrateLinksPinnedAndPosition();
  migrateLinksRenameShortUrlToName();
  migrateToUuidPrimaryKeys();
  migrateNotesFolderColumn();
  migrateNotesKanbanColumns();
  migrateBoards();
  migrateKanbanColumnsArchived();
  migrateMessagesImagesColumn();

  return db;
}

/**
 * Recovers from an orphaned `app.db.lock`.
 *
 * node-sqlite3-wasm creates `app.db.lock` as a directory while a database is
 * open. A previous process that was killed abruptly (crash, task manager, a
 * forced shutdown) can leave that marker behind with no process holding it.
 * Every later query then fails with "database is locked", which surfaced to the
 * user as a generic "Something went wrong" on login. Clearing an orphaned
 * marker here turns a permanently broken install into a recoverable one.
 *
 * @returns true when a stale marker was removed.
 */
export function clearStaleLock(): boolean {
  const lockPath = path.join(app.getPath('userData'), 'app.db.lock');
  if (!fs.existsSync(lockPath)) return false;

  // If a live process holds the database, an exclusive open will fail and we
  // must not delete the marker.
  const dbPath = path.join(app.getPath('userData'), 'app.db');
  try {
    if (fs.existsSync(dbPath)) {
      const fd = fs.openSync(dbPath, 'r+');
      fs.closeSync(fd);
    }
  } catch {
    return false; // really in use, leave the lock alone
  }

  try {
    fs.rmSync(lockPath, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Older databases created links.url_short as NOT NULL. Since the short URL is
 * now optional, rebuild the table once so existing installs can store NULLs.
 * SQLite cannot drop a NOT NULL constraint in place, hence the rebuild.
 */
function migrateLinksUrlShortNullable(): void {
  const database = getDb();
  const columns = database
    .prepare('PRAGMA table_info(links)')
    .all() as unknown as Array<{ name: string; notnull: number }>;

  const urlShort = columns.find((c) => c.name === 'url_short');
  if (!urlShort || urlShort.notnull === 0) {
    return; // already nullable (or table absent)
  }

  database.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN TRANSACTION;
    CREATE TABLE links_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      url TEXT NOT NULL,
      url_short TEXT,
      http_status INTEGER,
      last_check TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    INSERT INTO links_new (id, user_id, url, url_short, http_status, last_check, created_at, updated_at)
      SELECT id, user_id, url, url_short, http_status, last_check, created_at, updated_at FROM links;
    DROP TABLE links;
    ALTER TABLE links_new RENAME TO links;
    CREATE INDEX IF NOT EXISTS idx_links_user_id ON links(user_id);
    COMMIT;
    PRAGMA foreign_keys = ON;
  `);
}

/**
 * Renames the `url_short` column to `name`.
 *
 * The field holds a label for the link, not a short URL, and every layer now
 * calls it `name`. Renaming in place keeps existing data and is cheap: SQLite
 * rewrites only the schema. Runs after the other migrations, so the column is
 * always present (possibly created by an older table rebuild).
 */
function migrateLinksRenameShortUrlToName(): void {
  const database = getDb();
  const columns = database
    .prepare('PRAGMA table_info(links)')
    .all() as unknown as Array<{ name: string }>;
  const names = new Set(columns.map((c) => c.name));

  if (names.has('name') || !names.has('url_short')) {
    return; // already renamed (or table absent)
  }

  database.exec('ALTER TABLE links RENAME COLUMN url_short TO name');
}

/**
 * Adds the `pinned` and `position` columns used for manual ordering, backfilling
 * existing rows with pinned = 0 and a position based on the current id order so
 * the list does not jump around after upgrading.
 */
function migrateLinksPinnedAndPosition(): void {
  const database = getDb();
  const columns = database
    .prepare('PRAGMA table_info(links)')
    .all() as unknown as Array<{ name: string }>;
  const names = new Set(columns.map((c) => c.name));

  if (!names.has('pinned')) {
    database.exec('ALTER TABLE links ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  }
  if (!names.has('position')) {
    database.exec('ALTER TABLE links ADD COLUMN position INTEGER NOT NULL DEFAULT 0');

    // Backfill: give every user's existing links distinct consecutive positions
    // in their current display order, so nothing reorders on first launch.
    const users = database
      .prepare('SELECT DISTINCT user_id FROM links')
      .all() as unknown as Array<{ user_id: number }>;

    for (const { user_id: userId } of users) {
      const rows = database
        .prepare('SELECT id FROM links WHERE user_id = ? ORDER BY created_at DESC, id DESC')
        .all([userId]) as unknown as Array<{ id: number }>;
      rows.forEach((row, index) => {
        database
          .prepare('UPDATE links SET position = ? WHERE id = ?')
          .run([index, row.id]);
      });
    }

    database.exec('CREATE INDEX IF NOT EXISTS idx_links_user_order ON links(user_id, pinned, position)');
  }
}

/**
 * Adds the `folder_id` column to the notes table for databases created before
 * folders were introduced. New databases get the column from the initial
 * schema; existing ones are patched in place with a nullable column whose
 * foreign key points at `folders`. Deleting a folder un-files (sets NULL)
 * rather than deleting its notes.
 */
function migrateNotesFolderColumn(): void {
  const database = getDb();
  const columns = database
    .prepare('PRAGMA table_info(notes)')
    .all() as unknown as Array<{ name: string }>;
  if (!columns.some((c) => c.name === 'folder_id')) {
    database.exec(
      'ALTER TABLE notes ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL'
    );
  }
  // The index is created here (not in the initial schema) so it is only built
  // once the column is guaranteed to exist, for both fresh and upgraded DBs.
  database.exec('CREATE INDEX IF NOT EXISTS idx_notes_folder_id ON notes(folder_id)');
}

/**
 * Adds the kanban columns to the notes table (`kanban_column_id` for board
 * placement and `status` for the note's lifecycle) for databases created
 * before the kanban board existed. New databases get both from the initial
 * schema; existing ones are patched in place. Deleting a kanban column moves
 * its notes back to the Backlog (SET NULL) rather than deleting them.
 */
function migrateNotesKanbanColumns(): void {
  const database = getDb();
  const columns = database
    .prepare('PRAGMA table_info(notes)')
    .all() as unknown as Array<{ name: string }>;
  const names = new Set(columns.map((c) => c.name));

  if (!names.has('kanban_column_id')) {
    database.exec(
      'ALTER TABLE notes ADD COLUMN kanban_column_id TEXT REFERENCES kanban_columns(id) ON DELETE SET NULL'
    );
  }
  if (!names.has('status')) {
    database.exec("ALTER TABLE notes ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  }

  database.exec('CREATE INDEX IF NOT EXISTS idx_notes_kanban_column ON notes(kanban_column_id)');
}

/**
 * Adds the `board_id` relationship and creates a default board for every
 * existing user, so databases created before boards existed keep working as a
 * single board per user.
 *
 * - Patches a nullable `board_id` onto `kanban_columns` and `notes` (the fresh
 *   schema creates both columns NOT NULL).
 * - Creates one "My Board" for any user that has none.
 * - Backfills every column and note without a board onto that user's board,
 *   preserving the pre-boards behaviour (one board holding everything).
 */
function migrateBoards(): void {
  const database = getDb();

  const kanbanCols = database
    .prepare('PRAGMA table_info(kanban_columns)')
    .all() as unknown as Array<{ name: string }>;
  if (!kanbanCols.some((c) => c.name === 'board_id')) {
    database.exec(
      'ALTER TABLE kanban_columns ADD COLUMN board_id TEXT REFERENCES boards(id) ON DELETE CASCADE'
    );
  }

  const noteCols = database
    .prepare('PRAGMA table_info(notes)')
    .all() as unknown as Array<{ name: string }>;
  if (!noteCols.some((c) => c.name === 'board_id')) {
    database.exec(
      'ALTER TABLE notes ADD COLUMN board_id TEXT REFERENCES boards(id) ON DELETE SET NULL'
    );
  }

  const users = database
    .prepare('SELECT id FROM users')
    .all() as unknown as Array<{ id: string }>;

  const updateColumns = database.prepare(
    'UPDATE kanban_columns SET board_id = ? WHERE user_id = ? AND board_id IS NULL'
  );
  const updateNotes = database.prepare(
    'UPDATE notes SET board_id = ? WHERE user_id = ? AND board_id IS NULL'
  );

  for (const { id: userId } of users) {
    const boardId = ensureDefaultBoard(userId);
    updateColumns.run([boardId, userId]);
    updateNotes.run([boardId, userId]);
  }

  database.exec('CREATE INDEX IF NOT EXISTS idx_notes_board ON notes(board_id)');
  database.exec(
    'CREATE INDEX IF NOT EXISTS idx_kanban_columns_board ON kanban_columns(board_id, position)'
  );
}

/**
 * Adds the `archived` flag to `kanban_columns` for databases created before
 * column archiving existed. New databases get the column from the initial
 * schema; existing ones are patched in place, keeping every current column
 * visible (archived = 0).
 */
function migrateKanbanColumnsArchived(): void {
  const database = getDb();
  const columns = database
    .prepare('PRAGMA table_info(kanban_columns)')
    .all() as unknown as Array<{ name: string }>;
  if (columns.some((c) => c.name === 'archived')) {
    return;
  }
  database.exec('ALTER TABLE kanban_columns ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
}

/**
 * Adds the `images` column (a JSON array of attached-photo data URLs) to the
 * messages table for databases created before photo uploads existed. New
 * databases get the column from the initial schema; existing ones are patched
 * in place with a nullable column.
 */
function migrateMessagesImagesColumn(): void {
  const database = getDb();
  const columns = database
    .prepare('PRAGMA table_info(messages)')
    .all() as unknown as Array<{ name: string }>;
  if (columns.some((c) => c.name === 'images')) {
    return;
  }
  database.exec('ALTER TABLE messages ADD COLUMN images TEXT');
}

/**
 * Converts every primary key (and the user_id foreign keys that reference them)
 * from auto-increment integers to UUID v4 strings.
 *
 * Older databases used `id INTEGER PRIMARY KEY AUTOINCREMENT`. SQLite cannot
 * change a column's type in place, so all three tables are rebuilt once: every
 * row is read, given a freshly generated UUID id, and re-inserted while keeping
 * the user_id -> id relationships intact. Runs after the other migrations, so
 * the schema is always in its latest shape (name, pinned, position, notes)
 * before the rebuild.
 */
function migrateToUuidPrimaryKeys(): void {
  const database = getDb();
  const columns = database
    .prepare('PRAGMA table_info(users)')
    .all() as unknown as Array<{ name: string; type: string }>;
  const idColumn = columns.find((c) => c.name === 'id');
  if (!idColumn || idColumn.type.toUpperCase().includes('TEXT')) {
    return; // already migrated (or table absent)
  }

  const users = database
    .prepare('SELECT id, username, password_hash, created_at FROM users')
    .all() as unknown as Array<{
    id: number;
    username: string;
    password_hash: string;
    created_at: string;
  }>;
  const links = database
    .prepare(
      'SELECT id, user_id, url, name, http_status, last_check, created_at, updated_at, pinned, position FROM links'
    )
    .all() as unknown as Array<{
    id: number;
    user_id: number;
    url: string;
    name: string | null;
    http_status: number | null;
    last_check: string | null;
    created_at: string;
    updated_at: string;
    pinned: number;
    position: number;
  }>;
  const notes = database
    .prepare('SELECT id, user_id, name, content, created_at, updated_at FROM notes')
    .all() as unknown as Array<{
    id: number;
    user_id: number;
    name: string;
    content: string;
    created_at: string;
    updated_at: string;
  }>;

  // Old integer id -> new UUID id, so links/notes can be re-pointed.
  const userIdMap = new Map<number, string>();
  for (const user of users) {
    userIdMap.set(Number(user.id), randomUUID());
  }

  database.exec('PRAGMA foreign_keys = OFF; BEGIN TRANSACTION;');
  try {
    database.exec(`
      DROP TABLE IF EXISTS notes;
      DROP TABLE IF EXISTS links;
      DROP TABLE IF EXISTS users;

      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE links (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        url TEXT NOT NULL,
        name TEXT,
        http_status INTEGER,
        last_check TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        pinned INTEGER NOT NULL DEFAULT 0,
        position INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE notes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);

    const insertUser = database.prepare(
      'INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)'
    );
    for (const user of users) {
      insertUser.run([
        userIdMap.get(Number(user.id))!,
        user.username,
        user.password_hash,
        user.created_at,
      ]);
    }

    const insertLink = database.prepare(
      `INSERT INTO links
        (id, user_id, url, name, http_status, last_check, created_at, updated_at, pinned, position)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const link of links) {
      const newUserId = userIdMap.get(Number(link.user_id));
      if (newUserId === undefined) continue; // orphaned link, drop it
      insertLink.run([
        randomUUID(),
        newUserId,
        link.url,
        link.name,
        link.http_status,
        link.last_check,
        link.created_at,
        link.updated_at,
        link.pinned ?? 0,
        link.position ?? 0,
      ]);
    }

    const insertNote = database.prepare(
      'INSERT INTO notes (id, user_id, name, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const note of notes) {
      const newUserId = userIdMap.get(Number(note.user_id));
      if (newUserId === undefined) continue; // orphaned note, drop it
      insertNote.run([
        randomUUID(),
        newUserId,
        note.name,
        note.content,
        note.created_at,
        note.updated_at,
      ]);
    }

    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_links_user_id ON links(user_id);
      CREATE INDEX IF NOT EXISTS idx_links_user_order ON links(user_id, pinned, position);
      CREATE INDEX IF NOT EXISTS idx_notes_user_id ON notes(user_id);
      CREATE INDEX IF NOT EXISTS idx_notes_user_updated ON notes(user_id, updated_at DESC);
    `);
    database.exec('COMMIT;');
  } catch (err) {
    if (database.inTransaction) database.exec('ROLLBACK;');
    throw err;
  } finally {
    database.exec('PRAGMA foreign_keys = ON;');
  }
}

export function getDb(): Database {
  if (!db) {
    throw new Error('Database not initialized. Call initDatabase() first.');
  }
  return db;
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function toSqlLiteral(value: unknown): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('Cannot export a non-finite database value.');
    }
    return String(value);
  }
  if (typeof value === 'string') {
    return `'${value.replace(/'/g, "''")}'`;
  }
  if (value instanceof Uint8Array) {
    return `X'${Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')}'`;
  }
  throw new Error('Cannot export an unsupported database value.');
}

/** Creates a portable SQLite SQL dump compatible with the Android app. */
export function exportDatabaseSql(): string {
  const database = getDb();
  const lines = [
    '-- DailyPlanner SQL Database Backup',
    `-- Generated at: ${new Date().toISOString()}`,
    '',
    'PRAGMA foreign_keys = OFF;',
    '',
  ];

  for (const table of BACKUP_TABLES) {
    const schema = database.get(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
      [table]
    ) as { sql: string } | null;
    if (!schema?.sql) {
      throw new Error(`Could not export the ${table} table schema.`);
    }

    lines.push(`-- Table: ${table}`);
    lines.push(`DROP TABLE IF EXISTS ${quoteIdentifier(table)};`);
    lines.push(`${schema.sql.replace(/;\s*$/, '')};`);

    const columns = database.all(`PRAGMA table_info(${quoteIdentifier(table)})`) as Array<{
      name: string;
    }>;
    const columnNames = columns.map((column) => column.name);
    if (columnNames.length === 0) {
      throw new Error(`Could not read the ${table} table columns.`);
    }

    const rows = database.all(
      `SELECT * FROM ${quoteIdentifier(table)} ORDER BY rowid`
    ) as Array<Record<string, unknown>>;
    const quotedColumns = columnNames.map(quoteIdentifier).join(', ');
    for (const row of rows) {
      const values = columnNames.map((column) => toSqlLiteral(row[column]));
      lines.push(
        `INSERT INTO ${quoteIdentifier(table)} (${quotedColumns}) VALUES (${values.join(', ')});`
      );
    }
    lines.push('');
  }

  lines.push('', 'PRAGMA foreign_keys = ON;', '');
  return lines.join('\n');
}

function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let quote: "'" | '"' | '`' | ']' | null = null;
  let lineComment = false;
  let blockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    const next = sql[i + 1];

    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (char === quote) {
        if (next === quote && quote !== ']') {
          i += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (char === '-' && next === '-') {
      lineComment = true;
      i += 1;
    } else if (char === '/' && next === '*') {
      blockComment = true;
      i += 1;
    } else if (char === "'" || char === '"' || char === '`') {
      quote = char;
    } else if (char === '[') {
      quote = ']';
    } else if (char === ';') {
      statements.push(sql.slice(start, i + 1));
      start = i + 1;
    }
  }

  const remainder = sql.slice(start);
  if (remainder.trim()) statements.push(remainder);
  if (quote || blockComment) {
    throw new Error('The SQL backup contains an unterminated quoted value or comment.');
  }
  return statements;
}

function stripLeadingSqlComments(statement: string): string {
  let value = statement.trimStart();
  while (value.startsWith('--') || value.startsWith('/*')) {
    if (value.startsWith('--')) {
      const newline = value.indexOf('\n');
      value = newline === -1 ? '' : value.slice(newline + 1).trimStart();
    } else {
      const end = value.indexOf('*/', 2);
      if (end === -1) throw new Error('The SQL backup contains an unterminated comment.');
      value = value.slice(end + 2).trimStart();
    }
  }
  return value;
}

function validateBackupStatement(statement: string): string | null {
  const sql = stripLeadingSqlComments(statement).replace(/;\s*$/, '').trim();
  if (!sql) return null;

  const tableName =
    '(?:"(users|folders|links|boards|kanban_columns|notes)"|`(users|folders|links|boards|kanban_columns|notes)`|\\[(users|folders|links|boards|kanban_columns|notes)\\]|(users|folders|links|boards|kanban_columns|notes))';
  const table = (match: RegExpMatchArray): string =>
    match[1] || match[2] || match[3] || match[4];

  if (/^PRAGMA\s+foreign_keys\s*=\s*(?:ON|OFF)$/i.test(sql)) return null;

  const drop = sql.match(new RegExp(`^DROP\\s+TABLE\\s+IF\\s+EXISTS\\s+${tableName}$`, 'i'));
  if (drop) return table(drop);

  const createTable = sql.match(
    new RegExp(`^CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${tableName}\\s*\\(`, 'i')
  );
  if (createTable) return table(createTable);

  const insert = sql.match(new RegExp(`^INSERT\\s+INTO\\s+${tableName}\\s*\\(`, 'i'));
  if (insert) return table(insert);

  const createIndex = sql.match(
    new RegExp(
      `^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(?:[^\\s]+)\\s+ON\\s+${tableName}\\s*\\(`,
      'i'
    )
  );
  if (createIndex) return table(createIndex);

  throw new Error('The SQL backup contains an unsupported statement.');
}

/** Replaces all local users, links and notes from a DailyPlanner SQL dump. */
export function importDatabaseSql(sql: string): void {
  if (!sql.trimStart().startsWith('-- DailyPlanner SQL Database Backup')) {
    throw new Error('This is not a DailyPlanner SQL backup file.');
  }

  const statements = splitSqlStatements(sql);
  const database = getDb();
  const createdTables = new Set<string>();
  const droppedTables = new Set<string>();
  const validatedStatements = statements.map((statement) => ({
    statement,
    table: validateBackupStatement(statement),
    sql: stripLeadingSqlComments(statement),
  }));

  database.exec('PRAGMA foreign_keys = OFF');
  try {
    database.exec('BEGIN IMMEDIATE');
    for (const { statement, table, sql: statementSql } of validatedStatements) {
      const createdTable = table;
      if (createdTable && /^CREATE\s+TABLE\b/i.test(statementSql)) {
        createdTables.add(createdTable);
      } else if (createdTable && /^DROP\s+TABLE\b/i.test(statementSql)) {
        droppedTables.add(createdTable);
      }
    }

    for (const table of REQUIRED_BACKUP_TABLES) {
      if (!createdTables.has(table)) {
        throw new Error(`The SQL backup is missing the ${table} table.`);
      }
      if (!droppedTables.has(table)) {
        throw new Error(`The SQL backup does not replace the ${table} table.`);
      }
    }

    // `folders` is optional: newer backups include it, older ones predate it.
    // If only one of CREATE/DROP is present the file is malformed.
    if (createdTables.has('folders') !== droppedTables.has('folders')) {
      throw new Error('The SQL backup has an incomplete folders table.');
    }

    // `kanban_columns` is optional too, for the same reason.
    if (createdTables.has('kanban_columns') !== droppedTables.has('kanban_columns')) {
      throw new Error('The SQL backup has an incomplete kanban_columns table.');
    }

    // `boards` is optional too: older backups predate multiple boards.
    if (createdTables.has('boards') !== droppedTables.has('boards')) {
      throw new Error('The SQL backup has an incomplete boards table.');
    }

    for (const table of [...BACKUP_TABLES].reverse()) {
      database.exec(`DELETE FROM ${quoteIdentifier(table)}`);
    }
    for (const { statement, sql: statementSql } of validatedStatements) {
      if (/^(?:DROP\s+TABLE|CREATE\s+TABLE|CREATE\s+(?:UNIQUE\s+)?INDEX)\b/i.test(statementSql)) {
        continue;
      }
      database.exec(statement);
    }

    const requiredColumns: Record<(typeof BACKUP_TABLES)[number], string[]> = {
      users: ['id', 'username', 'password_hash', 'created_at'],
      folders: ['id', 'user_id', 'name', 'parent_id', 'created_at', 'updated_at'],
      links: [
        'id',
        'user_id',
        'url',
        'name',
        'http_status',
        'last_check',
        'created_at',
        'updated_at',
        'pinned',
        'position',
      ],
      kanban_columns: ['id', 'user_id', 'name', 'position', 'created_at', 'updated_at'],
      boards: ['id', 'user_id', 'name', 'position', 'created_at', 'updated_at'],
      notes: ['id', 'user_id', 'name', 'content', 'folder_id', 'created_at', 'updated_at'],
    };
    for (const table of BACKUP_TABLES) {
      const columns = database.all(`PRAGMA table_info(${quoteIdentifier(table)})`) as Array<{
        name: string;
      }>;
      const available = new Set(columns.map((column) => column.name));
      if (requiredColumns[table].some((column) => !available.has(column))) {
        throw new Error(`The SQL backup has an incompatible ${table} table.`);
      }
    }

    database.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);
      CREATE INDEX IF NOT EXISTS idx_folders_user_id ON folders(user_id);
      CREATE INDEX IF NOT EXISTS idx_folders_parent_id ON folders(parent_id);
      CREATE INDEX IF NOT EXISTS idx_boards_user ON boards(user_id, position);
      CREATE INDEX IF NOT EXISTS idx_kanban_columns_user ON kanban_columns(user_id, position);
      CREATE INDEX IF NOT EXISTS idx_links_user_id ON links(user_id);
      CREATE INDEX IF NOT EXISTS idx_links_user_order ON links(user_id, pinned, position);
      CREATE INDEX IF NOT EXISTS idx_notes_user_id ON notes(user_id);
      CREATE INDEX IF NOT EXISTS idx_notes_user_updated ON notes(user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_notes_folder_id ON notes(folder_id);
    `);

    const violations = database.all('PRAGMA foreign_key_check');
    if (violations.length > 0) {
      throw new Error(
        'The SQL backup contains links, notes, or folders for missing users.'
      );
    }
    database.exec('COMMIT');
  } catch (err) {
    if (database.inTransaction) database.exec('ROLLBACK');
    throw err;
  } finally {
    database.exec('PRAGMA foreign_keys = ON');
  }

  // A backup created before the kanban board existed recreates `notes` without
  // `kanban_column_id`/`status`. Patch those columns (and their index) back in.
  migrateNotesKanbanColumns();

  // A backup created before multiple boards existed recreates `kanban_columns`
  // and `notes` without `board_id`. Patch the column in and assign every user's
  // columns/notes to a default board.
  migrateBoards();

  // A backup created before column archiving existed recreates `kanban_columns`
  // without the `archived` flag. Patch it back in so every column is visible.
  migrateKanbanColumnsArchived();
}

export function findUserByUsername(username: string): { id: string; username: string } | null {
  const row = getDb()
    .prepare('SELECT id, username FROM users WHERE username = ?')
    .get([username]) as { id: string; username: string } | null;
  return row ? { id: String(row.id), username: row.username } : null;
}

// ---- Authentication ----

export function registerUser(username: string, password: string): AuthResult {
  if (!username || !password) {
    return { ok: false, error: 'Username and password are required.' };
  }

  const trimmed = String(username).trim();
  if (trimmed.length < 3) {
    return { ok: false, error: 'Username must be at least 3 characters.' };
  }
  if (String(password).length < 4) {
    return { ok: false, error: 'Password must be at least 4 characters.' };
  }

  const database = getDb();
  const existing = database
    .prepare('SELECT id FROM users WHERE username = ?')
    .get([trimmed]);
  if (existing) {
    return { ok: false, error: 'That username is already taken.' };
  }

  const hash = bcrypt.hashSync(String(password), 10);
  const id = randomUUID();
  database
    .prepare('INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)')
    .run([id, trimmed, hash]);

  // Every account starts with one board so the Board tab is immediately usable.
  ensureDefaultBoard(id);

  return { ok: true, user: { id, username: trimmed } };
}

export function loginUser(username: string, password: string): AuthResult {
  if (!username || !password) {
    return { ok: false, error: 'Username and password are required.' };
  }

  const trimmed = String(username).trim();
  const database = getDb();
  const row = database
    .prepare('SELECT id, username, password_hash FROM users WHERE username = ?')
    .get([trimmed]) as UserRow | null;

  if (!row) {
    return { ok: false, error: 'Invalid username or password.' };
  }

  const valid = bcrypt.compareSync(String(password), row.password_hash);
  if (!valid) {
    return { ok: false, error: 'Invalid username or password.' };
  }

  return { ok: true, user: { id: row.id, username: row.username } };
}

// ---- Link CRUD (all scoped to the owning user) ----

function normalizeNullableInt(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function normalizeNullableText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed;
}

export function listLinks(userId: string): LinkListResult {
  const database = getDb();
  const rows = database
    .prepare(`SELECT ${LINK_COLUMNS} FROM links WHERE user_id = ? ORDER BY ${LINK_ORDER}`)
    .all([userId]) as unknown as Link[];
  return { ok: true, links: rows };
}

/**
 * Persists a new manual order for a user's links.
 *
 * `orderedIds` must contain every link the user owns, exactly once, in the order
 * they should appear. A link's `pinned` flag is derived from where it sits in
 * that list: the renderer sends pinned links first, so the first `pinnedCount`
 * ids are marked pinned. `pinnedCount` is passed explicitly rather than guessed
 * so an all-unpinned reorder keeps everything unpinned.
 *
 * The whole update runs in one transaction: either the new order is stored
 * completely or not at all.
 */
export function reorderLinks(
  userId: string,
  orderedIds: string[],
  pinnedCount: number
): LinkListResult {
  const database = getDb();

  const owned = database
    .prepare('SELECT id FROM links WHERE user_id = ?')
    .all([userId]) as unknown as Array<{ id: string }>;
  const ownedIds = new Set(owned.map((r) => r.id));

  // Reject anything that does not describe exactly this user's links.
  if (orderedIds.length !== ownedIds.size) {
    return { ok: false, error: 'Order does not match the number of stored links.' };
  }
  const seen = new Set<string>();
  for (const id of orderedIds) {
    if (!ownedIds.has(id) || seen.has(id)) {
      return { ok: false, error: 'Order contains an unknown or duplicate link.' };
    }
    seen.add(id);
  }
  if (pinnedCount < 0 || pinnedCount > orderedIds.length) {
    return { ok: false, error: 'Invalid pinned count.' };
  }

  database.exec('BEGIN TRANSACTION');
  try {
    const statement = database.prepare(
      'UPDATE links SET pinned = ?, position = ? WHERE id = ? AND user_id = ?'
    );
    orderedIds.forEach((id, index) => {
      const pinned = index < pinnedCount ? 1 : 0;
      statement.run([pinned, index, id, userId]);
    });
    database.exec('COMMIT');
  } catch (err) {
    database.exec('ROLLBACK');
    return { ok: false, error: `Could not save the new order: ${String(err)}` };
  }

  return listLinks(userId);
}

/**
 * Pins or unpins a single link.
 *
 * A newly pinned link is placed at the end of the pinned group (so it appears
 * last among pinned links); an unpinned one goes to the end of the unpinned
 * group. Positions of all links are then normalised to stay consecutive.
 */
export function setLinkPinned(
  userId: string,
  id: string,
  pinned: boolean
): LinkResult {
  const existing = getLink(userId, id);
  if (!existing.ok) {
    return existing;
  }

  const database = getDb();
  database.exec('BEGIN TRANSACTION');
  try {
    database
      .prepare('UPDATE links SET pinned = ?, updated_at = datetime(\'now\') WHERE id = ? AND user_id = ?')
      .run([pinned ? 1 : 0, id, userId]);
    normalisePositions(userId);
    database.exec('COMMIT');
  } catch (err) {
    database.exec('ROLLBACK');
    return { ok: false, error: `Could not update the pinned state: ${String(err)}` };
  }

  return getLink(userId, id);
}

/**
 * Rewrites every position for a user as 0..n-1 in the current display order,
 * keeping the two groups (pinned first) contiguous.
 */
function normalisePositions(userId: string): void {
  const database = getDb();
  const rows = database
    .prepare(`SELECT id FROM links WHERE user_id = ? ORDER BY ${LINK_ORDER}`)
    .all([userId]) as unknown as Array<{ id: string }>;

  const statement = database.prepare(
    'UPDATE links SET position = ? WHERE id = ? AND user_id = ?'
  );
  rows.forEach((row, index) => statement.run([index, row.id, userId]));
}

/** Next free position for a new link, keeping it at the end of its group. */
function nextPosition(userId: string): number {
  const database = getDb();
  const row = database
    .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM links WHERE user_id = ?')
    .get([userId]) as unknown as { next: number };
  return Number(row.next);
}

export function getLink(userId: string, id: string): LinkResult {
  const database = getDb();
  const row = database
    .prepare(`SELECT ${LINK_COLUMNS} FROM links WHERE id = ? AND user_id = ?`)
    .get([id, userId]) as unknown as Link | null;
  if (!row) {
    return { ok: false, error: 'Link not found.' };
  }
  return { ok: true, link: row };
}

export function createLink(userId: string, input: LinkCreateInput): LinkResult {
  // Validate the URL before touching the database.
  const validation = validateUrl(input?.url);
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }
  const url = validation.url;

  const name = normalizeNullableText(input?.name);

  const database = getDb();
  const id = randomUUID();
  database
    .prepare('INSERT INTO links (id, user_id, url, name, position) VALUES (?, ?, ?, ?, ?)')
    .run([id, userId, url, name, nextPosition(userId)]);

  return getLink(userId, id);
}

export function updateLink(
  userId: string,
  id: string,
  input: LinkUpdateInput
): LinkResult {
  const existing = getLink(userId, id);
  if (!existing.ok) {
    return existing;
  }

  // Validate the URL before touching the database.
  const validation = validateUrl(input?.url);
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }
  const url = validation.url;

    const name = normalizeNullableText(input?.name);
  const httpStatus = normalizeNullableInt(input.http_status);
  const lastCheck = normalizeNullableText(input.last_check);

  const database = getDb();
  database
    .prepare(
      `UPDATE links
         SET url = ?, name = ?, http_status = ?, last_check = ?,
             updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    )
    .run([url, name, httpStatus, lastCheck, id, userId]);

  return getLink(userId, id);
}

/**
 * Records the outcome of an HTTP check on a link: stores the status code and
 * sets last_check to the current time. Scoped to the owning user.
 */
export function recordLinkCheck(
  userId: string,
  id: string,
  httpStatus: number | null
): LinkResult {
  const database = getDb();
  const info = database
    .prepare(
      `UPDATE links
         SET http_status = ?, last_check = datetime('now'), updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    )
    .run([httpStatus, id, userId]);

  if (Number(info.changes) === 0) {
    return { ok: false, error: 'Link not found.' };
  }
  return getLink(userId, id);
}

/**
 * Updates only last_check for a link, leaving http_status untouched. Used when
 * an attempt failed for network reasons and we have no new status to record.
 */
export function touchLastCheck(userId: string, id: string): void {
  const database = getDb();
  database
    .prepare(
      `UPDATE links SET last_check = datetime('now'), updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    )
    .run([id, userId]);
}

export function deleteLink(userId: string, id: string): LinkDeleteResult {
  const database = getDb();
  const info = database
    .prepare('DELETE FROM links WHERE id = ? AND user_id = ?')
    .run([id, userId]);

  if (Number(info.changes) === 0) {
    return { ok: false, error: 'Link not found.' };
  }
  return { ok: true, id };
}

// ---- Note CRUD (all scoped to the owning user) ----

const NOTE_COLUMNS =
  'id, user_id, name, content, folder_id, board_id, kanban_column_id, status, created_at, updated_at';

/**
 * Ordering for the notes list: most recently edited first, with id as a stable
 * tiebreaker so two notes saved in the same second never swap places.
 */
const NOTE_ORDER = 'updated_at DESC, id DESC';

/** Result of validating a note's title/body/status, shared by create and update. */
type NoteFields =
  | { ok: true; name: string; content: string; status: NoteStatus }
  | { ok: false; error: string };

/**
 * Validates and normalizes the user-supplied note fields.
 *
 * The title is required (it is how the note is identified in the sidebar); the
 * body may be empty. Both are length-capped so a stray paste cannot bloat the
 * database. Content is stored as-is (leading/trailing whitespace kept) because
 * notes are plain text and formatting matters to the author.
 */
function validateNoteFields(input: {
  name?: unknown;
  content?: unknown;
  status?: unknown;
}): NoteFields {
  const name = String(input?.name ?? '').trim();
  if (name === '') {
    return { ok: false, error: 'Note title is required.' };
  }
  if (name.length > NOTE_NAME_MAX) {
    return { ok: false, error: `Note title must be at most ${NOTE_NAME_MAX} characters.` };
  }

  const rawContent = input?.content;
  const content = rawContent === null || rawContent === undefined ? '' : String(rawContent);
  if (content.length > NOTE_CONTENT_MAX) {
    return { ok: false, error: 'Note content is too long.' };
  }

  const rawStatus = input?.status === undefined || input?.status === null ? NOTE_STATUS_DEFAULT : String(input.status);
  if (!NOTE_STATUSES.includes(rawStatus as NoteStatus)) {
    return { ok: false, error: 'Invalid note status.' };
  }

  return { ok: true, name, content, status: rawStatus as NoteStatus };
}

/**
 * Resolves a caller-supplied folder id to a valid value: `null`/empty means
 * unfiled; otherwise the folder must exist and belong to the same user.
 */
function resolveNoteFolderId(
  userId: string,
  value: unknown
): { ok: true; folderId: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null || value === '') {
    return { ok: true, folderId: null };
  }
  const folder = getFolder(userId, String(value));
  if (!folder.ok) {
    return { ok: false, error: folder.error };
  }
  return { ok: true, folderId: folder.folder.id };
}

/**
 * Resolves a caller-supplied board + column placement to valid values.
 *
 * A note's column determines its board: when a column is given, the board is
 * derived from that column (and must match an explicitly supplied board). With
 * no column, the note lands in the given board's Backlog (or on no board at all
 * when no board is given).
 */
function resolveNoteBoardAndColumn(
  userId: string,
  boardValue: unknown,
  columnValue: unknown
): { ok: true; boardId: string | null; columnId: string | null } | { ok: false; error: string } {
  let boardId: string | null = null;
  if (boardValue !== undefined && boardValue !== null && boardValue !== '') {
    const board = getBoard(userId, String(boardValue));
    if (!board.ok) {
      return { ok: false, error: board.error };
    }
    boardId = board.board.id;
  }

  let columnId: string | null = null;
  if (columnValue !== undefined && columnValue !== null && columnValue !== '') {
    const column = getKanbanColumn(userId, String(columnValue));
    if (!column.ok) {
      return { ok: false, error: column.error };
    }
    columnId = column.column.id;
    if (boardId !== null && column.column.board_id !== boardId) {
      return { ok: false, error: 'Column does not belong to this board.' };
    }
    boardId = column.column.board_id;
  }

  return { ok: true, boardId, columnId };
}

export function listNotes(userId: string): NoteListResult {
  const database = getDb();
  const rows = database
    .prepare(`SELECT ${NOTE_COLUMNS} FROM notes WHERE user_id = ? ORDER BY ${NOTE_ORDER}`)
    .all([userId]) as unknown as Note[];
  return { ok: true, notes: rows };
}

export function getNote(userId: string, id: string): NoteResult {
  const database = getDb();
  const row = database
    .prepare(`SELECT ${NOTE_COLUMNS} FROM notes WHERE id = ? AND user_id = ?`)
    .get([id, userId]) as unknown as Note | null;
  if (!row) {
    return { ok: false, error: 'Note not found.' };
  }
  return { ok: true, note: row };
}

export function createNote(userId: string, input: NoteCreateInput): NoteResult {
  const fields = validateNoteFields(input);
  if (!fields.ok) {
    return { ok: false, error: fields.error };
  }

  const folderId = resolveNoteFolderId(userId, input?.folder_id);
  if (!folderId.ok) {
    return { ok: false, error: folderId.error };
  }

  const placement = resolveNoteBoardAndColumn(userId, input?.board_id, input?.kanban_column_id);
  if (!placement.ok) {
    return { ok: false, error: placement.error };
  }

  const database = getDb();
  const id = randomUUID();
  database
    .prepare(
      'INSERT INTO notes (id, user_id, name, content, folder_id, board_id, kanban_column_id, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run([
      id,
      userId,
      fields.name,
      fields.content,
      folderId.folderId,
      placement.boardId,
      placement.columnId,
      fields.status,
    ]);

  return getNote(userId, id);
}

export function updateNote(
  userId: string,
  id: string,
  input: NoteUpdateInput
): NoteResult {
  const existing = getNote(userId, id);
  if (!existing.ok) {
    return existing;
  }

  const fields = validateNoteFields(input);
  if (!fields.ok) {
    return { ok: false, error: fields.error };
  }

  // `folder_id` is optional on update: omit it to keep the current folder.
  const folderId =
    input?.folder_id === undefined
      ? { ok: true as const, folderId: existing.note.folder_id }
      : resolveNoteFolderId(userId, input.folder_id);
  if (!folderId.ok) {
    return { ok: false, error: folderId.error };
  }

  // `board_id`/`kanban_column_id` are optional on update: omit either to keep
  // the note's current placement, then validate the pair together.
  const boardValue =
    input?.board_id === undefined ? existing.note.board_id : input.board_id;
  const columnValue =
    input?.kanban_column_id === undefined
      ? existing.note.kanban_column_id
      : input.kanban_column_id;
  const placement = resolveNoteBoardAndColumn(userId, boardValue, columnValue);
  if (!placement.ok) {
    return { ok: false, error: placement.error };
  }

  // `status` is optional on update: omit it to keep the current status.
  const status =
    input?.status === undefined ? existing.note.status : fields.status;

  const database = getDb();
  database
    .prepare(
      `UPDATE notes
         SET name = ?, content = ?, folder_id = ?, board_id = ?, kanban_column_id = ?, status = ?,
             updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    )
    .run([
      fields.name,
      fields.content,
      folderId.folderId,
      placement.boardId,
      placement.columnId,
      status,
      id,
      userId,
    ]);

  return getNote(userId, id);
}

export function deleteNote(userId: string, id: string): NoteDeleteResult {
  const database = getDb();
  const info = database
    .prepare('DELETE FROM notes WHERE id = ? AND user_id = ?')
    .run([id, userId]);

  if (Number(info.changes) === 0) {
    return { ok: false, error: 'Note not found.' };
  }
  return { ok: true, id };
}

// ---- Folder CRUD (all scoped to the owning user) ----

const FOLDER_COLUMNS = 'id, user_id, name, parent_id, created_at, updated_at';

/** Folders sort by name (case-insensitive), then id for stability. */
const FOLDER_ORDER = 'name COLLATE NOCASE ASC, id ASC';

function validateFolderName(
  name: unknown
): { ok: true; name: string } | { ok: false; error: string } {
  const trimmed = String(name ?? '').trim();
  if (trimmed === '') {
    return { ok: false, error: 'Folder name is required.' };
  }
  if (trimmed.length > FOLDER_NAME_MAX) {
    return {
      ok: false,
      error: `Folder name must be at most ${FOLDER_NAME_MAX} characters.`,
    };
  }
  return { ok: true, name: trimmed };
}

export function listFolders(userId: string): FolderListResult {
  const database = getDb();
  const rows = database
    .prepare(`SELECT ${FOLDER_COLUMNS} FROM folders WHERE user_id = ? ORDER BY ${FOLDER_ORDER}`)
    .all([userId]) as unknown as Folder[];
  return { ok: true, folders: rows };
}

export function getFolder(userId: string, id: string): FolderResult {
  const database = getDb();
  const row = database
    .prepare(`SELECT ${FOLDER_COLUMNS} FROM folders WHERE id = ? AND user_id = ?`)
    .get([id, userId]) as unknown as Folder | null;
  if (!row) {
    return { ok: false, error: 'Folder not found.' };
  }
  return { ok: true, folder: row };
}

/** The folder id and every descendant id, for move cycle detection. */
function descendantFolderIds(userId: string, id: string): Set<string> {
  const database = getDb();
  const result = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    const children = database
      .prepare('SELECT id FROM folders WHERE parent_id = ? AND user_id = ?')
      .all([current, userId]) as unknown as Array<{ id: string }>;
    for (const child of children) {
      const childId = String(child.id);
      if (!result.has(childId)) {
        result.add(childId);
        stack.push(childId);
      }
    }
  }
  return result;
}

export function createFolder(
  userId: string,
  name: unknown,
  parentId: string | null
): FolderResult {
  const validated = validateFolderName(name);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  let parent: string | null = null;
  if (parentId !== null && parentId !== undefined && parentId !== '') {
    const existing = getFolder(userId, String(parentId));
    if (!existing.ok) {
      return { ok: false, error: existing.error };
    }
    parent = existing.folder.id;
  }

  const database = getDb();
  const id = randomUUID();
  database
    .prepare('INSERT INTO folders (id, user_id, name, parent_id) VALUES (?, ?, ?, ?)')
    .run([id, userId, validated.name, parent]);

  return getFolder(userId, id);
}

export function renameFolder(userId: string, id: string, name: unknown): FolderResult {
  const existing = getFolder(userId, id);
  if (!existing.ok) {
    return existing;
  }
  const validated = validateFolderName(name);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const database = getDb();
  database
    .prepare(
      "UPDATE folders SET name = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?"
    )
    .run([validated.name, id, userId]);

  return getFolder(userId, id);
}

export function moveFolder(
  userId: string,
  id: string,
  parentId: string | null
): FolderResult {
  const existing = getFolder(userId, id);
  if (!existing.ok) {
    return existing;
  }

  let parent: string | null = null;
  if (parentId === undefined || parentId === null || parentId === '') {
    parent = null;
  } else {
    const target = getFolder(userId, String(parentId));
    if (!target.ok) {
      return { ok: false, error: target.error };
    }
    parent = target.folder.id;
  }

  // A folder must never contain itself or one of its descendants.
  if (parent !== null) {
    if (parent === id) {
      return { ok: false, error: 'A folder cannot be moved into itself.' };
    }
    if (descendantFolderIds(userId, id).has(parent)) {
      return {
        ok: false,
        error: 'A folder cannot be moved into one of its own subfolders.',
      };
    }
  }

  const database = getDb();
  database
    .prepare(
      "UPDATE folders SET parent_id = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?"
    )
    .run([parent, id, userId]);

  return getFolder(userId, id);
}

/**
 * Deletes a folder. Subfolders are removed recursively (ON DELETE CASCADE);
 * notes inside the folder or any removed subfolder are un-filed, not deleted
 * (ON DELETE SET NULL).
 */
export function deleteFolder(userId: string, id: string): FolderDeleteResult {
  const existing = getFolder(userId, id);
  if (!existing.ok) {
    return { ok: false, error: existing.error };
  }

  const database = getDb();
  database.prepare('DELETE FROM folders WHERE id = ? AND user_id = ?').run([id, userId]);
  return { ok: true, id };
}

// ---- Board CRUD (all scoped to the owning user) ----

const BOARD_COLUMNS = 'id, user_id, name, position, created_at, updated_at';

/** Boards sort by position (lower first), then id for stability. */
const BOARD_ORDER = 'position ASC, id ASC';

/** Name of the board every user starts with (and the pre-boards migration). */
const DEFAULT_BOARD_NAME = 'My Board';

function validateBoardName(
  name: unknown
): { ok: true; name: string } | { ok: false; error: string } {
  const trimmed = String(name ?? '').trim();
  if (trimmed === '') {
    return { ok: false, error: 'Board name is required.' };
  }
  if (trimmed.length > BOARD_NAME_MAX) {
    return {
      ok: false,
      error: `Board name must be at most ${BOARD_NAME_MAX} characters.`,
    };
  }
  return { ok: true, name: trimmed };
}

/** Next free position for a new board, keeping it last. */
function nextBoardPosition(userId: string): number {
  const database = getDb();
  const row = database
    .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM boards WHERE user_id = ?')
    .get([userId]) as unknown as { next: number };
  return Number(row.next);
}

export function listBoards(userId: string): BoardListResult {
  const database = getDb();
  const rows = database
    .prepare(`SELECT ${BOARD_COLUMNS} FROM boards WHERE user_id = ? ORDER BY ${BOARD_ORDER}`)
    .all([userId]) as unknown as Board[];
  return { ok: true, boards: rows };
}

export function getBoard(userId: string, id: string): BoardResult {
  const database = getDb();
  const row = database
    .prepare(`SELECT ${BOARD_COLUMNS} FROM boards WHERE id = ? AND user_id = ?`)
    .get([id, userId]) as unknown as Board | null;
  if (!row) {
    return { ok: false, error: 'Board not found.' };
  }
  return { ok: true, board: row };
}

export function createBoard(userId: string, input: BoardCreateInput): BoardResult {
  const validated = validateBoardName(input?.name);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const database = getDb();
  const id = randomUUID();
  database
    .prepare('INSERT INTO boards (id, user_id, name, position) VALUES (?, ?, ?, ?)')
    .run([id, userId, validated.name, nextBoardPosition(userId)]);

  return getBoard(userId, id);
}

export function renameBoard(
  userId: string,
  id: string,
  input: BoardUpdateInput
): BoardResult {
  const existing = getBoard(userId, id);
  if (!existing.ok) {
    return existing;
  }
  const validated = validateBoardName(input?.name);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const database = getDb();
  database
    .prepare(
      "UPDATE boards SET name = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?"
    )
    .run([validated.name, id, userId]);

  return getBoard(userId, id);
}

/**
 * Deletes a board. Its columns are removed with it (ON DELETE CASCADE); its
 * notes are simply detached from the board (ON DELETE SET NULL), never deleted.
 */
export function deleteBoard(userId: string, id: string): BoardDeleteResult {
  const existing = getBoard(userId, id);
  if (!existing.ok) {
    return { ok: false, error: existing.error };
  }

  const database = getDb();
  database.prepare('DELETE FROM boards WHERE id = ? AND user_id = ?').run([id, userId]);
  return { ok: true, id };
}

/**
 * Persists the manual order of a user's boards. `orderedIds` must list every
 * board the user owns, exactly once, in the new order.
 */
export function reorderBoards(
  userId: string,
  orderedIds: string[]
): BoardReorderResult {
  const database = getDb();

  const owned = database
    .prepare('SELECT id FROM boards WHERE user_id = ?')
    .all([userId]) as unknown as Array<{ id: string }>;
  const ownedIds = new Set(owned.map((r) => r.id));

  if (orderedIds.length !== ownedIds.size) {
    return { ok: false, error: 'Order does not match the number of stored boards.' };
  }
  const seen = new Set<string>();
  for (const id of orderedIds) {
    if (!ownedIds.has(id) || seen.has(id)) {
      return { ok: false, error: 'Order contains an unknown or duplicate board.' };
    }
    seen.add(id);
  }

  database.exec('BEGIN TRANSACTION');
  try {
    const statement = database.prepare(
      'UPDATE boards SET position = ? WHERE id = ? AND user_id = ?'
    );
    orderedIds.forEach((id, index) => statement.run([index, id, userId]));
    database.exec('COMMIT');
  } catch (err) {
    database.exec('ROLLBACK');
    return { ok: false, error: `Could not save the new order: ${String(err)}` };
  }

  return listBoards(userId);
}

/** Ensures a user has at least one board; returns its id (creating if needed). */
function ensureDefaultBoard(userId: string): string {
  const database = getDb();
  const existing = database
    .prepare('SELECT id FROM boards WHERE user_id = ? ORDER BY position ASC, id ASC LIMIT 1')
    .get([userId]) as unknown as { id: string } | undefined;
  if (existing) return String(existing.id);

  const id = randomUUID();
  database
    .prepare('INSERT INTO boards (id, user_id, name, position) VALUES (?, ?, ?, ?)')
    .run([id, userId, DEFAULT_BOARD_NAME, 0]);
  return id;
}

// ---- Kanban column CRUD (all scoped to the owning user + board) ----

const KANBAN_COLUMN_COLUMNS = 'id, user_id, board_id, name, position, archived, created_at, updated_at';

/** Columns sort by position (lower first), then id for stability. */
const KANBAN_COLUMN_ORDER = 'position ASC, id ASC';

function validateKanbanColumnName(
  name: unknown
): { ok: true; name: string } | { ok: false; error: string } {
  const trimmed = String(name ?? '').trim();
  if (trimmed === '') {
    return { ok: false, error: 'Column name is required.' };
  }
  if (trimmed.length > KANBAN_COLUMN_NAME_MAX) {
    return {
      ok: false,
      error: `Column name must be at most ${KANBAN_COLUMN_NAME_MAX} characters.`,
    };
  }
  return { ok: true, name: trimmed };
}

export function listKanbanColumns(userId: string, boardId: string): KanbanColumnListResult {
  const database = getDb();
  const rows = database
    .prepare(
      `SELECT ${KANBAN_COLUMN_COLUMNS} FROM kanban_columns WHERE user_id = ? AND board_id = ? AND archived = 0 ORDER BY ${KANBAN_COLUMN_ORDER}`
    )
    .all([userId, boardId]) as unknown as KanbanColumn[];
  return { ok: true, columns: rows };
}

/** Lists a board's archived columns (hidden from the board but kept in the DB). */
export function listArchivedKanbanColumns(userId: string, boardId: string): KanbanColumnListResult {
  const database = getDb();
  const rows = database
    .prepare(
      `SELECT ${KANBAN_COLUMN_COLUMNS} FROM kanban_columns WHERE user_id = ? AND board_id = ? AND archived = 1 ORDER BY ${KANBAN_COLUMN_ORDER}`
    )
    .all([userId, boardId]) as unknown as KanbanColumn[];
  return { ok: true, columns: rows };
}

export function getKanbanColumn(userId: string, id: string): KanbanColumnResult {
  const database = getDb();
  const row = database
    .prepare(`SELECT ${KANBAN_COLUMN_COLUMNS} FROM kanban_columns WHERE id = ? AND user_id = ?`)
    .get([id, userId]) as unknown as KanbanColumn | null;
  if (!row) {
    return { ok: false, error: 'Column not found.' };
  }
  return { ok: true, column: row };
}

/** Next free position for a new column, keeping it at the far right. */
function nextKanbanColumnPosition(userId: string, boardId: string): number {
  const database = getDb();
  const row = database
    .prepare(
      'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM kanban_columns WHERE user_id = ? AND board_id = ?'
    )
    .get([userId, boardId]) as unknown as { next: number };
  return Number(row.next);
}

export function createKanbanColumn(
  userId: string,
  input: KanbanColumnCreateInput
): KanbanColumnResult {
  const validated = validateKanbanColumnName(input?.name);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  // The board must exist and belong to the user.
  const board = getBoard(userId, input?.board_id);
  if (!board.ok) {
    return { ok: false, error: board.error };
  }

  const database = getDb();
  const id = randomUUID();
  database
    .prepare(
      'INSERT INTO kanban_columns (id, user_id, board_id, name, position) VALUES (?, ?, ?, ?, ?)'
    )
    .run([id, userId, board.board.id, validated.name, nextKanbanColumnPosition(userId, board.board.id)]);

  return getKanbanColumn(userId, id);
}

export function renameKanbanColumn(
  userId: string,
  id: string,
  input: KanbanColumnUpdateInput
): KanbanColumnResult {
  const existing = getKanbanColumn(userId, id);
  if (!existing.ok) {
    return existing;
  }
  const validated = validateKanbanColumnName(input?.name);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const database = getDb();
  database
    .prepare(
      "UPDATE kanban_columns SET name = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?"
    )
    .run([validated.name, id, userId]);

  return getKanbanColumn(userId, id);
}

/**
 * Archives a column. The column and all of its notes stay in the database, but
 * the column is no longer listed on the board (its notes are only reachable by
 * unarchiving the column).
 */
export function archiveKanbanColumn(userId: string, id: string): KanbanColumnResult {
  const existing = getKanbanColumn(userId, id);
  if (!existing.ok) {
    return existing;
  }

  const database = getDb();
  database
    .prepare(
      "UPDATE kanban_columns SET archived = 1, updated_at = datetime('now') WHERE id = ? AND user_id = ?"
    )
    .run([id, userId]);

  return getKanbanColumn(userId, id);
}

/** Restores an archived column back onto the board at the far right. */
export function unarchiveKanbanColumn(userId: string, id: string): KanbanColumnResult {
  const existing = getKanbanColumn(userId, id);
  if (!existing.ok) {
    return existing;
  }

  const database = getDb();
  database
    .prepare(
      "UPDATE kanban_columns SET archived = 0, position = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?"
    )
    .run([nextKanbanColumnPosition(userId, existing.column.board_id), id, userId]);

  return getKanbanColumn(userId, id);
}

/**
 * Deletes a kanban column. Its notes are moved back to the Backlog
 * (ON DELETE SET NULL), never deleted.
 */
export function deleteKanbanColumn(userId: string, id: string): KanbanColumnDeleteResult {
  const existing = getKanbanColumn(userId, id);
  if (!existing.ok) {
    return { ok: false, error: existing.error };
  }

  const database = getDb();
  database.prepare('DELETE FROM kanban_columns WHERE id = ? AND user_id = ?').run([id, userId]);
  return { ok: true, id };
}

/**
 * Persists a drag-and-drop order for a board's columns.
 *
 * `orderedIds` must list every column on the board, exactly once, in the new
 * left-to-right order. The whole update runs in one transaction.
 */
export function reorderKanbanColumns(
  userId: string,
  boardId: string,
  orderedIds: string[]
): KanbanColumnReorderResult {
  const database = getDb();

  const owned = database
    .prepare('SELECT id FROM kanban_columns WHERE user_id = ? AND board_id = ? AND archived = 0')
    .all([userId, boardId]) as unknown as Array<{ id: string }>;
  const ownedIds = new Set(owned.map((r) => r.id));

  if (orderedIds.length !== ownedIds.size) {
    return { ok: false, error: 'Order does not match the number of stored columns.' };
  }
  const seen = new Set<string>();
  for (const id of orderedIds) {
    if (!ownedIds.has(id) || seen.has(id)) {
      return { ok: false, error: 'Order contains an unknown or duplicate column.' };
    }
    seen.add(id);
  }

  database.exec('BEGIN TRANSACTION');
  try {
    const statement = database.prepare(
      'UPDATE kanban_columns SET position = ? WHERE id = ? AND user_id = ?'
    );
    orderedIds.forEach((id, index) => statement.run([index, id, userId]));
    database.exec('COMMIT');
  } catch (err) {
    database.exec('ROLLBACK');
    return { ok: false, error: `Could not save the new order: ${String(err)}` };
  }

  return listKanbanColumns(userId, boardId);
}

// ---- AI conversations & messages ----

const CONVERSATION_COLUMNS = 'id, user_id, title, source_note_id, created_at, updated_at';
const MESSAGE_COLUMNS = 'id, conversation_id, role, content, images, tool_calls, tool_call_id, tool_name, created_at';

interface ConversationRow {
  id: string;
  user_id: string;
  title: string | null;
  source_note_id: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  images: string | null;
  tool_calls: string | null;
  tool_call_id: string | null;
  tool_name: string | null;
  created_at: string;
}

function toConversation(row: ConversationRow): Conversation {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: row.title,
    sourceNoteId: row.source_note_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toolCallsToJson(calls: ToolCall[]): string | null {
  if (calls.length === 0) return null;
  return JSON.stringify(
    calls.map((call) => ({
      id: call.id,
      name: call.name,
      arguments: call.arguments,
    }))
  );
}

function toolCallsFromJson(json: string | null): ToolCall[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as Array<{
      id: unknown;
      name: unknown;
      arguments: unknown;
    }>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (c): c is { id: string; name: string; arguments: string } =>
          typeof c?.id === 'string' &&
          typeof c?.name === 'string' &&
          typeof c?.arguments === 'string'
      )
      .map((c) => ({ id: c.id, name: c.name, arguments: c.arguments }));
  } catch {
    return [];
  }
}

/** Serialises attached photo data URLs to the `images` column (or null). */
function imagesToJson(images: string[]): string | null {
  if (images.length === 0) return null;
  return JSON.stringify(images);
}

/** Parses the `images` column back into a list of data URLs. */
function imagesFromJson(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((url): url is string => typeof url === 'string');
  } catch {
    return [];
  }
}

function toAiMessage(row: MessageRow): AiMessage {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    role: row.role as AiMessage['role'],
    content: row.content,
    images: imagesFromJson(row.images),
    toolCalls: toolCallsFromJson(row.tool_calls),
    toolCallId: row.tool_call_id,
    toolName: row.tool_name,
    createdAt: row.created_at,
  };
}

export function listConversations(userId: string): AiConversationListResult {
  const database = getDb();
  const rows = database
    .prepare(
      `SELECT ${CONVERSATION_COLUMNS} FROM conversations WHERE user_id = ? ORDER BY updated_at DESC`
    )
    .all([userId]) as unknown as ConversationRow[];
  return { ok: true, conversations: rows.map(toConversation) };
}

export function getConversation(userId: string, id: string): AiConversationResult {
  const database = getDb();
  const row = database
    .prepare(`SELECT ${CONVERSATION_COLUMNS} FROM conversations WHERE id = ? AND user_id = ?`)
    .get([id, userId]) as unknown as ConversationRow | null;
  if (!row) return { ok: false, error: 'Conversation not found.' };
  return { ok: true, conversation: toConversation(row) };
}

export function createConversation(
  userId: string,
  sourceNoteId: string | null = null
): AiConversationResult {
  const database = getDb();
  const id = randomUUID();
  database
    .prepare(
      'INSERT INTO conversations (id, user_id, title, source_note_id) VALUES (?, ?, ?, ?)'
    )
    .run([id, userId, null, sourceNoteId]);
  return getConversation(userId, id);
}

export function renameConversation(
  userId: string,
  id: string,
  title: string
): AiConversationResult {
  const database = getDb();
  const info = database
    .prepare(
      "UPDATE conversations SET title = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?"
    )
    .run([title, id, userId]);
  if (Number(info.changes) === 0) return { ok: false, error: 'Conversation not found.' };
  return getConversation(userId, id);
}

export function touchConversation(userId: string, id: string): void {
  const database = getDb();
  database
    .prepare(
      "UPDATE conversations SET updated_at = datetime('now') WHERE id = ? AND user_id = ?"
    )
    .run([id, userId]);
}

export function deleteConversation(userId: string, id: string): { ok: true } | { ok: false; error: string } {
  const database = getDb();
  const info = database
    .prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?')
    .run([id, userId]);
  if (Number(info.changes) === 0) return { ok: false, error: 'Conversation not found.' };
  return { ok: true };
}

export function listMessages(conversationId: string): AiMessageListResult {
  const database = getDb();
  const rows = database
    .prepare(
      `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE conversation_id = ? ORDER BY rowid ASC`
    )
    .all([conversationId]) as unknown as MessageRow[];
  return { ok: true, messages: rows.map(toAiMessage) };
}

export function appendMessage(message: AiMessage): void {
  const database = getDb();
  database
    .prepare(
      `INSERT INTO messages
        (id, conversation_id, role, content, images, tool_calls, tool_call_id, tool_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run([
      message.id,
      message.conversationId,
      message.role,
      message.content,
      imagesToJson(message.images),
      toolCallsToJson(message.toolCalls),
      message.toolCallId,
      message.toolName,
      message.createdAt,
    ]);
}

export function messageCount(conversationId: string): number {
  const database = getDb();
  const row = database
    .prepare('SELECT COUNT(*) AS count FROM messages WHERE conversation_id = ?')
    .get([conversationId]) as unknown as { count: number };
  return Number(row.count);
}
