package com.example.dailyplanner.data.sync

import com.example.dailyplanner.data.db.LinkEntity
import com.example.dailyplanner.data.db.NoteEntity
import com.example.dailyplanner.data.db.UserEntity

/**
 * The JSON snapshot persisted to Yandex Disk. It holds the whole local database
 * (users + links + notes), so restoring it on another device reproduces the
 * registered users and all their data.
 */
data class SyncSnapshot(
    val schemaVersion: Int = 1,
    val appId: String = "com.dailyplanner.app",
    val exportedAt: String = "",
    val users: List<UserEntity> = emptyList(),
    val links: List<LinkEntity> = emptyList(),
    val notes: List<NoteEntity> = emptyList()
)
