package com.example.dailyplanner.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query

/**
 * All queries are scoped to `user_id`, matching the link DAO and the desktop
 * app's ownership model: a user only ever sees or modifies their own notes.
 *
 * The shared ORDER BY lists the most recently edited note first, with id as a
 * stable tiebreaker (the desktop NOTE_ORDER constant).
 */
@Dao
interface NoteDao {

    @Query(
        """
        SELECT * FROM notes WHERE user_id = :userId
        ORDER BY updated_at DESC, id DESC
        """
    )
    suspend fun listForUser(userId: String): List<NoteEntity>

    @Query("SELECT * FROM notes WHERE id = :id AND user_id = :userId LIMIT 1")
    suspend fun getForUser(userId: String, id: String): NoteEntity?

    @Insert
    suspend fun insert(note: NoteEntity)

    @Query(
        """
        UPDATE notes SET name = :name, content = :content, updated_at = :now
        WHERE id = :id AND user_id = :userId
        """
    )
    suspend fun update(userId: String, id: String, name: String, content: String, now: String): Int

    @Query("DELETE FROM notes WHERE id = :id AND user_id = :userId")
    suspend fun delete(userId: String, id: String): Int
}
