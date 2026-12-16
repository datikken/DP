package com.example.dailyplanner.ui.ai

import android.app.Application
import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.dailyplanner.ai.AgentLoop
import com.example.dailyplanner.ai.AiAttachment
import com.example.dailyplanner.ai.AiSettings
import com.example.dailyplanner.ai.AiSettingsStore
import com.example.dailyplanner.ai.ApiMessage
import com.example.dailyplanner.ai.AttachmentFormat
import com.example.dailyplanner.ai.DeepSeekLlmClient
import com.example.dailyplanner.ai.SystemPromptBuilder
import com.example.dailyplanner.ai.ToolCall
import com.example.dailyplanner.ai.ToolExecutor
import com.example.dailyplanner.ai.ToolRegistry
import com.example.dailyplanner.ai.tools.linkTools
import com.example.dailyplanner.ai.tools.noteTools
import com.example.dailyplanner.data.AiRepository
import com.example.dailyplanner.data.LinkRepository
import com.example.dailyplanner.data.NoteCreateInput
import com.example.dailyplanner.data.NoteResult
import com.example.dailyplanner.data.NoteUpdateInput
import com.example.dailyplanner.data.db.AppDatabase
import com.example.dailyplanner.data.db.ConversationEntity
import com.example.dailyplanner.data.db.MessageEntity
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.UUID

/** A message as the chat UI renders it (entity + parsed tool calls). */
data class AiChatMessage(
    val id: String,
    val role: String,
    val content: String,
    val toolCalls: List<ToolCall> = emptyList(),
    val toolCallId: String? = null,
    val toolName: String? = null
)

/** Screen state for the AI workspace. */
data class AiUiState(
    val settings: AiSettings = AiSettings(),
    val userId: String? = null,
    val conversations: List<ConversationEntity> = emptyList(),
    val activeConversationId: String? = null,
    val messages: List<AiChatMessage> = emptyList(),
    /** Text files attached to the outgoing message, pending send. */
    val attachments: List<AiAttachment> = emptyList(),
    val streaming: Boolean = false,
    val streamingText: String = "",
    val activeToolCall: ToolCall? = null,
    val pendingApproval: ToolCall? = null,
    val error: String? = null,
    /** Transient confirmation after saving an AI response to notes. */
    val noteMessage: String? = null
)

class AiViewModel(app: Application) : AndroidViewModel(app) {

    private val settingsStore = AiSettingsStore(app)
    private val aiRepository = AiRepository(AppDatabase.get(app))
    private val linkRepository = LinkRepository(AppDatabase.get(app))
    private val llmClient = DeepSeekLlmClient()

    private val _state = MutableStateFlow(AiUiState())
    val state: StateFlow<AiUiState> = _state.asStateFlow()

    private var runJob: Job? = null
    private var approvalDeferred: CompletableDeferred<Boolean>? = null

    init {
        viewModelScope.launch {
            settingsStore.settings().collect { settings ->
                _state.update { it.copy(settings = settings) }
            }
        }
    }

    /** Called when the signed-in user changes (login/logout). */
    fun attachUser(userId: String?) {
        if (_state.value.userId == userId) return
        runJob?.cancel()
        _state.value = AiUiState(settings = _state.value.settings, userId = userId)
        if (userId != null) {
            viewModelScope.launch {
                val list = aiRepository.listConversations(userId)
                _state.update { it.copy(conversations = list) }
            }
        }
    }

    fun newConversation() {
        val userId = _state.value.userId ?: return
        runJob?.cancel()
        viewModelScope.launch {
            val conversation = aiRepository.createConversation(userId)
            _state.update {
                it.copy(
                    conversations = listOf(conversation) + it.conversations,
                    activeConversationId = conversation.id,
                    messages = emptyList(),
                    streaming = false,
                    streamingText = "",
                    activeToolCall = null,
                    pendingApproval = null,
                    error = null
                )
            }
        }
    }

    fun selectConversation(id: String) {
        if (_state.value.activeConversationId == id) return
        runJob?.cancel()
        _state.update {
            it.copy(
                activeConversationId = id,
                messages = emptyList(),
                streaming = false,
                streamingText = "",
                activeToolCall = null,
                pendingApproval = null,
                error = null
            )
        }
        viewModelScope.launch {
            val entities = aiRepository.listMessages(id)
            _state.update { current ->
                if (current.activeConversationId != id) current
                else current.copy(messages = entities.map { it.toUiMessage() })
            }
        }
    }

