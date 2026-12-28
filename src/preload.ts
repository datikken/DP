import { contextBridge, ipcRenderer } from 'electron';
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
} from './types';

const authApi = {
  register: (username: string, password: string): Promise<AuthResult> =>
    ipcRenderer.invoke('auth:register', { username, password }),
  login: (username: string, password: string): Promise<AuthResult> =>
    ipcRenderer.invoke('auth:login', { username, password }),
  logout: (): Promise<{ ok: true }> => ipcRenderer.invoke('auth:logout'),
  current: (): Promise<string | null> => ipcRenderer.invoke('auth:current'),
  /** The remembered session (id + username), or null when signed out. */
  session: (): Promise<{ id: string; username: string } | null> =>
    ipcRenderer.invoke('auth:session'),
  /** Fires when the session is ended from the main process (tray "Log out"). */
  onLoggedOut: (callback: () => void): void => {
    ipcRenderer.on('session:logged-out', () => callback());
  },
};

const linksApi = {
  list: (): Promise<LinkListResult> => ipcRenderer.invoke('link:list'),
  get: (id: string): Promise<LinkResult> =>
    ipcRenderer.invoke('link:get', { id }),
  create: (input: LinkCreateInput): Promise<LinkResult> =>
    ipcRenderer.invoke('link:create', { input }),
  update: (id: string, input: LinkUpdateInput): Promise<LinkResult> =>
    ipcRenderer.invoke('link:update', { id, input }),
  remove: (id: string): Promise<LinkDeleteResult> =>
    ipcRenderer.invoke('link:delete', { id }),
  check: (id: string): Promise<LinkCheckResult> =>
    ipcRenderer.invoke('link:check', { id }),
  /** Persists a drag-and-drop order; the first `pinnedCount` ids are pinned. */
  reorder: (orderedIds: string[], pinnedCount: number): Promise<LinkListResult> =>
    ipcRenderer.invoke('link:reorder', { orderedIds, pinnedCount }),
  /** Pins or unpins a single link. */
  pin: (id: string, pinned: boolean): Promise<LinkResult> =>
    ipcRenderer.invoke('link:pin', { id, pinned }),
  /** Opens a saved link in the operating system's default browser. */
  openExternal: (url: string): Promise<OpenExternalResult> =>
    ipcRenderer.invoke('link:openExternal', { url }),
};

const notesApi = {
  list: (): Promise<NoteListResult> => ipcRenderer.invoke('note:list'),
  get: (id: string): Promise<NoteResult> => ipcRenderer.invoke('note:get', { id }),
  create: (input: NoteCreateInput): Promise<NoteResult> =>
    ipcRenderer.invoke('note:create', { input }),
  update: (id: string, input: NoteUpdateInput): Promise<NoteResult> =>
    ipcRenderer.invoke('note:update', { id, input }),
  remove: (id: string): Promise<NoteDeleteResult> =>
    ipcRenderer.invoke('note:delete', { id }),
};

const foldersApi = {
  list: (): Promise<FolderListResult> => ipcRenderer.invoke('folder:list'),
  create: (name: string, parentId: string | null): Promise<FolderResult> =>
    ipcRenderer.invoke('folder:create', { name, parentId }),
  rename: (id: string, name: string): Promise<FolderResult> =>
    ipcRenderer.invoke('folder:rename', { id, name }),
  move: (id: string, parentId: string | null): Promise<FolderResult> =>
    ipcRenderer.invoke('folder:move', { id, parentId }),
  remove: (id: string): Promise<FolderDeleteResult> =>
    ipcRenderer.invoke('folder:delete', { id }),
};

const boardsApi = {
  list: (): Promise<BoardListResult> => ipcRenderer.invoke('board:list'),
  create: (input: BoardCreateInput): Promise<BoardResult> =>
    ipcRenderer.invoke('board:create', { input }),
  rename: (id: string, input: BoardUpdateInput): Promise<BoardResult> =>
    ipcRenderer.invoke('board:rename', { id, input }),
  remove: (id: string): Promise<BoardDeleteResult> =>
    ipcRenderer.invoke('board:delete', { id }),
  reorder: (orderedIds: string[]): Promise<BoardReorderResult> =>
    ipcRenderer.invoke('board:reorder', { orderedIds }),
};

const kanbanApi = {
  list: (boardId: string): Promise<KanbanColumnListResult> =>
    ipcRenderer.invoke('kanban:list', { boardId }),
  listArchived: (boardId: string): Promise<KanbanColumnListResult> =>
    ipcRenderer.invoke('kanban:listArchived', { boardId }),
  create: (input: KanbanColumnCreateInput): Promise<KanbanColumnResult> =>
    ipcRenderer.invoke('kanban:create', { input }),
  rename: (id: string, input: KanbanColumnUpdateInput): Promise<KanbanColumnResult> =>
    ipcRenderer.invoke('kanban:rename', { id, input }),
  archive: (id: string): Promise<KanbanColumnResult> =>
    ipcRenderer.invoke('kanban:archive', { id }),
  unarchive: (id: string): Promise<KanbanColumnResult> =>
    ipcRenderer.invoke('kanban:unarchive', { id }),
  remove: (id: string): Promise<KanbanColumnDeleteResult> =>
    ipcRenderer.invoke('kanban:delete', { id }),
  reorder: (boardId: string, orderedIds: string[]): Promise<KanbanColumnReorderResult> =>
    ipcRenderer.invoke('kanban:reorder', { boardId, orderedIds }),
};

