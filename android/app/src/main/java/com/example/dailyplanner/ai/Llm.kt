package com.example.dailyplanner.ai

import org.json.JSONObject

/** A tool call the model requested: id, function name, and a JSON-args string. */
data class ToolCall(
    val id: String,
    val name: String,
    val arguments: String
)

/**
 * One message in the model-visible history. Mirrors the OpenAI/DeepSeek chat
 * wire format: `role` is system | user | assistant | tool.
 */
data class ApiMessage(
    val role: String,
    val content: String? = null,
    /** Attached-photo data URLs on a user message (multimodal content parts). */
    val images: List<String>? = null,
    val toolCalls: List<ToolCall>? = null,
    val toolCallId: String? = null
)

data class ChatRequest(
    val model: String,
    val messages: List<ApiMessage>,
    val tools: List<JSONObject>,
    val temperature: Double
)

sealed interface ChatResult {
    /** A completed step: full accumulated text plus any tool calls requested. */
    data class Completed(val content: String, val toolCalls: List<ToolCall>) : ChatResult
    data class Error(val message: String) : ChatResult
}

/** Thrown to abort the agent loop; its message is shown to the user. */
class LlmException(message: String) : Exception(message)

/**
 * The model-provider seam (the `ctx.llm` equivalent). A single method streams
 * one chat completion and reports both incremental text deltas and the final
 * settled tool calls.
 */
interface LlmClient {
    suspend fun streamChat(
        apiKey: String,
        request: ChatRequest,
        onTextDelta: (String) -> Unit
    ): ChatResult
}