    fun renameConversation(id: String, title: String) {
        val userId = _state.value.userId ?: return
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return
        viewModelScope.launch {
            aiRepository.renameConversation(userId, id, trimmed)
            _state.update { current ->
                current.copy(
                    conversations = current.conversations.map {
                        if (it.id == id) it.copy(title = trimmed) else it
                    }
                )
            }
        }
    }

    fun deleteConversation(id: String) {
        val userId = _state.value.userId ?: return
        runJob?.cancel()
        viewModelScope.launch {
            aiRepository.deleteConversation(userId, id)
            val remaining = aiRepository.listConversations(userId)
            _state.update { current ->
                current.copy(
                    conversations = remaining,
                    activeConversationId = if (current.activeConversationId == id) null else current.activeConversationId,
                    messages = if (current.activeConversationId == id) emptyList() else current.messages,
                    streaming = false,
                    streamingText = "",
                    activeToolCall = null,
                    pendingApproval = null
                )
            }
        }
    }

    fun send(text: String) {
        if (_state.value.streaming) return
        val trimmed = text.trim()
        val attachments = _state.value.attachments
        if (trimmed.isEmpty() && attachments.isEmpty()) return
        val userId = _state.value.userId ?: return
        if (_state.value.settings.apiKey.isBlank()) {
            _state.update { it.copy(error = "Add your DeepSeek API key in Settings first.") }
            return
        }

        runJob?.cancel()
        val combined = AttachmentFormat.combine(trimmed, attachments)
        val titleBasis = trimmed.ifEmpty { attachments.firstOrNull()?.name ?: "File" }
        _state.update { it.copy(attachments = emptyList()) }
        runJob = viewModelScope.launch { sendInternal(userId, combined, titleBasis = titleBasis) }
    }

    // ---- File attachments ----

    /** Reads a user-picked text file and queues it as an attachment. */
    fun attachFile(uri: Uri) {
        viewModelScope.launch(Dispatchers.IO) {
            val result = readAttachment(uri)
            _state.update {
                when (result) {
                    is AttachmentResult.Success -> it.copy(attachments = it.attachments + result.attachment)
                    is AttachmentResult.Failure -> it.copy(error = result.message)
                }
            }
        }
    }

    fun removeAttachment(index: Int) {
        _state.update { current ->
            current.copy(attachments = current.attachments.filterIndexed { i, _ -> i != index })
        }
    }

    /** Starts a fresh chat preloaded with the given note content (note → "Ask AI"). */
    fun startWithNote(noteId: String, title: String, content: String) {
        val userId = _state.value.userId ?: return
        if (_state.value.streaming) return
        if (_state.value.settings.apiKey.isBlank()) {
            _state.update { it.copy(error = "Add your DeepSeek API key in Settings first.") }
            return
        }

        runJob?.cancel()
        // Force a new conversation so the note starts its own chat.
        _state.update {
            it.copy(
                activeConversationId = null,
                messages = emptyList(),
                streamingText = "",
                activeToolCall = null,
                error = null
            )
        }
        runJob = viewModelScope.launch {
            sendInternal(
                userId,
                "Note: ${title}\n\n${content}",
                titleOverride = title,
                sourceNoteId = noteId
            )
        }
    }

    fun stop() {
        runJob?.cancel()
    }

    /** The user confirmed or denied a pending destructive-tool approval. */
    fun resolveApproval(approved: Boolean) {
        val deferred = approvalDeferred ?: return
        approvalDeferred = null
        _state.update { it.copy(pendingApproval = null) }
        deferred.complete(approved)
    }

    fun dismissError() {
        _state.update { it.copy(error = null) }
    }

    /** Saves an assistant response as a new note (auto-titled from its text). */
    fun saveAsNote(content: String) {
        val userId = _state.value.userId ?: return
        val body = content.trim()
        if (body.isEmpty()) return
        viewModelScope.launch {
            val result = linkRepository.createNote(userId, NoteCreateInput(noteTitleFrom(body), body))
            _state.update {
                when (result) {
                    is NoteResult.Success -> it.copy(noteMessage = "Saved to notes: ${result.note.name}")
                    is NoteResult.Failure -> it.copy(error = result.error)
                }
            }
        }
    }

    /** Overwrites the note a chat was started from with this assistant response. */
    fun updateSourceNote(noteId: String, content: String) {
        val userId = _state.value.userId ?: return
        val body = content.trim()
        if (body.isEmpty()) return
        viewModelScope.launch {
            val existing = when (val r = linkRepository.getNote(userId, noteId)) {
                is NoteResult.Success -> r.note
                is NoteResult.Failure -> {
                    _state.update { it.copy(error = r.error) }
                    return@launch
                }
            }
            val result = linkRepository.updateNote(
                userId,
                noteId,
                NoteUpdateInput(name = existing.name, content = body)
            )
            _state.update {
                when (result) {
                    is NoteResult.Success -> it.copy(noteMessage = "Updated note: ${result.note.name}")
                    is NoteResult.Failure -> it.copy(error = result.error)
                }
            }
        }
    }

