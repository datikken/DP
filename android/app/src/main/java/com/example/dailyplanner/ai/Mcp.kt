package com.example.dailyplanner.ai

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * A minimal Model Context Protocol (MCP) client over the streamable-HTTP
 * transport (JSON-RPC 2.0), mirroring the Electron app's `src/mcp.ts`.
 *
 * On Android there is no way to spawn a local subprocess, so only HTTP(S) MCP
 * servers are supported. The client performs the standard handshake
 * (initialize → initialized → tools/list) and exposes the server's tools to
 * the agent loop.
 */

const val MCP_PROTOCOL_VERSION = "2024-11-05"
const val MCP_CLIENT_NAME = "DailyPlanner"
const val MCP_CLIENT_VERSION = "1.0.1"

private val JSON_MEDIA = "application/json".toMediaType()

/** A user-configured MCP server (Android supports the streamable-HTTP transport). */
data class McpServerConfig(
    val id: String,
    val name: String,
    val url: String,
    val headers: Map<String, String> = emptyMap(),
    val readOnly: Boolean = false,
    val enabled: Boolean = true
)

/** A tool advertised by an MCP server (`tools/list`). */
data class McpTool(
    val name: String,
    val description: String,
    val inputSchema: JSONObject
)

/** Outcome of a connection test shown in the settings screen. */
data class McpTestOutcome(
    val serverName: String?,
    val serverVersion: String?,
    val tools: List<McpTool>
)

private fun defaultMcpClient(): OkHttpClient = OkHttpClient.Builder()
    .connectTimeout(30, TimeUnit.SECONDS)
    .writeTimeout(60, TimeUnit.SECONDS)
    .readTimeout(120, TimeUnit.SECONDS)
    .build()

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

