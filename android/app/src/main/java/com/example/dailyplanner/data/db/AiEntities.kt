package com.example.dailyplanner.data.db

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey

/**
 * A chat conversation (a "session" in harness terms). Owned by a user; the
 * title is auto-derived from the first user message and can be renamed.
 */
@Entity(
    tableName = "conversations",
    foreignKeys = [
        ForeignKey(
            entity = UserEntity::class,
            parentColumns = ["id"],
            childColumns = ["user_id"],
            onDelete = ForeignKey.CASCADE
        )
    ],
    indices = [
        Index(value = ["user_id"]),
        Index(value = ["user_id", "updated_at"])
    ]
)
data class ConversationEntity(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "user_id") val userId: String,
    val title: String?,
    /** When non-null, the chat was started from this note (note → "Ask AI"). */
    @ColumnInfo(name = "source_note_id") val sourceNoteId: String?,
    @ColumnInfo(name = "created_at") val createdAt: Long,
    @ColumnInfo(name = "updated_at") val updatedAt: Long
)

/**
 * A single message in a conversation. `role` is USER, ASSISTANT, or TOOL.
 * Assistant tool calls are stored as a JSON array string; tool results live in
 * `content` of a TOOL row linked back through `toolCallId`.
 */
@Entity(
    tableName = "messages",
    foreignKeys = [
        ForeignKey(
            entity = ConversationEntity::class,
            parentColumns = ["id"],
            childColumns = ["conversation_id"],
            onDelete = ForeignKey.CASCADE
        )
    ],
    indices = [
        Index(value = ["conversation_id"]),
        Index(value = ["conversation_id", "created_at"])
    ]
)
data class MessageEntity(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "conversation_id") val conversationId: String,
    val role: String,
    val content: String,
    /** JSON array of attached-photo data URLs (empty/null for text-only messages). */
    val images: String?,
    @ColumnInfo(name = "tool_calls") val toolCalls: String?,
    @ColumnInfo(name = "tool_call_id") val toolCallId: String?,
    @ColumnInfo(name = "tool_name") val toolName: String?,
    @ColumnInfo(name = "created_at") val createdAt: Long
)
