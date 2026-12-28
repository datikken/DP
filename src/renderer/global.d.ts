import type {
  AiConversationListResult,
  AiConversationResult,
  AiEvent,
  AiMessageListResult,
  AiSendResult,
  AiSettings,
  AuthResult,
  BoardCreateInput,
  BoardDeleteResult,
  BoardListResult,
  BoardReorderResult,
  BoardResult,
  BoardUpdateInput,
  DatabaseBackupResult,
  FolderDeleteResult,
  FolderListResult,
  FolderResult,
  KanbanColumnCreateInput,
  KanbanColumnDeleteResult,
  KanbanColumnListResult,
  KanbanColumnReorderResult,
  KanbanColumnResult,
  KanbanColumnUpdateInput,
  LinkCheckResult,
  LinkCreateInput,
  LinkDeleteResult,
  LinkListResult,
  LinkResult,
  LinkUpdateInput,
  McpServerConfig,
  McpServerDeleteResult,
  McpServerListResult,
  McpServerSaveResult,
  McpTestResult,
  NoteCreateInput,
  NoteDeleteResult,
  NoteListResult,
  NoteResult,
  NoteUpdateInput,
  OpenExternalResult,
} from '../types';

declare global {
  interface Window {
    auth: {
      register: (username: string, password: string) => Promise<AuthResult>;
      login: (username: string, password: string) => Promise<AuthResult>;
      logout: () => Promise<{ ok: true }>;
      current: () => Promise<string | null>;
      session: () => Promise<{ id: string; username: string } | null>;
      onLoggedOut: (callback: () => void) => void;
    };
    links: {
      list: () => Promise<LinkListResult>;
      get: (id: string) => Promise<LinkResult>;
      create: (input: LinkCreateInput) => Promise<LinkResult>;
      update: (id: string, input: LinkUpdateInput) => Promise<LinkResult>;
      remove: (id: string) => Promise<LinkDeleteResult>;
      check: (id: string) => Promise<LinkCheckResult>;
      reorder: (orderedIds: string[], pinnedCount: number) => Promise<LinkListResult>;
      pin: (id: string, pinned: boolean) => Promise<LinkResult>;
      openExternal: (url: string) => Promise<OpenExternalResult>;
    };
    notes: {
      list: () => Promise<NoteListResult>;
      get: (id: string) => Promise<NoteResult>;
      create: (input: NoteCreateInput) => Promise<NoteResult>;
      update: (id: string, input: NoteUpdateInput) => Promise<NoteResult>;
      remove: (id: string) => Promise<NoteDeleteResult>;
    };
    folders: {
      list: () => Promise<FolderListResult>;
      create: (name: string, parentId: string | null) => Promise<FolderResult>;
      rename: (id: string, name: string) => Promise<FolderResult>;
      move: (id: string, parentId: string | null) => Promise<FolderResult>;
      remove: (id: string) => Promise<FolderDeleteResult>;
    };
    boards: {
      list: () => Promise<BoardListResult>;
      create: (input: BoardCreateInput) => Promise<BoardResult>;
      rename: (id: string, input: BoardUpdateInput) => Promise<BoardResult>;
      remove: (id: string) => Promise<BoardDeleteResult>;
      reorder: (orderedIds: string[]) => Promise<BoardReorderResult>;
    };
    kanban: {
      list: (boardId: string) => Promise<KanbanColumnListResult>;
      listArchived: (boardId: string) => Promise<KanbanColumnListResult>;
      create: (input: KanbanColumnCreateInput) => Promise<KanbanColumnResult>;
      rename: (id: string, input: KanbanColumnUpdateInput) => Promise<KanbanColumnResult>;
      archive: (id: string) => Promise<KanbanColumnResult>;
      unarchive: (id: string) => Promise<KanbanColumnResult>;
      remove: (id: string) => Promise<KanbanColumnDeleteResult>;
      reorder: (boardId: string, orderedIds: string[]) => Promise<KanbanColumnReorderResult>;
    };
    settings: {
      sync: (pair: (codes: string[], name: string) => void) => Promise<string | null>;
      cancelSync: () => void;
      exportSql: () => Promise<DatabaseBackupResult>;
      importSql: () => Promise<DatabaseBackupResult>;
    };
    ai: {
      getSettings: () => Promise<AiSettings>;
      saveApiKey: (key: string) => Promise<{ ok: true }>;
      saveModel: (model: string) => Promise<{ ok: true }>;
      saveTemperature: (temperature: number) => Promise<{ ok: true }>;
      saveReadOnly: (readOnly: boolean) => Promise<{ ok: true }>;
      listConversations: () => Promise<AiConversationListResult>;
      createConversation: () => Promise<AiConversationResult>;
      renameConversation: (id: string, title: string) => Promise<AiConversationResult>;
      deleteConversation: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>;
      listMessages: (conversationId: string) => Promise<AiMessageListResult>;
      send: (
        text: string,
        conversationId: string | null,
        images?: string[]
      ) => Promise<AiSendResult>;
      stop: () => Promise<{ ok: true }>;
      resolveApproval: (approved: boolean) => Promise<{ ok: true }>;
      onEvent: (callback: (event: AiEvent) => void) => void;
    };
    mcp: {
      listServers: () => Promise<McpServerListResult>;
      saveServer: (server: McpServerConfig) => Promise<McpServerSaveResult>;
      deleteServer: (id: string) => Promise<McpServerDeleteResult>;
      testServer: (server: McpServerConfig) => Promise<McpTestResult>;
    };
    app: {
      onFlushRequest: (callback: () => void) => void;
      flushDone: () => void;
      copyText: (text: string) => Promise<{ ok: boolean }>;
    };
  }
}

export {};

