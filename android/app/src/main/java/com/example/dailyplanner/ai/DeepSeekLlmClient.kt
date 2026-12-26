package com.example.dailyplanner.ai

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.coroutines.job
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSource
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * DeepSeek chat-completions client over the OpenAI-compatible API, streaming
 * the response as server-sent events and accumulating tool-call deltas.
 */
class DeepSeekLlmClient(
    private val client: OkHttpClient = defaultClient()
) : LlmClient {

    override suspend fun streamChat(
        apiKey: String,
        request: ChatRequest,
        onTextDelta: (String) -> Unit
    ): ChatResult = withContext(Dispatchers.IO) {
        val httpRequest = Request.Builder()
            .url("$BASE_URL/chat/completions")
            .addHeader("Authorization", "Bearer $apiKey")
            .addHeader("Content-Type", "application/json")
            .post(buildBody(request))
            .build()
        val call = client.newCall(httpRequest)

        // Abort the in-flight HTTP call as soon as this coroutine is cancelled
        // (the Stop button), so streaming stops immediately.
        currentCoroutineContext().job.invokeOnCompletion { call.cancel() }

        try {
            call.execute().use { response ->
                if (!response.isSuccessful) {
                    val errorBody = response.body?.string().orEmpty()
                    return@withContext ChatResult.Error(parseErrorMessage(errorBody, response.code))
                }
                val source = response.body?.source()
                    ?: return@withContext ChatResult.Error("Empty response body.")
                parseStream(source, onTextDelta)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: IOException) {
            if (currentCoroutineContext().isActive) {
                ChatResult.Error(e.message ?: "Network error.")
            } else {
                throw CancellationException("Streaming cancelled", e)
            }
        }
    }

    // ---- Request assembly ----

    private fun buildBody(request: ChatRequest) =
        JSONObject().apply {
            put("model", request.model)
            put("messages", JSONArray().apply {
                request.messages.forEach { put(toApiMessage(it)) }
            })
            put("tools", JSONArray().apply {
                request.tools.forEach { put(it) }
            })
            put("stream", true)
            put("temperature", request.temperature)
        }.toString().toRequestBody("application/json".toMediaType())

    private fun toApiMessage(message: ApiMessage) = JSONObject().apply {
        put("role", message.role)
        when (message.role) {
            "tool" -> {
                put("tool_call_id", message.toolCallId)
                put("content", message.content.orEmpty())
            }
            "assistant" -> {
                put("content", message.content.orEmpty())
                if (!message.toolCalls.isNullOrEmpty()) {
                    put("tool_calls", JSONArray().apply {
                        message.toolCalls.forEach { call ->
                            put(JSONObject().apply {
                                put("id", call.id)
                                put("type", "function")
                                put("function", JSONObject().apply {
                                    put("name", call.name)
                                    put("arguments", call.arguments)
                                })
                            })
                        }
                    })
                }
            }
            else -> {
                // A user message with attached photos becomes a multimodal
                // content array: text (when present) plus one image_url part
                // per data URL.
                val images = message.images.orEmpty()
                if (images.isNotEmpty()) {
                    put("content", JSONArray().apply {
                        val text = message.content.orEmpty()
                        if (text.isNotBlank()) {
                            put(JSONObject().apply {
                                put("type", "text")
                                put("text", text)
                            })
                        }
                        images.forEach { url ->
                            put(JSONObject().apply {
                                put("type", "image_url")
                                put("image_url", JSONObject().apply { put("url", url) })
                            })
                        }
                    })
                } else {
                    put("content", message.content.orEmpty())
                }
            }
        }
    }

    // ---- SSE parsing ----

    /**
     * org.json on Android returns the literal string "null" for a JSON null
     * value (the reference implementation returns the fallback instead).
     * DeepSeek streams `"content": null` in tool-call and reasoning deltas, so
     * treat JSON null as "absent" and return an empty string.
     */
    private fun JSONObject.optStringOrEmpty(name: String): String =
        if (isNull(name)) "" else optString(name, "")

    private fun parseStream(source: BufferedSource, onTextDelta: (String) -> Unit): ChatResult {
        val content = StringBuilder()
        val toolCalls = linkedMapOf<Int, ToolCallAccumulator>()

        while (true) {
            val line = source.readUtf8Line() ?: break
            if (!line.startsWith("data:")) continue
            val data = line.removePrefix("data:").trim()
            if (data.isEmpty()) continue
            if (data == "[DONE]") break

            val json = runCatching { JSONObject(data) }.getOrNull() ?: continue
            val choice = json.optJSONArray("choices")?.optJSONObject(0) ?: continue
            val delta = choice.optJSONObject("delta") ?: continue

            delta.optStringOrEmpty("content").takeIf { it.isNotEmpty() }?.let {
                content.append(it)
                onTextDelta(it)
            }

            val deltaCalls = delta.optJSONArray("tool_calls") ?: continue
            for (i in 0 until deltaCalls.length()) {
                val chunk = deltaCalls.optJSONObject(i) ?: continue
                val index = chunk.optInt("index", 0)
                val acc = toolCalls.getOrPut(index) { ToolCallAccumulator() }
                chunk.optStringOrEmpty("id").takeIf { it.isNotEmpty() }?.let { acc.id = it }
                val fn = chunk.optJSONObject("function")
                fn?.optStringOrEmpty("name")?.takeIf { it.isNotEmpty() }?.let { acc.name = it }
                fn?.optStringOrEmpty("arguments")?.let { acc.arguments.append(it) }
            }
        }

        val calls = toolCalls.values
            .filter { it.name.isNotEmpty() }
            .map { ToolCall(it.id, it.name, it.arguments.toString()) }

        return ChatResult.Completed(content.toString(), calls)
    }

    private fun parseErrorMessage(body: String, code: Int): String {
        val message = runCatching {
            JSONObject(body).optJSONObject("error")?.let { it.optStringOrEmpty("message") }
        }.getOrNull().orEmpty()
        return message.ifBlank {
            "Request failed (HTTP $code): ${body.take(300)}"
        }
    }

    private class ToolCallAccumulator {
        var id: String = ""
        var name: String = ""
        val arguments = StringBuilder()
    }

    companion object {
        const val BASE_URL = "https://api.deepseek.com"

        private fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            // Streaming responses can be quiet for long stretches between
            // tokens, so the read timeout is effectively disabled.
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .build()
    }
}
