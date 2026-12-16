package com.example.dailyplanner.ai

import org.json.JSONObject

/**
 * The scoped tool registry: resolves tool names and exposes the model-facing
 * `tools[]` definitions (the `ctx.tools` equivalent).
 */
class ToolRegistry(tools: List<Tool>) {

    private val byName: Map<String, Tool> = tools.associateBy { it.name }

    val definitions: List<JSONObject> = tools.map { it.toFunctionDefinition() }

    fun find(name: String): Tool? = byName[name]
}

/**
 * The guarded execution pipeline (the harness `tools/pre-execute → execute →
 * post-execute`), enforcing the approval policy before a tool runs.
 */
class ToolExecutor(
    private val registry: ToolRegistry,
    private val readOnly: () -> Boolean
) {
    /** Model-facing tool definitions for the request's `tools[]` array. */
    val definitions: List<JSONObject> get() = registry.definitions

    suspend fun execute(call: ToolCall, approve: suspend (ToolCall) -> Boolean): String {
        val tool = registry.find(call.name)
            ?: return errorJson("Unknown tool '${call.name}'.")

        if (readOnly() && tool.permission != ToolPermission.READ) {
            return errorJson("Read-only mode is enabled; tool '${call.name}' is not allowed.")
        }

        if (tool.permission == ToolPermission.DESTRUCTIVE && !approve(call)) {
            return errorJson("User denied the tool call.")
        }

        val arguments = runCatching { JSONObject(call.arguments) }.getOrElse {
            return errorJson("Invalid arguments: ${it.message ?: "not valid JSON"}")
        }

        return runCatching { tool.execute(arguments) }
            .getOrElse { errorJson("Tool error: ${it.message ?: "unknown failure"}") }
    }
}
