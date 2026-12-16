package com.example.dailyplanner.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query

/**
 * Conversation access, scoped to the owning user. Most recently active first.
 */
@Dao
interface ConversationDao {

    @Query(
        """
        SELECT * FROM conversations WHERE user_id = :userId
        ORDER BY updated_at DESC
        """
    )
    suspend fun listForUser(userId: String): List<ConversationEntity>

    @Query("SELECT * FROM conversations WHERE id = :id AND user_id = :userId LIMIT 1")
    suspend fun getForUser(userId: String, id: String): ConversationEntity?

    @Insert
    suspend fun insert(conversation: ConversationEntity)

    @Query(
        """
        UPDATE conversations SET title = :title, updated_at = :now
        WHERE id = :id AND user_id = :userId
        """
    )
    suspend fun updateTitle(userId: String, id: String, title: String, now: Long): Int

    @Query(
        """
        UPDATE conversations SET updated_at = :now
        WHERE id = :id AND user_id = :userId
        """
    )
    suspend fun touch(userId: String, id: String, now: Long): Int

    @Query("DELETE FROM conversations WHERE id = :id AND user_id = :userId")
    suspend fun delete(userId: String, id: String): Int
}

/**
 * Message access. Messages are append-only: once written they are only read or
 * deleted alongside their conversation.
 */
@Dao
interface MessageDao {

    @Query(
        """
        SELECT * FROM messages WHERE conversation_id = :conversationId
        ORDER BY created_at ASC, id ASC
        """
    )
    suspend fun listForConversation(conversationId: String): List<MessageEntity>

    @Insert
    suspend fun insert(message: MessageEntity)

    @Insert
    suspend fun insertAll(messages: List<MessageEntity>)

    @Query("SELECT COUNT(*) FROM messages WHERE conversation_id = :conversationId")
    suspend fun countForConversation(conversationId: String): Int
}
