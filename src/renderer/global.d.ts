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
    settings: {
      exportSql: () => Promise<DatabaseBackupResult>;
      importSql: () => Promise<DatabaseBackupResult>;
    };
    app: {
      onFlushRequest: (callback: () => void) => void;
      flushDone: () => void;
      copyText: (text: string) => Promise<{ ok: boolean }>;
    };
  }
}

export {};

