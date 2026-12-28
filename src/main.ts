import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell, Tray } from 'electron';
import { randomUUID } from 'node:crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  initDatabase,
  clearStaleLock,
  exportDatabaseSql,
  findUserByUsername,
  importDatabaseSql,
  registerUser,
  loginUser,
  listLinks,
  reorderLinks,
  setLinkPinned,
  getLink,
  createLink,
  updateLink,
  deleteLink,
  recordLinkCheck,
  touchLastCheck,
  listNotes,
  getNote,
  createNote,
  updateNote,
  deleteNote,
  listFolders,
  createFolder,
  renameFolder,
  moveFolder,
  deleteFolder,
  listBoards,
  createBoard,
  renameBoard,
  deleteBoard,
  reorderBoards,
  listKanbanColumns,
  listArchivedKanbanColumns,
  createKanbanColumn,
  renameKanbanColumn,
  archiveKanbanColumn,
  unarchiveKanbanColumn,
  deleteKanbanColumn,
  reorderKanbanColumns,
  listConversations,
  getConversation,
  createConversation,
  renameConversation,
  deleteConversation,
  touchConversation,
  listMessages,
  appendMessage,
  messageCount,
} from './database';
import { checkUrlStatus } from './checker';
import { autoTitle, runAgent } from './ai';
import {
  getAiSettings,
  saveAiApiKey,
  saveAiModel,
  saveAiReadOnly,
  saveAiTemperature,
} from './ai-settings';
import { importLegacyData } from './migrate-legacy';
import { deleteMcpServer, listMcpServers, testMcpServer, upsertMcpServer } from './mcp';
import { clearSession, loadSession, saveSession } from './session';
import { createTrayIcon } from './tray-icon';
import type {
  AiEvent,
  AiMessage,
  AuthResult,
  BoardCreateInput,
  BoardUpdateInput,
  KanbanColumnCreateInput,
  KanbanColumnUpdateInput,
  LinkCreateInput,
  LinkCheckResult,
  LinkUpdateInput,
  McpServerConfig,
  NoteCreateInput,
  NoteUpdateInput,
  ToolCall,
} from './types';
import { aiModelSupportsVision } from './types';

/**
 * When launched as `dailyplanner --hidden` (or `--start-in-tray`) the app
 * starts minimized to the tray instead of opening the window. Useful for
 * autostart and for a tray-resident app that is also run from the CLI.
 */
const startInTray =
  process.argv.includes('--hidden') || process.argv.includes('--start-in-tray');

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;

/**
 * Set once the user asks to quit (tray menu "Quit" / macOS Cmd+Q). Closing the
 * window only hides it, so this flag distinguishes a real shutdown from the
 * close-to-tray behaviour.
 */
let isQuitting = false;

/** Whether the renderer has been asked to flush pending edits on quit. */
let flushingBeforeQuit = false;
/** Whether the renderer confirmed its edits are flushed (or we gave up). */
let flushResolved = false;

/**
 * The currently authenticated user's id, held in the main process only.
 * The renderer never supplies user_id — every link operation is attributed
 * to this session value, so a user can only ever see/modify their own rows.
 *
 * This is runtime state; the *remembered* session (so the app can reopen the
 * last account while sitting in the tray) lives in session.json via session.ts.
 */
let currentUserId: string 
| null = null;
let currentUsername: string | null = null;

/** The in-flight AI turn, if any. Only one turn may run at a time. */
let activeAiRun: { controller: AbortController; conversationId: string } | null = null;
/** Pending destructive-tool approval; resolved by `ai:resolveApproval`. */
let pendingApproval: { resolve: (approved: boolean) => void } | null = null;

/** A SQLite `datetime('now')`-shaped timestamp for message rows. */
function dbNow(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function emitAiEvent(event: AiEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('ai:event', event);
  }
}

function setCurrentUser(user: { id: string; username: string } | null): void {
  currentUserId = user ? user.id : null;
  currentUsername = user ? user.username : null;
  updateTrayMenu();
}

/** Restores the remembered session from disk (called once at startup). */
function restoreSession(): void {
  const saved = loadSession();
  if (!saved) return;
  currentUserId = saved.userId;
  currentUsername = saved.username;
}

