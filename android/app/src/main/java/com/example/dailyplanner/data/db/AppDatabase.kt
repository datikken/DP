package com.example.dailyplanner.data.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import java.util.UUID

@Database(
    entities = [UserEntity::class, LinkEntity::class, NoteEntity::class, ConversationEntity::class, MessageEntity::class],
    version = 8,
    exportSchema = false
)
abstract class AppDatabase : RoomDatabase() {

    abstract fun userDao(): UserDao
    abstract fun linkDao(): LinkDao
    abstract fun noteDao(): NoteDao
    abstract fun conversationDao(): ConversationDao
    abstract fun messageDao(): MessageDao

    companion object {
        @Volatile
        private var instance: AppDatabase? = null

        fun get(context: Context): AppDatabase =
            instance ?: synchronized(this) {
                instance ?: build(context.applicationContext).also { instance = it }
            }

        private fun build(context: Context): AppDatabase =
            Room.databaseBuilder(context, AppDatabase::class.java, "app.db")
                // Replicate the original migration chain:
                //  v1: url_short NOT NULL
                //  v2: url_short nullable, added pinned + position
                //  v3: url_short renamed to name
                //  v4: added the notes table
                //  v5: primary keys become UUID v4 strings
                //  v6: added the AI conversations + messages tables
                //  v7: conversations gain an optional source_note_id
                //  v8: messages gain an `images` column (attached-photo data URLs)
                .addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4, MIGRATION_4_5, MIGRATION_5_6, MIGRATION_6_7, MIGRATION_7_8)
                .build()
    }
}

/**
 * v1 -> v2: the short URL became optional (nullable) and manual ordering was
 * introduced. SQLite cannot drop a NOT NULL constraint in place, so the table
 * is rebuilt once; existing rows get pinned = 0 and a position backfilled from
 * their current id order.
 */
private val MIGRATION_1_2 = object : Migration(1, 2) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL(
            """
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
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            INSERT INTO links_new (id, user_id, url, url_short, http_status, last_check, created_at, updated_at)
            SELECT id, user_id, url, url_short, http_status, last_check, created_at, updated_at FROM links
            """.trimIndent()
        )
        db.execSQL("DROP TABLE links")
        db.execSQL("ALTER TABLE links_new RENAME TO links")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_links_user_id ON links(user_id)")

        db.execSQL("ALTER TABLE links ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0")
        db.execSQL("ALTER TABLE links ADD COLUMN position INTEGER NOT NULL DEFAULT 0")

        // Backfill distinct consecutive positions in the current display order.
        val cursor = db.query(
            "SELECT id FROM links ORDER BY created_at DESC, id DESC"
        )
        val ids = mutableListOf<Long>()
        cursor.use {
            while (it.moveToNext()) ids.add(it.getLong(0))
        }
        ids.forEachIndexed { index, id ->
            db.execSQL("UPDATE links SET position = ? WHERE id = ?", arrayOf<Any>(index, id))
        }
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_links_user_order ON links(user_id, pinned, position)"
        )
    }
}

/** v2 -> v3: rename the `url_short` column to `name`. */
private val MIGRATION_2_3 = object : Migration(2, 3) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE links RENAME COLUMN url_short TO name")
    }
}

/**
 * v3 -> v4: add the `notes` table (same schema as the desktop app) plus the
 * indexes used to list a user's notes newest-first. Existing links are untouched.
 */
private val MIGRATION_3_4 = object : Migration(3, 4) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS notes (
              id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
              user_id INTEGER NOT NULL,
              name TEXT NOT NULL,
              content TEXT NOT NULL DEFAULT '',
              created_at TEXT NOT NULL DEFAULT (datetime('now')),
              updated_at TEXT NOT NULL DEFAULT (datetime('now')),
              FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS index_notes_user_id ON notes(user_id)")
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_notes_user_id_updated_at ON notes(user_id, updated_at)"
        )
    }
}

/**
 * v4 -> v5: convert every primary key (and the `user_id` foreign keys that
 * reference them) from auto-increment integers to UUID v4 strings.
 *
 * SQLite cannot change a column's type in place, so all three tables are
 * rebuilt: each row is read, assigned a freshly generated UUID, and re-inserted
 * while preserving the user_id -> id relationships.
 */
