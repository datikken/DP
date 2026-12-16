package com.example.dailyplanner.data

import com.example.dailyplanner.data.db.AppDatabase
import com.example.dailyplanner.data.db.ConversationEntity
import com.example.dailyplanner.data.db.MessageEntity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.UUID

/**
 * Persistence for AI conversations and their messages. Every operation is
 * scoped to the owning user (conversations) or conversation (messages), and
 * messages are append-only — the Kotlin mirror of the harness "session log".
 */
class AiRepository(private val db: AppDatabase) {

    private val conversationDao = db.conversationDao()
    private val messageDao = db.messageDao()

    // ---- Conversations ----

    suspend fun listConversations(userId: String): List<ConversationEntity> =
        withContext(Dispatchers.IO) {
            conversationDao.listForUser(userId)
        }

    suspend fun createConversation(
        userId: String,
        sourceNoteId: String? = null
    ): ConversationEntity =
        withContext(Dispatchers.IO) {
            val now = System.currentTimeMillis()
            val conversation = ConversationEntity(
                id = UUID.randomUUID().toString(),
                userId = userId,
                title = null,
                sourceNoteId = sourceNoteId,
                createdAt = now,
                updatedAt = now
            )
            conversationDao.insert(conversation)
            conversation
        }

    suspend fun renameConversation(userId: String, id: String, title: String) =
        withContext(Dispatchers.IO) {
            conversationDao.updateTitle(userId, id, title, System.currentTimeMillis())
        }

    suspend fun deleteConversation(userId: String, id: String) =
        withContext(Dispatchers.IO) {
            conversationDao.delete(userId, id)
        }

    // ---- Messages ----

    suspend fun listMessages(conversationId: String): List<MessageEntity> =
        withContext(Dispatchers.IO) {
            messageDao.listForConversation(conversationId)
        }

    suspend fun appendMessage(message: MessageEntity) =
        withContext(Dispatchers.IO) {
            messageDao.insert(message)
        }

    suspend fun messageCount(conversationId: String): Int =
        withContext(Dispatchers.IO) {
            messageDao.countForConversation(conversationId)
        }
}
