package com.example.dailyplanner.data

import android.database.Cursor
import android.util.Base64
import androidx.sqlite.db.SupportSQLiteDatabase
import com.example.dailyplanner.data.db.AppDatabase
import org.json.JSONArray
import org.json.JSONObject
import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

object PlannerSync {
    private const val LIMIT = 16 * 1024 * 1024
    private val tables = mapOf(
        "links" to "id,url,name,http_status,last_check,created_at,updated_at,pinned,position",
        "notes" to "id,name,content,created_at,updated_at"
    )

    private fun snapshot(db: SupportSQLiteDatabase, session: StoredSession): String {
        val data = JSONObject().put("username", session.username)
        for ((table, fields) in tables) {
            val rows = JSONArray()
            db.query("SELECT $fields FROM $table WHERE user_id=? ORDER BY id", arrayOf(session.userId)).use { c ->
                while (c.moveToNext()) {
                    val row = JSONObject()
                    for (i in 0 until c.columnCount) {
                        val value: Any = when (c.getType(i)) {
                            Cursor.FIELD_TYPE_NULL -> JSONObject.NULL
                            Cursor.FIELD_TYPE_INTEGER -> c.getLong(i)
                            else -> c.getString(i)
                        }
                        row.put(c.getColumnName(i), value)
                    }
                    rows.put(row)
                }
            }
            data.put(table, rows)
        }
        return data.toString()
    }

    private fun apply(db: SupportSQLiteDatabase, session: StoredSession, merged: JSONObject) {
        require(merged.getString("username") == session.username)
        for ((table, fields) in tables) {
            val columns = fields.split(',')
            val rows = merged.getJSONArray(table)
            for (i in 0 until rows.length()) {
                val row = rows.getJSONObject(i)
                val values = columns.map { row.get(it).takeUnless { v -> v == JSONObject.NULL } }
                val id = row.getString("id")
                val exists = db.query("SELECT user_id FROM $table WHERE id=?", arrayOf(id)).use { cursor ->
                    if (!cursor.moveToFirst()) false else {
                        check(cursor.getString(0) == session.userId) { "Record belongs to another account" }
                        true
                    }
                }
                if (exists) {
                    val assignments = columns.drop(1).joinToString { "$it=?" }
                    db.execSQL("UPDATE $table SET $assignments WHERE id=? AND user_id=?",
                        (values.drop(1) + id + session.userId).toTypedArray())
                } else {
                    val placeholders = columns.joinToString { "?" }
                    db.execSQL("INSERT INTO $table ($fields,user_id) VALUES ($placeholders,?)",
                        (values + session.userId).toTypedArray())
                }
            }
        }
    }

    fun run(room: AppDatabase, session: StoredSession, code: String) {
        val parts = code.trim().split(':')
        require(parts.size == 3 && parts[0].matches(Regex("[0-9.]+"))) { "Enter the full desktop code" }
        val key = SecretKeySpec(Base64.decode(parts[2], Base64.URL_SAFE or Base64.NO_WRAP), "AES")
        require(key.encoded.size == 16) { "Invalid code" }
        val db = room.openHelper.writableDatabase
        val before = snapshot(db, session)
        Socket().use { socket ->
            socket.connect(InetSocketAddress(parts[0], parts[1].toInt()), 8000)
            socket.soTimeout = 30000
            val output = DataOutputStream(socket.getOutputStream())
            fun send(label: String, text: String) {
                val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
                cipher.updateAAD(label.toByteArray())
                val bytes = text.toByteArray()
                require(bytes.size + 28 <= LIMIT) { "Data exceeds 16 MiB" }
                output.writeInt(bytes.size + 28)
                output.write(iv)
                output.write(cipher.doFinal(bytes))
                output.flush()
            }
            send("upload", before)
            val input = DataInputStream(socket.getInputStream())
            val size = input.readInt()
            require(size in 28..LIMIT)
            val iv = ByteArray(12).also { input.readFully(it) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            cipher.updateAAD("download".toByteArray())
            val bytes = ByteArray(size - 12).also { input.readFully(it) }
            val merged = JSONObject(String(cipher.doFinal(bytes), Charsets.UTF_8))
            // Never hold a SQLite write lock during the network round trip.
            room.runInTransaction(Runnable {
                check(snapshot(db, session) == before) { "Local data changed. Sync again." }
                apply(db, session, merged)
            })
            send("ack", "ok")
        }
    }
}