class McpConnection(
    private val config: McpServerConfig,
    private val client: OkHttpClient = defaultMcpClient()
) {
    private var sessionId: String? = null
    private var nextId = 1
    private var toolsCache: List<McpTool>? = null
    private var serverInfo: JSONObject? = null

    /** Runs the handshake (once) and returns the server's tools. */
    suspend fun listTools(): Result<List<McpTool>> {
        toolsCache?.let { return Result.success(it) }
        return withContext(Dispatchers.IO) {
            runCatching {
                serverInfo = send(
                    "initialize",
                    JSONObject().apply {
                        put("protocolVersion", MCP_PROTOCOL_VERSION)
                        put("capabilities", JSONObject())
                        put("clientInfo", JSONObject().apply {
                            put("name", MCP_CLIENT_NAME)
                            put("version", MCP_CLIENT_VERSION)
                        })
                    }
                )
                notify("notifications/initialized")
                val list = send("tools/list", JSONObject())
                val tools = (list.optJSONArray("tools") ?: JSONArray()).let { array ->
                    (0 until array.length()).map { i ->
                        val t = array.getJSONObject(i)
                        McpTool(
                            name = t.optString("name"),
                            description = t.optString("description"),
                            inputSchema = t.optJSONObject("inputSchema") ?: JSONObject().apply {
                                put("type", "object")
                                put("properties", JSONObject())
                            }
                        )
                    }
                }
                toolsCache = tools
                tools
            }
        }
    }

    /** Calls a tool, returning a JSON-encoded result string for the model. */
    suspend fun callTool(name: String, arguments: JSONObject): String = withContext(Dispatchers.IO) {
        val result = send(
            "tools/call",
            JSONObject().apply {
                put("name", name)
                put("arguments", arguments)
            }
        )
        formatCallResult(result)
    }

    fun serverName(): String? = serverInfo?.optJSONObject("serverInfo")?.optString("name")
    fun serverVersion(): String? = serverInfo?.optJSONObject("serverInfo")?.optString("version")

    // ---- HTTP / JSON-RPC ----

    private fun send(method: String, params: JSONObject): JSONObject {
        val id = nextId++
        val body = JSONObject().apply {
            put("jsonrpc", "2.0")
            put("id", id)
            put("method", method)
            put("params", params)
        }

        val builder = Request.Builder()
            .url(config.url)
            .post(body.toString().toRequestBody(JSON_MEDIA))
        builder.header("Accept", "application/json, text/event-stream")
        config.headers.forEach { (k, v) -> builder.header(k, v) }
        sessionId?.let { builder.header("Mcp-Session-Id", it) }

        client.newCall(builder.build()).execute().use { response ->
            val responseSession = response.header("Mcp-Session-Id")
            if (!responseSession.isNullOrBlank()) sessionId = responseSession

            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw IllegalStateException("HTTP ${response.code}: ${text.take(200)}")
            }
            val rpc = parseJsonRpc(text)
            val error = rpc.optJSONObject("error")
            if (error != null) {
                throw IllegalStateException(error.optString("message", "MCP error."))
            }
            return rpc.optJSONObject("result") ?: JSONObject()
        }
    }

    private fun notify(method: String) {
        val body = JSONObject().apply {
            put("jsonrpc", "2.0")
            put("method", method)
        }
        val builder = Request.Builder()
            .url(config.url)
            .post(body.toString().toRequestBody(JSON_MEDIA))
        builder.header("Accept", "application/json, text/event-stream")
        config.headers.forEach { (k, v) -> builder.header(k, v) }
        sessionId?.let { builder.header("Mcp-Session-Id", it) }
        runCatching { client.newCall(builder.build()).execute().use { it.body?.close() } }
    }

    private fun parseJsonRpc(body: String): JSONObject {
        val trimmed = body.trim()
        if (trimmed.contains("data:")) {
            val responses = parseSse(trimmed)
            return responses.lastOrNull()
                ?: throw IllegalStateException("Empty SSE response from MCP server.")
        }
        return JSONObject(trimmed)
    }

    /** Extracts each JSON-RPC response carried by an SSE body. */
    private fun parseSse(body: String): List<JSONObject> {
        val result = mutableListOf<JSONObject>()
        val dataLines = mutableListOf<String>()
        fun flush() {
            if (dataLines.isNotEmpty()) {
                val payload = dataLines.joinToString("\n")
                dataLines.clear()
                runCatching { JSONObject(payload) }.getOrNull()?.let { result.add(it) }
            }
        }
        for (line in body.split(Regex("\\r?\\n"))) {
            if (line.startsWith("data:")) {
                dataLines.add(line.removePrefix("data:").trimStart())
            } else if (line.isBlank()) {
                flush()
            }
        }
        flush()
        return result
    }

    private fun formatCallResult(result: JSONObject): String {
        val content = result.optJSONArray("content") ?: JSONArray()
        val text = (0 until content.length())
            .map { content.optJSONObject(it) }
            .filter { it != null && it.optString("type") == "text" }
            .joinToString("\n") { it!!.optString("text") }

        return if (result.optBoolean("isError", false)) {
            JSONObject().put("error", text.ifBlank { "MCP tool returned an error." }).toString()
        } else if (text.isNotEmpty()) {
            JSONObject().put("content", text).toString()
        } else {
            result.opt("structuredContent")?.toString() ?: result.toString()
        }
    }
}

// ---------------------------------------------------------------------------
// Connection manager (shared by the agent loop)
// ---------------------------------------------------------------------------

class McpManager {
    private data class Entry(val config: McpServerConfig, val connection: McpConnection)

    private val connections = mutableMapOf<String, Entry>()

    suspend fun listTools(config: McpServerConfig): Result<List<McpTool>> {
        val entry = connections[config.id]
        if (entry != null && entry.config == config) {
            return entry.connection.listTools()
        }
        val connection = McpConnection(config)
        connections[config.id] = Entry(config, connection)
        return connection.listTools().also { result ->
            if (result.isFailure) connections.remove(config.id)
        }
    }

    suspend fun callTool(config: McpServerConfig, name: String, arguments: JSONObject): String {
        val ensured = listTools(config)
        if (ensured.isFailure) {
            return JSONObject()
                .put("error", ensured.exceptionOrNull()?.message ?: "MCP connection failed.")
                .toString()
        }
        val connection = connections[config.id]?.connection
            ?: return JSONObject().put("error", "MCP connection lost.").toString()
        return runCatching { connection.callTool(name, arguments) }.getOrElse {
            connections.remove(config.id)
            JSONObject().put("error", it.message ?: "MCP tool call failed.").toString()
        }
    }
}