    fun dismissNoteMessage() {
        _state.update { it.copy(noteMessage = null) }
    }

    // ---- Settings ----

    fun setApiKey(key: String) {
        viewModelScope.launch { settingsStore.saveApiKey(key) }
    }

    fun setModel(model: String) {
        viewModelScope.launch { settingsStore.saveModel(model) }
    }

    fun setTemperature(temperature: Double) {
        viewModelScope.launch { settingsStore.saveTemperature(temperature) }
    }

    fun setReadOnly(readOnly: Boolean) {
        viewModelScope.launch { settingsStore.saveReadOnly(readOnly) }
    }

    // ---- Internals ----

    private suspend fun sendInternal(
        userId: String,
        content: String,
        titleOverride: String? = null,
        sourceNoteId: String? = null,
        titleBasis: String? = null
    ) {
        var conversationId = _state.value.activeConversationId
        if (conversationId == null) {
            val conversation = aiRepository.createConversation(userId, sourceNoteId)
            conversationId = conversation.id
            _state.update {
                it.copy(
                    activeConversationId = conversation.id,
                    conversations = listOf(conversation) + it.conversations
                )
            }
        }

        // Auto-title the conversation from its first user message.
        if (aiRepository.messageCount(conversationId) == 0) {
            aiRepository.renameConversation(userId, conversationId, titleOverride ?: autoTitle(titleBasis ?: content))
        }

        val userMessage = MessageEntity(
            id = UUID.randomUUID().toString(),
            conversationId = conversationId,
            role = "user",
            content = content,
            toolCalls = null,
            toolCallId = null,
            toolName = null,
            createdAt = System.currentTimeMillis()
        )
        aiRepository.appendMessage(userMessage)
        _state.update {
            it.copy(
                messages = it.messages + userMessage.toUiMessage(),
                streaming = true,
                streamingText = "",
                activeToolCall = null,
                error = null
            )
        }

        val prior = _state.value.messages.map { it.toApiMessage() }
        runLoop(userId, conversationId, prior)
    }

