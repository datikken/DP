package com.example.dailyplanner.data.sync

import androidx.room.withTransaction
import com.example.dailyplanner.data.db.AppDatabase
import com.google.gson.Gson
import com.google.gson.GsonBuilder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

sealed interface SyncResult {
    data class Success(val message: String) : SyncResult
    data class Failure(val error: String) : SyncResult
}

/**
 * Exports the whole local database to Yandex Disk and imports it back, so a
 * user can move their accounts, links and notes between devices.
 *
 * The model is intentionally "last write wins": the snapshot is a single file
 * that fully replaces the local database on pull.
 */
class SyncRepository(
    private val db: AppDatabase,
    private val tokenStore: YandexTokenStore,
    private val disk: YandexDiskClient = YandexDiskClient()
) {
    private val gson: Gson = GsonBuilder().serializeNulls().create()
    private val userDao = db.userDao()
    private val linkDao = db.linkDao()
    private val noteDao = db.noteDao()
    private val timestampFormat = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)

    /** Uploads the current local database as a single JSON snapshot. */
    suspend fun push(): SyncResult = withContext(Dispatchers.IO) {
        val token = tokenStore.token()
            ?: return@withContext SyncResult.Failure("Connect your Yandex account first.")
        val snapshot = SyncSnapshot(
            exportedAt = timestampFormat.format(Date()),
            users = userDao.getAll(),
            links = linkDao.getAll(),
            notes = noteDao.getAll()
        )
        val json = gson.toJson(snapshot)
        try {
            disk.upload(token, YandexConfig.BACKUP_FILE, json)
            SyncResult.Success("Synced to Yandex Disk.")
        } catch (e: Exception) {
            SyncResult.Failure(e.message ?: "Upload failed.")
        }
    }

    /** Downloads the snapshot and replaces the local database with it. */
    suspend fun pull(): SyncResult = withContext(Dispatchers.IO) {
        val token = tokenStore.token()
            ?: return@withContext SyncResult.Failure("Connect your Yandex account first.")
        val json = try {
            disk.download(token, YandexConfig.BACKUP_FILE)
        } catch (e: Exception) {
            return@withContext SyncResult.Failure(e.message ?: "Download failed.")
        } ?: return@withContext SyncResult.Failure("No backup found on Yandex Disk yet.")

        val snapshot = try {
            gson.fromJson(json, SyncSnapshot::class.java)
        } catch (e: Exception) {
            return@withContext SyncResult.Failure("Backup file is corrupted.")
        }

        db.withTransaction {
            noteDao.deleteAll()
            linkDao.deleteAll()
            userDao.deleteAll()
            userDao.insertAll(snapshot.users)
            linkDao.insertAll(snapshot.links)
            noteDao.insertAll(snapshot.notes)
        }
        SyncResult.Success("Restored from Yandex Disk.")
    }
}