// ---- Window & tray ----

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Shows a fatal error in an app-owned window instead of the native
 * `dialog.showErrorBox`. Used only before the main window exists (e.g. the
 * database could not be opened).
 */
function showFatalError(title: string, message: string): void {
  const win = new BrowserWindow({
    width: 520,
    height: 320,
    resizable: false,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  win.setMenu(null);
  win.setMenuBarVisibility(false);

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #0f172a; color: #e2e8f0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  }
  .box { width: 100%; max-width: 460px; padding: 28px; }
  h1 { margin: 0 0 12px; font-size: 18px; font-weight: 700; color: #f8fafc; }
  p { margin: 0; font-size: 13px; line-height: 1.5; color: #cbd5e1; white-space: pre-wrap; word-break: break-word; }
  button {
    margin-top: 22px; padding: 9px 18px; border: 0; border-radius: 8px;
    background: #6366f1; color: #fff; font-size: 13px; font-weight: 600; cursor: pointer;
  }
  button:hover { background: #4f46e5; }
</style>
</head>
<body>
  <div class="box">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
    <button id="ok">OK</button>
  </div>
  <script>document.getElementById('ok').addEventListener('click', function () { window.close(); });</script>
</body>
</html>`;

  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  win.on('closed', () => app.exit(1));
}

function createWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    focusWindow();
    return;
  }

  mainWindow = new BrowserWindow({
    width: 960,
    height: 720,
    minWidth: 640,
    minHeight: 520,
    autoHideMenuBar: true, // hide the default File/Edit/View/Window/Help bar
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Fully remove the application menu (File/Edit/View/Window/Help) so it does
  // not appear even when Alt is pressed.
  mainWindow.setMenuBarVisibility(false);
  mainWindow.setMenu(null);

  // Closing the window keeps the app alive in the tray, until the user quits.
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
      updateTrayMenu();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Remove the native menu bar (File/Edit/View/Window/Help).
  mainWindow.removeMenu();

  loadLandingPage(mainWindow);
}

/**
 * Loads the page matching the current session: the links view when a session
 * is remembered, the sign-in page otherwise.
 */
function loadLandingPage(win: BrowserWindow): void {
  if (currentUserId !== null && currentUsername !== null) {
    win.loadFile(path.join(__dirname, 'renderer', 'app.html'), {
      query: { user: currentUsername },
    });
  } else {
    win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  }
}

function focusWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
  mainWindow.moveTop();
}

function sendToRenderer(channel: string): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel);
  }
}

function createTray(): void {
  tray = new Tray(createTrayIcon());
  // Windows/Linux: a left click on the tray icon brings the window back.
  tray.on('click', () => focusWindow());
  updateTrayMenu();
}

function updateTrayMenu(): void {
  if (!tray) return;

  const signedIn = currentUserId !== null;
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label:
        signedIn && currentUsername ? `Open (${currentUsername})` : 'Open',
      click: () => focusWindow(),
    },
    { type: 'separator' },
  ];

  if (signedIn) {
    template.push({ label: 'Log out', click: () => logout() });
  }

  template.push(
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    }
  );

  tray.setContextMenu(Menu.buildFromTemplate(template));
  tray.setToolTip(
    signedIn && currentUsername ? `DailyPlanner — ${currentUsername}` : 'DailyPlanner'
  );
}

/**
 * Ends the session: clears both the runtime and the remembered (persisted)
 * user, then sends the window back to the sign-in page.
 */
function logout(): void {
  if (activeAiRun) activeAiRun.controller.abort();
  activeAiRun = null;
  pendingApproval = null;
  setCurrentUser(null);
  clearSession();

  if (mainWindow && !mainWindow.isDestroyed()) {
    sendToRenderer('session:logged-out');
    mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
    focusWindow();
  } else {
    createWindow();
  }
}

// ---- IPC handlers for authentication ----

/** Applies the outcome of a login/registration and remembers the session. */
function finishAuth(result: AuthResult): AuthResult {
  if (result.ok) {
    setCurrentUser(result.user);
    saveSession({ userId: result.user.id, username: result.user.username });
  }
  return result;
}

/**
 * Wraps a database call so an unexpected failure is reported as a normal
 * `{ ok: false, error }` result. Without this an exception rejects the IPC
 * promise and the renderer can only show its generic fallback message.
 */
function safeAuth(run: () => AuthResult): AuthResult {
  try {
    return finishAuth(run());
  } catch (err) {
    console.error('Authentication failed:', err);
    return {
      ok: false,
      error: 'Could not access the database. Close any other copy of the app and try again.',
    };
  }
}

ipcMain.handle(
  'auth:register',
  (_event, { username, password }: { username: string; password: string }) =>
    safeAuth(() => registerUser(username, password))
);

ipcMain.handle(
  'auth:login',
  (_event, { username, password }: { username: string; password: string }) =>
    safeAuth(() => loginUser(username, password))
);

// Explicit log-out is the only thing that forgets the remembered session.
ipcMain.handle('auth:logout', () => {
  logout();
  return { ok: true };
});

ipcMain.handle('auth:current', () => currentUserId);

ipcMain.handle('auth:session', () => {
  if (currentUserId === null || currentUsername === null) return null;
  return { id: currentUserId, username: currentUsername };
});

import { getDb } from './database';
import { mergePlanner, syncOnce } from './sync';

let syncing = false;
ipcMain.handle('settings:sync', async () => {
  const id = currentUserId, name = currentUsername, win = mainWindow;
  if (!id || !name || !win || syncing) return 'Sign in and run only one sync at a time.';
  syncing = true;
  try {
    await syncOnce(input => {
      if (currentUserId !== id) throw Error('Session changed.');
      return mergePlanner(getDb(), id, name, input);
    }, (codes, signal) => new Promise<void>(resolve => {
      const contents = win.webContents;
      const cancel = (event: Electron.IpcMainEvent) => {
        if (event.sender === contents) resolve();
      };
      const close = () => resolve();
      ipcMain.on('sync:cancel', cancel);
      contents.once('destroyed', close);
      contents.once('did-start-loading', close);
      signal.addEventListener('abort', () => {
        ipcMain.off('sync:cancel', cancel);
        contents.off('destroyed', close);
        contents.off('did-start-loading', close);
        resolve();
      }, { once: true });
      contents.send('sync:pair', codes, name);
    }));
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'Sync failed.';
  } finally { syncing = false; }
});

ipcMain.handle('settings:exportSql', async () => {
  if (currentUserId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }

  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Export SQL Backup',
    defaultPath: 'dailyplanner_backup.sql',
    filters: [{ name: 'SQL Backup', extensions: ['sql'] }],
  });
  if (canceled || !filePath) return { ok: false, cancelled: true };

  try {
    fs.writeFileSync(filePath, exportDatabaseSql(), 'utf8');
    return { ok: true };
  } catch (err) {
    console.error('Failed to export the database backup:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not export the database backup.',
    };
  }
});

ipcMain.handle('settings:importSql', async () => {
  if (currentUserId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }

  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Import SQL Backup',
    properties: ['openFile'],
    filters: [{ name: 'SQL Backup', extensions: ['sql'] }],
  });
  const filePath = filePaths[0];
  if (canceled || !filePath) return { ok: false, cancelled: true };

  try {
    importDatabaseSql(fs.readFileSync(filePath, 'utf8'));

    const restoredUser = currentUsername ? findUserByUsername(currentUsername) : null;
    if (restoredUser) {
      setCurrentUser(restoredUser);
      saveSession({ userId: restoredUser.id, username: restoredUser.username });
      return { ok: true, requiresLogin: false };
    }

    setCurrentUser(null);
    clearSession();
    return { ok: true, requiresLogin: true };
  } catch (err) {
    console.error('Failed to import the database backup:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not import the database backup.',
    };
  }
});

// ---- IPC handlers for link CRUD ----

function requireUser() {
  return currentUserId;
}

ipcMain.handle('link:list', () => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return listLinks(userId);
});

ipcMain.handle('link:get', (_event, { id }: { id: string }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return getLink(userId, id);
});

ipcMain.handle('link:create', (_event, { input }: { input: LinkCreateInput }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return createLink(userId, input);
});

ipcMain.handle(
  'link:update',
  (_event, { id, input }: { id: string; input: LinkUpdateInput }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    return updateLink(userId, id, input);
  }
);

ipcMain.handle('link:delete', (_event, { id }: { id: string }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return deleteLink(userId, id);
});

/**
 * Persists a manual drag-and-drop order. `orderedIds` lists every link the user
 * owns in its new display order; the first `pinnedCount` of them are pinned.
 */
ipcMain.handle(
  'link:reorder',
  (_event, { orderedIds, pinnedCount }: { orderedIds: string[]; pinnedCount: number }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    if (!Array.isArray(orderedIds)) {
      return { ok: false, error: 'Invalid order.' };
    }
    return reorderLinks(
      userId,
      orderedIds,
      Number(pinnedCount)
    );
  }
);

ipcMain.handle(
  'link:pin',
  (_event, { id, pinned }: { id: string; pinned: boolean }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    return setLinkPinned(userId, id, Boolean(pinned));
  }
);

ipcMain.handle('link:check', async (_event, { id }: { id: string }): Promise<LinkCheckResult> => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }

  const linkId = id;
  const existing = getLink(userId, linkId);
  if (!existing.ok) {
    return existing;
  }

  // Perform the request in the main process, then persist the outcome.
  const outcome = await checkUrlStatus(existing.link.url);
  if (outcome.status === 0) {
    // A failed attempt (DNS, timeout, refused connection) says nothing about
    // the link's real health - the site may be fine and the network flaky.
    // Record only the check time, leaving the previously known status intact,
    // so one bad attempt does not overwrite a good result with "failed".
    touchLastCheck(userId, linkId);
    return { ok: false, error: outcome.error || 'Request failed.' };
  }

  return recordLinkCheck(userId, linkId, outcome.status);
});

ipcMain.handle('link:openExternal', async (_event, { url }: { url: string }) => {
  let parsed: URL;
  try {
    parsed = new URL(String(url));
  } catch {
    return { ok: false, error: 'That link is not a valid URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http and https links can be opened.' };
  }
  try {
    await shell.openExternal(parsed.toString());
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not open the browser.' };
  }
});

// ---- IPC handlers for note CRUD ----

ipcMain.handle('note:list', () => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return listNotes(userId);
});

ipcMain.handle('note:get', (_event, { id }: { id: string }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return getNote(userId, id);
});

ipcMain.handle('note:create', (_event, { input }: { input: NoteCreateInput }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  try {
    return createNote(userId, input);
  } catch (err) {
    return { ok: false, error: `Could not save the note: ${String(err)}` };
  }
});

ipcMain.handle(
  'note:update',
  (_event, { id, input }: { id: string; input: NoteUpdateInput }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    try {
      return updateNote(userId, id, input);
    } catch (err) {
      return { ok: false, error: `Could not save the note: ${String(err)}` };
    }
  }
);

ipcMain.handle('note:delete', (_event, { id }: { id: string }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return deleteNote(userId, id);
});

// ---- IPC handlers for folder CRUD ----

ipcMain.handle('folder:list', () => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return listFolders(userId);
});

ipcMain.handle(
  'folder:create',
  (_event, { name, parentId }: { name: string; parentId: string | null }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    return createFolder(userId, name, parentId);
  }
);

ipcMain.handle(
  'folder:rename',
  (_event, { id, name }: { id: string; name: string }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    return renameFolder(userId, id, name);
  }
);

ipcMain.handle(
  'folder:move',
  (_event, { id, parentId }: { id: string; parentId: string | null }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    return moveFolder(userId, id, parentId);
  }
);

ipcMain.handle('folder:delete', (_event, { id }: { id: string }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return deleteFolder(userId, id);
});

// ---- IPC handlers for board CRUD ----

ipcMain.handle('board:list', () => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return listBoards(userId);
});

ipcMain.handle(
  'board:create',
  (_event, { input }: { input: BoardCreateInput }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    return createBoard(userId, input);
  }
);

ipcMain.handle(
  'board:rename',
  (_event, { id, input }: { id: string; input: BoardUpdateInput }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    return renameBoard(userId, id, input);
  }
);

ipcMain.handle('board:delete', (_event, { id }: { id: string }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return deleteBoard(userId, id);
});

ipcMain.handle(
  'board:reorder',
  (_event, { orderedIds }: { orderedIds: string[] }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    if (!Array.isArray(orderedIds)) {
      return { ok: false, error: 'Invalid order.' };
    }
    return reorderBoards(userId, orderedIds);
  }
);

// ---- IPC handlers for kanban column CRUD ----

ipcMain.handle('kanban:list', (_event, { boardId }: { boardId: string }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return listKanbanColumns(userId, boardId);
});

ipcMain.handle('kanban:listArchived', (_event, { boardId }: { boardId: string }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return listArchivedKanbanColumns(userId, boardId);
});

ipcMain.handle(
  'kanban:create',
  (_event, { input }: { input: KanbanColumnCreateInput }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    return createKanbanColumn(userId, input);
  }
);

ipcMain.handle(
  'kanban:rename',
  (_event, { id, input }: { id: string; input: KanbanColumnUpdateInput }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    return renameKanbanColumn(userId, id, input);
  }
);

ipcMain.handle('kanban:delete', (_event, { id }: { id: string }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return deleteKanbanColumn(userId, id);
});

ipcMain.handle('kanban:archive', (_event, { id }: { id: string }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return archiveKanbanColumn(userId, id);
});

ipcMain.handle('kanban:unarchive', (_event, { id }: { id: string }) => {
  const userId = requireUser();
  if (userId === null) {
    return { ok: false, error: 'Not authenticated.' };
  }
  return unarchiveKanbanColumn(userId, id);
});

ipcMain.handle(
  'kanban:reorder',
  (_event, { boardId, orderedIds }: { boardId: string; orderedIds: string[] }) => {
    const userId = requireUser();
    if (userId === null) {
      return { ok: false, error: 'Not authenticated.' };
    }
    if (!Array.isArray(orderedIds)) {
      return { ok: false, error: 'Invalid order.' };
    }
    return reorderKanbanColumns(userId, boardId, orderedIds);
  }
);

// ---- IPC handlers for the AI feature ----

ipcMain.handle('ai:getSettings', () => getAiSettings());

ipcMain.handle('ai:saveApiKey', (_event, { key }: { key: string }) => {
  saveAiApiKey(key);
  return { ok: true };
});

ipcMain.handle('ai:saveModel', (_event, { model }: { model: string }) => {
  saveAiModel(model);
  return { ok: true };
});

ipcMain.handle('ai:saveTemperature', (_event, { temperature }: { temperature: number }) => {
  saveAiTemperature(temperature);
  return { ok: true };
});

ipcMain.handle('ai:saveReadOnly', (_event, { readOnly }: { readOnly: boolean }) => {
  saveAiReadOnly(Boolean(readOnly));
  return { ok: true };
});

ipcMain.handle('ai:listConversations', () => {
  const userId = requireUser();
  if (userId === null) return { ok: false, error: 'Not authenticated.' };
  return listConversations(userId);
});

ipcMain.handle('ai:createConversation', () => {
  const userId = requireUser();
  if (userId === null) return { ok: false, error: 'Not authenticated.' };
  return createConversation(userId);
});

ipcMain.handle(
  'ai:renameConversation',
  (_event, { id, title }: { id: string; title: string }) => {
    const userId = requireUser();
    if (userId === null) return { ok: false, error: 'Not authenticated.' };
    const trimmed = String(title).trim();
    if (!trimmed) return { ok: false, error: 'Title is required.' };
    return renameConversation(userId, id, trimmed);
  }
);

ipcMain.handle('ai:deleteConversation', (_event, { id }: { id: string }) => {
  const userId = requireUser();
  if (userId === null) return { ok: false, error: 'Not authenticated.' };

  if (activeAiRun && activeAiRun.conversationId === id) {
    activeAiRun.controller.abort();
  }
  return deleteConversation(userId, id);
});

ipcMain.handle('ai:listMessages', (_event, { conversationId }: { conversationId: string }) => {
  const userId = requireUser();
  if (userId === null) return { ok: false, error: 'Not authenticated.' };
  const conversation = getConversation(userId, conversationId);
  if (!conversation.ok) return { ok: false, error: conversation.error };
  return listMessages(conversationId);
});

/** Starts a chat turn. Runs the agent loop in the background and streams events. */
ipcMain.handle(
  'ai:send',
  (
    _event,
    {
      text,
      conversationId,
      images,
    }: { text: string; conversationId: string | null; images?: unknown }
  ) => {
    const userId = requireUser();
    if (userId === null) return { ok: false, error: 'Not authenticated.' };

    const settings = getAiSettings();
    if (!settings.apiKey) {
      return { ok: false, error: 'Add your DeepSeek API key in Settings first.' };
    }
    if (activeAiRun) {
      return { ok: false, error: 'A conversation is already running.' };
    }
    const content = String(text ?? '').trim();

    // Sanitise the attached photos: only inline image data URLs, capped at a
    // handful per message so the request body stays well under the API limit.
    const imageUrls = Array.isArray(images)
      ? images
          .filter(
            (url): url is string =>
              typeof url === 'string' && url.startsWith('data:image/')
          )
          .slice(0, 4)
      : [];
    if (imageUrls.length > 0 && !aiModelSupportsVision(settings.model)) {
      return {
        ok: false,
        error:
          'Photos need a vision model. Select "deepseek-flash" in Settings → DeepSeek AI.',
      };
    }
    if (!content && imageUrls.length === 0) {
      return { ok: false, error: 'Message is empty.' };
    }

    let conversationIdFinal = conversationId ?? null;
    if (!conversationIdFinal) {
      const created = createConversation(userId);
      if (!created.ok) return { ok: false, error: created.error };
      conversationIdFinal = created.conversation.id;
    } else {
      const existing = getConversation(userId, conversationIdFinal);
      if (!existing.ok) return { ok: false, error: existing.error };
    }

    if (messageCount(conversationIdFinal) === 0) {
      renameConversation(
        userId,
        conversationIdFinal,
        content !== '' ? autoTitle(content) : 'Photo'
      );
    }

    const userMessage: AiMessage = {
      id: randomUUID(),
      conversationId: conversationIdFinal,
      role: 'user',
      content,
      images: imageUrls,
      toolCalls: [],
      toolCallId: null,
      toolName: null,
      createdAt: dbNow(),
    };
    appendMessage(userMessage);
    touchConversation(userId, conversationIdFinal);

    const priorRes = listMessages(conversationIdFinal);
    const prior = priorRes.ok ? priorRes.messages : [userMessage];

    const controller = new AbortController();
    activeAiRun = { controller, conversationId: conversationIdFinal };

    void (async () => {
      try {
        await runAgent({
          userId,
          apiKey: settings.apiKey,
          model: settings.model,
          temperature: settings.temperature,
          readOnly: settings.readOnly,
          conversationId: conversationIdFinal,
          messages: prior,
          signal: controller.signal,
          onDelta: (textDelta) => {
            emitAiEvent({ type: 'delta', conversationId: conversationIdFinal, text: textDelta });
          },
          onAssistant: async (message) => {
            appendMessage(message);
            touchConversation(userId, conversationIdFinal);
            emitAiEvent({ type: 'assistant', conversationId: conversationIdFinal, message });
          },
          onToolStart: (call: ToolCall) => {
            emitAiEvent({ type: 'tool-start', conversationId: conversationIdFinal, call });
          },
          onToolResult: async (message) => {
            appendMessage(message);
            touchConversation(userId, conversationIdFinal);
            emitAiEvent({ type: 'tool-result', conversationId: conversationIdFinal, message });
          },
          approve: (call: ToolCall) => {
            emitAiEvent({ type: 'approval', conversationId: conversationIdFinal, call });
            return new Promise<boolean>((resolve) => {
              pendingApproval = { resolve };
            });
          },
        });
      } catch (err) {
        emitAiEvent({
          type: 'error',
          conversationId: conversationIdFinal,
          message: err instanceof Error ? err.message : 'Something went wrong.',
        });
      } finally {
        emitAiEvent({ type: 'done', conversationId: conversationIdFinal });
        activeAiRun = null;
        pendingApproval = null;
      }
    })();

    return { ok: true, conversationId: conversationIdFinal, userMessage };
  }
);

ipcMain.handle('ai:stop', () => {
  if (activeAiRun) {
    activeAiRun.controller.abort();
  }
  const pending = pendingApproval;
  pendingApproval = null;
  if (pending) pending.resolve(false);
  return { ok: true };
});

ipcMain.handle('ai:resolveApproval', (_event, { approved }: { approved: boolean }) => {
  const pending = pendingApproval;
  pendingApproval = null;
  if (pending) pending.resolve(Boolean(approved));
  return { ok: true };
});

// ---- IPC handlers for MCP servers ----

ipcMain.handle('mcp:listServers', () => ({ ok: true, servers: listMcpServers() }));

ipcMain.handle('mcp:saveServer', (_event, { server }: { server: McpServerConfig }) =>
  upsertMcpServer(server)
);

ipcMain.handle('mcp:deleteServer', (_event, { id }: { id: string }) => deleteMcpServer(id));

ipcMain.handle('mcp:testServer', async (_event, { server }: { server: McpServerConfig }) =>
  testMcpServer(server)
);

ipcMain.handle('clipboard:writeText', (_event, { text }: { text: string }) => {
  clipboard.writeText(text);
  return { ok: true };
});

// The renderer finished flushing its pending edits; resume quitting.
ipcMain.on('app:flush-done', () => {
  flushResolved = true;
  app.quit();
});

// ---- App lifecycle ----
//
// On Linux the Chromium GPU process reliably segfaults with NVIDIA + Wayland
// ("gbm_pixmap_wayland: Cannot create bo", then the GPU process restarts in a
// loop and the window renders blank). This app is a plain link manager with no
// GPU-heavy content, so software rendering is a safe, permanent fix. Kept
// Linux-only so Windows/macOS keep hardware acceleration.
if (process.platform === 'linux') {
  app.disableHardwareAcceleration();
}

/**
 * Only one instance of the app may run: a second launch must not create a
 * second tray icon or open the SQLite database twice (which fails with
 * "database is locked"). The lock is taken *before* anything else starts;
 * the second instance asks the first to show itself, then exits immediately.
 */
const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  // Nothing below this point runs in the second instance.
  app.quit();
} else {
  app.on('second-instance', () => {
    // Someone launched the app again: surface the running instance instead.
    focusWindow();
  });

  app.whenReady().then(() => {
    let database: ReturnType<typeof initDatabase>;
    try {
      database = initDatabase();
    } catch (err) {
      // A leftover lock from a crashed process is the usual cause. Clear it and
      // retry once before giving up.
      console.error('Database open failed, attempting lock recovery:', err);
      if (clearStaleLock()) {
        database = initDatabase();
      } else {
        throw err;
      }
    }

    // Import any data left behind by the previous "My Links" app. Runs on every
    // startup; it is a safe no-op once imported or when no legacy data exists.
    try {
      importLegacyData(database);
    } catch (err) {
      // A failed import must never stop the app from starting: the user's own
      // DailyPlanner data is untouched, so log and continue.
      console.error('Legacy data import skipped due to an unexpected error:', err);
    }

    restoreSession();
    if (startInTray) {
      // Launch straight into the tray: no window until the user opens it.
      createTray();
    } else {
      createWindow();
      createTray();
    }

    app.on('activate', () => focusWindow());
  }).catch((err) => {
    // Without a database the app cannot authenticate anyone; failing silently
    // here is what turned a lock error into an unexplained "Something went
    // wrong" in the UI.
    console.error('Fatal: failed to initialise the database.', err);
    showFatalError(
      'Cannot open the database',
      `The app could not open its database file.\n\n${String(err)}\n\n` +
        'Close any other running copy of the app and try again.'
    );
  });

  // Closing the window hides it to the tray (see the 'close' handler), so the
  // app keeps running after the last window is gone - hence no app.quit() here.
  app.on('window-all-closed', () => {
    // Intentionally empty: the tray keeps the app alive until "Quit".
  });

  app.on('before-quit', (event) => {
    isQuitting = true;
    // Give the renderer a beat to flush any in-progress inline edits (link
    // name/URL, note title/content) before the window is torn down.
    if (
      !flushResolved &&
      currentUserId !== null &&
      mainWindow &&
      !mainWindow.isDestroyed()
    ) {
      event.preventDefault();
      if (!flushingBeforeQuit) {
        flushingBeforeQuit = true;
        mainWindow.webContents.send('app:flush-pending');
        // Fallback: if the renderer is gone or never replies, quit anyway.
        setTimeout(() => {
          if (!flushResolved) {
            flushResolved = true;
            app.quit();
          }
        }, 1500);
      }
    }
  });

  app.on('will-quit', () => {
    tray?.destroy();
    tray = null;
  });
}
