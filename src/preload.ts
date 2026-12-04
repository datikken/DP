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
  VoiceModelProgress,
  VoiceModelResult,
  VoiceTranscriptionResult,
} from './types';

const authApi = {
  register: (username: string, password: string): Promise<AuthResult> =>
    ipcRenderer.invoke('auth:register', { username, password }),
  login: (username: string, password: string): Promise<AuthResult> =>
    ipcRenderer.invoke('auth:login', { username, password }),
  logout: (): Promise<{ ok: true }> => ipcRenderer.invoke('auth:logout'),
  current: (): Promise<number | null> => ipcRenderer.invoke('auth:current'),
  /** The remembered session (id + username), or null when signed out. */
  session: (): Promise<{ id: number; username: string } | null> =>
    ipcRenderer.invoke('auth:session'),
  /** Fires when the session is ended from the main process (tray "Log out"). */
  onLoggedOut: (callback: () => void): void => {
    ipcRenderer.on('session:logged-out', () => callback());
  },
};

const linksApi = {
  list: (): Promise<LinkListResult> => ipcRenderer.invoke('link:list'),
  get: (id: number): Promise<LinkResult> =>
    ipcRenderer.invoke('link:get', { id }),
  create: (input: LinkCreateInput): Promise<LinkResult> =>
    ipcRenderer.invoke('link:create', { input }),
  update: (id: number, input: LinkUpdateInput): Promise<LinkResult> =>
    ipcRenderer.invoke('link:update', { id, input }),
  remove: (id: number): Promise<LinkDeleteResult> =>
    ipcRenderer.invoke('link:delete', { id }),
  check: (id: number): Promise<LinkCheckResult> =>
    ipcRenderer.invoke('link:check', { id }),
  /** Persists a drag-and-drop order; the first `pinnedCount` ids are pinned. */
  reorder: (orderedIds: number[], pinnedCount: number): Promise<LinkListResult> =>
    ipcRenderer.invoke('link:reorder', { orderedIds, pinnedCount }),
  /** Pins or unpins a single link. */
  pin: (id: number, pinned: boolean): Promise<LinkResult> =>
    ipcRenderer.invoke('link:pin', { id, pinned }),
  /** Opens a saved link in the operating system's default browser. */
  openExternal: (url: string): Promise<OpenExternalResult> =>
    ipcRenderer.invoke('link:openExternal', { url }),
};

const notesApi = {
  list: (): Promise<NoteListResult> => ipcRenderer.invoke('note:list'),
  get: (id: number): Promise<NoteResult> => ipcRenderer.invoke('note:get', { id }),
  create: (input: NoteCreateInput): Promise<NoteResult> =>
    ipcRenderer.invoke('note:create', { input }),
  update: (id: number, input: NoteUpdateInput): Promise<NoteResult> =>
    ipcRenderer.invoke('note:update', { id, input }),
  remove: (id: number): Promise<NoteDeleteResult> =>
    ipcRenderer.invoke('note:delete', { id }),
};

const settingsApi = {
  exportSql: (): Promise<DatabaseBackupResult> => ipcRenderer.invoke('settings:exportSql'),
  importSql: (): Promise<DatabaseBackupResult> => ipcRenderer.invoke('settings:importSql'),
};

const voiceApi = {
  prepareModel: (): Promise<VoiceModelResult> => ipcRenderer.invoke('voice:prepare-model'),
  transcribe: (samples: Float32Array): Promise<VoiceTranscriptionResult> =>
    ipcRenderer.invoke('voice:transcribe', { samples }),
  onModelDownloadProgress: (callback: (progress: VoiceModelProgress) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: VoiceModelProgress): void =>
      callback(progress);
    ipcRenderer.on('voice:model-download-progress', listener);
    return () => ipcRenderer.removeListener('voice:model-download-progress', listener);
  },
};

contextBridge.exposeInMainWorld('auth', authApi);
contextBridge.exposeInMainWorld('links', linksApi);
contextBridge.exposeInMainWorld('notes', notesApi);
contextBridge.exposeInMainWorld('settings', settingsApi);
contextBridge.exposeInMainWorld('voice', voiceApi);

export type AuthApi = typeof authApi;
export type LinksApi = typeof linksApi;
export type NotesApi = typeof notesApi;
export type SettingsApi = typeof settingsApi;
export type VoiceApi = typeof voiceApi;

