import { contextBridge, ipcRenderer } from 'electron';
import type {
  AuthResult,
  DatabaseBackupResult,
  LinkCheckResult,
  LinkCreateInput,
  LinkDeleteResult,
  LinkListResult,
  LinkResult,
  LinkUpdateInput,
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

const settingsApi = {
  exportSql: (): Promise<DatabaseBackupResult> => ipcRenderer.invoke('settings:exportSql'),
  importSql: (): Promise<DatabaseBackupResult> => ipcRenderer.invoke('settings:importSql'),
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
contextBridge.exposeInMainWorld('settings', settingsApi);
contextBridge.exposeInMainWorld('app', appApi);

export type AuthApi = typeof authApi;
export type LinksApi = typeof linksApi;
export type NotesApi = typeof notesApi;
export type SettingsApi = typeof settingsApi;
export type AppApi = typeof appApi;

