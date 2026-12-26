export interface AuthUser {
  id: string;
  username: string;
}

export type AuthResult =
  | { ok: true; user: AuthUser }
  | { ok: false; error: string };

export interface Link {
  id: string;
  user_id: string;
  url: string;
  /** Display name for the link; null when the user gave none. */
  name: string | null;
  http_status: number | null;
  last_check: string | null;
  created_at: string;
  updated_at: string;
  /** 1 when the link is pinned, 0 otherwise. Pinned links sort first. */
  pinned: number;
  /** Manual sort order within the pinned/unpinned group. Lower comes first. */
  position: number;
}

/**
 * Fields required to create a link. Only a URL is needed; the name is optional
 * (it can be added later), and http_status / last_check are not set on creation
 * (they are populated by the checker).
 */
export interface LinkCreateInput {
  url: string;
  name?: string | null;
}

/** Fields a user may set when updating a link. */
export interface LinkUpdateInput {
  url: string;
  name?: string | null;
  http_status?: number | null;
  last_check?: string | null;
}

export type LinkResult =
  | { ok: true; link: Link }
  | { ok: false; error: string };

export type LinkListResult =
  | { ok: true; links: Link[] }
  | { ok: false; error: string };

/**
 * Result of a reorder operation: the full, freshly ordered list so the renderer
 * can trust the server's ordering instead of guessing.
 */
export type LinkReorderResult =
  | { ok: true; links: Link[] }
  | { ok: false; error: string };

/** Result of checking a link's URL: the updated link (with fresh status). */
export type LinkCheckResult =
  | { ok: true; link: Link }
  | { ok: false; error: string };

export type LinkDeleteResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

/** Result of asking the OS to open a link in the default browser. */
export type OpenExternalResult =
  | { ok: true }
  | { ok: false; error: string };

export type DatabaseBackupResult =
  | { ok: true; requiresLogin?: boolean }
  | { ok: false; cancelled: true }
  | { ok: false; error: string };

// ---- Notes ----

/**
 * A note: a titled, free-form long-text record owned by a user.
 * `name` is the title (required), `content` the body.
 */
export interface Note {
  id: string;
  user_id: string;
  /** Note title. Required, at most NOTE_NAME_MAX chars. */
  name: string;
  /** Note body: long free-form text; empty string when the note is blank. */
  content: string;
  /** Owning folder id, or null when the note is unfiled. */
  folder_id: string | null;
  /** Board the note lives on, or null when it is on no board. */
  board_id: string | null;
  /** Kanban column the note sits in, or null when it is in the Backlog. */
  kanban_column_id: string | null;
  /** Lifecycle status of the note. */
  status: NoteStatus;
  created_at: string;
  updated_at: string;
}

/** Fields required to create a note. Content is optional on creation. */
export interface NoteCreateInput {
  name: string;
  content?: string | null;
  /** Owning folder id; omitted/null leaves the note unfiled. */
  folder_id?: string | null;
  /** Board the note lives on; omitted/null leaves the note off every board. */
  board_id?: string | null;
  /** Kanban column id; omitted/null puts the note in the Backlog. */
  kanban_column_id?: string | null;
  /** Lifecycle status; defaults to 'active'. */
  status?: NoteStatus;
}

/**
 * Fields a user may set when updating a note. `folder_id`, `board_id`,
 * `kanban_column_id` and `status` are optional: when omitted the note keeps its
 * current value; `null` for the id fields clears the association.
 */
export interface NoteUpdateInput {
  name: string;
  content?: string | null;
  folder_id?: string | null;
  board_id?: string | null;
  kanban_column_id?: string | null;
  status?: NoteStatus;
}

export type NoteResult =
  | { ok: true; note: Note }
  | { ok: false; error: string };

export type NoteListResult =
  | { ok: true; notes: Note[] }
  | { ok: false; error: string };

export type NoteDeleteResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

// ---- Folders ----

/**
 * A folder that organises notes. `parent_id` is null for top-level folders and
 * otherwise points at the containing folder, forming a tree of any depth.
 */
export interface Folder {
  id: string;
  user_id: string;
  name: string;
  parent_id: string | null;
  created_at: string;
  updated_at: string;
}

export type FolderResult =
  | { ok: true; folder: Folder }
  | { ok: false; error: string };

export type FolderListResult =
  | { ok: true; folders: Folder[] }
  | { ok: false; error: string };

export type FolderDeleteResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

/** Maximum length of a folder name. */
export const FOLDER_NAME_MAX = 100;

/** Maximum length of a note title. */
export const NOTE_NAME_MAX = 200;
/** Maximum length of a note body (1 MiB of characters). */
export const NOTE_CONTENT_MAX = 1_000_000;

/** Lifecycle statuses a note may be in. */
export const NOTE_STATUSES = ['active', 'done', 'archived'] as const;
export type NoteStatus = (typeof NOTE_STATUSES)[number];
export const NOTE_STATUS_DEFAULT: NoteStatus = 'active';

// ---- Boards ----

/**
 * A kanban board: a named group of columns plus its own Backlog. A user may
 * keep any number of boards, each with its own workflow stages.
 * `position` is the manual order of boards; lower comes first.
 */
export interface Board {
  id: string;
  user_id: string;
  name: string;
  position: number;
  created_at: string;
  updated_at: string;
}

/** Fields required to create a board. */
export interface BoardCreateInput {
  name: string;
}

/** Fields a user may set when renaming a board. */
export interface BoardUpdateInput {
  name: string;
}

export type BoardResult =
  | { ok: true; board: Board }
  | { ok: false; error: string };

export type BoardListResult =
  | { ok: true; boards: Board[] }
  | { ok: false; error: string };

export type BoardDeleteResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

export type BoardReorderResult =
  | { ok: true; boards: Board[] }
  | { ok: false; error: string };