private val MIGRATION_4_5 = object : Migration(4, 5) {
    override fun migrate(db: SupportSQLiteDatabase) {
        // Read the existing rows before dropping anything.
        val users = mutableListOf<Array<Any?>>()
        db.query("SELECT id, username, password_hash, created_at FROM users").use { cursor ->
            while (cursor.moveToNext()) {
                users.add(
                    arrayOf(
                        cursor.getLong(0),
                        cursor.getString(1),
                        cursor.getString(2),
                        cursor.getString(3)
                    )
                )
            }
        }

        val links = mutableListOf<Array<Any?>>()
        db.query(
            "SELECT id, user_id, url, name, http_status, last_check, created_at, updated_at, pinned, position FROM links"
        ).use { cursor ->
            while (cursor.moveToNext()) {
                links.add(
                    arrayOf(
                        cursor.getLong(0),
                        cursor.getLong(1),
                        cursor.getString(2),
                        if (cursor.isNull(3)) null else cursor.getString(3),
                        if (cursor.isNull(4)) null else cursor.getInt(4),
                        if (cursor.isNull(5)) null else cursor.getString(5),
                        cursor.getString(6),
                        cursor.getString(7),
                        cursor.getInt(8),
                        cursor.getInt(9)
                    )
                )
            }
        }

        val notes = mutableListOf<Array<Any?>>()
        db.query(
            "SELECT id, user_id, name, content, created_at, updated_at FROM notes"
        ).use { cursor ->
            while (cursor.moveToNext()) {
                notes.add(
                    arrayOf(
                        cursor.getLong(0),
                        cursor.getLong(1),
                        cursor.getString(2),
                        cursor.getString(3),
                        cursor.getString(4),
                        cursor.getString(5)
                    )
                )
            }
        }

        db.execSQL("PRAGMA foreign_keys = OFF")
        try {
            db.execSQL("DROP TABLE IF EXISTS notes")
            db.execSQL("DROP TABLE IF EXISTS links")
            db.execSQL("DROP TABLE IF EXISTS users")

            db.execSQL(
                """
                CREATE TABLE users (
                  id TEXT PRIMARY KEY NOT NULL,
                  username TEXT NOT NULL,
                  password_hash TEXT NOT NULL,
                  created_at TEXT NOT NULL
                )
                """.trimIndent()
            )
            db.execSQL(
                """
                CREATE TABLE links (
                  id TEXT PRIMARY KEY NOT NULL,
                  user_id TEXT NOT NULL,
                  url TEXT NOT NULL,
                  name TEXT,
                  http_status INTEGER,
                  last_check TEXT,
                  created_at TEXT NOT NULL,
                  updated_at TEXT NOT NULL,
                  pinned INTEGER NOT NULL,
                  position INTEGER NOT NULL,
                  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                )
                """.trimIndent()
            )
            db.execSQL(
                """
                CREATE TABLE notes (
                  id TEXT PRIMARY KEY NOT NULL,
                  user_id TEXT NOT NULL,
                  name TEXT NOT NULL,
                  content TEXT NOT NULL,
                  created_at TEXT NOT NULL,
                  updated_at TEXT NOT NULL,
                  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                )
                """.trimIndent()
            )

            val userIdMap = mutableMapOf<Long, String>()
            for (user in users) {
                userIdMap[user[0] as Long] = UUID.randomUUID().toString()
            }

            for (user in users) {
                db.execSQL(
                    "INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)",
                    arrayOf(userIdMap[user[0] as Long], user[1], user[2], user[3])
                )
            }

            for (link in links) {
                val newUserId = userIdMap[link[1] as Long] ?: continue
                db.execSQL(
                    "INSERT INTO links (id, user_id, url, name, http_status, last_check, created_at, updated_at, pinned, position) " +
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    arrayOf(
                        UUID.randomUUID().toString(),
                        newUserId,
                        link[2],
                        link[3],
                        link[4],
                        link[5],
                        link[6],
                        link[7],
                        link[8],
                        link[9]
                    )
                )
            }

            for (note in notes) {
                val newUserId = userIdMap[note[1] as Long] ?: continue
                db.execSQL(
                    "INSERT INTO notes (id, user_id, name, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                    arrayOf(
                        UUID.randomUUID().toString(),
                        newUserId,
                        note[2],
                        note[3],
                        note[4],
                        note[5]
                    )
                )
            }

            db.execSQL(
                "CREATE UNIQUE INDEX IF NOT EXISTS index_users_username ON users(username)"
            )
            db.execSQL("CREATE INDEX IF NOT EXISTS index_links_user_id ON links(user_id)")
            db.execSQL(
                "CREATE INDEX IF NOT EXISTS index_links_user_id_pinned_position ON links(user_id, pinned, position)"
            )
            db.execSQL("CREATE INDEX IF NOT EXISTS index_notes_user_id ON notes(user_id)")
            db.execSQL(
                "CREATE INDEX IF NOT EXISTS index_notes_user_id_updated_at ON notes(user_id, updated_at)"
            )
        } finally {
            db.execSQL("PRAGMA foreign_keys = ON")
        }
    }
}

/**
 * v5 -> v6: add the AI conversation + message tables (append-only chat log,
 * mirroring the harness "session log"). Both use UUID string primary keys and
 * cascade on delete from their parent.
 */
private val MIGRATION_5_6 = object : Migration(5, 6) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS conversations (
              id TEXT PRIMARY KEY NOT NULL,
              user_id TEXT NOT NULL,
              title TEXT,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL,
              FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """.trimIndent()
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_conversations_user_id ON conversations(user_id)"
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_conversations_user_id_updated_at ON conversations(user_id, updated_at)"
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS messages (
              id TEXT PRIMARY KEY NOT NULL,
              conversation_id TEXT NOT NULL,
              role TEXT NOT NULL,
              content TEXT NOT NULL,
              tool_calls TEXT,
              tool_call_id TEXT,
              tool_name TEXT,
              created_at INTEGER NOT NULL,
              FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
            )
            """.trimIndent()
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_messages_conversation_id ON messages(conversation_id)"
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_messages_conversation_id_created_at ON messages(conversation_id, created_at)"
        )
    }
}

/**
 * v6 -> v7: conversations may remember the note a chat was launched from, so
 * the AI screen can offer "Update note" instead of only "Save to note".
 */
private val MIGRATION_6_7 = object : Migration(6, 7) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE conversations ADD COLUMN source_note_id TEXT")
    }
}

/**
 * v7 -> v8: messages may carry attached-photo data URLs (a JSON array string),
 * mirroring the desktop app's `images` column. Existing rows stay null.
 */
private val MIGRATION_7_8 = object : Migration(7, 8) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE messages ADD COLUMN images TEXT")
    }
}

