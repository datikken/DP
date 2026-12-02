package com.example.dailyplanner.data.db

import android.content.Context
import android.net.Uri
import java.io.BufferedReader
import java.io.InputStreamReader
import java.lang.Exception

object DatabaseSqlHelper {

    fun exportSql(db: AppDatabase): String {
        val sb = StringBuilder()
        val sqliteDb = db.openHelper.writableDatabase

        sb.append("-- DailyPlanner SQL Database Backup\n")
        sb.append("-- Generated at: ${System.currentTimeMillis()}\n\n")
        sb.append("PRAGMA foreign_keys = OFF;\n\n")

        val tables = listOf("users", "links", "notes")
        for (table in tables) {
            sb.append("-- Table: $table\n")
            sb.append("DROP TABLE IF EXISTS $table;\n")

            val createCursor = sqliteDb.query("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", arrayOf(table))
            if (createCursor.moveToFirst()) {
                val sql = createCursor.getString(0)
                sb.append("$sql;\n\n")
            }
            createCursor.close()

            val dataCursor = sqliteDb.query("SELECT * FROM $table", emptyArray())
            val columnCount = dataCursor.columnCount
            val columnNames = Array(columnCount) { dataCursor.getColumnName(it) }

            while (dataCursor.moveToNext()) {
                val values = mutableListOf<String>()
                for (i in 0 until columnCount) {
                    if (dataCursor.isNull(i)) {
                        values.add("NULL")
                    } else {
                        when (dataCursor.getType(i)) {
                            android.database.Cursor.FIELD_TYPE_INTEGER -> values.add(dataCursor.getLong(i).toString())
                            android.database.Cursor.FIELD_TYPE_FLOAT -> values.add(dataCursor.getDouble(i).toString())
                            else -> {
                                val text = dataCursor.getString(i)
                                val escaped = text.replace("'", "''")
                                values.add("'$escaped'")
                            }
                        }
                    }
                }
                sb.append("INSERT INTO $table (${columnNames.joinToString(", ")}) VALUES (${values.joinToString(", ")});\n")
            }
            dataCursor.close()
            sb.append("\n")
        }

        sb.append("PRAGMA foreign_keys = ON;\n")
        return sb.toString()
    }

    fun importSql(db: AppDatabase, sqlContent: String): Result<Unit> {
        return try {
            val sqliteDb = db.openHelper.writableDatabase
            sqliteDb.beginTransaction()
            try {
                sqliteDb.execSQL("PRAGMA foreign_keys = OFF;")
                val statements = parseSqlStatements(sqlContent)
                for (stmt in statements) {
                    val trimmed = stmt.trim()
                    if (trimmed.isNotEmpty() && !trimmed.startsWith("--")) {
                        sqliteDb.execSQL(trimmed)
                    }
                }
                sqliteDb.execSQL("PRAGMA foreign_keys = ON;")
                sqliteDb.setTransactionSuccessful()
                Result.success(Unit)
            } finally {
                sqliteDb.endTransaction()
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    private fun parseSqlStatements(sql: String): List<String> {
        val statements = mutableListOf<String>()
        val currentStmt = StringBuilder()
        val lines = sql.lines()
        for (line in lines) {
            val trimmed = line.trim()
            if (trimmed.startsWith("--") || trimmed.isEmpty()) {
                continue
            }
            currentStmt.append(line).append("\n")
            if (trimmed.endsWith(";")) {
                statements.add(currentStmt.toString().trim())
                currentStmt.clear()
            }
        }
        if (currentStmt.isNotBlank()) {
            statements.add(currentStmt.toString().trim())
        }
        return statements
    }
}