    private suspend fun runLoop(
        userId: String,
        conversationId: String,
        prior: List<ApiMessage>
    ) {
        val settings = _state.value.settings
        val executor = ToolExecutor(
            ToolRegistry(linkTools(userId, linkRepository) + noteTools(userId, linkRepository)),
            readOnly = { _state.value.settings.readOnly }
        )
        val loop = AgentLoop(llmClient, executor, SystemPromptBuilder())

        try {
            loop.run(
                apiKey = settings.apiKey,
                model = settings.model,
                temperature = settings.temperature,
                priorHistory = prior,
                onTextDelta = { delta ->
                    _state.update { it.copy(streamingText = it.streamingText + delta) }
                },
                onAssistantComplete = { content, toolCalls ->
                    val message = MessageEntity(
                        id = UUID.randomUUID().toString(),
                        conversationId = conversationId,
                        role = "assistant",
                        content = content,
                        toolCalls = toolCallsToJson(toolCalls),
                        toolCallId = null,
                        toolName = null,
                        createdAt = System.currentTimeMillis()
                    )
                    aiRepository.appendMessage(message)
                    _state.update {
                        it.copy(messages = it.messages + message.toUiMessage(), streamingText = "")
                    }
                },
                onToolStart = { call ->
                    _state.update { it.copy(activeToolCall = call) }
                },
                onToolResult = { call, result ->
                    val message = MessageEntity(
                        id = UUID.randomUUID().toString(),
                        conversationId = conversationId,
                        role = "tool",
                        content = result,
                        toolCalls = null,
                        toolCallId = call.id,
                        toolName = call.name,
                        createdAt = System.currentTimeMillis()
                    )
                    aiRepository.appendMessage(message)
                    _state.update {
                        it.copy(messages = it.messages + message.toUiMessage(), activeToolCall = null)
                    }
                },
                approve = { call -> awaitApproval(call) }
            )
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = e.message ?: "Something went wrong.") }
        } finally {
            approvalDeferred = null
            _state.update {
                it.copy(
                    streaming = false,
                    streamingText = "",
                    activeToolCall = null,
                    pendingApproval = null
                )
            }
            val conversations = aiRepository.listConversations(userId)
            _state.update { it.copy(conversations = conversations) }
        }
    }

    private suspend fun awaitApproval(call: ToolCall): Boolean {
        val deferred = CompletableDeferred<Boolean>()
        approvalDeferred = deferred
        _state.update { it.copy(pendingApproval = call) }
        return deferred.await()
    }

    private sealed interface AttachmentResult {
        data class Success(val attachment: AiAttachment) : AttachmentResult
        data class Failure(val message: String) : AttachmentResult
    }

    private fun readAttachment(uri: Uri): AttachmentResult {
        return try {
            val resolver = getApplication<Application>().contentResolver
            val name = queryDisplayName(resolver, uri)
            val input = resolver.openInputStream(uri)
                ?: return AttachmentResult.Failure("Could not open the file.")
            val bytes = input.use { readBounded(it, MAX_ATTACHMENT_BYTES + 1) }
            if (bytes.size > MAX_ATTACHMENT_BYTES) {
                return AttachmentResult.Failure(
                    "That file is too large (limit ${MAX_ATTACHMENT_BYTES / 1024} KB)."
                )
            }
            val content = bytes.decodeToString()
            if (content.isBlank()) {
                return AttachmentResult.Failure("That file is empty.")
            }
            if (looksBinary(bytes, content)) {
                return AttachmentResult.Failure("Only text files can be attached — DeepSeek is text-only.")
            }
            AttachmentResult.Success(AiAttachment(name, content))
        } catch (e: Exception) {
            AttachmentResult.Failure(e.message ?: "Could not read the file.")
        }
    }

    private fun queryDisplayName(resolver: ContentResolver, uri: Uri): String {
        var name: String? = null
        runCatching {
            resolver.query(uri, null, null, null, null)?.use { cursor ->
                val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (index >= 0 && cursor.moveToFirst()) name = cursor.getString(index)
            }
        }
        return name?.takeIf { it.isNotBlank() } ?: (uri.lastPathSegment ?: "file.txt")
    }

    private fun readBounded(input: InputStream, max: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        var total = 0
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            if (total + read > max) {
                out.write(buffer, 0, max - total)
                total = max
                break
            }
            out.write(buffer, 0, read)
            total += read
        }
        return out.toByteArray()
    }

    private fun looksBinary(bytes: ByteArray, content: String): Boolean {
        if (bytes.any { it == 0.toByte() }) return true
        val replacement = content.count { it == '\uFFFD' }
        return replacement > content.length * 5 / 100
    }

    companion object {
        private const val MAX_ATTACHMENT_BYTES = 128 * 1024
    }
}

// ---- Mapping helpers ----

private fun MessageEntity.toUiMessage(): AiChatMessage = AiChatMessage(
    id = id,
    role = role,
    content = content,
    toolCalls = toolCallsFromJson(toolCalls),
    toolCallId = toolCallId,
    toolName = toolName
)

private fun AiChatMessage.toApiMessage(): ApiMessage = ApiMessage(
    role = role,
    content = content,
    toolCalls = toolCalls.ifEmpty { null },
    toolCallId = toolCallId
)

private fun toolCallsToJson(calls: List<ToolCall>): String? {
    if (calls.isEmpty()) return null
    val array = JSONArray()
    calls.forEach { call ->
        array.put(JSONObject().apply {
            put("id", call.id)
            put("name", call.name)
            put("arguments", call.arguments)
        })
    }
    return array.toString()
}

private fun toolCallsFromJson(json: String?): List<ToolCall> {
    if (json.isNullOrBlank()) return emptyList()
    return runCatching {
        val array = JSONArray(json)
        (0 until array.length()).map { i ->
            val obj = array.getJSONObject(i)
            ToolCall(
                id = obj.getString("id"),
                name = obj.getString("name"),
                arguments = obj.getString("arguments")
            )
        }
    }.getOrDefault(emptyList())
}

private fun autoTitle(text: String): String {
    val oneLine = text.replace('\n', ' ').trim()
    return if (oneLine.length <= 40) oneLine else oneLine.take(40) + "…"
}

/** Derives a note title from an AI response: first meaningful line, trimmed of markdown. */
private fun noteTitleFrom(content: String): String {
    val first = content.lines()
        .map { it.trim() }
        .firstOrNull { it.isNotEmpty() && !it.startsWith("```") }
        ?.replace(Regex("^[#>*`\\-]+\\s*"), "")
        ?.trim()
    return first?.takeIf { it.isNotBlank() } ?: "AI note"
}
