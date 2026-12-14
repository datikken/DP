import { app } from 'electron';
import { randomUUID } from 'node:crypto';

import * as fs from 'fs';
import * as path from 'path';
import { Database } from 'node-sqlite3-wasm';
import bcrypt from 'bcryptjs';
import type {
  AuthResult,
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
  NoteUpdateInput,
} from './types';
import { NOTE_CONTENT_MAX, NOTE_NAME_MAX } from './types';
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

const BACKUP_TABLES = ['users', 'links', 'notes'] as const;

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

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_notes_user_id ON notes(user_id);
    CREATE INDEX IF NOT EXISTS idx_notes_user_updated ON notes(user_id, updated_at DESC);
  `);

  migrateLinksUrlShortNullable();
  migrateLinksPinnedAndPosition();
  migrateLinksRenameShortUrlToName();
  migrateToUuidPrimaryKeys();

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

function getDb(): Database {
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

  const tableName = '(?:"(users|links|notes)"|`(users|links|notes)`|\\[(users|links|notes)\\]|(users|links|notes))';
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

    for (const table of BACKUP_TABLES) {
      if (!createdTables.has(table)) {
        throw new Error(`The SQL backup is missing the ${table} table.`);
      }
      if (!droppedTables.has(table)) {
        throw new Error(`The SQL backup does not replace the ${table} table.`);
      }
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
      notes: ['id', 'user_id', 'name', 'content', 'created_at', 'updated_at'],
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
      CREATE INDEX IF NOT EXISTS idx_links_user_id ON links(user_id);
      CREATE INDEX IF NOT EXISTS idx_links_user_order ON links(user_id, pinned, position);
      CREATE INDEX IF NOT EXISTS idx_notes_user_id ON notes(user_id);
      CREATE INDEX IF NOT EXISTS idx_notes_user_updated ON notes(user_id, updated_at DESC);
    `);

    const violations = database.all('PRAGMA foreign_key_check');
    if (violations.length > 0) {
      throw new Error('The SQL backup contains links or notes for missing users.');
    }
    database.exec('COMMIT');
  } catch (err) {
    if (database.inTransaction) database.exec('ROLLBACK');
    throw err;
  } finally {
    database.exec('PRAGMA foreign_keys = ON');
  }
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

const NOTE_COLUMNS = 'id, user_id, name, content, created_at, updated_at';

/**
 * Ordering for the notes list: most recently edited first, with id as a stable
 * tiebreaker so two notes saved in the same second never swap places.
 */
const NOTE_ORDER = 'updated_at DESC, id DESC';

/** Result of validating a note's title/body, shared by create and update. */
type NoteFields = { ok: true; name: string; content: string } | { ok: false; error: string };

/**
 * Validates and normalizes the user-supplied note fields.
 *
 * The title is required (it is how the note is identified in the sidebar); the
 * body may be empty. Both are length-capped so a stray paste cannot bloat the
 * database. Content is stored as-is (leading/trailing whitespace kept) because
 * notes are plain text and formatting matters to the author.
 */
function validateNoteFields(input: { name?: unknown; content?: unknown }): NoteFields {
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

  return { ok: true, name, content };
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

  const database = getDb();
  const id = randomUUID();
  database
    .prepare('INSERT INTO notes (id, user_id, name, content) VALUES (?, ?, ?, ?)')
    .run([id, userId, fields.name, fields.content]);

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

  const database = getDb();
  database
    .prepare(
      `UPDATE notes
         SET name = ?, content = ?, updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    )
    .run([fields.name, fields.content, id, userId]);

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
