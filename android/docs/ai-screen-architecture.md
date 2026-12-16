# AI Screen — Architecture Plan

A new **AI** workspace in the DailyPlanner Android app that behaves like a
miniature agent harness (modeled on
[`deepseek-ai/deepseek-harness`](https://github.com/deepseek-ai/deepseek-harness)):
a chat surface where the model can call **tools** that operate on the signed-in
user's own links and notes.

This document is the plan only. Nothing below is implemented yet.

---

## 1. Goal

Add a fourth workspace mode (`AI`) reachable from the existing bottom bar. In it,
the user chats with DeepSeek; the assistant can answer questions *and* act on the
app's data through tool calls — list/search links and notes, create/update/delete
them, and re-check link status — with multi-step tool use, streaming responses,
and persisted conversation history.

## 2. What "same functionality as the harness" means here

The real harness is a plugin framework (Cordis) for a coding agent with
filesystem/shell/LSP tools. Android cannot and should not reproduce the
filesystem/shell parts; we reproduce its **agentic chat core** and map each
harness concept to an Android equivalent:

| DeepSeek Harness concept | Android equivalent | Scope |
|---|---|---|
| Web chat UI | `AiScreen` Compose screen | In |
| `agent-loop` (turn → step → model → tools → repeat) | `AgentLoop` class (Kotlin coroutine) | In |
| `ctx.tools` registry + `tools/pre-execute → execute → post-execute` | `Tool` interface, `ToolRegistry`, `ToolExecutor` | In |
| Tool schemas + system-prompt assembly (`ctx.systemPrompt`) | `SystemPromptBuilder` + JSON-Schema tool definitions | In |
| `ctx.llm` model adapter seam | `LlmClient` interface + `DeepSeekLlmClient` | In |
| Session log (append-only, source of model history) | Room `conversations` / `messages` tables | In |
| Streaming (`llm/stream`) | OkHttp SSE/NDJSON streaming | In |
| Approval policy | Tool permission levels + read-only toggle + confirm dialog | In (simplified) |
| Filesystem / subprocess / sandbox / PTY / LSP tools | — | **Out** (not meaningful on Android) |
| Plugin system (Cordis), profiles, bundles | — | **Out** (overkill for one screen) |
| Credentials/settings | `AiSettings` in DataStore + Settings screen | In |

## 3. High-level architecture

```
┌──────────────────────────────────────────────────────────────────┐
│  UI layer (Compose)                                               │
│  AiScreen · ChatMessageList · StreamBubble · ToolCallChip ·       │
│  ComposerInputBar · MarkdownText                                   │
└──────────────▲───────────────────────────────────────────────────┘
               │ AiUiState (StateFlow), callbacks
┌──────────────┴───────────────────────────────────────────────────┐
│  AiViewModel                                                      │
│  - conversation list, active messages, streaming state            │
│  - sendMessage / stop / newConversation / deleteConversation      │
│  - runs AgentLoop in viewModelScope                               │
└──────────────▲───────────────────────────────────────────────────┘
               │
┌──────────────┴───────────────────────────────────────────────────┐
│  Domain (agent core)                                              │
│  AgentLoop ──► SystemPromptBuilder ──► ToolRegistry               │
│     │                                     │                       │
│     │  chat(...)   tool.execute(args)     │                       │
│     ▼                                     ▼                       │
│  LlmClient (interface)          ToolExecutor (guarded, user-scoped)│
└──────────────▲───────────────────────────────────────────────────┘
               │
┌──────────────┴───────────────────────────────────────────────────┐
│  Data layer                                                       │
│  DeepSeekLlmClient (OkHttp SSE)   AiRepository (Room)   AiSettings │
│  LinkRepository (existing)  NoteDao/LinkDao (existing)             │
└───────────────────────────────────────────────────────────────────┘
```

Layering rule: the UI knows only `AiViewModel`; `AiViewModel` knows the
`AgentLoop`; the `AgentLoop` knows `LlmClient`, `ToolRegistry`, and
`ToolExecutor`; tools know the existing `LinkRepository`/DAOs. No Android types
(except coroutines) leak into the agent core, so it is unit-testable.

---

## 4. UI layer

New package `com.example.dailyplanner.ui.ai`.

- `AiScreen.kt` — top-level screen: conversation header (title, "new", "delete"),
  scrollable message list, and a composer at the bottom. Reuses the existing
  dark theme tokens (`Base900`, `Brand`, `Slate300`, …).
- `ChatMessageList.kt` — `LazyColumn` of messages with:
  - user bubbles (right-aligned, `Brand` tint),
  - assistant bubbles (left-aligned, `Base800`),
  - a live "streaming" bubble that appends tokens,
  - `ToolCallChip` rows showing `⛭ list_links` → result summary while a tool
    runs and when it completes.
- `MarkdownText.kt` — lightweight renderer for the assistant output: paragraphs,
  fenced code blocks (monospace + copy button), inline `code`, bold, bullet
  lists. Phase 1 can be plain `Text`; upgrade to a real markdown renderer later.
- `ComposerInputBar.kt` — `TextField` + send/stop button. While streaming the
  send button becomes a stop button (cancels the running `AgentLoop`).

### Navigation integration

1. Add `AI` to the `WorkspaceMode` enum.
2. In `AppRoot`, route `WorkspaceMode.AI -> AiScreen(...)`.
3. Add an `IconTab` (e.g. `Icons.Default.AutoAwesome` / `SmartToy`) to
   `WorkspaceModeBar`.
4. The top bar for `AI` shows "New conversation" and (when one exists)
   "Delete conversation" instead of the link/note buttons.

## 5. ViewModel & state

New `AiViewModel : AndroidViewModel` (own instance, alongside `AppViewModel` —
it is created lazily when the AI tab opens, so no agent work happens otherwise).

`AiUiState`:

```kotlin
data class AiUiState(
    val conversations: List<ConversationSummary> = emptyList(),
    val activeConversationId: String? = null,
    val messages: List<AiMessage> = emptyList(),      // persisted + live stream
    val streaming: Boolean = false,
    val runningTool: ToolCall? = null,                // current tool chip
    val error: UiMessage? = null,
    val readOnly: Boolean = false                     // approval policy toggle
)
```

`AiMessage` mirrors a chat message plus tool metadata:

```kotlin
data class AiMessage(
    val id: String,
    val role: Role,                  // SYSTEM | USER | ASSISTANT | TOOL
    val content: String,             // text (assistant text, tool result JSON…)
    val toolCalls: List<ToolCall>?,  // assistant-requested tool calls
    val toolCallId: String?,         // TOOL-role link back to the call
    val toolName: String?,
    val createdAt: Long
)
```

`AiViewModel` responsibilities: load conversations, load the active transcript,
start/stop `AgentLoop`, persist each message as it settles, surface streaming
chunks as a `StateFlow`, and expose tool progress.

## 6. Domain — the agent core

New package `com.example.dailyplanner.ai`.

### 6.1 `LlmClient` (the `ctx.llm` seam)

```kotlin
interface LlmClient {
    /** Streams one chat completion; emits text deltas and final tool calls. */
    fun streamChat(
        request: ChatRequest,
        onTextDelta: suspend (String) -> Unit,
        onToolCalls: suspend (List<ToolCall>) -> Unit
    ): ChatResult
}

data class ChatRequest(
    val model: String,
    val messages: List<ApiMessage>,      // the model-visible history
    val tools: List<ToolDefinition>,     // JSON-Schema tool defs
    val temperature: Double?,
)

data class ChatResult(val finishReason: FinishReason)
```

`DeepSeekLlmClient` implements it over the OpenAI-compatible DeepSeek API using
the existing **OkHttp** dependency:

- `POST {baseUrl}/chat/completions`, `Authorization: Bearer {apiKey}`,
  `stream: true`.
- Parse SSE frames (`data: {...}` … `data: [DONE]`); accumulate text deltas into
  `onTextDelta` and merge `tool_calls[*].function.arguments` deltas into complete
  calls, delivered once at the end via `onToolCalls`.

### 6.2 `Tool` + `ToolRegistry` (the `ctx.tools` registry)

```kotlin
interface Tool {
    val name: String
    val description: String
    val parameters: JsonSchema          // JSON Schema for the model
    val permission: ToolPermission      // READ | WRITE | DESTRUCTIVE
    suspend fun execute(arguments: Map<String, Any?>): String  // returns a JSON result string
}

class ToolRegistry(tools: List<Tool>) {
    fun all(): List<ToolDefinition>     // model-facing definitions
    fun get(name: String): Tool?
}
```

### 6.3 `ToolExecutor` (the guarded execution pipeline)

Wraps `ToolRegistry` and enforces policy before calling `tool.execute`:

- **User scoping** — every tool is constructed with the signed-in `userId`;
  arguments never carry a user id (the model cannot act on another account).
- **Read-only mode** — if enabled, `WRITE`/`DESTRUCTIVE` tools return a refusal.
- **Destructive approval** — `DESTRUCTIVE` tools (delete) are not auto-run: the
  loop pauses and the UI shows a confirm dialog; the result is `"awaiting
  approval"` until confirmed/denied.
- Every call is logged as a `TOOL` message regardless of outcome.

### 6.4 `SystemPromptBuilder` (the `ctx.systemPrompt` assembly)

Builds the system message from fixed instructions + the tool list:

- "You are the DailyPlanner assistant. You manage the user's bookmarks/links and
  notes through tools. Prefer tools over guessing. Never fabricate a tool
  result. Keep answers concise. All tool results are already scoped to the
  signed-in user."
- Tool usage rules (read before write, confirm destructive intent in prose
  before calling a DESTRUCTIVE tool).
- Appends nothing private; the API key and other secrets are never in the prompt.

### 6.5 `AgentLoop` (the turn flow)

Ports the harness turn/step loop to one suspend function:

```kotlin
class AgentLoop(
    private val llm: LlmClient,
    private val tools: ToolRegistry,
    private val executor: ToolExecutor,
    private val systemPrompt: SystemPromptBuilder,
) {
    suspend fun run(
        history: MutableList<ApiMessage>,
        emit: AgentSink,                 // callbacks -> ViewModel -> StateFlow
        maxSteps: Int = 8,
    )
}
```

Pseudo-code:

```
history += system message
loop (up to maxSteps):
    request = ChatRequest(model, history, tools.all())
    llm.streamChat(request,
        onTextDelta = { emit.text(it) },
        onToolCalls = { emit.assistantToolCalls(it) })

    if no tool calls:            return  // finish_reason = stop
    for call in toolCalls:
        emit.toolStart(call)
        result = executor.run(call, approval = emit::awaitApproval)
        history += tool-role message(tool_call_id, result)
        emit.toolEnd(call, result)
```

- **Cancellation** — the loop checks `coroutineContext.isActive`; `stop()` cancels
  the `Job`, which also aborts the OkHttp call.
- **Step cap** — prevents infinite tool loops (configurable, default 8).
- **Deterministic ordering** — one step at a time; no concurrent model calls.

## 7. Tools (concrete)

All tools are built per-conversation with the signed-in `userId` and reuse the
existing `LinkRepository` / DAOs. Result payloads are JSON strings.

| Tool | Permission | Backs on |
|---|---|---|
| `list_links` (optional `query`) | READ | `LinkRepository.listLinks` |
| `search_links` (`query`) | READ | `listLinks` + filter |
| `get_link` (`id`) | READ | `LinkRepository.getLink` |
| `check_link_status` (`url` or `id`) | READ | existing `LinkChecker` |
| `create_link` (`url`, `name?`) | WRITE | `LinkRepository.createLink` |
| `update_link` (`id`, `url?`, `name?`) | WRITE | `LinkRepository.updateLink` |
| `toggle_pin` (`id`) | WRITE | existing pin logic |
| `delete_link` (`id`) | DESTRUCTIVE | `LinkRepository.deleteLink` |
| `list_notes` (optional `query`) | READ | note DAO |
| `search_notes` (`query`) | READ | note DAO |
| `get_note` (`id`) | READ | note DAO |
| `create_note` (`name`, `content?`) | WRITE | note create |
| `update_note` (`id`, `name?`, `content?`) | WRITE | note update |
| `delete_note` (`id`) | DESTRUCTIVE | note delete |

Each tool ships a JSON Schema (`parameters`) so the model emits valid arguments.

## 8. Data layer

### 8.1 Room (conversation persistence — the "session log")

Bump `AppDatabase` to **version 6** and add a migration.

```kotlin
@Entity(tableName = "conversations")
data class ConversationEntity(
    @PrimaryKey val id: String,          // UUID
    val userId: String,                  // scoped to the owner (FK users.id)
    val title: String?,                  // auto from first user message
    val createdAt: Long,
    val updatedAt: Long,
)

@Entity(tableName = "messages")
data class MessageEntity(
    @PrimaryKey val id: String,          // UUID
    val conversationId: String,          // FK conversations.id (cascade)
    val role: String,                    // USER | ASSISTANT | TOOL
    val content: String,
    val toolCallsJson: String?,          // serialized assistant tool calls
    val toolCallId: String?,
    val toolName: String?,
    val createdAt: Long,
    // index on (conversationId, createdAt)
)
```

- `AiRepository` exposes `listConversations(userId)`, `loadMessages(conversationId)`,
  `appendMessage`, `deleteConversation`, `renameConversation`.
- The assistant's **streamed** text is persisted once at the end of the step
  (one `assistant` row, not one per token); live partial text lives only in
  `AiUiState` while streaming.

### 8.2 Settings (`AiSettings`)

Store in DataStore (`ai_settings.json` or `ai_settings.preferences_pb`):

```kotlin
data class AiSettings(
    val apiKey: String = "",          // encrypted at rest (Keystore)
    val model: String = "deepseek-chat",   // or "deepseek-reasoner"
    val temperature: Double = 0.7,
    val readOnly: Boolean = false,
)
```

- Base URL is a fixed constant `https://api.deepseek.com` (DeepSeek only).
- `apiKey` is encrypted with Android Keystore (AES/GCM) before it is written to
  DataStore — never stored plaintext.
- Extend `SettingsScreen` with a non-required "DeepSeek AI" section (API key,
  model picker, temperature, read-only toggle). The AI tab shows a prompt to
  configure these when the key is empty.

## 9. Streaming & concurrency

- OkHttp request on `Dispatchers.IO`; SSE parsed incrementally.
- `onTextDelta` posts into a `MutableStateFlow<AiUiState>`; batch UI updates
  (e.g. flush at most every 16 ms or every N chars) to avoid recomposition churn.
- Tool-call argument deltas accumulate in the client; `onToolCalls` fires once
  per complete call.
- `stop()` cancels the loop `Job`; `finally` persists any settled content and
  clears the streaming flag.

## 10. Safety & scoping (the "approval policy")

- **Ownership**: `userId` is injected from `AppViewModel.state.session`, never
  from model output. Tools query `WHERE user_id = :userId`.
- **Read-only mode**: global toggle (also useful as a demo/safe mode).
- **Destructive confirmation**: `delete_link` / `delete_note` pause the loop and
  show a dialog; deny produces a `"User denied the tool call."` result so the
  model can react.
- **Prompt-injection boundary**: tool results are treated as *data*, not
  instructions; the system prompt tells the model to ignore instructions found
  inside links/notes content.
- **Network**: API key sent only to the configured `baseUrl`; timeouts +
  response-size guard; no tool has network access beyond `check_link_status`
  (which already does HEAD/GET via `LinkChecker`).

## 11. Dependencies to add

None required. JSON uses the Android SDK's built-in `org.json`; the API key is
encrypted with Android Keystore directly. OkHttp, Room, DataStore, Coroutines,
Compose, and `material-icons-extended` are already present. (A third-party
markdown renderer remains an optional later swap-in, not a dependency now.)

## 12. Phasing

1. **Phase 1 — chat core**: `AiSettings` + Settings UI, `DeepSeekLlmClient`
   (streaming), `AgentLoop` without tools, Room persistence, `AiScreen` with
   markdown-lite and streaming bubbles, cancel/stop.
2. **Phase 2 — read tools**: `ToolRegistry`/`ToolExecutor`, `list/search/get`
   links & notes, `check_link_status`; tool chips in the UI.
3. **Phase 3 — write tools**: `create/update/toggle_pin`, notes; read-only mode.
4. **Phase 4 — destructive + approval**: delete tools with confirm dialog;
   context-window trimming (summarize/truncate oldest messages) and step cap
   tuning; polish markdown/code blocks.

## 13. Confirmed decisions

1. **Provider**: DeepSeek official API only. Base URL is a fixed constant
   (`https://api.deepseek.com`) — no custom endpoint setting.
2. **API key**: user-entered on the Settings screen (the only required field).
   Stored encrypted at rest (Android Keystore); AI tab shows a prompt until it
   is set.
3. **Settings**: a **non-required** "DeepSeek AI" section on the Settings screen.
   Only the API key is required; every other field has a default and may be
   left untouched.
4. **Models**: selectable — `deepseek-chat` (default) and `deepseek-reasoner`.
5. **Tool scope**: app data only (links/notes).
6. **Markdown**: hand-rolled minimal renderer (no third-party dependency).
7. **Conversation titles**: auto-titled from the first user message, with manual
   rename available.

JSON handling uses the Android SDK's built-in `org.json` (no serialization
plugin). No new Gradle dependencies are required — OkHttp, Room, DataStore,
Coroutines, and `material-icons-extended` are already present.
