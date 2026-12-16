package com.example.dailyplanner.ai

import org.json.JSONArray
import org.json.JSONObject

/** How a tool is gated by the approval policy. */
enum class ToolPermission { READ, WRITE, DESTRUCTIVE }

/**
 * A model-facing tool. `execute` receives the model-provided arguments (already
 * parsed as a JSON object) and returns a JSON-encoded result string; that
 * string is what the model sees as the tool output.
 */
interface Tool {
    val name: String
    val description: String
    val permission: ToolPermission

    /** JSON Schema describing the arguments the model may supply. */
    val parameters: JSONObject

    suspend fun execute(arguments: JSONObject): String
}

/** Converts a tool into the `tools[]` entry the API expects. */
fun Tool.toFunctionDefinition(): JSONObject = JSONObject().apply {
    put("type", "function")
    put("function", JSONObject().apply {
        put("name", name)
        put("description", description)
        put("parameters", parameters)
    })
}

/** A JSON object (`{"error": "..."}`) for tool failures. */
fun errorJson(message: String): String =
    JSONObject().put("error", message).toString()

// ---- JSON-Schema builders (keeps tool definitions terse) ----

fun schemaObject(
    vararg properties: Pair<String, JSONObject>,
    required: List<String> = emptyList()
): JSONObject = JSONObject().apply {
    put("type", "object")
    put("properties", JSONObject().apply {
        properties.forEach { (name, schema) -> put(name, schema) }
    })
    if (required.isNotEmpty()) {
        put("required", JSONArray(required))
    }
}

fun schemaString(description: String): JSONObject = JSONObject().apply {
    put("type", "string")
    put("description", description)
}

fun schemaStringEnum(description: String, values: List<String>): JSONObject = JSONObject().apply {
    put("type", "string")
    put("description", description)
    put("enum", JSONArray(values))
}