/** Shared manager used by the agent loop and the settings screen. */
val mcpManager = McpManager()

/** Connects to a server with a throwaway connection (settings "Test" button). */
suspend fun testMcpConnection(config: McpServerConfig): Result<McpTestOutcome> {
    return runCatching {
        val connection = McpConnection(config)
        val tools = connection.listTools().getOrThrow()
        McpTestOutcome(
            serverName = connection.serverName(),
            serverVersion = connection.serverVersion(),
            tools = tools
        )
    }
}

// ---------------------------------------------------------------------------
// Agent-tool mapping
// ---------------------------------------------------------------------------

private fun sanitizeName(name: String): String =
    name.replace(Regex("[^a-zA-Z0-9_-]+"), "_").trim('_').ifBlank { "tool" }

private fun McpTool.toAgentTool(server: McpServerConfig): Tool = object : Tool {
    override val name = "mcp__${sanitizeName(server.name)}__${sanitizeName(this@toAgentTool.name)}"
    override val description =
        "[MCP · ${server.name}] ${if (this@toAgentTool.description.isBlank()) this@toAgentTool.name else this@toAgentTool.description}"
    override val permission = if (server.readOnly) ToolPermission.READ else ToolPermission.WRITE
    override val parameters = this@toAgentTool.inputSchema
    override suspend fun execute(arguments: JSONObject): String =
        mcpManager.callTool(server, this@toAgentTool.name, arguments)
}

/** Connects to every enabled MCP server and returns its tools as agent tools. */
suspend fun buildMcpAgentTools(store: McpSettingsStore): List<Tool> {
    val servers = store.servers().first().filter { it.enabled }
    if (servers.isEmpty()) return emptyList()
    return servers.flatMap { server ->
        mcpManager.listTools(server).getOrElse { emptyList() }.map { it.toAgentTool(server) }
    }
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

private val Context.mcpDataStore by preferencesDataStore(name = "mcp_settings")

class McpSettingsStore(private val context: Context) {

    private object Keys {
        val servers = stringPreferencesKey("servers_json")
    }

    fun servers(): Flow<List<McpServerConfig>> = context.mcpDataStore.data.map { prefs ->
        parseServers(prefs[Keys.servers])
    }

    suspend fun saveServers(servers: List<McpServerConfig>) {
        context.mcpDataStore.edit { prefs -> prefs[Keys.servers] = serializeServers(servers) }
    }

    private fun parseServers(json: String?): List<McpServerConfig> {
        if (json.isNullOrBlank()) return emptyList()
        return runCatching {
            val array = JSONArray(json)
            (0 until array.length()).mapNotNull { i ->
                val o = array.optJSONObject(i) ?: return@mapNotNull null
                McpServerConfig(
                    id = o.optString("id").ifBlank { UUID.randomUUID().toString() },
                    name = o.optString("name"),
                    url = o.optString("url"),
                    headers = jsonObjectToMap(o.optJSONObject("headers")),
                    readOnly = o.optBoolean("readOnly", false),
                    enabled = o.optBoolean("enabled", true)
                )
            }
        }.getOrDefault(emptyList())
    }

    private fun serializeServers(servers: List<McpServerConfig>): String {
        val array = JSONArray()
        servers.forEach { server ->
            array.put(
                JSONObject().apply {
                    put("id", server.id)
                    put("name", server.name)
                    put("url", server.url)
                    put("headers", mapToJsonObject(server.headers))
                    put("readOnly", server.readOnly)
                    put("enabled", server.enabled)
                }
            )
        }
        return array.toString()
    }

    private fun jsonObjectToMap(obj: JSONObject?): Map<String, String> {
        if (obj == null) return emptyMap()
        val map = mutableMapOf<String, String>()
        obj.keys().forEach { key -> map[key] = obj.optString(key) }
        return map
    }

    private fun mapToJsonObject(map: Map<String, String>): JSONObject =
        JSONObject().apply { map.forEach { (key, value) -> put(key, value) } }
}
