package com.example.dailyplanner.ai

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive

/**
 * The agent loop: the turn → step → model → tools → repeat driver, the Kotlin
 * mirror of the harness `agent-loop`. It owns the in-memory model history and
 * reports each settled assistant message and tool result through callbacks so
 * the caller can persist them incrementally.
 */
class AgentLoop(
    private val llm: LlmClient,
    private val executor: ToolExecutor,
    private val systemPrompt: SystemPromptBuilder
) {
    suspend fun run(
        apiKey: String,
        model: String,
        temperature: Double,
        priorHistory: List<ApiMessage>,
        onTextDelta: (String) -> Unit,
        onAssistantComplete: suspend (content: String, toolCalls: List<ToolCall>) -> Unit,
        onToolStart: (ToolCall) -> Unit,
        onToolResult: suspend (call: ToolCall, result: String) -> Unit,
        approve: suspend (ToolCall) -> Boolean,
        maxSteps: Int = 8
    ) {
        val history = mutableListOf<ApiMessage>()
        history += systemPrompt.build()
        history += priorHistory

        var steps = 0
        while (steps < maxSteps && currentCoroutineContext().isActive) {
            steps++

            val result = llm.streamChat(
                apiKey = apiKey,
                request = ChatRequest(
                    model = model,
                    messages = history.toList(),
                    tools = executor.definitions,
                    temperature = temperature
                ),
                onTextDelta = onTextDelta
            )

            when (result) {
                is ChatResult.Error -> throw LlmException(result.message)
                is ChatResult.Completed -> {
                    history += ApiMessage(
                        role = "assistant",
                        content = result.content,
                        toolCalls = result.toolCalls
                    )
                    onAssistantComplete(result.content, result.toolCalls)

                    if (result.toolCalls.isEmpty()) return

                    for (call in result.toolCalls) {
                        onToolStart(call)
                        val toolResult = executor.execute(call, approve)
                        history += ApiMessage(
                            role = "tool",
                            content = toolResult,
                            toolCallId = call.id
                        )
                        onToolResult(call, toolResult)
                    }
                }
            }
        }
    }
}
