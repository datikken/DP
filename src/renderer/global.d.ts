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
} from '../types';

declare global {
  interface Window {
    auth: {
      register: (username: string, password: string) => Promise<AuthResult>;
      login: (username: string, password: string) => Promise<AuthResult>;
      logout: () => Promise<{ ok: true }>;
      current: () => Promise<number | null>;
      session: () => Promise<{ id: number; username: string } | null>;
      onLoggedOut: (callback: () => void) => void;
    };
    links: {
      list: () => Promise<LinkListResult>;
      get: (id: number) => Promise<LinkResult>;
      create: (input: LinkCreateInput) => Promise<LinkResult>;
      update: (id: number, input: LinkUpdateInput) => Promise<LinkResult>;
      remove: (id: number) => Promise<LinkDeleteResult>;
      check: (id: number) => Promise<LinkCheckResult>;
      reorder: (orderedIds: number[], pinnedCount: number) => Promise<LinkListResult>;
      pin: (id: number, pinned: boolean) => Promise<LinkResult>;
      openExternal: (url: string) => Promise<OpenExternalResult>;
    };
    notes: {
      list: () => Promise<NoteListResult>;
      get: (id: number) => Promise<NoteResult>;
      create: (input: NoteCreateInput) => Promise<NoteResult>;
      update: (id: number, input: NoteUpdateInput) => Promise<NoteResult>;
      remove: (id: number) => Promise<NoteDeleteResult>;
    };
    settings: {
      exportSql: () => Promise<DatabaseBackupResult>;
      importSql: () => Promise<DatabaseBackupResult>;
    };
    voice: {
      prepareModel: () => Promise<VoiceModelResult>;
      transcribe: (samples: Float32Array) => Promise<VoiceTranscriptionResult>;
      onModelDownloadProgress: (callback: (progress: VoiceModelProgress) => void) => () => void;
    };
  }
}

export {};