const settingsApi = {
  sync: async (pair: (codes: string[], name: string) => void): Promise<string | null> => {
    const listener = (_event: Electron.IpcRendererEvent, codes: string[], name: string) => pair(codes, name);
    ipcRenderer.once('sync:pair', listener);
    try { return await ipcRenderer.invoke('settings:sync'); }
    finally { ipcRenderer.off('sync:pair', listener); }
  },
  cancelSync: () => ipcRenderer.send('sync:cancel'),
  exportSql: (): Promise<DatabaseBackupResult> => ipcRenderer.invoke('settings:exportSql'),
  importSql: (): Promise<DatabaseBackupResult> => ipcRenderer.invoke('settings:importSql'),
};

const aiApi = {
  getSettings: (): Promise<AiSettings> => ipcRenderer.invoke('ai:getSettings'),
  saveApiKey: (key: string): Promise<{ ok: true }> =>
    ipcRenderer.invoke('ai:saveApiKey', { key }),
  saveModel: (model: string): Promise<{ ok: true }> =>
    ipcRenderer.invoke('ai:saveModel', { model }),
  saveTemperature: (temperature: number): Promise<{ ok: true }> =>
    ipcRenderer.invoke('ai:saveTemperature', { temperature }),
  saveReadOnly: (readOnly: boolean): Promise<{ ok: true }> =>
    ipcRenderer.invoke('ai:saveReadOnly', { readOnly }),
  listConversations: (): Promise<AiConversationListResult> =>
    ipcRenderer.invoke('ai:listConversations'),
  createConversation: (): Promise<AiConversationResult> =>
    ipcRenderer.invoke('ai:createConversation'),
  renameConversation: (id: string, title: string): Promise<AiConversationResult> =>
    ipcRenderer.invoke('ai:renameConversation', { id, title }),
  deleteConversation: (id: string): Promise<{ ok: true } | { ok: false; error: string }> =>
    ipcRenderer.invoke('ai:deleteConversation', { id }),
  listMessages: (conversationId: string): Promise<AiMessageListResult> =>
    ipcRenderer.invoke('ai:listMessages', { conversationId }),
  send: (
    text: string,
    conversationId: string | null,
    images: string[] = []
  ): Promise<AiSendResult> =>
    ipcRenderer.invoke('ai:send', { text, conversationId, images }),
  stop: (): Promise<{ ok: true }> => ipcRenderer.invoke('ai:stop'),
  resolveApproval: (approved: boolean): Promise<{ ok: true }> =>
    ipcRenderer.invoke('ai:resolveApproval', { approved }),
  /** Subscribes to streaming events from the main process. */
  onEvent: (callback: (event: AiEvent) => void): void => {
    ipcRenderer.on('ai:event', (_event, payload: AiEvent) => callback(payload));
  },
};

const mcpApi = {
  listServers: (): Promise<McpServerListResult> => ipcRenderer.invoke('mcp:listServers'),
  saveServer: (server: McpServerConfig): Promise<McpServerSaveResult> =>
    ipcRenderer.invoke('mcp:saveServer', { server }),
  deleteServer: (id: string): Promise<McpServerDeleteResult> =>
    ipcRenderer.invoke('mcp:deleteServer', { id }),
  testServer: (server: McpServerConfig): Promise<McpTestResult> =>
    ipcRenderer.invoke('mcp:testServer', { server }),
};

const appApi = {
  /** Fires right before the app quits so the renderer can flush pending edits. */
  onFlushRequest: (callback: () => void): void => {
    ipcRenderer.on('app:flush-pending', () => callback());
  },
  /** Signals that pending edits are flushed; the main process then quits. */
  flushDone: (): void => {
    ipcRenderer.send('app:flush-done');
  },
  /** Copies text to the system clipboard (delegated to the main process). */
  copyText: (text: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('clipboard:writeText', { text }),
};

contextBridge.exposeInMainWorld('auth', authApi);
contextBridge.exposeInMainWorld('links', linksApi);
contextBridge.exposeInMainWorld('notes', notesApi);
contextBridge.exposeInMainWorld('folders', foldersApi);
contextBridge.exposeInMainWorld('boards', boardsApi);
contextBridge.exposeInMainWorld('kanban', kanbanApi);
contextBridge.exposeInMainWorld('settings', settingsApi);
contextBridge.exposeInMainWorld('ai', aiApi);
contextBridge.exposeInMainWorld('mcp', mcpApi);
contextBridge.exposeInMainWorld('app', appApi);

export type AuthApi = typeof authApi;
export type LinksApi = typeof linksApi;
export type NotesApi = typeof notesApi;
export type FoldersApi = typeof foldersApi;
export type BoardsApi = typeof boardsApi;
export type KanbanApi = typeof kanbanApi;
export type SettingsApi = typeof settingsApi;
export type AiApi = typeof aiApi;
export type McpApi = typeof mcpApi;
export type AppApi = typeof appApi;

