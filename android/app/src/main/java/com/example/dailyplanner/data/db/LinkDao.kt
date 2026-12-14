package com.example.dailyplanner.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Transaction

/**
 * All queries are scoped to `user_id`, mirroring the main-process ownership
 * model of the original app: a user only ever sees/modifies their own rows.
 *
 * The shared ORDER BY keeps pinned links first, then manual position, with id
 * as a stable tiebreaker (the original LINK_ORDER constant).
 */
@Dao
interface LinkDao {

    @Query(
        """
        SELECT * FROM links WHERE user_id = :userId
        ORDER BY pinned DESC, position ASC, id ASC
        """
    )
    suspend fun listForUser(userId: String): List<LinkEntity>

    @Query("SELECT * FROM links WHERE id = :id AND user_id = :userId LIMIT 1")
    suspend fun getForUser(userId: String, id: String): LinkEntity?

    @Query("SELECT id FROM links WHERE user_id = :userId")
    suspend fun idsForUser(userId: String): List<String>

    @Query("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM links WHERE user_id = :userId")
    suspend fun nextPosition(userId: String): Int

    @Query("SELECT id FROM links WHERE user_id = :userId ORDER BY pinned DESC, position ASC, id ASC")
    suspend fun orderedIdsForUser(userId: String): List<String>

    @Insert
    suspend fun insert(link: LinkEntity)

    @Query(
        """
        UPDATE links
        SET url = :url, name = :name, http_status = :httpStatus,
            last_check = :lastCheck, updated_at = :now
        WHERE id = :id AND user_id = :userId
        """
    )
    suspend fun update(
        userId: String,
        id: String,
        url: String,
        name: String?,
        httpStatus: Int?,
        lastCheck: String?,
        now: String
    ): Int

    @Query(
        """
        UPDATE links
        SET http_status = :httpStatus, last_check = :now, updated_at = :now
        WHERE id = :id AND user_id = :userId
        """
    )
    suspend fun recordCheck(userId: String, id: String, httpStatus: Int?, now: String): Int

    @Query(
        """
        UPDATE links SET last_check = :now, updated_at = :now
        WHERE id = :id AND user_id = :userId
        """
    )
    suspend fun touchLastCheck(userId: String, id: String, now: String): Int

    @Query("UPDATE links SET pinned = :pinned, updated_at = :now WHERE id = :id AND user_id = :userId")
    suspend fun setPinned(userId: String, id: String, pinned: Int, now: String): Int

    @Query("UPDATE links SET pinned = :pinned, position = :position WHERE id = :id AND user_id = :userId")
    suspend fun setPinnedAndPosition(userId: String, id: String, pinned: Int, position: Int): Int

    @Query("UPDATE links SET position = :position WHERE id = :id AND user_id = :userId")
    suspend fun setPosition(userId: String, id: String, position: Int): Int

    @Query("DELETE FROM links WHERE id = :id AND user_id = :userId")
    suspend fun delete(userId: String, id: String): Int

    /**
     * Persists a new manual order in one transaction, deriving each link's
     * pinned flag from its index (the first [pinnedCount] are pinned).
     */
    @Transaction
    suspend fun reorder(userId: String, orderedIds: List<String>, pinnedCount: Int) {
        orderedIds.forEachIndexed { index, id ->
            val pinned = if (index < pinnedCount) 1 else 0
            setPinnedAndPosition(userId, id, pinned, index)
        }
    }

    /**
     * Rewrites every position for a user as 0..n-1 in the current display
     * order, keeping the two groups (pinned first) contiguous.
     */
    @Transaction
    suspend fun normalisePositions(userId: String) {
        orderedIdsForUser(userId).forEachIndexed { index, id ->
            setPosition(userId, id, index)
        }
    }
}