/** Maximum length of a board name. */
export const BOARD_NAME_MAX = 100;

// ---- Kanban columns ----

/**
 * A column on a kanban board (a workflow stage such as "To Do" or "Done").
 * `board_id` is the owning board; `position` is the manual left-to-right order
 * within that board (lower comes first).
 */
export interface KanbanColumn {
  id: string;
  user_id: string;
  board_id: string;
  name: string;
  position: number;
  /** 1 when the column is archived, 0 otherwise. Archived columns and their notes stay in the database but are hidden from the board. */
  archived: number;
  created_at: string;
  updated_at: string;
}

/** Fields required to create a kanban column. */
export interface KanbanColumnCreateInput {
  board_id: string;
  name: string;
}

/** Fields a user may set when renaming a kanban column. */
export interface KanbanColumnUpdateInput {
  name: string;
}

export type KanbanColumnResult =
  | { ok: true; column: KanbanColumn }
  | { ok: false; error: string };

export type KanbanColumnListResult =
  | { ok: true; columns: KanbanColumn[] }
  | { ok: false; error: string };

export type KanbanColumnDeleteResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

export type KanbanColumnReorderResult =
  | { ok: true; columns: KanbanColumn[] }
  | { ok: false; error: string };

/** Maximum length of a kanban column name. */
export const KANBAN_COLUMN_NAME_MAX = 100;

// ---- AI ----

/** A tool call the model requested: id, function name, and a JSON-args string. */
export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

/** A single message in a conversation, as persisted and rendered. */
export interface AiMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  /**
   * Photos attached to a user message, stored as `data:image/...;base64,...`
   * URLs. Sent to the model as multimodal `image_url` content parts and
   * rendered back as thumbnails in the chat history.
   */
  images: string[];
  /** Assistant tool calls, parsed from the stored JSON array (else empty). */
  toolCalls: ToolCall[];
  toolCallId: string | null;
  toolName: string | null;
  createdAt: string;
}

/** A chat conversation, owned by a user. */
export interface Conversation {
  id: string;
  userId: string;
  title: string | null;
  sourceNoteId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** DeepSeek AI configuration. Only `apiKey` is required to use the AI tab. */
export interface AiSettings {
  apiKey: string;
  model: string;
  temperature: number;
  readOnly: boolean;
}

/** The DeepSeek models offered in the settings UI. */
export const AI_MODELS = ['deepseek-chat', 'deepseek-reasoner', 'deepseek-flash'] as const;

export const AI_MODEL_DEFAULT = 'deepseek-chat';

/**
 * Models that accept image (`image_url`) content. `deepseek-flash` is the
 * current vision-capable DeepSeek model; the legacy
 * `deepseek-v4-flash-vision-exp` name is still accepted by the API.
 */
export const AI_VISION_MODELS = ['deepseek-flash', 'deepseek-v4-flash-vision-exp'] as const;

/** Whether a model name can see attached photos. */
export function aiModelSupportsVision(model: string): boolean {
  return (AI_VISION_MODELS as readonly string[]).includes(model);
}

export type AiConversationResult =
  | { ok: true; conversation: Conversation }
  | { ok: false; error: string };

export type AiConversationListResult =
  | { ok: true; conversations: Conversation[] }
  | { ok: false; error: string };

export type AiMessageListResult =
  | { ok: true; messages: AiMessage[] }
  | { ok: false; error: string };

/** Result of starting a chat turn: the conversation id and the stored user message. */
export type AiSendResult =
  | { ok: true; conversationId: string; userMessage: AiMessage }
  | { ok: false; error: string };

/** Streaming events pushed from the main process while a turn runs. */
export type AiEvent =
  | { type: 'delta'; conversationId: string; text: string }
  | { type: 'assistant'; conversationId: string; message: AiMessage }
  | { type: 'tool-start'; conversationId: string; call: ToolCall }
  | { type: 'tool-result'; conversationId: string; message: AiMessage }
  | { type: 'approval'; conversationId: string; call: ToolCall }
  | { type: 'error'; conversationId: string; message: string }
  | { type: 'done'; conversationId: string };

// ---- MCP (Model Context Protocol) ----

/** Transport used to reach an MCP server. */
export type McpTransport = 'stdio' | 'http';

/**
 * A user-configured MCP server. `stdio` servers are launched as a local
 * subprocess; `http` servers are reached over the streamable-HTTP transport.
 * `readOnly` downgrades every tool the server exposes to READ permission, so
 * they are blocked while the assistant is in read-only mode.
 */
export interface McpServerConfig {
  id: string;
  name: string;
  transport: McpTransport;
  /** stdio only: the command to run (e.g. `npx`). */
  command?: string;
  /** stdio only: arguments to pass to the command. */
  args?: string[];
  /** stdio only: extra environment variables for the subprocess. */
  env?: Record<string, string>;
  /** http only: the server URL (e.g. `http://127.0.0.1:3000/mcp`). */
  url?: string;
  /** http only: extra headers (e.g. an Authorization bearer token). */
  headers?: Record<string, string>;
  readOnly: boolean;
  enabled: boolean;
}

export type McpServerListResult =
  | { ok: true; servers: McpServerConfig[] }
  | { ok: false; error: string };

export type McpServerSaveResult =
  | { ok: true; server: McpServerConfig }
  | { ok: false; error: string };

export type McpServerDeleteResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

/** A tool advertised by an MCP server (the `tools/list` shape). */
export interface McpToolInfo {
  name: string;
  description: string;
}

/** Result of connecting to a server and listing its tools. */
export type McpTestResult =
  | {
      ok: true;
      serverInfo: { name?: string; version?: string } | null;
      tools: McpToolInfo[];
    }
  | { ok: false; error: string };

