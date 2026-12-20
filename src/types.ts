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
  created_at: string;
  updated_at: string;
}

/** Fields required to create a note. Content is optional on creation. */
export interface NoteCreateInput {
  name: string;
  content?: string | null;
  /** Owning folder id; omitted/null leaves the note unfiled. */
  folder_id?: string | null;
}

/**
 * Fields a user may set when updating a note. `folder_id` is optional: when
 * omitted the note keeps its current folder; `null` moves it to unfiled.
 */
export interface NoteUpdateInput {
  name: string;
  content?: string | null;
  folder_id?: string | null;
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
export const AI_MODELS = ['deepseek-chat', 'deepseek-reasoner'] as const;

export const AI_MODEL_DEFAULT = 'deepseek-chat';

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

