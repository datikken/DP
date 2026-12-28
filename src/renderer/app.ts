import type {
  AiEvent,
  AiMessage,
  AiSettings,
  Board,
  BoardCreateInput,
  BoardUpdateInput,
  Conversation,
  Folder,
  KanbanColumn,
  KanbanColumnCreateInput,
  KanbanColumnUpdateInput,
  Link,
  LinkCreateInput,
  LinkUpdateInput,
  McpServerConfig,
  Note,
  NoteCreateInput,
  NoteStatus,
  NoteUpdateInput,
  ToolCall,
} from '../types';
import { AI_MODEL_DEFAULT, NOTE_CONTENT_MAX, aiModelSupportsVision } from '../types';
import { validateUrl } from '../validation';

/**
 * Workspace renderer: one window hosting two CRUD modes — Links and Notes.
 *
 * The mode is switched from the sidebar and persisted in localStorage, so the
 * app reopens on the last used mode. Each mode owns its own selection and
 * search text; switching modes never mixes state.
 */

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

type Mode = 'links' | 'notes' | 'ai' | 'kanban';

const MODE_KEY = 'dailyplanner.mode';

function restoreMode(): Mode {
  try {
    const stored = localStorage.getItem(MODE_KEY);
    return stored === 'notes'
      ? 'notes'
      : stored === 'ai'
        ? 'ai'
        : stored === 'kanban'
          ? 'kanban'
          : 'links';
  } catch {
    return 'links';
  }
}

function persistMode(value: Mode): void {
  try {
    localStorage.setItem(MODE_KEY, value);
  } catch {
    /* localStorage unavailable: not fatal, the mode just won't be remembered */
  }
}

let mode: Mode = restoreMode();
let settingsOpen = false;

// Links state
let links: Link[] = [];
let selectedLinkId: string | null = null;
let linkSearch = '';
/** Links whose HTTP check is currently in flight. */
const checkingIds = new Set<string>();
let refreshingAll = false;

/** Drag-and-drop reorder state for the links sidebar. */
let draggingLinkId: string | null = null;
let draggingGroup: 'pinned' | 'unpinned' | null = null;

// Notes state
let notes: Note[] = [];
let selectedNoteId: string | null = null;
/** Folder currently selected in the sidebar (target for F2 rename). */
let selectedFolderId: string | null = null;
let noteSearch = '';
/** Whether the note detail shows the rendered Markdown preview. */
let notePreviewMode = false;

// Folders state
let folders: Folder[] = [];
/** Folder ids whose children are collapsed in the sidebar tree. */
const collapsedFolders = new Set<string>();

// Drag-and-drop state for the notes/folders tree.
type TreeDragKind = 'note' | 'folder';
let draggingTreeItem: { kind: TreeDragKind; id: string } | null = null;

// AI state
let aiSettings: AiSettings = {
  apiKey: '',
  model: AI_MODEL_DEFAULT,
  temperature: 0.7,
  readOnly: false,
};

// MCP state
let mcpServers: McpServerConfig[] = [];
let editingMcpServerId: string | null = null;
let conversations: Conversation[] = [];
let activeConversationId: string | null = null;
let aiMessages: AiMessage[] = [];
let aiSearch = '';
let aiStreaming = false;
/** Accumulated assistant text while a turn streams. */
let aiStreamingText = '';
/** The tool call currently executing, shown as a spinner chip. */
let aiActiveToolCall: ToolCall | null = null;
/** Text files queued on the composer, pending send. */
let aiAttachments: Array<{ name: string; content: string }> = [];
/** Photos queued on the composer, pending send (downscaled data URLs). */
let aiImageAttachments: Array<{ name: string; dataUrl: string }> = [];
let aiError: string | null = null;
/** Set once conversations/settings have been loaded for this session. */
let aiLoaded = false;
/** AI message content awaiting a note title before it is saved. */
let pendingAiNoteContent: string | null = null;

// Kanban state
let boards: Board[] = [];
/** Board currently shown in the Board tab. */
let activeBoardId: string | null = null;
/** Board being dragged for a reorder. */
let draggingBoardId: string | null = null;
let kanbanColumns: KanbanColumn[] = [];
/** Columns archived from the current board; kept in the DB but hidden. */
let archivedColumns: KanbanColumn[] = [];
let kanbanSearch = '';
/** Column being dragged for a reorder. */
let draggingColumnId: string | null = null;
/** Note card being dragged between columns / the Backlog. */
let draggingCardId: string | null = null;
/** Column a freshly-created note should land in (set by a column's add button). */
let noteModalColumnId: string | null = null;
/** Board a freshly-created note should land on (set when opened from Board tab). */
let noteModalBoardId: string | null = null;

// ---------------------------------------------------------------------------
// Element refs
// ---------------------------------------------------------------------------

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const sidebarList = $<HTMLElement>('sidebar-list');
const appSidebar = $<HTMLElement>('app-sidebar');
const sidebarEmpty = $<HTMLDivElement>('sidebar-empty');
const sidebarNoMatch = $<HTMLDivElement>('sidebar-no-match');
const searchInput = $<HTMLInputElement>('search-input');
const searchClear = $<HTMLButtonElement>('search-clear');
const itemCount = $<HTMLSpanElement>('item-count');
const itemCountLabel = $<HTMLSpanElement>('item-count-label');
const listTitle = $<HTMLSpanElement>('list-title');
const newBtn = $<HTMLButtonElement>('new-btn');
const refreshAllBtn = $<HTMLButtonElement>('refresh-all-btn');
const refreshAllIcon = $<HTMLElement>('refresh-all-icon');
const messageEl = $<HTMLDivElement>('message');
const messageTextEl = $<HTMLSpanElement>('message-text');
const messageCloseEl = $<HTMLButtonElement>('message-close');
const greeting = $<HTMLParagraphElement>('greeting');
const accountName = $<HTMLSpanElement>('account-name');
const logoutBtn = $<HTMLButtonElement>('logout-btn');
const settingsBtn = $<HTMLButtonElement>('settings-btn');
const settingsView = $<HTMLElement>('settings-view');
const exportSqlBtn = $<HTMLButtonElement>('export-sql-btn');
const importSqlBtn = $<HTMLButtonElement>('import-sql-btn');

const linksView = $<HTMLElement>('links-view');
const notesView = $<HTMLElement>('notes-view');

const linksEmpty = $<HTMLDivElement>('links-empty');
const linkDetail = $<HTMLDivElement>('link-detail');
const detailName = $<HTMLInputElement>('detail-name');
const detailUrl = $<HTMLInputElement>('detail-url');
const detailStatus = $<HTMLElement>('detail-status');
const detailCheck = $<HTMLElement>('detail-check');
const detailCreated = $<HTMLElement>('detail-created');
const detailUpdated = $<HTMLElement>('detail-updated');
const openBtn = $<HTMLButtonElement>('open-btn');
const copyUrlBtn = $<HTMLButtonElement>('copy-url-btn');
const deleteBtn = $<HTMLButtonElement>('delete-btn');

const notesEmpty = $<HTMLDivElement>('notes-empty');
const noteDetail = $<HTMLDivElement>('note-detail');
const noteTitle = $<HTMLInputElement>('note-title');
const noteMeta = $<HTMLParagraphElement>('note-meta');
const noteContent = $<HTMLTextAreaElement>('note-content');
const copyNoteBtn = $<HTMLButtonElement>('copy-note-btn');
const noteDeleteBtn = $<HTMLButtonElement>('note-delete-btn');

// Link modal
const modal = $<HTMLDivElement>('modal');
const modalTitle = $<HTMLHeadingElement>('modal-title');
const linkForm = $<HTMLFormElement>('link-form');
const formError = $<HTMLParagraphElement>('form-error');
const cancelBtn = $<HTMLButtonElement>('cancel-btn');
const saveBtn = $<HTMLButtonElement>('save-btn');
const linkIdInput = $<HTMLInputElement>('link-id');
const urlInput = $<HTMLInputElement>('url');
const nameInput = $<HTMLInputElement>('name');
const httpStatusInput = $<HTMLInputElement>('http_status');
const lastCheckInput = $<HTMLInputElement>('last_check');
const metaFields = $<HTMLDivElement>('meta-fields');

// Note modal
const noteModal = $<HTMLDivElement>('note-modal');
const noteModalTitle = $<HTMLHeadingElement>('note-modal-title');
const noteForm = $<HTMLFormElement>('note-form');
const noteFormError = $<HTMLParagraphElement>('note-form-error');
const noteCancelBtn = $<HTMLButtonElement>('note-cancel-btn');
const noteSaveBtn = $<HTMLButtonElement>('note-save-btn');
const noteIdInput = $<HTMLInputElement>('note-id');
const noteNameInput = $<HTMLInputElement>('note-name');
const noteContentInput = $<HTMLTextAreaElement>('note-content-input');
const noteContentCount = $<HTMLSpanElement>('note-content-count');
const noteFolderSelect = $<HTMLSelectElement>('note-folder');
const noteDetailFolder = $<HTMLSelectElement>('note-detail-folder');

// Save AI message to note modal
const aiNoteModal = $<HTMLDivElement>('ai-note-modal');
const aiNoteForm = $<HTMLFormElement>('ai-note-form');
const aiNoteFormError = $<HTMLParagraphElement>('ai-note-form-error');
const aiNoteTitleInput = $<HTMLInputElement>('ai-note-title');
const aiNoteTitleCount = $<HTMLSpanElement>('ai-note-title-count');
const aiNoteCancelBtn = $<HTMLButtonElement>('ai-note-cancel-btn');
const aiNoteSaveBtn = $<HTMLButtonElement>('ai-note-save-btn');

// Folder controls + modal
const folderNewBtn = $<HTMLButtonElement>('folder-new-btn');
const folderModal = $<HTMLDivElement>('folder-modal');
const folderModalTitle = $<HTMLHeadingElement>('folder-modal-title');
const folderForm = $<HTMLFormElement>('folder-form');
const folderIdInput = $<HTMLInputElement>('folder-id');
const folderActionInput = $<HTMLInputElement>('folder-action');
const folderNameField = $<HTMLDivElement>('folder-name-field');
const folderParentField = $<HTMLDivElement>('folder-parent-field');
const folderNameInput = $<HTMLInputElement>('folder-name');
const folderParentSelect = $<HTMLSelectElement>('folder-parent');
const folderFormError = $<HTMLParagraphElement>('folder-form-error');
const folderCancelBtn = $<HTMLButtonElement>('folder-cancel-btn');
const folderSaveBtn = $<HTMLButtonElement>('folder-save-btn');

// Markdown note editor
const noteModeLabel = $<HTMLSpanElement>('note-mode-label');
const noteModeEdit = $<HTMLButtonElement>('note-mode-edit');
const noteModePreview = $<HTMLButtonElement>('note-mode-preview');
const noteFormatBar = $<HTMLElement>('note-format-bar');
const notePreviewEl = $<HTMLDivElement>('note-preview');

// AI view
const aiView = $<HTMLElement>('ai-view');
const aiConversationTitle = $<HTMLElement>('ai-conversation-title');
const aiConversationActions = $<HTMLElement>('ai-conversation-actions');
const aiRenameBtn = $<HTMLButtonElement>('ai-rename-btn');
const aiDeleteBtn = $<HTMLButtonElement>('ai-delete-btn');
const aiCopyContextBtn = $<HTMLButtonElement>('ai-copy-context-btn');
const aiMessagesEl = $<HTMLElement>('ai-messages');
const aiMissingKey = $<HTMLElement>('ai-missing-key');
const aiEmpty = $<HTMLElement>('ai-empty');
const aiErrorEl = $<HTMLElement>('ai-error');
const aiComposer = $<HTMLTextAreaElement>('ai-composer');
const aiSendBtn = $<HTMLButtonElement>('ai-send-btn');
const aiSendIcon = $<HTMLElement>('ai-send-icon');
const aiStopIcon = $<HTMLElement>('ai-stop-icon');
const aiAttachBtn = $<HTMLButtonElement>('ai-attach-btn');
const aiAttachInput = $<HTMLInputElement>('ai-attach-input');
const aiAttachmentsEl = $<HTMLElement>('ai-attachments');
const aiOpenSettingsBtn = $<HTMLButtonElement>('ai-open-settings-btn');

// AI settings (inside the settings view)
const aiApiKeyInput = $<HTMLInputElement>('ai-api-key');
const aiSaveKeyBtn = $<HTMLButtonElement>('ai-save-key-btn');
const aiModelChips = Array.from(
  document.querySelectorAll<HTMLButtonElement>('.ai-model-chip')
);
const aiReadonly = $<HTMLInputElement>('ai-readonly');
const aiTemperature = $<HTMLInputElement>('ai-temperature');
const aiTemperatureValue = $<HTMLSpanElement>('ai-temperature-value');

// MCP servers (inside the settings view)
const mcpServerList = $<HTMLDivElement>('mcp-server-list');
const mcpNameInput = $<HTMLInputElement>('mcp-name');
const mcpTransport = $<HTMLSelectElement>('mcp-transport');
const mcpStdioFields = $<HTMLDivElement>('mcp-stdio-fields');
const mcpHttpFields = $<HTMLDivElement>('mcp-http-fields');
const mcpCommandInput = $<HTMLInputElement>('mcp-command');
const mcpArgsInput = $<HTMLInputElement>('mcp-args');
const mcpUrlInput = $<HTMLInputElement>('mcp-url');
const mcpHeadersInput = $<HTMLTextAreaElement>('mcp-headers');
const mcpReadonly = $<HTMLInputElement>('mcp-readonly');
const mcpSaveBtn = $<HTMLButtonElement>('mcp-save-btn');
const mcpTestBtn = $<HTMLButtonElement>('mcp-test-btn');
const mcpClearBtn = $<HTMLButtonElement>('mcp-clear-btn');
const mcpFormError = $<HTMLParagraphElement>('mcp-form-error');

// Kanban view
const kanbanView = $<HTMLElement>('kanban-view');
const kanbanBoardBar = $<HTMLElement>('kanban-board-bar');
const kanbanBoard = $<HTMLElement>('kanban-board');
const kanbanBoardScrollbar = $<HTMLElement>('kanban-board-scrollbar');
const kanbanBoardScrollbarThumb = $<HTMLElement>('kanban-board-scrollbar-thumb');

// Kanban archived columns modal
const kanbanArchivedModal = $<HTMLDivElement>('kanban-archived-modal');
const kanbanArchivedList = $<HTMLDivElement>('kanban-archived-list');
const kanbanArchivedEmpty = $<HTMLParagraphElement>('kanban-archived-empty');
const kanbanArchivedCloseBtn = $<HTMLButtonElement>('kanban-archived-close-btn');

// Note status controls
const noteDetailStatus = $<HTMLSelectElement>('note-detail-status');
const noteDetailStatusDot = $<HTMLElement>('note-detail-status-dot');
const noteStatusSelect = $<HTMLSelectElement>('note-status');

// Kanban column modal
const kanbanColumnModal = $<HTMLDivElement>('kanban-column-modal');
const kanbanColumnModalTitle = $<HTMLHeadingElement>('kanban-column-modal-title');
const kanbanColumnForm = $<HTMLFormElement>('kanban-column-form');
const kanbanColumnIdInput = $<HTMLInputElement>('kanban-column-id');
const kanbanColumnActionInput = $<HTMLInputElement>('kanban-column-action');
const kanbanColumnNameInput = $<HTMLInputElement>('kanban-column-name');
const kanbanColumnFormError = $<HTMLParagraphElement>('kanban-column-form-error');
const kanbanColumnCancelBtn = $<HTMLButtonElement>('kanban-column-cancel-btn');
const kanbanColumnSaveBtn = $<HTMLButtonElement>('kanban-column-save-btn');

// Board modal
const boardModal = $<HTMLDivElement>('board-modal');
const boardModalTitle = $<HTMLHeadingElement>('board-modal-title');
const boardForm = $<HTMLFormElement>('board-form');
const boardIdInput = $<HTMLInputElement>('board-id');
const boardActionInput = $<HTMLInputElement>('board-action');
const boardNameInput = $<HTMLInputElement>('board-name');
const boardFormError = $<HTMLParagraphElement>('board-form-error');
const boardCancelBtn = $<HTMLButtonElement>('board-cancel-btn');
const boardSaveBtn = $<HTMLButtonElement>('board-save-btn');

// ---------------------------------------------------------------------------
// Custom confirm / prompt dialogs (replace window.confirm / window.prompt)
// ---------------------------------------------------------------------------

const confirmModal = $<HTMLDivElement>('confirm-modal');
const confirmTitleEl = $<HTMLHeadingElement>('confirm-title');
const confirmMessageEl = $<HTMLParagraphElement>('confirm-message');
const confirmCancelBtn = $<HTMLButtonElement>('confirm-cancel-btn');
const confirmOkBtn = $<HTMLButtonElement>('confirm-ok-btn');

const promptModal = $<HTMLDivElement>('prompt-modal');
const promptTitleEl = $<HTMLHeadingElement>('prompt-title');
const promptInput = $<HTMLInputElement>('prompt-input');
const promptCancelBtn = $<HTMLButtonElement>('prompt-cancel-btn');
const promptOkBtn = $<HTMLButtonElement>('prompt-ok-btn');

const CONFIRM_OK_DEFAULT_CLASS =
  'rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-black transition hover:bg-brand-dark';
const CONFIRM_OK_DANGER_CLASS =
  'rounded-lg bg-red-500/20 px-4 py-2 text-sm font-semibold text-red-400 transition hover:bg-red-500/30';

function showDialog(el: HTMLElement): void {
  el.classList.remove('hidden');
  el.classList.add('flex');
}

function hideDialog(el: HTMLElement): void {
  el.classList.add('hidden');
  el.classList.remove('flex');
}

interface ConfirmOptions {
  title?: string;
  message: string;
  okLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

function showConfirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    confirmTitleEl.textContent = options.title ?? 'Confirm';
    confirmMessageEl.textContent = options.message;
    confirmOkBtn.textContent = options.okLabel ?? 'OK';
    confirmCancelBtn.textContent = options.cancelLabel ?? 'Cancel';
    confirmOkBtn.className = options.danger ? CONFIRM_OK_DANGER_CLASS : CONFIRM_OK_DEFAULT_CLASS;

    let done = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      }
    };
    const finish = (value: boolean) => {
      if (done) return;
      done = true;
      hideDialog(confirmModal);
      document.removeEventListener('keydown', onKey, true);
      resolve(value);
    };

    confirmOkBtn.onclick = () => finish(true);
    confirmCancelBtn.onclick = () => finish(false);
    document.addEventListener('keydown', onKey, true);
    showDialog(confirmModal);
    confirmOkBtn.focus();
  });
}

interface PromptOptions {
  title?: string;
  value?: string;
  placeholder?: string;
  okLabel?: string;
  cancelLabel?: string;
}

function showPrompt(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    promptTitleEl.textContent = options.title ?? 'Rename';
    promptInput.value = options.value ?? '';
    promptInput.placeholder = options.placeholder ?? '';
    promptOkBtn.textContent = options.okLabel ?? 'OK';
    promptCancelBtn.textContent = options.cancelLabel ?? 'Cancel';

    let done = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish(null);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        finish(promptInput.value);
      }
    };
    const finish = (value: string | null) => {
      if (done) return;
      done = true;
      hideDialog(promptModal);
      document.removeEventListener('keydown', onKey, true);
      resolve(value);
    };

    promptOkBtn.onclick = () => finish(promptInput.value);
    promptCancelBtn.onclick = () => finish(null);
    document.addEventListener('keydown', onKey, true);
    showDialog(promptModal);
    promptInput.focus();
    promptInput.select();
  });
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const MESSAGE_BASE_CLASS = 'mb-4 flex min-h-[20px] items-center gap-2 text-sm';

let messageTimer: number | null = null;

function clearMessage(): void {
  if (messageTimer !== null) {
    window.clearTimeout(messageTimer);
    messageTimer = null;
  }
  messageTextEl.textContent = '';
  messageCloseEl.classList.add('hidden');
  messageEl.className = `${MESSAGE_BASE_CLASS} text-slate-400`;
}

function setMessage(text: string, type: 'error' | 'success' | '' = ''): void {
  messageTextEl.textContent = text;
  messageEl.className =
    MESSAGE_BASE_CLASS +
    (type === 'error'
      ? ' text-red-400'
      : type === 'success'
        ? ' text-green-400'
        : ' text-slate-400');
  messageCloseEl.classList.remove('hidden');

  if (messageTimer !== null) window.clearTimeout(messageTimer);
  messageTimer = window.setTimeout(clearMessage, 2000);
}

messageCloseEl.addEventListener('click', clearMessage);

/**
 * Renders an inline form error with a dismiss (✕) button. Every error across
 * the app goes through a dismissible surface: the toast (`setMessage`), the AI
 * banner (`renderAiError`), and these inline form errors (`setFormError`).
 */
function setFormError(el: HTMLElement, message: string): void {
  el.innerHTML = '';
  el.classList.add('flex', 'items-center', 'gap-2');
  if (!message) return;

  const text = document.createElement('span');
  text.className = 'flex-1';
  text.textContent = message;

  const close = document.createElement('button');
  close.type = 'button';
  close.title = 'Dismiss';
  close.setAttribute('aria-label', 'Dismiss message');
  close.className =
    'shrink-0 text-base leading-none text-red-400 transition hover:text-white';
  close.textContent = '✕';
  close.addEventListener('click', () => setFormError(el, ''));

  el.append(text, close);
}

async function copyText(text: string, successMsg: string): Promise<void> {
  if (!text) {
    setMessage('Nothing to copy.', 'error');
    return;
  }
  await window.app.copyText(text);
  setMessage(successMsg, 'success');
}

function fmt(value: string | null): string {
  return value ? value : '';
}

/** "YYYY-MM-DD HH:MM[:SS]" -> compact "YYYY-MM-DD HH:MM" for list subtitles. */
function shortTimestamp(value: string | null): string {
  if (!value) return '';
  const m = value.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  return m ? `${m[1]} ${m[2]}` : value;
}

/** First non-empty line of a note body, trimmed — used as the list preview. */
function notePreview(content: string): string {
  const first = content.split('\n').find((line) => line.trim() !== '');
  return first ? first.trim() : 'empty note';
}

// ---- Note status visuals ----

function noteStatusColor(status: NoteStatus | null | undefined): string {
  if (status === 'done') return 'bg-green-500';
  if (status === 'archived') return 'bg-slate-500';
  return 'bg-brand'; // active
}

/** A coloured dot matching the note's lifecycle status. */
function noteStatusDot(status: NoteStatus | null | undefined): HTMLElement {
  const dot = document.createElement('span');
  dot.className = `inline-block h-2 w-2 shrink-0 rounded-full ${noteStatusColor(status)}`;
  dot.title = status ?? 'active';
  return dot;
}

/** A labelled badge for the note's lifecycle status. */
function noteStatusBadge(status: NoteStatus | null | undefined): HTMLElement {
  const span = document.createElement('span');
  const label = status ?? 'active';
  const cls =
    'inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ' +
    (label === 'done'
      ? 'bg-green-500/20 text-green-400'
      : label === 'archived'
        ? 'bg-base-600 text-slate-400'
        : 'bg-brand/20 text-brand-light');
  span.className = cls;
  span.textContent = label;
  return span;
}

/** Stored "YYYY-MM-DD HH:MM[:SS]" -> "YYYY-MM-DDTHH:MM" for datetime-local. */
function toDatetimeLocal(value: string | null): string {
  if (!value) return '';
  const s = value.trim().replace(' ', 'T');
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}` : '';
}

/** datetime-local "YYYY-MM-DDTHH:MM" -> stored "YYYY-MM-DD HH:MM" (or null). */
function fromDatetimeLocal(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : null;
}

// ---- Link status visuals ----

function statusColorClasses(status: number | null): string {
  if (status === null) return 'bg-base-600 ring-base-600';
  if (status === 0) return 'bg-red-500 ring-red-500/40'; // request failed
  if (status >= 200 && status < 300) return 'bg-green-500 ring-green-500/40';
  if (status >= 300 && status < 400) return 'bg-yellow-400 ring-yellow-400/40';
  if (status >= 400) return 'bg-red-500 ring-red-500/40';
  return 'bg-base-600 ring-base-600';
}

/** Text colour for the status circle's HTTP-code label (black on light
 *  green/yellow backgrounds, white on red/dark ones). */
function statusLabelTextClass(status: number | null): string {
  if (status === null) return 'text-white/90';
  if (status >= 200 && status < 300) return 'text-black'; // green
  if (status >= 300 && status < 400) return 'text-black'; // yellow
  return 'text-white/90'; // red / dark
}

function statusBadge(status: number | null): HTMLSpanElement {
  const span = document.createElement('span');
  let cls = 'inline-block rounded-full px-2 py-0.5 text-xs font-semibold ';
  if (status === null) {
    cls += 'bg-base-600 text-slate-300';
  } else if (status >= 200 && status < 300) {
    cls += 'bg-green-500/20 text-green-400';
  } else if (status >= 300 && status < 400) {
    cls += 'bg-yellow-500/20 text-yellow-400';
  } else if (status >= 400) {
    cls += 'bg-red-500/20 text-red-400';
  } else {
    cls += 'bg-base-600 text-slate-300';
  }
  span.className = cls;
  span.textContent = status === null ? 'n/a' : String(status);
  return span;
}

// ---------------------------------------------------------------------------
// Mode switching
// ---------------------------------------------------------------------------

function updateModeTab(tab: HTMLButtonElement): void {
  const isActive = tab.dataset.mode === mode;
  tab.setAttribute('aria-pressed', String(isActive));
  tab.className =
    'mode-tab flex-1 rounded-lg px-3 py-1.5 text-sm font-semibold transition ' +
    (isActive ? 'bg-brand text-black' : 'text-slate-400 hover:text-slate-200');
}

/** Toggles `hidden` plus an optional layout class used only when visible. */
function setShown(el: HTMLElement, shown: boolean, layoutClass: string): void {
  el.classList.toggle('hidden', !shown);
  el.classList.toggle(layoutClass, shown);
}

/** Updates the tab styling, header label, buttons and search placeholder. */
function renderModeChrome(): void {
  for (const tab of Array.from(document.querySelectorAll<HTMLButtonElement>('.mode-tab'))) {
    updateModeTab(tab);
  }

  const isLinks = mode === 'links';
  const isNotes = mode === 'notes';
  const isAi = mode === 'ai';
  const isKanban = mode === 'kanban';
  sidebarList.classList.toggle('min-h-24', isKanban);
  appSidebar.classList.toggle('hidden', settingsOpen);
  setShown(linksView, !settingsOpen && isLinks, 'flex');
  setShown(notesView, !settingsOpen && isNotes, 'flex');
  setShown(aiView, !settingsOpen && isAi, 'flex');
  setShown(kanbanView, !settingsOpen && isKanban, 'flex');
  setShown(settingsView, settingsOpen, 'flex');
  settingsBtn.setAttribute('aria-pressed', String(settingsOpen));
  settingsBtn.title = settingsOpen ? 'Back to workspace' : 'Settings';
  settingsBtn.setAttribute('aria-label', settingsOpen ? 'Back to workspace' : 'Settings');

  listTitle.textContent = isAi ? 'Chats' : isLinks ? 'Links' : isKanban ? 'Backlog' : 'Notes';
  newBtn.textContent = isAi ? '+ New chat' : isLinks ? '+ New link' : '+ New note';
  newBtn.title = isAi ? 'New chat' : isLinks ? 'New link' : 'New note';
  refreshAllBtn.classList.toggle('hidden', !isLinks);
  folderNewBtn.classList.toggle('hidden', !isNotes);
  itemCountLabel.textContent = isAi ? 'chat(s)' : isLinks ? 'link(s)' : 'note(s)';

  searchInput.value = isAi ? aiSearch : isLinks ? linkSearch : isKanban ? kanbanSearch : noteSearch;
  searchInput.placeholder = isAi
    ? 'Search chats…'
    : isLinks
      ? 'Search links…'
      : isKanban
        ? 'Search backlog…'
        : 'Search notes…';
  searchInput.setAttribute(
    'aria-label',
    isAi ? 'Search chats' : isLinks ? 'Search links' : isKanban ? 'Search backlog' : 'Search notes'
  );
  syncSearchClear();
}

function setMode(next: Mode): void {
  if (mode === next) return;
  mode = next;
  clearMessage();
  persistMode(mode);
  if (next === 'links') void loadLinks();
  if (next === 'notes') void Promise.all([loadNotes(), loadFolders()]);
  if (next === 'ai') void ensureAiLoaded();
  if (next === 'kanban') void ensureKanbanLoaded();
  renderModeChrome();
  render();
}

function setSettingsOpen(open: boolean): void {
  settingsOpen = open;
  if (open) void loadMcpServers();
  renderModeChrome();
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function render(): void {
  if (mode === 'links') {
    renderLinks();
  } else if (mode === 'notes') {
    renderNotes();
  } else if (mode === 'kanban') {
    renderKanban();
  } else {
    renderAi();
  }
}

// ---- Links ----

function visibleLinks(): Link[] {
  const q = linkSearch.trim().toLowerCase();
  if (q === '') return links;
  return links.filter((l) => {
    const name = (l.name ?? '').toLowerCase();
    return name.includes(q) || l.url.toLowerCase().includes(q);
  });
}

function renderLinks(): void {
  renderLinksSidebar();
  renderLinkDetail();
}

function renderLinksSidebar(): void {
  sidebarList.innerHTML = '';
  itemCount.textContent = String(links.length);

  if (links.length === 0) {
    sidebarEmpty.textContent = 'No links yet.';
    sidebarEmpty.classList.remove('hidden');
    sidebarNoMatch.classList.add('hidden');
    return;
  }
  sidebarEmpty.classList.add('hidden');

  const matches = visibleLinks();
  if (matches.length === 0) {
    sidebarNoMatch.textContent = 'No links match your search.';
    sidebarNoMatch.classList.remove('hidden');
    return;
  }
  sidebarNoMatch.classList.add('hidden');

  const pinned = matches.filter((l) => l.pinned === 1);
  const unpinned = matches.filter((l) => l.pinned !== 1);

  if (pinned.length > 0) {
    sidebarList.appendChild(makeGroupHeader('Pinned', pinned.length));
    const group = makeGroup('pinned');
    for (const link of pinned) group.appendChild(makeLinkItem(link, 'pinned'));
    sidebarList.appendChild(group);
  }

  if (unpinned.length > 0) {
    if (pinned.length > 0) {
      sidebarList.appendChild(makeGroupHeader('All links', unpinned.length));
    }
    const group = makeGroup('unpinned');
    for (const link of unpinned) group.appendChild(makeLinkItem(link, 'unpinned'));
    sidebarList.appendChild(group);
  }
}

function makeGroup(kind: 'pinned' | 'unpinned'): HTMLUListElement {
  const group = document.createElement('ul');
  group.dataset.group = kind;
  group.className = kind === 'pinned' ? 'mb-2 list-none' : 'list-none';
  return group;
}

function makeGroupHeader(label: string, count: number): HTMLDivElement {
  const header = document.createElement('div');
  header.className =
    'mb-1 mt-2 flex items-center gap-2 px-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500';
  const text = document.createElement('span');
  text.textContent = label;
  const badge = document.createElement('span');
  badge.className = 'rounded bg-base-700 px-1.5 py-0.5 text-[10px] text-slate-400';
  badge.textContent = String(count);
  header.append(text, badge);
  return header;
}

/**
 * A sidebar row: status circle, title + subtitle, and a pin toggle.
 * Clicking selects the link; the status circle re-runs its HTTP check.
 */
function makeLinkItem(link: Link, group: 'pinned' | 'unpinned'): HTMLLIElement {
  const item = document.createElement('li');
  item.dataset.id = String(link.id);
  item.className =
    'group mb-1 flex cursor-pointer select-none items-center gap-3 rounded-lg px-3 py-2 text-left transition ' +
    (link.id === selectedLinkId ? 'bg-brand/20 ring-1 ring-brand' : 'hover:bg-base-700');

  const textWrap = document.createElement('div');
  textWrap.className = 'pointer-events-none min-w-0 flex-1';

  const title = document.createElement('div');
  title.className =
    'truncate text-sm font-semibold ' +
    (link.id === selectedLinkId ? 'text-white' : 'text-slate-200');
  title.textContent = link.name ? link.name : link.url;

  const sub = document.createElement('div');
  sub.className = 'truncate text-xs text-slate-500';
  sub.textContent = link.name ? link.url : 'unnamed';

  textWrap.append(title, sub);
  item.append(makeStatusCircle(link), textWrap, makePinButton(link));
  item.addEventListener('click', () => selectLink(link.id));
  item.draggable = linkSearch.trim() === '';
  attachLinkDrag(item, link, group);
  return item;
}

/** Wires HTML5 drag-and-drop so a link can be reordered within its own group. */
function attachLinkDrag(
  item: HTMLLIElement,
  link: Link,
  group: 'pinned' | 'unpinned'
): void {
  item.addEventListener('dragstart', (e) => {
    if (linkSearch.trim() !== '') {
      e.preventDefault();
      return;
    }
    draggingLinkId = link.id;
    draggingGroup = group;
    item.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(link.id));
    }
  });

  item.addEventListener('dragend', () => {
    item.classList.remove('dragging');
    draggingLinkId = null;
    draggingGroup = null;
    clearDragIndicators();
  });

  item.addEventListener('dragover', (e) => {
    if (
      draggingLinkId === null ||
      draggingLinkId === link.id ||
      draggingGroup !== group
    ) {
      return;
    }
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const rect = item.getBoundingClientRect();
    const before = e.clientY < rect.top + rect.height / 2;
    clearDragIndicators();
    item.classList.add(before ? 'drop-before' : 'drop-after');
  });

  item.addEventListener('dragleave', () => {
    item.classList.remove('drop-before', 'drop-after');
  });

  item.addEventListener('drop', (e) => {
    e.preventDefault();
    const rect = item.getBoundingClientRect();
    const before = e.clientY < rect.top + rect.height / 2;
    item.classList.remove('drop-before', 'drop-after');
    void handleLinkDrop(link.id, before);
  });
}

function clearDragIndicators(): void {
  sidebarList
    .querySelectorAll('.drop-before, .drop-after')
    .forEach((el) => el.classList.remove('drop-before', 'drop-after'));
}

/** Persists a drop: rebuilds the dragged link's group order and reorders. */
async function handleLinkDrop(targetId: string, before: boolean): Promise<void> {
  const draggedId = draggingLinkId;
  const group = draggingGroup;
  draggingLinkId = null;
  draggingGroup = null;
  clearDragIndicators();
  if (draggedId === null || group === null || draggedId === targetId) return;

  const pinnedIds = links.filter((l) => l.pinned === 1).map((l) => l.id);
  const unpinnedIds = links.filter((l) => l.pinned !== 1).map((l) => l.id);
  const pinnedCount = pinnedIds.length;

  const groupIds = group === 'pinned' ? pinnedIds : unpinnedIds;
  if (!groupIds.includes(draggedId) || !groupIds.includes(targetId)) return;

  const newGroup = groupIds.filter((id) => id !== draggedId);
  let toIndex = newGroup.indexOf(targetId);
  if (toIndex < 0) return;
  if (!before) toIndex += 1;
  newGroup.splice(toIndex, 0, draggedId);

  const orderedIds =
    group === 'pinned'
      ? [...newGroup, ...unpinnedIds]
      : [...pinnedIds, ...newGroup];

  try {
    const res = await window.links.reorder(orderedIds, pinnedCount);
    if (res.ok) {
      links = res.links;
      if (mode === 'links') renderLinks();
    } else {
      setMessage(res.error || 'Could not save the new order.', 'error');
      await loadLinks();
    }
  } catch (err) {
    setMessage('Could not save the new order.', 'error');
    console.error(err);
    await loadLinks();
  }
}

function makeStatusCircle(link: Link): HTMLButtonElement {
  const isChecking = checkingIds.has(link.id);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.title = isChecking
    ? 'Checking…'
    : `Check status (currently ${link.http_status ?? 'unknown'})`;
  btn.setAttribute('aria-label', 'Check link status');
  const base =
    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full ring-2 transition hover:scale-110 focus:outline-none';
  btn.className = isChecking
    ? `${base} bg-transparent ring-brand/50 cursor-wait`
    : `${base} ${statusColorClasses(link.http_status)} cursor-pointer`;

  if (isChecking) {
    const spinner = document.createElement('span');
    spinner.className =
      'h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand border-t-transparent';
    btn.appendChild(spinner);
  } else if (link.http_status !== null) {
    const label = document.createElement('span');
    label.className = `text-[9px] font-bold ${statusLabelTextClass(link.http_status)}`;
    label.textContent = String(link.http_status);
    btn.appendChild(label);
  }

  btn.addEventListener('click', (e) => {
    e.stopPropagation(); // don't select the item
    void checkLink(link.id);
  });
  return btn;
}

const PIN_PATH =
  'M14.5 2.5a1 1 0 0 0-1.4 0l-2 2a1 1 0 0 0 0 1.4l.3.3-3.3 2.2a1 1 0 0 0-.3.3L5 10.5a1 1 0 0 0 .4 1.7l3 ' +
  '1-4 4a1 1 0 1 0 1.4 1.4l4-4 1 3a1 1 0 0 0 1.7.4l1.8-1.8a1 1 0 0 0 .3-.3l2.2-3.3.3.3a1 1 0 0 0 1.4 0l2-2a1 1 0 0 ' +
  '0 0-1.4z';

function makePinButton(link: Link): HTMLButtonElement {
  const isPinned = link.pinned === 1;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.title = isPinned ? 'Unpin' : 'Pin to top';
  btn.setAttribute('aria-label', btn.title);
  btn.setAttribute('aria-pressed', String(isPinned));
  btn.className =
    'shrink-0 cursor-pointer rounded p-1 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand ' +
    (isPinned
      ? 'text-brand-light hover:bg-base-600'
      : 'text-slate-500 opacity-0 hover:bg-base-600 hover:text-slate-300 group-hover:opacity-100 focus-visible:opacity-100');

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', PIN_PATH);
  svg.appendChild(path);
  btn.appendChild(svg);

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    void togglePin(link);
  });
  return btn;
}

function renderLinkDetail(): void {
  const link = links.find((l) => l.id === selectedLinkId);
  setShown(linksEmpty, link === undefined, 'flex');
  setShown(linkDetail, link !== undefined, 'block');
  if (!link) return;

  detailName.value = link.name ?? '';
  detailName.readOnly = true;
  detailUrl.value = link.url;
  detailUrl.readOnly = true;

  detailStatus.innerHTML = '';
  const statusRow = document.createElement('div');
  statusRow.className = 'flex items-center gap-2';
  statusRow.appendChild(makeStatusCircle(link));
  if (link.http_status === 0) {
    const failed = document.createElement('span');
    failed.className = 'text-sm text-red-400';
    failed.textContent = 'Request failed';
    statusRow.appendChild(failed);
  } else {
    statusRow.appendChild(statusBadge(link.http_status));
  }
  detailStatus.appendChild(statusRow);

  detailCheck.textContent = fmt(link.last_check);
  detailCreated.textContent = fmt(link.created_at);
  detailUpdated.textContent = fmt(link.updated_at);
}

/**
 * Saves the currently-edited link name/URL. Called on blur (any click away)
 * and before the app quits, so inline edits are persisted without an Edit
 * button or a modal round-trip.
 */
async function saveEditedLink(): Promise<void> {
  const link = links.find((l) => l.id === selectedLinkId);
  if (!link) return;

  const name = detailName.value.trim();
  const url = detailUrl.value.trim();
  const nameChanged = name !== (link.name ?? '');
  const urlChanged = url !== link.url;
  if (!nameChanged && !urlChanged) return;

  const urlCheck = validateUrl(url);
  if (!urlCheck.ok) {
    // Revert and report, leaving the saved values intact.
    detailName.value = link.name ?? '';
    detailUrl.value = link.url;
    setMessage(urlCheck.error, 'error');
    return;
  }

  detailName.readOnly = true;
  detailUrl.readOnly = true;

  try {
    const res = await window.links.update(link.id, {
      url: urlCheck.url,
      name: name === '' ? null : name,
      // Keep the checker-managed fields untouched on a rename/edit.
      http_status: link.http_status,
      last_check: link.last_check,
    });
    if (res.ok) {
      setMessage('Link saved.', 'success');
      await loadLinks();
    } else {
      detailName.value = link.name ?? '';
      detailUrl.value = link.url;
      setMessage(res.error || 'Could not save the link.', 'error');
    }
  } catch (err) {
    console.error('Failed to save link:', err);
    detailName.value = link.name ?? '';
    detailUrl.value = link.url;
    setMessage('Could not save the link.', 'error');
  }
}

function wireLinkEditing(): void {
  detailName.addEventListener('focus', () => {
    detailName.readOnly = false;
    detailName.select();
  });
  detailName.addEventListener('blur', () => void saveEditedLink());

  detailUrl.addEventListener('focus', () => {
    detailUrl.readOnly = false;
    detailUrl.select();
  });
  detailUrl.addEventListener('blur', () => void saveEditedLink());
}

// ---- Notes ----

function visibleNotes(): Note[] {
  const q = noteSearch.trim().toLowerCase();
  if (q === '') return notes;
  return notes.filter(
    (n) => n.name.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)
  );
}

function renderNotes(): void {
  renderNotesSidebar();
  renderNoteDetail();
}

function renderNotesSidebar(): void {
  sidebarList.innerHTML = '';
  itemCount.textContent = String(notes.length);

  if (notes.length === 0 && folders.length === 0) {
    sidebarEmpty.textContent = 'No notes or folders yet.';
    sidebarEmpty.classList.remove('hidden');
    sidebarNoMatch.classList.add('hidden');
    return;
  }
  sidebarEmpty.classList.add('hidden');

  if (noteSearch.trim() !== '') {
    const matches = visibleNotes();
    if (matches.length === 0) {
      sidebarNoMatch.textContent = 'No notes match your search.';
      sidebarNoMatch.classList.remove('hidden');
      return;
    }
    sidebarNoMatch.classList.add('hidden');
    for (const note of matches) {
      sidebarList.appendChild(makeNoteItem(note, 0, true));
    }
    return;
  }
  sidebarNoMatch.classList.add('hidden');

  const unfiled = notes.filter((n) => n.folder_id === null);
  const unfiledHeader = makeGroupHeader('Unfiled', unfiled.length);
  attachUnfiledDropTarget(unfiledHeader);
  sidebarList.appendChild(unfiledHeader);
  for (const note of unfiled) sidebarList.appendChild(makeNoteItem(note, 0, false));

  for (const node of buildFolderTree()) {
    renderFolderNode(node, 0);
  }
}

const NOTE_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" ' +
  'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>' +
  '<path d="M14 2v6h6"></path><path d="M16 13H8"></path><path d="M16 17H8"></path>' +
  '<path d="M10 9H8"></path></svg>';

const FOLDER_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" ' +
  'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>';

const CHEVRON_DOWN_SVG =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" ' +
  'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M6 9l6 6 6-6"></path></svg>';

const CHEVRON_RIGHT_SVG =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" ' +
  'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M9 18l6-6-6-6"></path></svg>';

interface FolderNode {
  folder: Folder;
  children: FolderNode[];
}

/** Builds the folder tree from the flat list (roots = parent_id null). */
function buildFolderTree(): FolderNode[] {
  const byId = new Map<string, FolderNode>();
  for (const folder of folders) byId.set(folder.id, { folder, children: [] });

  const roots: FolderNode[] = [];
  for (const node of byId.values()) {
    const parentId = node.folder.parent_id;
    if (parentId && byId.has(parentId)) byId.get(parentId)!.children.push(node);
    else roots.push(node);
  }

  const sort = (nodes: FolderNode[]): void => {
    nodes.sort((a, b) =>
      a.folder.name.localeCompare(b.folder.name, undefined, { sensitivity: 'base' })
    );
    nodes.forEach((node) => sort(node.children));
  };
  sort(roots);
  return roots;
}

/** A pre-order flat list with each folder's depth, for `<select>` options. */
function flattenFolders(): Array<{ folder: Folder; depth: number }> {
  const out: Array<{ folder: Folder; depth: number }> = [];
  const walk = (nodes: FolderNode[], depth: number): void => {
    for (const node of nodes) {
      out.push({ folder: node.folder, depth });
      walk(node.children, depth + 1);
    }
  };
  walk(buildFolderTree(), 0);
  return out;
}

/** The slash-joined ancestor path for a note's folder ('' when unfiled). */
function folderPath(folderId: string | null): string {
  if (folderId === null) return '';
  const parts: string[] = [];
  let id: string | null = folderId;
  let depth = 0;
  while (id !== null && depth < 50) {
    const folder = folders.find((f) => f.id === id);
    if (!folder) break;
    parts.unshift(folder.name);
    id = folder.parent_id;
    depth += 1;
  }
  return parts.join(' / ');
}

/** True when `folderId` is `ancestorId` itself or one of its descendants. */
function isSameOrDescendant(folderId: string, ancestorId: string): boolean {
  let id: string | null = folderId;
  let depth = 0;
  while (id !== null && depth < 50) {
    if (id === ancestorId) return true;
    const folder = folders.find((f) => f.id === id);
    id = folder ? folder.parent_id : null;
    depth += 1;
  }
  return false;
}

/** Populates a `<select>` with the folder tree (indented by depth). */
function populateFolderSelect(
  select: HTMLSelectElement,
  selectedId: string | null,
  opts: { includeNone?: boolean; excludeDescendantsOf?: string | null } = {}
): void {
  select.innerHTML = '';
  if (opts.includeNone !== false) {
    const none = document.createElement('option');
    none.value = '';
    none.textContent = '(None)';
    select.appendChild(none);
  }
  for (const { folder, depth } of flattenFolders()) {
    if (
      opts.excludeDescendantsOf &&
      isSameOrDescendant(folder.id, opts.excludeDescendantsOf)
    ) {
      continue;
    }
    const option = document.createElement('option');
    option.value = folder.id;
    option.textContent = '— '.repeat(depth) + folder.name;
    select.appendChild(option);
  }
  select.value = selectedId ?? '';
}

function renderFolderNode(node: FolderNode, depth: number): void {
  const directNotes = notes.filter((n) => n.folder_id === node.folder.id);
  const hasChildren = node.children.length > 0 || directNotes.length > 0;
  const collapsed = collapsedFolders.has(node.folder.id);

  sidebarList.appendChild(
    makeFolderHeader(node.folder, depth, hasChildren, collapsed, directNotes.length)
  );
  if (collapsed) return;

  for (const child of node.children) renderFolderNode(child, depth + 1);
  for (const note of directNotes) sidebarList.appendChild(makeNoteItem(note, depth + 1, false));
}

function makeFolderHeader(
  folder: Folder,
  depth: number,
  hasChildren: boolean,
  collapsed: boolean,
  noteCount: number
): HTMLElement {
  const row = document.createElement('div');
  row.className =
    'group mt-0.5 flex cursor-pointer select-none items-center gap-1 rounded-lg px-2 py-1.5 text-left transition ' +
    (folder.id === selectedFolderId ? 'bg-brand/20 ring-1 ring-brand' : 'hover:bg-base-700');
  row.style.paddingLeft = `${8 + depth * 12}px`;
  row.title = folder.name;

  const chevron = document.createElement('span');
  chevron.className = 'flex h-5 w-5 shrink-0 items-center justify-center text-slate-500';
  chevron.innerHTML = hasChildren ? (collapsed ? CHEVRON_RIGHT_SVG : CHEVRON_DOWN_SVG) : '';
  if (!hasChildren) chevron.classList.add('invisible');
  row.appendChild(chevron);

  const icon = document.createElement('span');
  icon.className = 'flex h-6 w-6 shrink-0 items-center justify-center text-brand-light';
  icon.innerHTML = FOLDER_ICON_SVG;
  row.appendChild(icon);

  const name = document.createElement('span');
  name.className = 'min-w-0 flex-1 truncate text-sm font-semibold text-slate-200';
  name.textContent = folder.name;
  row.appendChild(name);

  if (noteCount > 0) {
    const badge = document.createElement('span');
    badge.className = 'rounded bg-base-700 px-1.5 py-0.5 text-[10px] text-slate-400';
    badge.textContent = String(noteCount);
    row.appendChild(badge);
  }

  const actions = document.createElement('span');
  actions.className = 'hidden shrink-0 items-center gap-0.5 group-hover:flex';
  actions.appendChild(
    makeFolderActionButton('+', 'New subfolder', () => openFolderModal('create', null, folder.id))
  );
  actions.appendChild(
    makeFolderActionButton('✎', 'Rename', () => openFolderModal('rename', folder.id, null))
  );
  actions.appendChild(
    makeFolderActionButton('↕', 'Move to…', () => openFolderModal('move', folder.id, null))
  );
  actions.appendChild(
    makeFolderActionButton('✕', 'Delete', () => void deleteFolderById(folder.id))
  );
  row.appendChild(actions);

  row.addEventListener('click', () => {
    selectedFolderId = folder.id;
    if (hasChildren) {
      if (collapsedFolders.has(folder.id)) collapsedFolders.delete(folder.id);
      else collapsedFolders.add(folder.id);
    }
    renderNotesSidebar();
  });

  attachTreeDragSource(row, 'folder', folder.id);
  attachFolderDropTarget(row, folder.id);

  return row;
}

function makeFolderActionButton(
  label: string,
  title: string,
  onClick: () => void
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.title = title;
  btn.setAttribute('aria-label', title);
  btn.textContent = label;
  btn.className =
    'rounded p-0.5 text-xs leading-none text-slate-500 transition hover:bg-base-600 hover:text-slate-100';
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return btn;
}

function makeNoteItem(note: Note, depth = 0, showPath = false): HTMLLIElement {
  const item = document.createElement('li');
  item.dataset.id = String(note.id);
  item.className =
    'mb-1 flex cursor-pointer select-none items-center gap-3 rounded-lg px-3 py-2 text-left transition ' +
    (note.id === selectedNoteId ? 'bg-brand/20 ring-1 ring-brand' : 'hover:bg-base-700');
  item.style.paddingLeft = `${12 + depth * 12}px`;

  const icon = document.createElement('span');
  icon.className =
    'pointer-events-none flex h-6 w-6 shrink-0 items-center justify-center text-slate-500';
  icon.innerHTML = NOTE_ICON_SVG;

  const textWrap = document.createElement('div');
  textWrap.className = 'pointer-events-none min-w-0 flex-1';

  const title = document.createElement('div');
  title.className =
    'flex min-w-0 items-center gap-1.5 truncate text-sm font-semibold ' +
    (note.id === selectedNoteId ? 'text-white' : 'text-slate-200');
  title.appendChild(noteStatusDot(note.status));
  const titleText = document.createElement('span');
  titleText.className = 'truncate';
  titleText.textContent = note.name || 'Untitled';
  title.appendChild(titleText);

  const sub = document.createElement('div');
  sub.className = 'truncate text-xs text-slate-500';
  if (showPath) {
    sub.textContent = folderPath(note.folder_id) || 'Unfiled';
  } else {
    sub.textContent = `${shortTimestamp(note.updated_at)} · ${notePreview(note.content)}`;
  }

  textWrap.append(title, sub);
  item.append(icon, textWrap);
  item.addEventListener('click', () => selectNote(note.id));
  attachTreeDragSource(item, 'note', note.id);
  return item;
}

// ---- Notes & folders drag-and-drop ----

type TreeDropTarget = { kind: 'folder'; folderId: string } | { kind: 'unfiled' };

/** Wires a note or folder row as a draggable source. */
function attachTreeDragSource(el: HTMLElement, kind: TreeDragKind, id: string): void {
  el.draggable = noteSearch.trim() === '';
  el.addEventListener('dragstart', (e) => {
    if (noteSearch.trim() !== '') {
      e.preventDefault();
      return;
    }
    draggingTreeItem = { kind, id };
    el.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
    }
  });
  el.addEventListener('dragend', () => {
    el.classList.remove('dragging');
    draggingTreeItem = null;
    clearTreeDropTargets();
  });
}

/** True when the currently dragged item may be dropped on `target`. */
function canDropTreeItem(target: TreeDropTarget): boolean {
  const item = draggingTreeItem;
  if (item === null) return false;

  if (item.kind === 'note') {
    const note = notes.find((n) => n.id === item.id);
    if (!note) return false;
    if (target.kind === 'unfiled') return note.folder_id !== null;
    return note.folder_id !== target.folderId;
  }

  const folder = folders.find((f) => f.id === item.id);
  if (!folder) return false;
  if (target.kind === 'unfiled') return folder.parent_id !== null;
  // A folder can't be dropped into itself or one of its descendants.
  if (isSameOrDescendant(target.folderId, folder.id)) return false;
  return folder.parent_id !== target.folderId;
}

/** Shared drop-target wiring: highlights while a valid drag hovers it. */
function attachTreeDropTarget(el: HTMLElement, target: TreeDropTarget): void {
  el.addEventListener('dragover', (e) => {
    if (!canDropTreeItem(target)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    el.classList.add('drop-target');
  });
  el.addEventListener('dragleave', (e) => {
    if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
    el.classList.remove('drop-target');
  });
  el.addEventListener('drop', (e) => {
    if (!canDropTreeItem(target)) return;
    e.preventDefault();
    el.classList.remove('drop-target');
    void handleTreeDrop(target);
  });
}

function attachFolderDropTarget(el: HTMLElement, folderId: string): void {
  attachTreeDropTarget(el, { kind: 'folder', folderId });
}

function attachUnfiledDropTarget(el: HTMLElement): void {
  attachTreeDropTarget(el, { kind: 'unfiled' });
}

function clearTreeDropTargets(): void {
  sidebarList
    .querySelectorAll('.drop-target')
    .forEach((el) => el.classList.remove('drop-target'));
}

/** Persists a note/folder drop, moving it into the target folder (or unfiled). */
async function handleTreeDrop(target: TreeDropTarget): Promise<void> {
  const item = draggingTreeItem;
  draggingTreeItem = null;
  clearTreeDropTargets();
  if (item === null) return;

  if (item.kind === 'note') {
    const note = notes.find((n) => n.id === item.id);
    if (!note) return;
    const folderId = target.kind === 'folder' ? target.folderId : null;
    if (folderId === (note.folder_id ?? null)) return;
    try {
      const res = await window.notes.update(note.id, {
        name: note.name,
        content: note.content,
        folder_id: folderId,
      });
      if (res.ok) {
        setMessage(folderId ? 'Note moved.' : 'Note moved to Unfiled.', 'success');
        await loadNotes();
      } else {
        setMessage(res.error || 'Could not move the note.', 'error');
      }
    } catch (err) {
      setMessage('Could not move the note.', 'error');
      console.error(err);
    }
    return;
  }

  const folder = folders.find((f) => f.id === item.id);
  if (!folder) return;
  const parentId = target.kind === 'folder' ? target.folderId : null;
  if (parentId === (folder.parent_id ?? null)) return;
  if (parentId !== null && isSameOrDescendant(parentId, folder.id)) {
    setMessage('A folder cannot be moved into itself or one of its subfolders.', 'error');
    return;
  }
  try {
    const res = await window.folders.move(folder.id, parentId);
    if (res.ok) {
      setMessage('Folder moved.', 'success');
      await loadFolders();
    } else {
      setMessage(res.error || 'Could not move the folder.', 'error');
    }
  } catch (err) {
    setMessage('Could not move the folder.', 'error');
    console.error(err);
  }
}

function renderNoteDetail(): void {
  const note = notes.find((n) => n.id === selectedNoteId);
  setShown(notesEmpty, note === undefined, 'flex');
  setShown(noteDetail, note !== undefined, 'flex');
  if (!note) return;

  noteTitle.value = note.name || 'Untitled';
  noteTitle.readOnly = true;
  noteMeta.textContent = `Created ${fmt(note.created_at)} · Updated ${fmt(note.updated_at)}`;
  populateFolderSelect(noteDetailFolder, note.folder_id, { includeNone: true });
  noteDetailStatus.value = note.status ?? 'active';
  noteDetailStatusDot.className = `h-2 w-2 rounded-full ${noteStatusColor(note.status)}`;
  noteContent.value = note.content;
  noteContent.readOnly = true;
  noteContent.classList.toggle('italic', note.content.trim() === '');
  noteContent.classList.toggle('text-slate-500', note.content.trim() === '');
  noteContent.classList.toggle('text-slate-200', note.content.trim() !== '');

  renderNoteMode();
}

/**
 * Saves the currently-edited title/content. Called on blur: any change is
 * persisted via the note update endpoint, so the database stays in sync.
 */
async function saveEditedNote(force = false): Promise<void> {
  const note = notes.find((n) => n.id === selectedNoteId);
  if (!note) return;

  const name = noteTitle.value.trim();
  const content = noteContent.value;
  const nameChanged = name !== (note.name || '');
  const contentChanged = content !== note.content;
  if (!nameChanged && !contentChanged) {
    if (force) setMessage('Note saved.', 'success');
    return;
  }

  if (name === '') {
    noteTitle.value = note.name || 'Untitled';
    setMessage('Note title is required.', 'error');
    return;
  }
  if (content.length > NOTE_CONTENT_MAX) {
    noteContent.value = note.content;
    noteContent.readOnly = true;
    setMessage('Note content is too long.', 'error');
    return;
  }

  noteTitle.readOnly = true;
  noteContent.readOnly = true;

  try {
    const res = await window.notes.update(note.id, { name, content });
    if (res.ok) {
      setMessage('Note saved.', 'success');
      const refreshed = await window.notes.list();
      if (refreshed.ok) {
        notes = refreshed.notes;
        if (mode === 'notes') renderNotes();
      }
    } else {
      // Revert the edit and report
      noteTitle.value = note.name || 'Untitled';
      noteContent.value = note.content;
      setMessage(res.error || 'Could not save the note.', 'error');
    }
  } catch (err) {
    console.error('Failed to save note:', err);
    noteTitle.value = note.name || 'Untitled';
    noteContent.value = note.content;
    setMessage('Could not save the note.', 'error');
  }
}

function wireNoteEditing(): void {
  noteTitle.addEventListener('focus', () => {
    noteTitle.readOnly = false;
    noteTitle.select();
  });
  noteTitle.addEventListener('blur', () => void saveEditedNote());

  noteContent.addEventListener('focus', () => {
    noteContent.readOnly = false;
  });
  noteContent.addEventListener('blur', () => void saveEditedNote());
}

// ---------------------------------------------------------------------------
// Markdown note editor (toolbar + preview)
// ---------------------------------------------------------------------------

/** Sets the note detail to edit or preview mode. */
function setNotePreviewMode(preview: boolean): void {
  notePreviewMode = preview;
  renderNoteMode();
}

/** Applies the current mode to the note detail's controls and panels. */
function renderNoteMode(): void {
  const editing = !notePreviewMode;
  const note = notes.find((n) => n.id === selectedNoteId);

  setShown(noteContent, editing, 'block');
  setShown(notePreviewEl, !editing, 'block');
  setShown(noteFormatBar, editing, 'flex');

  const activeTab =
    'rounded-md px-2.5 py-1 text-xs font-semibold transition bg-brand text-black';
  const idleTab =
    'rounded-md px-2.5 py-1 text-xs font-semibold transition text-slate-400 hover:text-slate-200';
  noteModeEdit.className =
    'rounded-md px-2.5 py-1 text-xs font-semibold text-black transition bg-brand hover:bg-brand-dark';
  noteModeEdit.textContent = 'Save';
  noteModeEdit.title = 'Save note';
  noteModePreview.className = editing ? idleTab : activeTab;
  noteModeLabel.textContent = editing ? 'Markdown' : 'Preview';

  if (!editing) {
    renderNotePreview(note ? note.content : '');
  }
}

/** Wires the Save/Preview actions and builds the formatting toolbar. */
function buildNoteMarkdownTools(): void {
  noteModeEdit.addEventListener('click', () => {
    void saveEditedNote(true);
  });
  noteModePreview.addEventListener('click', () => {
    if (notePreviewMode) {
      setNotePreviewMode(false);
    } else {
      noteContent.blur(); // persist any pending edit before previewing
      setNotePreviewMode(true);
    }
  });

  const actions: Array<{ label: string; title: string; run: () => void }> = [
    { label: 'B', title: 'Bold (**text**)', run: () => applyInlineFormatting('**') },
    { label: 'I', title: 'Italic (*text*)', run: () => applyInlineFormatting('*') },
    { label: 'S', title: 'Strikethrough (~~text~~)', run: () => applyInlineFormatting('~~') },
    { label: '`</>`', title: 'Inline code (`code`)', run: () => applyInlineFormatting('`') },
    { label: 'H1', title: 'Heading 1 (#)', run: () => applyLinePrefix('# ') },
    { label: 'H2', title: 'Heading 2 (##)', run: () => applyLinePrefix('## ') },
    { label: 'H3', title: 'Heading 3 (###)', run: () => applyLinePrefix('### ') },
    { label: 'List', title: 'Bullet list (-)', run: () => applyLinePrefix('- ') },
    { label: '1.', title: 'Numbered list (1.)', run: () => applyLinePrefix('1. ') },
    { label: 'Task', title: 'Task list (- [ ])', run: () => applyLinePrefix('- [ ] ') },
    { label: 'Quote', title: 'Quote (>)', run: () => applyLinePrefix('> ') },
    { label: 'Link', title: 'Link ([text](url))', run: () => applyLinkFormatting() },
  ];

  for (const action of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = action.title;
    btn.setAttribute('aria-label', action.title);
    btn.textContent = action.label;
    btn.className =
      'rounded px-2 py-1 text-xs font-semibold text-slate-300 transition hover:bg-base-600 hover:text-slate-100';
    btn.addEventListener('click', () => {
      if (noteContent.readOnly) noteContent.readOnly = false;
      noteContent.focus();
      action.run();
    });
    noteFormatBar.appendChild(btn);
  }
}

/** Current selection in the note content textarea. */
function noteSelection(): { start: number; end: number } {
  return { start: noteContent.selectionStart, end: noteContent.selectionEnd };
}

function setNoteSelection(start: number, end: number): void {
  noteContent.setSelectionRange(start, end);
}

/** Wraps / unwraps the selection with a symmetric inline marker. */
function applyInlineFormatting(marker: string): void {
  const text = noteContent.value;
  const { start, end } = noteSelection();
  const selected = text.slice(start, end);

  if (start === end) {
    const insert = marker + marker;
    noteContent.value = text.slice(0, start) + insert + text.slice(end);
    setNoteSelection(start + marker.length, start + marker.length);
    return;
  }

  const wrapped =
    selected.startsWith(marker) &&
    selected.endsWith(marker) &&
    selected.length >= marker.length * 2;

  if (wrapped) {
    const inner = selected.slice(marker.length, selected.length - marker.length);
    noteContent.value = text.slice(0, start) + inner + text.slice(end);
    setNoteSelection(start, start + inner.length);
  } else {
    noteContent.value =
      text.slice(0, start) + marker + selected + marker + text.slice(end);
    setNoteSelection(start, start + selected.length + marker.length * 2);
  }
}

/** Adds/removes a line prefix on every line touched by the selection. */
function applyLinePrefix(prefix: string): void {
  const text = noteContent.value;
  const { start, end } = noteSelection();

  const prevNewline = text.lastIndexOf('\n', start - 1);
  const lineStart = prevNewline === -1 ? 0 : prevNewline + 1;
  const nextNewline = text.indexOf('\n', end);
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;

  const block = text.slice(lineStart, lineEnd);
  const lines = block.split('\n');
  const cleanPrefix = prefix.trim();
  const allHavePrefix = lines.every((l) => l.trimStart().startsWith(cleanPrefix));

  const newLines = lines.map((line) => {
    if (allHavePrefix) {
      const trimmed = line.trimStart();
      if (trimmed.startsWith(cleanPrefix)) {
        const idx = line.indexOf(cleanPrefix);
        return line.slice(0, idx) + line.slice(idx + cleanPrefix.length).replace(/^ /, '');
      }
      return line;
    }
    if (line.startsWith('# ') || line.startsWith('## ') || line.startsWith('### ')) {
      return prefix + line.replace(/^#+\s*/, '');
    }
    return prefix + line;
  });

  const newBlock = newLines.join('\n');
  noteContent.value = text.slice(0, lineStart) + newBlock + text.slice(lineEnd);
  setNoteSelection(lineStart, lineStart + newBlock.length);
}

/** Inserts a Markdown link, selecting the text or URL as appropriate. */
function applyLinkFormatting(): void {
  const text = noteContent.value;
  const { start, end } = noteSelection();

  if (start === end) {
    const template = '[link](https://)';
    noteContent.value = text.slice(0, start) + template + text.slice(end);
    setNoteSelection(start + 1, start + 5);
    return;
  }

  const selected = text.slice(start, end);
  const wrapped = `[${selected}](https://)`;
  noteContent.value = text.slice(0, start) + wrapped + text.slice(end);
  const urlStart = start + selected.length + 3;
  setNoteSelection(urlStart, urlStart + 8);
}

/** Renders the note body as Markdown into the preview panel. */
function renderNotePreview(content: string): void {
  notePreviewEl.innerHTML = '';
  if (content.trim() === '') {
    const empty = document.createElement('p');
    empty.className = 'text-slate-500 italic';
    empty.textContent = 'Nothing to preview yet.';
    notePreviewEl.appendChild(empty);
    return;
  }

  const lines = content.split('\n');
  let inCodeBlock = false;
  const codeLines: string[] = [];

  const flushCode = () => {
    if (codeLines.length > 0) {
      notePreviewEl.appendChild(makePreviewCodeBlock(codeLines.join('\n')));
      codeLines.length = 0;
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    if (line.trim().startsWith('```')) {
      if (inCodeBlock) {
        flushCode();
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }
    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    if (line.startsWith('# ')) {
      notePreviewEl.appendChild(
        makePreviewHeading(line.slice(2), 'text-2xl font-extrabold text-slate-100')
      );
    } else if (line.startsWith('## ')) {
      notePreviewEl.appendChild(
        makePreviewHeading(line.slice(3), 'text-lg font-bold text-brand-light')
      );
    } else if (line.startsWith('### ')) {
      notePreviewEl.appendChild(
        makePreviewHeading(line.slice(4), 'text-base font-semibold text-slate-200')
      );
    } else if (line.startsWith('> ')) {
      notePreviewEl.appendChild(makePreviewBlockquote(line.slice(2)));
    } else if (/^- \[[ xX]\] /.test(line)) {
      notePreviewEl.appendChild(makePreviewTaskRow(line, index));
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      notePreviewEl.appendChild(makePreviewBullet(line.slice(2)));
    } else if (/^\d+\.\s+/.test(line)) {
      const dot = line.indexOf('. ');
      notePreviewEl.appendChild(
        makePreviewNumbered(line.slice(0, dot + 2), line.slice(dot + 2))
      );
    } else if (line.trim() === '') {
      const spacer = document.createElement('div');
      spacer.className = 'h-2';
      notePreviewEl.appendChild(spacer);
    } else {
      const p = document.createElement('p');
      p.className = 'leading-relaxed';
      appendInlineMarkdown(p, line);
      notePreviewEl.appendChild(p);
    }
  }

  if (inCodeBlock) flushCode();
}

function makePreviewHeading(text: string, cls: string): HTMLElement {
  const el = document.createElement('div');
  el.className = `mt-1 mb-1 ${cls}`;
  appendInlineMarkdown(el, text);
  return el;
}

function makePreviewBlockquote(text: string): HTMLElement {
  const el = document.createElement('blockquote');
  el.className = 'my-1 border-l-2 border-brand pl-3 text-slate-300 italic';
  appendInlineMarkdown(el, text);
  return el;
}

function makePreviewBullet(text: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'flex gap-2';
  const bullet = document.createElement('span');
  bullet.className = 'font-bold text-brand-light';
  bullet.textContent = '•';
  const body = document.createElement('span');
  appendInlineMarkdown(body, text);
  row.append(bullet, body);
  return row;
}

function makePreviewNumbered(prefix: string, text: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'flex gap-2';
  const num = document.createElement('span');
  num.className = 'font-semibold text-brand-light';
  num.textContent = prefix;
  const body = document.createElement('span');
  appendInlineMarkdown(body, text);
  row.append(num, body);
  return row;
}

function makePreviewCodeBlock(code: string): HTMLElement {
  const pre = document.createElement('pre');
  pre.className = 'my-2 overflow-x-auto rounded-lg border border-base-600 bg-base-900 p-3';
  const codeEl = document.createElement('code');
  codeEl.className = 'font-mono text-xs text-slate-200';
  codeEl.textContent = code;
  pre.appendChild(codeEl);
  return pre;
}

/** A task-list row whose checkbox edits the underlying note content. */
function makePreviewTaskRow(line: string, lineIndex: number): HTMLElement {
  const checked = /^- \[[xX]\] /.test(line);
  const taskText = line.slice(6);

  const row = document.createElement('label');
  row.className = 'flex cursor-pointer items-center gap-2 py-0.5';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = checked;
  box.className = 'h-4 w-4 accent-[#82FB9C]';
  const text = document.createElement('span');
  text.className = checked ? 'text-slate-500 line-through' : 'text-slate-200';
  appendInlineMarkdown(text, taskText);
  row.append(box, text);

  box.addEventListener('change', () => {
    const note = notes.find((n) => n.id === selectedNoteId);
    if (!note) return;
    const lines = noteContent.value.split('\n');
    if (lines[lineIndex] === undefined) return;
    lines[lineIndex] = lines[lineIndex].replace(
      /^- \[[ xX]\] /,
      box.checked ? '- [x] ' : '- [ ] '
    );
    noteContent.value = lines.join('\n');
    renderNotePreview(noteContent.value); // optimistic re-render
    void saveEditedNote();
  });

  return row;
}

/** Appends a line's worth of inline Markdown (bold, code, links…) to a node. */
function appendInlineMarkdown(parent: HTMLElement, text: string): void {
  const len = text.length;
  let i = 0;
  let buffer = '';
  const flush = () => {
    if (buffer) {
      parent.appendChild(document.createTextNode(buffer));
      buffer = '';
    }
  };
  const pushStyled = (el: HTMLElement) => {
    flush();
    parent.appendChild(el);
  };

  while (i < len) {
    let consumed = false;

    if (text.startsWith('**', i)) {
      const end = text.indexOf('**', i + 2);
      if (end !== -1) {
        const strong = document.createElement('strong');
        strong.className = 'font-bold text-slate-100';
        strong.textContent = text.slice(i + 2, end);
        pushStyled(strong);
        i = end + 2;
        consumed = true;
      }
    } else if (text.startsWith('~~', i)) {
      const end = text.indexOf('~~', i + 2);
      if (end !== -1) {
        const strike = document.createElement('span');
        strike.className = 'line-through text-slate-400';
        strike.textContent = text.slice(i + 2, end);
        pushStyled(strike);
        i = end + 2;
        consumed = true;
      }
    } else if (text.startsWith('`', i)) {
      const end = text.indexOf('`', i + 1);
      if (end !== -1) {
        const code = document.createElement('code');
        code.className = 'rounded bg-base-900 px-1 py-0.5 font-mono text-xs text-brand-light';
        code.textContent = text.slice(i + 1, end);
        pushStyled(code);
        i = end + 1;
        consumed = true;
      }
    } else if (text[i] === '*') {
      const end = text.indexOf('*', i + 1);
      if (end !== -1 && end > i + 1) {
        const em = document.createElement('em');
        em.className = 'italic text-slate-200';
        em.textContent = text.slice(i + 1, end);
        pushStyled(em);
        i = end + 1;
        consumed = true;
      }
    } else if (text[i] === '[') {
      const close = text.indexOf(']', i + 1);
      if (close !== -1 && close + 1 < len && text[close + 1] === '(') {
        const closeParen = text.indexOf(')', close + 2);
        if (closeParen !== -1) {
          const label = text.slice(i + 1, close);
          const href = text.slice(close + 2, closeParen);
          const anchor = document.createElement('a');
          anchor.href = href;
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer';
          anchor.className = 'text-brand-light underline';
          anchor.textContent = label;
          anchor.addEventListener('click', (event) => {
            event.preventDefault();
            if (href.startsWith('http://') || href.startsWith('https://')) {
              void window.links.openExternal(href);
            }
          });
          pushStyled(anchor);
          i = closeParen + 1;
          consumed = true;
        }
      }
    }

    if (!consumed) {
      buffer += text[i];
      i += 1;
    }
  }
  flush();
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

function syncSearchClear(): void {
  searchClear.classList.toggle('hidden', searchInput.value.trim() === '');
}

function applySearch(): void {
  if (mode === 'links') {
    linkSearch = searchInput.value;
    renderLinks();
  } else if (mode === 'notes') {
    noteSearch = searchInput.value;
    renderNotes();
  } else if (mode === 'kanban') {
    kanbanSearch = searchInput.value;
    renderKanbanSidebar();
  } else {
    aiSearch = searchInput.value;
    renderAiSidebar();
  }
  syncSearchClear();
}

searchInput.addEventListener('input', applySearch);

searchClear.addEventListener('click', () => {
  searchInput.value = '';
  applySearch();
  searchInput.focus();
});

searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    searchInput.value = '';
    applySearch();
  }
});

// ---------------------------------------------------------------------------
// Links: data + actions
// ---------------------------------------------------------------------------

async function loadLinks(): Promise<void> {
  const res = await window.links.list();
  if (!res.ok) {
    setMessage(res.error || 'Failed to load links.', 'error');
    return;
  }
  links = res.links;
  if (!links.some((l) => l.id === selectedLinkId)) {
    selectedLinkId = links.length > 0 ? links[0].id : null;
  }
  if (mode === 'links') renderLinks();
  else itemCount.textContent = String(links.length);
}

function selectLink(id: string): void {
  selectedLinkId = id;
  renderLinkDetail();
  renderLinksSidebar();
}

async function togglePin(link: Link): Promise<void> {
  const nextPinned = link.pinned !== 1;
  try {
    const res = await window.links.pin(link.id, nextPinned);
    if (res.ok) {
      setMessage(nextPinned ? 'Link pinned.' : 'Link unpinned.', 'success');
    } else {
      setMessage(res.error || 'Could not change the pinned state.', 'error');
    }
  } catch (err) {
    setMessage('Could not change the pinned state.', 'error');
    console.error(err);
  }
  await loadLinks();
}

/** Merges an updated link into the local list and re-renders. */
function replaceLink(updated: Link): void {
  const idx = links.findIndex((l) => l.id === updated.id);
  if (idx !== -1) links[idx] = updated;
  renderLinks();
}

async function checkLink(id: string): Promise<void> {
  if (checkingIds.has(id)) return;

  checkingIds.add(id);
  renderLinks();

  try {
    const res = await window.links.check(id);
    if (res.ok) {
      replaceLink(res.link);
      const code = res.link.http_status;
      if (code !== null) {
        setMessage(`Checked: HTTP ${code}`, code >= 200 && code < 400 ? 'success' : 'error');
      }
    } else {
      // A failed request still records last_check; reflect that by reloading.
      setMessage(res.error || 'Check failed.', 'error');
      const refreshed = await window.links.list();
      if (refreshed.ok) links = refreshed.links;
    }
  } catch (err) {
    setMessage('Check failed. Please try again.', 'error');
    console.error(err);
  } finally {
    checkingIds.delete(id);
    renderLinks();
  }
}

/** How many links are checked at the same time within one batch. */
const REFRESH_BATCH_SIZE = 100;

async function refreshAllLinks(): Promise<void> {
  if (refreshingAll || links.length === 0) return;

  refreshingAll = true;
  refreshAllBtn.disabled = true;
  refreshAllIcon.classList.add('animate-spin');

  const total = links.length;
  const ids = links.map((l) => l.id);
  let checked = 0;

  const checkOne = async (id: string): Promise<void> => {
    if (!links.some((l) => l.id === id)) return;
    checkingIds.add(id);
    renderLinks();
    try {
      const res = await window.links.check(id);
      if (res.ok) replaceLink(res.link);
    } catch (err) {
      console.error(`Check failed for link ${id}:`, err);
    } finally {
      checkingIds.delete(id);
      checked += 1;
      renderLinks();
    }
  };

  try {
    for (let start = 0; start < ids.length; start += REFRESH_BATCH_SIZE) {
      const batch = ids.slice(start, start + REFRESH_BATCH_SIZE);
      const end = Math.min(start + REFRESH_BATCH_SIZE, total);
      setMessage(`Checking ${start + 1}–${end} of ${total}…`);
      await Promise.all(batch.map((id) => checkOne(id)));
    }

    const refreshed = await window.links.list();
    if (refreshed.ok) {
      links = refreshed.links;
      renderLinks();
    }
    setMessage(`Re-checked ${checked} link${checked === 1 ? '' : 's'}.`, 'success');
  } finally {
    refreshingAll = false;
    refreshAllBtn.disabled = false;
    refreshAllIcon.classList.remove('animate-spin');
  }
}

// ---- Link modal ----

function openLinkModal(link: Link | null): void {
  modalTitle.textContent = link ? 'Edit Link' : 'New Link';
  linkIdInput.value = link ? String(link.id) : '';
  urlInput.value = link ? link.url : '';
  nameInput.value = link ? link.name ?? '' : '';
  httpStatusInput.value = link && link.http_status !== null ? String(link.http_status) : '';
  lastCheckInput.value = link ? toDatetimeLocal(link.last_check) : '';
  setFormError(formError, '');
  metaFields.classList.toggle('hidden', !link);
  metaFields.classList.toggle('grid', Boolean(link));
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  urlInput.focus();
}

function closeLinkModal(): void {
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function parseHttpStatus(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

async function handleLinkSubmit(e: Event): Promise<void> {
  e.preventDefault();
  setFormError(formError, '');

  const urlCheck = validateUrl(urlInput.value);
  if (!urlCheck.ok) {
    setFormError(formError, urlCheck.error);
    urlInput.focus();
    return;
  }
  const url = urlCheck.url;
  const nameValue = nameInput.value.trim() === '' ? null : nameInput.value.trim();

  saveBtn.disabled = true;
  try {
    const editingId = linkIdInput.value ? linkIdInput.value : null;
    let res;
    if (editingId !== null) {
      const input: LinkUpdateInput = {
        url,
        name: nameValue,
        http_status: parseHttpStatus(httpStatusInput.value),
        last_check: fromDatetimeLocal(lastCheckInput.value),
      };
      res = await window.links.update(editingId, input);
    } else {
      const input: LinkCreateInput = { url, name: nameValue };
      res = await window.links.create(input);
    }

    if (res.ok) {
      selectedLinkId = res.link.id;
      closeLinkModal();
      setMessage(editingId !== null ? 'Link updated.' : 'Link created.', 'success');
      await loadLinks();
    } else {
      setFormError(formError, res.error || 'Something went wrong.');
    }
  } catch (err) {
    setFormError(formError, 'Something went wrong. Please try again.');
    console.error(err);
  } finally {
    saveBtn.disabled = false;
  }
}

async function deleteLink(link: Link): Promise<void> {
  const label = link.name ? `link "${link.name}"` : `link "${link.url}"`;
  if (!(await showConfirm({ message: `Delete ${label}? This cannot be undone.`, danger: true }))) return;

  const res = await window.links.remove(link.id);
  if (res.ok) {
    if (selectedLinkId === link.id) selectedLinkId = null;
    setMessage('Link deleted.', 'success');
    await loadLinks();
  } else {
    setMessage(res.error || 'Failed to delete.', 'error');
  }
}

async function openSelectedLink(): Promise<void> {
  const link = links.find((l) => l.id === selectedLinkId);
  if (!link) return;
  const res = await window.links.openExternal(link.url);
  if (!res.ok) setMessage(res.error, 'error');
}

// ---------------------------------------------------------------------------
// Notes: data + actions
// ---------------------------------------------------------------------------

async function loadNotes(): Promise<void> {
  const res = await window.notes.list();
  if (!res.ok) {
    setMessage(res.error || 'Failed to load notes.', 'error');
    return;
  }
  notes = res.notes;
  if (!notes.some((n) => n.id === selectedNoteId)) {
    selectedNoteId = notes.length > 0 ? notes[0].id : null;
  }
  if (mode === 'notes') renderNotes();
  else itemCount.textContent = String(notes.length);
}

async function loadFolders(): Promise<void> {
  try {
    const res = await window.folders.list();
    if (res.ok) {
      folders = res.folders;
      if (mode === 'notes') renderNotes();
    } else {
      setMessage(res.error || 'Failed to load folders.', 'error');
    }
  } catch (err) {
    console.error('Failed to load folders:', err);
  }
}

// ---- Folder CRUD (modal-driven) ----

type FolderModalAction = 'create' | 'rename' | 'move';

function openFolderModal(
  action: FolderModalAction,
  folderId: string | null,
  parentId: string | null
): void {
  folderIdInput.value = folderId ?? '';
  folderActionInput.value = action;
  setFormError(folderFormError, '');

  if (action === 'rename') {
    folderModalTitle.textContent = 'Rename Folder';
    folderNameField.classList.remove('hidden');
    folderParentField.classList.add('hidden');
    const folder = folders.find((f) => f.id === folderId);
    folderNameInput.value = folder ? folder.name : '';
  } else if (action === 'move') {
    folderModalTitle.textContent = 'Move Folder';
    folderNameField.classList.add('hidden');
    folderParentField.classList.remove('hidden');
    const current = folders.find((f) => f.id === folderId);
    populateFolderSelect(folderParentSelect, current?.parent_id ?? null, {
      includeNone: true,
      excludeDescendantsOf: folderId,
    });
  } else {
    folderModalTitle.textContent = 'New Folder';
    folderNameField.classList.remove('hidden');
    folderParentField.classList.remove('hidden');
    folderNameInput.value = '';
    populateFolderSelect(folderParentSelect, parentId, { includeNone: true });
  }

  folderModal.classList.remove('hidden');
  folderModal.classList.add('flex');
  if (action === 'move') folderParentSelect.focus();
  else folderNameInput.focus();
}

function closeFolderModal(): void {
  folderModal.classList.add('hidden');
  folderModal.classList.remove('flex');
}

async function handleFolderSubmit(e: Event): Promise<void> {
  e.preventDefault();
  setFormError(folderFormError, '');
  const action = folderActionInput.value as FolderModalAction;
  const id = folderIdInput.value;
  const parentId = folderParentSelect.value || null;

  folderSaveBtn.disabled = true;
  try {
    let res;
    if (action === 'rename') {
      const name = folderNameInput.value.trim();
      if (!name) {
        setFormError(folderFormError, 'Folder name is required.');
        return;
      }
      res = await window.folders.rename(id, name);
    } else if (action === 'move') {
      res = await window.folders.move(id, parentId);
    } else {
      const name = folderNameInput.value.trim();
      if (!name) {
        setFormError(folderFormError, 'Folder name is required.');
        return;
      }
      res = await window.folders.create(name, parentId);
    }

    if (res.ok) {
      closeFolderModal();
      setMessage(
        action === 'create' ? 'Folder created.' : action === 'rename' ? 'Folder renamed.' : 'Folder moved.',
        'success'
      );
      await loadFolders();
    } else {
      setFormError(folderFormError, res.error || 'Something went wrong.');
    }
  } catch (err) {
    setFormError(folderFormError, 'Something went wrong.');
    console.error(err);
  } finally {
    folderSaveBtn.disabled = false;
  }
}

async function deleteFolderById(id: string): Promise<void> {
  const folder = folders.find((f) => f.id === id);
  if (!folder) return;
  const hasSubfolders = folders.some((f) => f.parent_id === id);
  const message = hasSubfolders
    ? `Delete folder "${folder.name}" and all its subfolders? Notes inside will be moved to Unfiled (not deleted).`
    : `Delete folder "${folder.name}"? Notes inside will be moved to Unfiled (not deleted).`;
  if (!(await showConfirm({ message, danger: true }))) return;

  try {
    const res = await window.folders.remove(id);
    if (res.ok) {
      if (selectedFolderId === id) selectedFolderId = null;
      await Promise.all([loadFolders(), loadNotes()]);
      setMessage('Folder deleted.', 'success');
    } else {
      setMessage(res.error || 'Could not delete the folder.', 'error');
    }
  } catch (err) {
    setMessage('Could not delete the folder.', 'error');
    console.error(err);
  }
}

function selectNote(id: string): void {
  selectedNoteId = id;
  selectedFolderId = null;
  renderNotesSidebar();
  renderNoteDetail();
}

/**
 * Makes a note's row visible in the sidebar list: expands any collapsed
 * ancestor folders, then scrolls the row into view.
 */
function revealNoteInList(id: string): void {
  const note = notes.find((n) => n.id === id);
  if (!note) return;

  let ancestor: string | null = note.folder_id;
  let changed = false;
  while (ancestor !== null) {
    if (collapsedFolders.delete(ancestor)) changed = true;
    ancestor = folders.find((f) => f.id === ancestor)?.parent_id ?? null;
  }
  if (changed) renderNotesSidebar();

  const row = sidebarList.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
  row?.scrollIntoView({ block: 'nearest' });
}

function isNoteModalOpen(): boolean {
  return !noteModal.classList.contains('hidden');
}

function updateNoteCharCount(): void {
  noteContentCount.textContent = String(noteContentInput.value.length);
}

function openNoteModal(
  note: Note | null,
  kanbanColumnId: string | null = null,
  boardId: string | null = null
): void {
  noteModalTitle.textContent = note ? 'Edit Note' : 'New Note';
  noteIdInput.value = note ? String(note.id) : '';
  noteNameInput.value = note ? note.name : '';
  noteContentInput.value = note ? note.content : '';
  populateFolderSelect(noteFolderSelect, note ? note.folder_id : null, { includeNone: true });
  noteStatusSelect.value = note ? note.status : 'active';
  noteModalColumnId = kanbanColumnId;
  noteModalBoardId = boardId;
  setFormError(noteFormError, '');
  updateNoteCharCount();
  noteModal.classList.remove('hidden');
  noteModal.classList.add('flex');
  noteNameInput.focus();
}

function closeNoteModal(): void {
  noteModal.classList.add('hidden');
  noteModal.classList.remove('flex');
}

async function handleNoteSubmit(e: Event): Promise<void> {
  e.preventDefault();
  setFormError(noteFormError, '');

  const name = noteNameInput.value.trim();
  if (name === '') {
    setFormError(noteFormError, 'Note title is required.');
    noteNameInput.focus();
    return;
  }
  const content = noteContentInput.value;
  if (content.length > NOTE_CONTENT_MAX) {
    setFormError(noteFormError, 'Note content is too long.');
    return;
  }

  noteSaveBtn.disabled = true;
  try {
    const editingId = noteIdInput.value ? noteIdInput.value : null;
    const folderId = noteFolderSelect.value || null;
    const status = noteStatusSelect.value as NoteStatus;
    let res;
    if (editingId !== null) {
      const input: NoteUpdateInput = { name, content, folder_id: folderId, status };
      res = await window.notes.update(editingId, input);
    } else {
      const input: NoteCreateInput = {
        name,
        content,
        folder_id: folderId,
        status,
        board_id: noteModalBoardId,
        kanban_column_id: noteModalColumnId,
      };
      res = await window.notes.create(input);
    }

    if (res.ok) {
      selectedNoteId = res.note.id;
      noteModalColumnId = null;
      closeNoteModal();
      setMessage(editingId !== null ? 'Note saved.' : 'Note created.', 'success');
      await loadNotes();
      if (mode === 'kanban') renderKanban();
      else if (editingId === null) revealNoteInList(res.note.id);
    } else {
      setFormError(noteFormError, res.error || 'Something went wrong.');
    }
  } catch (err) {
    setFormError(noteFormError, 'Something went wrong. Please try again.');
    console.error(err);
  } finally {
    noteSaveBtn.disabled = false;
  }
}

async function deleteNote(note: Note): Promise<void> {
  const label = note.name ? `note "${note.name}"` : 'this note';
  if (!(await showConfirm({ message: `Delete ${label}? This cannot be undone.`, danger: true }))) return;

  const res = await window.notes.remove(note.id);
  if (res.ok) {
    if (selectedNoteId === note.id) selectedNoteId = null;
    setMessage('Note deleted.', 'success');
    await loadNotes();
    if (mode === 'kanban') renderKanban();
  } else {
    setMessage(res.error || 'Failed to delete.', 'error');
  }
}

// ---------------------------------------------------------------------------
// Kanban board
// ---------------------------------------------------------------------------

const GRIP_SVG =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">' +
  '<circle cx="8" cy="6" r="1.5"></circle><circle cx="16" cy="6" r="1.5"></circle>' +
  '<circle cx="8" cy="12" r="1.5"></circle><circle cx="16" cy="12" r="1.5"></circle>' +
  '<circle cx="8" cy="18" r="1.5"></circle><circle cx="16" cy="18" r="1.5"></circle></svg>';

/**
 * Backlog = every note not assigned to a column, shared across all boards so
 * any note is available from any board. Notes only leave the Backlog once they
 * are placed in a column on a specific board.
 */
function backlogNotes(): Note[] {
  const q = kanbanSearch.trim().toLowerCase();
  return notes
    .filter((n) => n.kanban_column_id === null)
    .filter((n) => q === '' || n.name.toLowerCase().includes(q))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

function ensureKanbanLoaded(): void {
  void loadBoards();
}

async function loadBoards(): Promise<void> {
  try {
    const res = await window.boards.list();
    if (!res.ok) {
      setMessage(res.error || 'Failed to load boards.', 'error');
      return;
    }
    boards = res.boards;
    if (!boards.some((b) => b.id === activeBoardId)) {
      activeBoardId = boards.length > 0 ? boards[0].id : null;
    }
    await loadKanbanColumns();
  } catch (err) {
    console.error('Failed to load boards:', err);
  }
}

async function loadKanbanColumns(): Promise<void> {
  archivedColumns = [];
  if (activeBoardId === null) {
    kanbanColumns = [];
    if (mode === 'kanban') renderKanban();
    return;
  }
  try {
    const [res, archivedRes] = await Promise.all([
      window.kanban.list(activeBoardId),
      window.kanban.listArchived(activeBoardId),
    ]);
    if (res.ok) {
      kanbanColumns = res.columns;
    } else {
      setMessage(res.error || 'Failed to load the board.', 'error');
    }
    if (archivedRes.ok) {
      archivedColumns = archivedRes.columns;
    }
    if (mode === 'kanban') renderKanban();
  } catch (err) {
    console.error('Failed to load kanban columns:', err);
  }
}

function renderKanban(): void {
  renderBoardBar();
  renderKanbanSidebar();
  renderKanbanBoard();
}

function renderKanbanSidebar(): void {
  sidebarList.innerHTML = '';
  const backlog = backlogNotes();
  itemCount.textContent = String(backlog.length);

  if (backlog.length === 0) {
    sidebarEmpty.textContent = kanbanSearch.trim() ? 'No matches.' : 'Backlog is empty.';
    sidebarEmpty.classList.remove('hidden');
    sidebarNoMatch.classList.add('hidden');
    return;
  }
  sidebarEmpty.classList.add('hidden');
  sidebarNoMatch.classList.add('hidden');

  for (const note of backlog) sidebarList.appendChild(makeBacklogCard(note));
}

function renderKanbanBoard(): void {
  kanbanBoard.innerHTML = '';

  if (activeBoardId === null) {
    const empty = document.createElement('div');
    empty.className = 'flex w-full items-center justify-center py-16 text-sm text-slate-500';
    empty.textContent = 'No boards yet — create one to get started.';
    kanbanBoard.appendChild(empty);
    return;
  }

  for (const column of kanbanColumns) {
    kanbanBoard.appendChild(makeKanbanColumn(column));
  }
  kanbanBoard.appendChild(makeAddColumnButton());
}

/** A card in the Backlog sidebar; draggable onto a column. */
function makeBacklogCard(note: Note): HTMLLIElement {
  const item = document.createElement('li');
  item.dataset.id = String(note.id);
  item.className =
    'mb-1 flex cursor-pointer select-none items-center gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-base-700';

  const icon = document.createElement('span');
  icon.className = 'pointer-events-none flex h-6 w-6 shrink-0 items-center justify-center text-slate-500';
  icon.innerHTML = NOTE_ICON_SVG;

  const textWrap = document.createElement('div');
  textWrap.className = 'pointer-events-none min-w-0 flex-1';
  const title = document.createElement('div');
  title.className = 'flex min-w-0 items-center gap-1.5 text-sm font-semibold text-slate-200';
  title.appendChild(noteStatusDot(note.status));
  const titleText = document.createElement('span');
  titleText.className = 'truncate';
  titleText.textContent = note.name || 'Untitled';
  title.appendChild(titleText);
  const sub = document.createElement('div');
  sub.className = 'truncate text-xs text-slate-500';
  sub.textContent = notePreview(note.content);
  textWrap.append(title, sub);

  item.append(icon, textWrap);
  item.addEventListener('click', () => openNoteModal(note));
  item.draggable = true;
  item.addEventListener('dragstart', (e) => {
    draggingCardId = note.id;
    item.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', note.id);
    }
  });
  item.addEventListener('dragend', () => {
    item.classList.remove('dragging');
    draggingCardId = null;
    clearKanbanDropTargets();
  });
  return item;
}

/** A note card inside a column; draggable between columns or back to the Backlog. */
function makeKanbanCard(note: Note): HTMLElement {
  const card = document.createElement('div');
  card.dataset.id = String(note.id);
  card.className =
    'group mb-2 cursor-grab rounded-lg border border-base-600 bg-base-700 p-3 transition hover:border-brand';

  const top = document.createElement('div');
  top.className = 'flex items-center gap-1.5';
  top.appendChild(noteStatusDot(note.status));
  const name = document.createElement('span');
  name.className = 'min-w-0 flex-1 truncate text-sm font-semibold text-slate-100';
  name.textContent = note.name || 'Untitled';
  top.appendChild(name);
  card.appendChild(top);

  if (note.content.trim() !== '') {
    const body = document.createElement('p');
    body.className = 'mt-1 line-clamp-3 whitespace-pre-wrap break-words text-xs text-slate-400';
    body.textContent = notePreview(note.content);
    card.appendChild(body);
  }

  const footer = document.createElement('div');
  footer.className = 'mt-2 flex items-center justify-between gap-2';
  const time = document.createElement('span');
  time.className = 'text-[10px] text-slate-500';
  time.textContent = shortTimestamp(note.updated_at);
  footer.appendChild(time);
  footer.appendChild(noteStatusBadge(note.status));
  card.appendChild(footer);

  card.addEventListener('click', () => openNoteModal(note));
  card.draggable = true;
  card.addEventListener('dragstart', (e) => {
    draggingCardId = note.id;
    card.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', note.id);
    }
  });
  card.addEventListener('dragend', () => {
    card.classList.remove('dragging');
    draggingCardId = null;
    clearKanbanDropTargets();
  });
  return card;
}

/** A column: draggable header (reorder) + a drop-zone body of note cards. */
function makeKanbanColumn(column: KanbanColumn): HTMLElement {
  const columnEl = document.createElement('div');
  columnEl.className =
    'flex max-h-full w-72 shrink-0 flex-col rounded-xl border border-base-600 bg-base-800';
  columnEl.dataset.columnId = column.id;

  const header = document.createElement('div');
  header.className =
    'flex items-center gap-1.5 rounded-t-xl border-b border-base-600 bg-base-800 px-3 py-2.5';

  const grip = document.createElement('span');
  grip.className = 'cursor-grab text-slate-500';
  grip.title = 'Drag to reorder';
  grip.innerHTML = GRIP_SVG;

  const title = document.createElement('span');
  title.className = 'min-w-0 flex-1 truncate text-sm font-bold text-slate-100';
  title.textContent = column.name;

  const columnNotes = notes.filter((n) => n.kanban_column_id === column.id);
  const count = document.createElement('span');
  count.className = 'rounded bg-base-700 px-1.5 py-0.5 text-[10px] text-slate-400';
  count.textContent = String(columnNotes.length);

  const addBtn = makeColumnActionButton('+', 'Add note', () => openNoteModal(null, column.id));
  const renameBtn = makeColumnActionButton('✎', 'Rename column', () =>
    openKanbanColumnModal('rename', column.id)
  );
  const archiveBtn = makeColumnActionButton('🗄', 'Archive column', () =>
    void archiveKanbanColumnById(column.id)
  );
  const deleteBtn = makeColumnActionButton('✕', 'Delete column', () =>
    void deleteKanbanColumnById(column.id)
  );

  header.append(grip, title, count, addBtn, renameBtn, archiveBtn, deleteBtn);
  columnEl.appendChild(header);

  // Dragging the header reorders the column.
  header.draggable = true;
  header.addEventListener('dragstart', (e) => {
    draggingColumnId = column.id;
    header.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', column.id);
    }
  });
  header.addEventListener('dragend', () => {
    header.classList.remove('dragging');
    draggingColumnId = null;
    clearKanbanDropTargets();
  });

  const body = document.createElement('div');
  body.className =
    'kanban-column-body min-h-[60px] flex-1 overflow-y-auto p-2 transition';
  body.dataset.columnId = column.id;
  if (columnNotes.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'px-2 py-4 text-center text-xs text-slate-600';
    empty.textContent = 'Drop notes here';
    body.appendChild(empty);
  } else {
    for (const note of columnNotes) body.appendChild(makeKanbanCard(note));
  }
  columnEl.appendChild(body);

  attachKanbanDropTargets(columnEl, body, column.id);
  return columnEl;
}

function makeColumnActionButton(
  label: string,
  title: string,
  onClick: () => void
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.title = title;
  btn.setAttribute('aria-label', title);
  btn.textContent = label;
  btn.className =
    'rounded p-0.5 text-xs leading-none text-slate-500 transition hover:bg-base-600 hover:text-slate-100';
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return btn;
}

function makeAddColumnButton(): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className =
    'flex h-24 w-60 shrink-0 items-center justify-center gap-2 rounded-xl border border-dashed border-base-600 text-sm font-semibold text-slate-500 transition hover:border-brand hover:text-brand-light';
  btn.textContent = '+ Add column';
  btn.addEventListener('click', () => openKanbanColumnModal('create', null));
  return btn;
}

// ---- Kanban drag-and-drop ----

function clearKanbanDropTargets(): void {
  document
    .querySelectorAll('.drop-target, .drop-left, .drop-right')
    .forEach((el) => el.classList.remove('drop-target', 'drop-left', 'drop-right'));
}

/** Wires a column as a drop target for both note cards and column reorder. */
function attachKanbanDropTargets(
  columnEl: HTMLElement,
  body: HTMLElement,
  columnId: string
): void {
  // Dropping a note card into this column.
  body.addEventListener('dragover', (e) => {
    if (draggingCardId === null) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    body.classList.add('drop-target');
  });
  body.addEventListener('dragleave', (e) => {
    if (e.relatedTarget instanceof Node && body.contains(e.relatedTarget)) return;
    body.classList.remove('drop-target');
  });
  body.addEventListener('drop', (e) => {
    if (draggingCardId === null) return;
    e.preventDefault();
    body.classList.remove('drop-target');
    void moveCardToColumn(draggingCardId, columnId);
  });

  // Dropping a column here reorders it (before/after based on the pointer).
  columnEl.addEventListener('dragover', (e) => {
    if (draggingColumnId === null || draggingColumnId === columnId) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const rect = columnEl.getBoundingClientRect();
    const before = e.clientX < rect.left + rect.width / 2;
    columnEl.classList.remove('drop-left', 'drop-right');
    columnEl.classList.add(before ? 'drop-left' : 'drop-right');
  });
  columnEl.addEventListener('dragleave', (e) => {
    if (e.relatedTarget instanceof Node && columnEl.contains(e.relatedTarget)) return;
    columnEl.classList.remove('drop-left', 'drop-right');
  });
  columnEl.addEventListener('drop', (e) => {
    if (draggingColumnId === null || draggingColumnId === columnId) return;
    e.preventDefault();
    const rect = columnEl.getBoundingClientRect();
    const before = e.clientX < rect.left + rect.width / 2;
    columnEl.classList.remove('drop-left', 'drop-right');
    void reorderColumnDrop(columnId, before);
  });
}

/** The sidebar Backlog is a drop target that un-assigns a note from its column. */
function attachBacklogDropTarget(): void {
  sidebarList.addEventListener('dragover', (e) => {
    if (draggingCardId === null) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    sidebarList.classList.add('drop-target');
  });
  sidebarList.addEventListener('dragleave', (e) => {
    if (e.relatedTarget instanceof Node && sidebarList.contains(e.relatedTarget)) return;
    sidebarList.classList.remove('drop-target');
  });
  sidebarList.addEventListener('drop', (e) => {
    if (draggingCardId === null) return;
    e.preventDefault();
    sidebarList.classList.remove('drop-target');
    void moveCardToColumn(draggingCardId, null);
  });
}

async function moveCardToColumn(noteId: string, columnId: string | null): Promise<void> {
  const note = notes.find((n) => n.id === noteId);
  draggingCardId = null;
  clearKanbanDropTargets();
  if (!note) return;
  if (columnId === (note.kanban_column_id ?? null)) return;

  try {
    const res = await window.notes.update(note.id, {
      name: note.name,
      content: note.content,
      board_id: activeBoardId,
      kanban_column_id: columnId,
    });
    if (res.ok) {
      setMessage(columnId ? 'Note moved to column.' : 'Note moved to Backlog.', 'success');
      await loadNotes();
      if (mode === 'kanban') renderKanban();
    } else {
      setMessage(res.error || 'Could not move the note.', 'error');
    }
  } catch (err) {
    setMessage('Could not move the note.', 'error');
    console.error(err);
  }
}

async function reorderColumnDrop(targetId: string, before: boolean): Promise<void> {
  const draggedId = draggingColumnId;
  draggingColumnId = null;
  clearKanbanDropTargets();
  if (draggedId === null || draggedId === targetId) return;

  const without = kanbanColumns.filter((c) => c.id !== draggedId).map((c) => c.id);
  const targetIndex = without.indexOf(targetId);
  if (targetIndex === -1) return;
  without.splice(before ? targetIndex : targetIndex + 1, 0, draggedId);

  if (activeBoardId === null) return;
  try {
    const res = await window.kanban.reorder(activeBoardId, without);
    if (res.ok) {
      kanbanColumns = res.columns;
      setMessage('Column order saved.', 'success');
      if (mode === 'kanban') renderKanbanBoard();
    } else {
      setMessage(res.error || 'Could not reorder columns.', 'error');
    }
  } catch (err) {
    setMessage('Could not reorder columns.', 'error');
    console.error(err);
  }
}

// ---- Board CRUD ----

type BoardModalAction = 'create' | 'rename';

function renderBoardBar(): void {
  kanbanBoardBar.innerHTML = '';

  for (const board of boards) {
    kanbanBoardBar.appendChild(makeBoardChip(board));
  }

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className =
    'flex h-8 shrink-0 items-center gap-1 rounded-lg border border-dashed border-base-600 px-3 text-sm font-semibold text-slate-500 transition hover:border-brand hover:text-brand-light';
  addBtn.textContent = '+ Board';
  addBtn.addEventListener('click', () => openBoardModal('create', null));
  kanbanBoardBar.appendChild(addBtn);

  if (archivedColumns.length > 0) {
    const archivedBtn = document.createElement('button');
    archivedBtn.type = 'button';
    archivedBtn.className =
      'flex h-8 shrink-0 items-center gap-1 rounded-lg bg-base-700 px-3 text-sm font-semibold text-slate-300 transition hover:bg-base-600';
    archivedBtn.textContent = `🗄 Archived (${archivedColumns.length})`;
    archivedBtn.title = 'View archived columns';
    archivedBtn.addEventListener('click', () => openArchivedColumnsModal());
    kanbanBoardBar.appendChild(archivedBtn);
  }

  syncBoardScrollbar();
}

/** Keeps the boards bar's top scrollbar in sync with its scroll position. */
function syncBoardScrollbar(): void {
  const { scrollWidth, clientWidth } = kanbanBoardBar;
  const overflow = scrollWidth - clientWidth;
  if (overflow <= 0) {
    kanbanBoardScrollbar.classList.add('hidden');
    return;
  }
  kanbanBoardScrollbar.classList.remove('hidden');

  const trackWidth = kanbanBoardScrollbar.clientWidth;
  const thumbWidth = Math.max(24, (clientWidth / scrollWidth) * trackWidth);
  const maxThumbX = trackWidth - thumbWidth;
  const thumbX = (kanbanBoardBar.scrollLeft / overflow) * maxThumbX;

  kanbanBoardScrollbarThumb.style.width = `${thumbWidth}px`;
  kanbanBoardScrollbarThumb.style.transform = `translateX(${thumbX}px)`;
}

/** Scrolls the boards bar so the thumb centres under a pointer X position. */
function scrollBoardBarToClientX(clientX: number): void {
  const track = kanbanBoardScrollbar.getBoundingClientRect();
  const thumbWidth = kanbanBoardScrollbarThumb.getBoundingClientRect().width;
  const maxThumbX = track.width - thumbWidth;
  if (maxThumbX <= 0) return;
  const ratio = Math.min(1, Math.max(0, (clientX - track.left - thumbWidth / 2) / maxThumbX));
  kanbanBoardBar.scrollLeft = ratio * (kanbanBoardBar.scrollWidth - kanbanBoardBar.clientWidth);
}

function makeBoardChip(board: Board): HTMLElement {
  const chip = document.createElement('div');
  chip.dataset.boardId = board.id;
  const active = board.id === activeBoardId;
  chip.className =
    'group flex shrink-0 cursor-pointer select-none items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-semibold transition ' +
    (active ? 'bg-brand text-black' : 'bg-base-700 text-slate-300 hover:bg-base-600');

  const name = document.createElement('span');
  name.className = 'max-w-[180px] truncate';
  name.textContent = board.name;
  name.title = board.name;

  const renameBtn = makeColumnActionButton('✎', 'Rename board', () =>
    openBoardModal('rename', board.id)
  );
  const deleteBtn = makeColumnActionButton('✕', 'Delete board', () =>
    void deleteBoardById(board.id)
  );

  chip.append(name, renameBtn, deleteBtn);
  chip.addEventListener('click', () => selectBoard(board.id));

  // Drag to reorder boards.
  chip.draggable = true;
  chip.addEventListener('dragstart', (e) => {
    draggingBoardId = board.id;
    chip.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', board.id);
    }
  });
  chip.addEventListener('dragend', () => {
    chip.classList.remove('dragging');
    draggingBoardId = null;
    clearBoardDropTargets();
  });
  chip.addEventListener('dragover', (e) => {
    if (draggingBoardId === null || draggingBoardId === board.id) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const rect = chip.getBoundingClientRect();
    const before = e.clientX < rect.left + rect.width / 2;
    clearBoardDropTargets();
    chip.classList.add(before ? 'drop-left' : 'drop-right');
  });
  chip.addEventListener('dragleave', () => {
    chip.classList.remove('drop-left', 'drop-right');
  });
  chip.addEventListener('drop', (e) => {
    e.preventDefault();
    const rect = chip.getBoundingClientRect();
    const before = e.clientX < rect.left + rect.width / 2;
    chip.classList.remove('drop-left', 'drop-right');
    void reorderBoardDrop(board.id, before);
  });

  return chip;
}

function clearBoardDropTargets(): void {
  kanbanBoardBar
    .querySelectorAll('.drop-left, .drop-right')
    .forEach((el) => el.classList.remove('drop-left', 'drop-right'));
}

async function reorderBoardDrop(targetId: string, before: boolean): Promise<void> {
  const draggedId = draggingBoardId;
  draggingBoardId = null;
  clearBoardDropTargets();
  if (draggedId === null || draggedId === targetId) return;

  const without = boards.filter((b) => b.id !== draggedId).map((b) => b.id);
  const targetIndex = without.indexOf(targetId);
  if (targetIndex === -1) return;
  without.splice(before ? targetIndex : targetIndex + 1, 0, draggedId);

  try {
    const res = await window.boards.reorder(without);
    if (res.ok) {
      boards = res.boards;
      if (mode === 'kanban') renderBoardBar();
    } else {
      setMessage(res.error || 'Could not reorder boards.', 'error');
    }
  } catch (err) {
    setMessage('Could not reorder boards.', 'error');
    console.error(err);
  }
}

function selectBoard(id: string): void {
  if (id === activeBoardId) return;
  activeBoardId = id;
  archivedColumns = [];
  renderBoardBar();
  // Reload the boards list (picks up new/renamed/deleted boards) and then
  // refresh this board's columns and cards from the database.
  void loadBoards();
}

function openBoardModal(action: BoardModalAction, boardId: string | null): void {
  boardIdInput.value = boardId ?? '';
  boardActionInput.value = action;
  setFormError(boardFormError, '');
  boardNameInput.value = '';
  boardModalTitle.textContent = action === 'create' ? 'New Board' : 'Rename Board';
  if (action === 'rename' && boardId) {
    const board = boards.find((b) => b.id === boardId);
    boardNameInput.value = board ? board.name : '';
  }
  boardModal.classList.remove('hidden');
  boardModal.classList.add('flex');
  boardNameInput.focus();
}

function closeBoardModal(): void {
  boardModal.classList.add('hidden');
  boardModal.classList.remove('flex');
}

async function handleBoardSubmit(e: Event): Promise<void> {
  e.preventDefault();
  setFormError(boardFormError, '');
  const action = boardActionInput.value as BoardModalAction;
  const id = boardIdInput.value;
  const name = boardNameInput.value.trim();

  if (!name) {
    setFormError(boardFormError, 'Board name is required.');
    return;
  }

  boardSaveBtn.disabled = true;
  try {
    let res;
    if (action === 'rename') {
      const input: BoardUpdateInput = { name };
      res = await window.boards.rename(id, input);
    } else {
      const input: BoardCreateInput = { name };
      res = await window.boards.create(input);
    }

    if (res.ok) {
      closeBoardModal();
      setMessage(action === 'create' ? 'Board created.' : 'Board renamed.', 'success');
      if (action === 'create') activeBoardId = res.board.id;
      await loadBoards();
    } else {
      setFormError(boardFormError, res.error || 'Something went wrong.');
    }
  } catch (err) {
    setFormError(boardFormError, 'Something went wrong.');
    console.error(err);
  } finally {
    boardSaveBtn.disabled = false;
  }
}

async function deleteBoardById(id: string): Promise<void> {
  const board = boards.find((b) => b.id === id);
  if (!board) return;
  if (
    !(await showConfirm({
      message: `Delete board "${board.name}"? Its columns are removed and its notes are detached (not deleted).`,
      danger: true,
    }))
  ) {
    return;
  }

  try {
    const res = await window.boards.remove(id);
    if (res.ok) {
      if (activeBoardId === id) activeBoardId = null;
      setMessage('Board deleted.', 'success');
      await loadBoards();
      await loadNotes();
    } else {
      setMessage(res.error || 'Could not delete the board.', 'error');
    }
  } catch (err) {
    setMessage('Could not delete the board.', 'error');
    console.error(err);
  }
}

// ---- Kanban column CRUD ----

type KanbanColumnModalAction = 'create' | 'rename';

function openKanbanColumnModal(
  action: KanbanColumnModalAction,
  columnId: string | null
): void {
  kanbanColumnIdInput.value = columnId ?? '';
  kanbanColumnActionInput.value = action;
  setFormError(kanbanColumnFormError, '');
  kanbanColumnNameInput.value = '';
  kanbanColumnModalTitle.textContent = action === 'create' ? 'New Column' : 'Rename Column';
  if (action === 'rename' && columnId) {
    const column = kanbanColumns.find((c) => c.id === columnId);
    kanbanColumnNameInput.value = column ? column.name : '';
  }
  kanbanColumnModal.classList.remove('hidden');
  kanbanColumnModal.classList.add('flex');
  kanbanColumnNameInput.focus();
}

function closeKanbanColumnModal(): void {
  kanbanColumnModal.classList.add('hidden');
  kanbanColumnModal.classList.remove('flex');
}

async function handleKanbanColumnSubmit(e: Event): Promise<void> {
  e.preventDefault();
  setFormError(kanbanColumnFormError, '');
  const action = kanbanColumnActionInput.value as KanbanColumnModalAction;
  const id = kanbanColumnIdInput.value;
  const name = kanbanColumnNameInput.value.trim();

  if (!name) {
    setFormError(kanbanColumnFormError, 'Column name is required.');
    return;
  }

  if (action === 'create' && activeBoardId === null) {
    setFormError(kanbanColumnFormError, 'Create a board first.');
    return;
  }

  kanbanColumnSaveBtn.disabled = true;
  try {
    let res;
    if (action === 'rename') {
      const input: KanbanColumnUpdateInput = { name };
      res = await window.kanban.rename(id, input);
    } else {
      const input: KanbanColumnCreateInput = { board_id: activeBoardId!, name };
      res = await window.kanban.create(input);
    }

    if (res.ok) {
      closeKanbanColumnModal();
      setMessage(action === 'create' ? 'Column created.' : 'Column renamed.', 'success');
      await loadKanbanColumns();
    } else {
      setFormError(kanbanColumnFormError, res.error || 'Something went wrong.');
    }
  } catch (err) {
    setFormError(kanbanColumnFormError, 'Something went wrong.');
    console.error(err);
  } finally {
    kanbanColumnSaveBtn.disabled = false;
  }
}

async function deleteKanbanColumnById(id: string): Promise<void> {
  const column = kanbanColumns.find((c) => c.id === id);
  if (!column) return;
  if (
    !(await showConfirm({
      message: `Delete column "${column.name}"? Its notes move back to the Backlog (not deleted).`,
      danger: true,
    }))
  ) {
    return;
  }

  try {
    const res = await window.kanban.remove(id);
    if (res.ok) {
      setMessage('Column deleted.', 'success');
      await Promise.all([loadKanbanColumns(), loadNotes()]);
    } else {
      setMessage(res.error || 'Could not delete the column.', 'error');
    }
  } catch (err) {
    setMessage('Could not delete the column.', 'error');
    console.error(err);
  }
}

// ---- Kanban column archiving ----

async function archiveKanbanColumnById(id: string): Promise<void> {
  const column = kanbanColumns.find((c) => c.id === id);
  if (!column) return;
  const noteCount = notes.filter((n) => n.kanban_column_id === id).length;
  if (
    !(await showConfirm({
      message: `Archive column "${column.name}"${
        noteCount > 0 ? ` with ${noteCount} note${noteCount === 1 ? '' : 's'}` : ''
      }?\n\nThe column and its notes stay in the database but are hidden from the board.`,
    }))
  ) {
    return;
  }

  try {
    const res = await window.kanban.archive(id);
    if (res.ok) {
      setMessage('Column archived.', 'success');
      await loadKanbanColumns();
    } else {
      setMessage(res.error || 'Could not archive the column.', 'error');
    }
  } catch (err) {
    setMessage('Could not archive the column.', 'error');
    console.error(err);
  }
}

async function unarchiveKanbanColumnById(id: string): Promise<void> {
  const column = archivedColumns.find((c) => c.id === id);
  if (!column) return;

  try {
    const res = await window.kanban.unarchive(id);
    if (res.ok) {
      setMessage(`Column "${column.name}" restored.`, 'success');
      await loadKanbanColumns();
      renderArchivedColumnsModal();
    } else {
      setMessage(res.error || 'Could not restore the column.', 'error');
    }
  } catch (err) {
    setMessage('Could not restore the column.', 'error');
    console.error(err);
  }
}

async function deleteArchivedColumnById(id: string): Promise<void> {
  const column = archivedColumns.find((c) => c.id === id);
  if (!column) return;
  if (
    !(await showConfirm({
      message: `Delete archived column "${column.name}"? Its notes move back to the Backlog (not deleted).`,
      danger: true,
    }))
  ) {
    return;
  }

  try {
    const res = await window.kanban.remove(id);
    if (res.ok) {
      setMessage('Archived column deleted.', 'success');
      await Promise.all([loadKanbanColumns(), loadNotes()]);
      renderArchivedColumnsModal();
    } else {
      setMessage(res.error || 'Could not delete the column.', 'error');
    }
  } catch (err) {
    setMessage('Could not delete the column.', 'error');
    console.error(err);
  }
}

function renderArchivedColumnsModal(): void {
  kanbanArchivedList.innerHTML = '';

  if (archivedColumns.length === 0) {
    kanbanArchivedEmpty.classList.remove('hidden');
    return;
  }
  kanbanArchivedEmpty.classList.add('hidden');

  for (const column of archivedColumns) {
    const row = document.createElement('div');
    row.className =
      'flex items-center gap-2 rounded-lg border border-base-600 bg-base-700 px-3 py-2';

    const name = document.createElement('span');
    name.className = 'min-w-0 flex-1 truncate text-sm font-semibold text-slate-200';
    name.textContent = column.name;
    name.title = column.name;

    const noteCount = notes.filter((n) => n.kanban_column_id === column.id).length;
    const count = document.createElement('span');
    count.className = 'rounded bg-base-800 px-1.5 py-0.5 text-[10px] text-slate-400';
    count.textContent = `${noteCount} note${noteCount === 1 ? '' : 's'}`;

    const restoreBtn = makeColumnActionButton('↩', 'Restore column', () =>
      void unarchiveKanbanColumnById(column.id)
    );
    const deleteBtn = makeColumnActionButton('✕', 'Delete column', () =>
      void deleteArchivedColumnById(column.id)
    );

    row.append(name, count, restoreBtn, deleteBtn);
    kanbanArchivedList.appendChild(row);
  }
}

function openArchivedColumnsModal(): void {
  renderArchivedColumnsModal();
  showDialog(kanbanArchivedModal);
}

function closeArchivedColumnsModal(): void {
  hideDialog(kanbanArchivedModal);
}

async function exportSqlBackup(): Promise<void> {
  try {
    const result = await window.settings.exportSql();
    if (result.ok) {
      setMessage('Database exported successfully.', 'success');
    } else if ('error' in result) {
      setMessage(result.error, 'error');
    }
  } catch (err) {
    console.error('Failed to export the database backup:', err);
    setMessage('Could not export the database backup.', 'error');
  }
}

async function importSqlBackup(): Promise<void> {
  const confirmed = await showConfirm({
    message: 'Importing a SQL backup replaces all current accounts, links, and notes. Continue?',
    danger: true,
  });
  if (!confirmed) return;

  try {
    const result = await window.settings.importSql();
    if (!result.ok) {
      if ('error' in result) setMessage(result.error, 'error');
      return;
    }
    if (result.requiresLogin) {
      window.location.href = 'index.html';
      return;
    }

    await Promise.all([loadLinks(), loadNotes()]);
    render();
    setMessage('Database imported successfully.', 'success');
  } catch (err) {
    console.error('Failed to import the database backup:', err);
    setMessage('Could not import the database backup.', 'error');
  }
}

// ---------------------------------------------------------------------------
// AI: chat workspace
// ---------------------------------------------------------------------------

/** Hard cap on any single attachment (text file or photo): 10 MiB. */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const SPARKLE_SVG =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">' +
  '<path d="M12 2l2.4 6.3L21 9.4l-5.4 4.2 1.8 7L12 16.7l-5.4 3.9 1.8-7L3 9.4l6.6-1.1z"></path></svg>';

const FILE_SVG =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" ' +
  'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>' +
  '<path d="M14 2v6h6"></path></svg>';

const TRASH_SVG =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" ' +
  'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M3 6h18"></path>' +
  '<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path>' +
  '<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';

// ---- Attachments (text files inlined into the message) ----

function aiCombine(text: string, attachments: Array<{ name: string; content: string }>): string {
  if (attachments.length === 0) return text;
  let out = '';
  for (const a of attachments) {
    const name = a.name.replace(/\n/g, ' ');
    out += `[Attached file: ${name}]\n`;
    out += a.content.replace(/\n+$/, '') + '\n';
    out += `[End of attached file: ${name}]\n\n`;
  }
  return out + text;
}

function aiParse(content: string): { names: string[]; text: string } {
  const names: string[] = [];
  const text: string[] = [];
  const lines = content.split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('[Attached file: ') && line.endsWith(']')) {
      const name = line.slice('[Attached file: '.length, -1);
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        if (lines[j].startsWith('[End of attached file: ')) {
          closed = true;
          j += 1;
          break;
        }
        j += 1;
      }
      if (closed) {
        names.push(name);
        i = j;
        continue;
      }
    }
    text.push(line);
    i += 1;
  }
  return { names, text: text.join('\n').trim() };
}

// ---- Data loading ----

async function ensureAiLoaded(): Promise<void> {
  if (aiLoaded) return;
  aiLoaded = true;
  await Promise.all([loadAiSettings(), loadConversations()]);
}

async function loadAiSettings(): Promise<void> {
  try {
    aiSettings = await window.ai.getSettings();
    renderAiSettings();
  } catch (err) {
    console.error('Failed to load AI settings:', err);
  }
}

async function loadConversations(): Promise<void> {
  try {
    const res = await window.ai.listConversations();
    if (!res.ok) {
      showAiError(res.error);
      return;
    }
    conversations = res.conversations;
    if (
      activeConversationId &&
      !conversations.some((c) => c.id === activeConversationId)
    ) {
      activeConversationId = null;
      aiMessages = [];
    }
    if (mode === 'ai') renderAi();
  } catch (err) {
    console.error('Failed to load conversations:', err);
  }
}

// ---- Settings view rendering ----

function renderAiSettings(): void {
  aiApiKeyInput.value = aiSettings.apiKey;
  aiSaveKeyBtn.disabled = aiSettings.apiKey.trim() === '';
  for (const chip of aiModelChips) {
    const active = chip.dataset.model === aiSettings.model;
    chip.className =
      'ai-model-chip rounded-lg px-3 py-1.5 text-sm font-semibold transition ' +
      (active ? 'bg-brand text-black' : 'text-slate-400 hover:text-slate-200');
  }
  aiReadonly.checked = aiSettings.readOnly;
  aiTemperature.value = String(aiSettings.temperature);
  aiTemperatureValue.textContent = aiSettings.temperature.toFixed(1);
}

// ---- MCP servers (settings view) ----

async function loadMcpServers(): Promise<void> {
  try {
    const res = await window.mcp.listServers();
    if (res.ok) {
      mcpServers = res.servers;
      renderMcpServers();
    }
  } catch (err) {
    console.error('Failed to load MCP servers:', err);
  }
}

function renderMcpServers(): void {
  mcpServerList.innerHTML = '';
  if (mcpServers.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'text-sm text-slate-500';
    empty.textContent = 'No MCP servers configured yet.';
    mcpServerList.appendChild(empty);
    return;
  }
  for (const server of mcpServers) {
    mcpServerList.appendChild(makeMcpServerItem(server));
  }
}

function mcpRowButton(label: string, title: string): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.title = title;
  btn.textContent = label;
  btn.className =
    'shrink-0 rounded-md bg-base-600 px-2 py-1 text-xs font-semibold text-slate-200 transition hover:bg-base-500';
  return btn;
}

function makeMcpServerItem(server: McpServerConfig): HTMLDivElement {
  const row = document.createElement('div');
  row.className =
    'flex items-center gap-2 rounded-lg border border-base-600 bg-base-700/50 px-3 py-2';

  const info = document.createElement('div');
  info.className = 'min-w-0 flex-1';
  const name = document.createElement('div');
  name.className = 'truncate text-sm font-semibold text-slate-200';
  name.textContent = server.name;
  const meta = document.createElement('div');
  meta.className = 'truncate text-xs text-slate-500';
  meta.textContent = `${server.transport} · ${server.enabled ? 'enabled' : 'disabled'} · ${server.readOnly ? 'read-only' : 'writable'}`;
  info.append(name, meta);

  const toggle = mcpRowButton(server.enabled ? 'Disable' : 'Enable', server.enabled ? 'Disable server' : 'Enable server');
  toggle.addEventListener('click', () => void setMcpEnabled(server, !server.enabled));

  const test = mcpRowButton('Test', 'Test connection');
  test.addEventListener('click', () => void testMcpServer(server));

  const edit = mcpRowButton('Edit', 'Edit server');
  edit.addEventListener('click', () => loadMcpServerIntoForm(server));

  const del = mcpRowButton('Delete', 'Delete server');
  del.className += ' hover:text-red-400';
  del.addEventListener('click', () => void deleteMcpServer(server.id));

  row.append(info, toggle, test, edit, del);
  return row;
}

async function setMcpEnabled(server: McpServerConfig, enabled: boolean): Promise<void> {
  const res = await window.mcp.saveServer({ ...server, enabled });
  if (res.ok) {
    await loadMcpServers();
  } else {
    setMcpFormError(res.error);
  }
}

function quoteArg(arg: string): string {
  return /[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
}

function parseArgsLine(line: string): string[] {
  const args: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    args.push(match[1] ?? match[2] ?? match[3]);
  }
  return args;
}

function parseHeaders(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (name !== '' && value !== '') headers[name] = value;
  }
  return headers;
}

function mcpFormToServer(): McpServerConfig {
  const transport = mcpTransport.value === 'http' ? 'http' : 'stdio';
  return {
    id: editingMcpServerId ?? '',
    name: mcpNameInput.value.trim(),
    transport,
    command: transport === 'stdio' ? mcpCommandInput.value.trim() : undefined,
    args: transport === 'stdio' ? parseArgsLine(mcpArgsInput.value) : undefined,
    url: transport === 'http' ? mcpUrlInput.value.trim() : undefined,
    headers: transport === 'http' ? parseHeaders(mcpHeadersInput.value) : undefined,
    readOnly: mcpReadonly.checked,
    enabled: true,
  };
}

function loadMcpServerIntoForm(server: McpServerConfig): void {
  editingMcpServerId = server.id;
  mcpNameInput.value = server.name;
  mcpTransport.value = server.transport;
  mcpCommandInput.value = server.command ?? '';
  mcpArgsInput.value = (server.args ?? []).map(quoteArg).join(' ');
  mcpUrlInput.value = server.url ?? '';
  mcpHeadersInput.value = Object.entries(server.headers ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
  mcpReadonly.checked = server.readOnly;
  mcpSaveBtn.textContent = 'Save server';
  syncMcpTransportFields();
  mcpNameInput.focus();
}

function clearMcpForm(): void {
  editingMcpServerId = null;
  mcpNameInput.value = '';
  mcpTransport.value = 'stdio';
  mcpCommandInput.value = '';
  mcpArgsInput.value = '';
  mcpUrlInput.value = '';
  mcpHeadersInput.value = '';
  mcpReadonly.checked = false;
  mcpFormError.textContent = '';
  mcpSaveBtn.textContent = 'Add server';
  syncMcpTransportFields();
}

function syncMcpTransportFields(): void {
  const isHttp = mcpTransport.value === 'http';
  mcpStdioFields.classList.toggle('hidden', isHttp);
  mcpHttpFields.classList.toggle('hidden', !isHttp);
}

function setMcpFormError(message: string): void {
  mcpFormError.textContent = message;
  mcpFormError.className = 'mt-2 min-h-[18px] text-sm text-red-400';
}

function setMcpFormInfo(message: string): void {
  mcpFormError.textContent = message;
  mcpFormError.className = 'mt-2 min-h-[18px] text-sm text-green-400';
}

async function saveMcpServer(): Promise<void> {
  const server = mcpFormToServer();
  if (server.name === '') {
    setMcpFormError('A server name is required.');
    return;
  }
  const res = await window.mcp.saveServer(server);
  if (!res.ok) {
    setMcpFormError(res.error);
    return;
  }
  const wasEditing = editingMcpServerId !== null;
  await loadMcpServers();
  if (wasEditing) clearMcpForm();
  setMcpFormInfo(`Saved "${res.server.name}".`);
}

async function testMcpServer(server: McpServerConfig): Promise<void> {
  setMcpFormInfo('Connecting…');
  const res = await window.mcp.testServer(server);
  if (res.ok) {
    const label = res.serverInfo?.name
      ? ` (${res.serverInfo.name}${res.serverInfo.version ? ` ${res.serverInfo.version}` : ''})`
      : '';
    setMcpFormInfo(`Connected${label}: ${res.tools.length} tool(s) available.`);
  } else {
    setMcpFormError(res.error);
  }
}

async function deleteMcpServer(id: string): Promise<void> {
  const res = await window.mcp.deleteServer(id);
  if (res.ok) {
    if (editingMcpServerId === id) clearMcpForm();
    await loadMcpServers();
  }
}

// ---- Chat rendering ----

function renderAi(): void {
  renderAiSidebar();
  renderAiChat();
}

function visibleConversations(): Conversation[] {
  const q = aiSearch.trim().toLowerCase();
  if (q === '') return conversations;
  return conversations.filter((c) => (c.title ?? '').toLowerCase().includes(q));
}

function renderAiSidebar(): void {
  sidebarList.innerHTML = '';
  itemCount.textContent = String(conversations.length);

  if (conversations.length === 0) {
    sidebarEmpty.textContent = 'No chats yet.';
    sidebarEmpty.classList.remove('hidden');
    sidebarNoMatch.classList.add('hidden');
    return;
  }
  sidebarEmpty.classList.add('hidden');

  const matches = visibleConversations();
  if (matches.length === 0) {
    sidebarNoMatch.textContent = 'No chats match your search.';
    sidebarNoMatch.classList.remove('hidden');
    return;
  }
  sidebarNoMatch.classList.add('hidden');

  for (const conversation of matches) {
    sidebarList.appendChild(makeConversationItem(conversation));
  }
}

function makeConversationItem(conversation: Conversation): HTMLLIElement {
  const item = document.createElement('li');
  item.dataset.id = String(conversation.id);
  item.className =
    'group mb-1 flex cursor-pointer select-none items-center gap-3 rounded-lg px-3 py-2 text-left transition ' +
    (conversation.id === activeConversationId
      ? 'bg-brand/20 ring-1 ring-brand'
      : 'hover:bg-base-700');

  const icon = document.createElement('span');
  icon.className =
    'pointer-events-none flex h-6 w-6 shrink-0 items-center justify-center text-brand-light';
  icon.innerHTML = SPARKLE_SVG;

  const textWrap = document.createElement('div');
  textWrap.className = 'pointer-events-none min-w-0 flex-1';

  const title = document.createElement('div');
  title.className =
    'truncate text-sm font-semibold ' +
    (conversation.id === activeConversationId ? 'text-white' : 'text-slate-200');
  title.textContent = conversation.title ?? 'New chat';

  const sub = document.createElement('div');
  sub.className = 'truncate text-xs text-slate-500';
  sub.textContent = shortTimestamp(conversation.updatedAt);

  textWrap.append(title, sub);

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.title = 'Delete chat';
  deleteBtn.setAttribute('aria-label', 'Delete chat');
  deleteBtn.className =
    'hidden shrink-0 rounded p-1 text-slate-500 transition hover:bg-base-600 hover:text-red-400 group-hover:block';
  deleteBtn.innerHTML = TRASH_SVG;
  deleteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    void deleteAiConversation(conversation.id);
  });

  item.append(icon, textWrap, deleteBtn);
  item.addEventListener('click', () => void selectConversation(conversation.id));
  return item;
}

function renderAiChat(): void {
  const active = conversations.find((c) => c.id === activeConversationId);
  aiConversationTitle.textContent = active?.title ?? 'DailyPlanner AI';
  aiConversationActions.classList.toggle('hidden', active === undefined);

  const hasKey = aiSettings.apiKey.trim() !== '';
  const showMessages = hasKey && (aiMessages.length > 0 || aiStreaming || aiStreamingText !== '');
  aiMessagesEl.classList.toggle('hidden', !showMessages);
  aiMissingKey.classList.toggle('hidden', hasKey);
  aiEmpty.classList.toggle('hidden', !hasKey || showMessages);

  renderAiError();
  renderAiMessages();
  renderAiComposer();
}

function renderAiError(): void {
  aiErrorEl.innerHTML = '';
  if (aiError) {
    const text = document.createElement('span');
    text.className = 'flex-1';
    text.textContent = aiError;

    const close = document.createElement('button');
    close.type = 'button';
    close.title = 'Dismiss';
    close.setAttribute('aria-label', 'Dismiss message');
    close.className =
      'shrink-0 text-base leading-none text-red-300 transition hover:text-white';
    close.textContent = '✕';
    close.addEventListener('click', clearAiError);

    aiErrorEl.append(text, close);
    aiErrorEl.classList.remove('hidden');
  } else {
    aiErrorEl.classList.add('hidden');
  }
}

function showAiError(message: string): void {
  aiError = message;
  if (mode === 'ai') renderAiError();
}

function clearAiError(): void {
  aiError = null;
  if (mode === 'ai') renderAiError();
}

function renderAiMessages(): void {
  aiMessagesEl.innerHTML = '';
  for (const message of aiMessages) {
    aiMessagesEl.appendChild(renderAiMessage(message));
  }
  if (aiStreaming || aiStreamingText !== '') {
    aiMessagesEl.appendChild(makeStreamingBubble());
  }
  aiMessagesEl.scrollTop = aiMessagesEl.scrollHeight;
}

function renderAiMessage(message: AiMessage): HTMLElement {
  if (message.role === 'user') return makeUserBubble(message);
  if (message.role === 'tool') return makeToolChip(message.toolName ?? 'tool', false);
  return makeAssistantBubble(message);
}

function makeUserBubble(message: AiMessage): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'flex flex-col items-end';

  for (const url of message.images) {
    const img = document.createElement('img');
    img.src = url;
    img.alt = 'Attached photo';
    img.title = 'Attached photo';
    img.className =
      'mb-1 max-w-[70%] max-h-64 rounded-xl border border-base-600 object-contain';
    wrap.appendChild(img);
  }

  const parsed = aiParse(message.content);

  for (const name of parsed.names) {
    const chip = document.createElement('div');
    chip.className = 'mb-1 flex items-center gap-2 rounded-lg bg-base-700 px-3 py-1.5';
    const icon = document.createElement('span');
    icon.className = 'text-brand-light';
    icon.innerHTML = FILE_SVG;
    const label = document.createElement('span');
    label.className = 'max-w-xs truncate text-xs text-slate-200';
    label.textContent = name;
    chip.append(icon, label);
    wrap.appendChild(chip);
  }

  if (parsed.text !== '') {
    const bubble = document.createElement('div');
    bubble.className =
      'max-w-[80%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-brand px-4 py-2 text-sm text-black';
    bubble.textContent = parsed.text;
    wrap.appendChild(bubble);
  }
  return wrap;
}

function makeAssistantBubble(message: AiMessage): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'flex flex-col items-start';

  const bubble = document.createElement('div');
  bubble.className =
    'w-full break-words rounded-2xl rounded-tl-sm bg-base-800 px-4 py-2 text-sm text-slate-200';
  if (message.content.trim() === '') {
    bubble.className += ' text-slate-500';
    bubble.textContent = '…';
  } else {
    renderAiMarkdown(bubble, message.content);
  }
  wrap.appendChild(bubble);

  for (const call of message.toolCalls) {
    wrap.appendChild(makeToolChip(call.name, false));
  }
  if (message.content.trim() !== '') {
    wrap.appendChild(makeAiMessageActions(message.content));
  }
  return wrap;
}

function makeStreamingBubble(): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'flex flex-col items-start';

  if (aiStreamingText !== '') {
    const bubble = document.createElement('div');
    bubble.className =
      'w-full break-words rounded-2xl rounded-tl-sm bg-base-800 px-4 py-2 text-sm text-slate-200';
    renderAiMarkdown(bubble, aiStreamingText);
    wrap.appendChild(bubble);
  }

  if (aiActiveToolCall) {
    wrap.appendChild(makeToolChip(aiActiveToolCall.name, true));
  } else if (aiStreamingText === '') {
    const row = document.createElement('div');
    row.className = 'flex items-center gap-2 text-sm text-slate-500';
    const spin = document.createElement('span');
    spin.className = 'h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand border-t-transparent';
    const label = document.createElement('span');
    label.textContent = 'Thinking…';
    row.append(spin, label);
    wrap.appendChild(row);
  }
  return wrap;
}

function makeToolChip(name: string, running: boolean): HTMLElement {
  const row = document.createElement('div');
  row.className = 'mt-1 flex items-center gap-1.5 text-xs text-slate-500';
  if (running) {
    const spin = document.createElement('span');
    spin.className = 'h-3 w-3 animate-spin rounded-full border-2 border-brand border-t-transparent';
    row.appendChild(spin);
  } else {
    const dot = document.createElement('span');
    dot.className = 'text-brand-light';
    dot.textContent = '✦';
    row.appendChild(dot);
  }
  const label = document.createElement('span');
  label.textContent = name;
  row.appendChild(label);
  return row;
}

function makeAiMessageActions(content: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'mt-1 flex gap-2';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className =
    'rounded-md px-2 py-0.5 text-xs text-slate-500 transition hover:bg-base-700 hover:text-slate-200';
  btn.textContent = 'Save to note';
  btn.addEventListener('click', () => void saveAiAsNote(content));
  row.appendChild(btn);
  return row;
}

function makeAttachmentChip(
  attachment: { name: string; content: string },
  index: number
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'flex items-center gap-2 rounded-lg bg-base-700 px-3 py-1.5';
  const icon = document.createElement('span');
  icon.className = 'text-brand-light';
  icon.innerHTML = FILE_SVG;
  const label = document.createElement('span');
  label.className = 'flex-1 truncate text-xs text-slate-200';
  label.textContent = attachment.name;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.title = 'Remove';
  remove.setAttribute('aria-label', 'Remove attachment');
  remove.className = 'text-slate-500 transition hover:text-slate-200';
  remove.textContent = '✕';
  remove.addEventListener('click', () => {
    aiAttachments.splice(index, 1);
    renderAiAttachments();
  });
  row.append(icon, label, remove);
  return row;
}

function makeImageAttachmentChip(
  attachment: { name: string; dataUrl: string },
  index: number
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'flex items-center gap-2 rounded-lg bg-base-700 px-3 py-1.5';

  const thumb = document.createElement('img');
  thumb.src = attachment.dataUrl;
  thumb.alt = '';
  thumb.className = 'h-8 w-8 shrink-0 rounded object-cover';

  const label = document.createElement('span');
  label.className = 'flex-1 truncate text-xs text-slate-200';
  label.textContent = attachment.name;

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.title = 'Remove photo';
  remove.setAttribute('aria-label', 'Remove photo');
  remove.className = 'text-slate-500 transition hover:text-slate-200';
  remove.textContent = '✕';
  remove.addEventListener('click', () => {
    aiImageAttachments.splice(index, 1);
    renderAiAttachments();
  });

  row.append(thumb, label, remove);
  return row;
}

function renderAiAttachments(): void {
  aiAttachmentsEl.innerHTML = '';
  aiAttachments.forEach((attachment, index) => {
    aiAttachmentsEl.appendChild(makeAttachmentChip(attachment, index));
  });
  aiImageAttachments.forEach((attachment, index) => {
    aiAttachmentsEl.appendChild(makeImageAttachmentChip(attachment, index));
  });
}

function renderAiComposer(): void {
  aiSendIcon.classList.toggle('hidden', aiStreaming);
  aiStopIcon.classList.toggle('hidden', !aiStreaming);
  aiSendBtn.title = aiStreaming ? 'Stop' : 'Send';
  aiSendBtn.setAttribute('aria-label', aiStreaming ? 'Stop' : 'Send');
  renderAiAttachments();
}

// ---- Minimal markdown for assistant bubbles ----

function renderAiMarkdown(parent: HTMLElement, text: string): void {
  const lines = text.split('\n');
  let inCode = false;
  let codeLang = '';
  const codeLines: string[] = [];

  const flushCode = () => {
    if (codeLines.length > 0) {
      const code = codeLines.join('\n');

      const wrapper = document.createElement('div');
      wrapper.className = 'my-1 overflow-hidden rounded-lg border border-base-600 bg-base-900';

      const header = document.createElement('div');
      header.className =
        'flex items-center justify-between border-b border-base-600 bg-base-800/60 px-3 py-1.5';
      const langEl = document.createElement('span');
      langEl.className = 'text-[11px] font-semibold uppercase tracking-wide text-slate-400';
      langEl.textContent = codeLang || 'code';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className =
        'rounded-md px-2 py-0.5 text-[11px] font-semibold text-slate-300 transition hover:bg-base-700 hover:text-slate-100';
      copyBtn.textContent = 'Copy';
      copyBtn.title = 'Copy code';
      copyBtn.setAttribute('aria-label', 'Copy code');
      copyBtn.addEventListener('click', () => void copyText(code, 'Code copied.'));
      header.append(langEl, copyBtn);

      const pre = document.createElement('pre');
      pre.className = 'overflow-x-auto p-3';
      const codeEl = document.createElement('code');
      codeEl.className = 'whitespace-pre-wrap font-mono text-xs text-slate-200';
      codeEl.textContent = code;
      pre.appendChild(codeEl);

      wrapper.append(header, pre);
      parent.appendChild(wrapper);
      codeLines.length = 0;
      codeLang = '';
    }
  };

  for (const line of lines) {
    if (line.trimStart().startsWith('```')) {
      if (inCode) {
        flushCode();
        inCode = false;
      } else {
        inCode = true;
        codeLang = line.trimStart().slice(3).trim();
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (trimmed === '') {
      const spacer = document.createElement('div');
      spacer.className = 'h-2';
      parent.appendChild(spacer);
    } else if (trimmed.startsWith('### ')) {
      const h = document.createElement('div');
      h.className = 'font-semibold text-slate-100';
      appendInlineMarkdown(h, trimmed.slice(4));
      parent.appendChild(h);
    } else if (trimmed.startsWith('## ')) {
      const h = document.createElement('div');
      h.className = 'font-bold text-slate-100';
      appendInlineMarkdown(h, trimmed.slice(3));
      parent.appendChild(h);
    } else if (trimmed.startsWith('# ')) {
      const h = document.createElement('div');
      h.className = 'text-base font-bold text-slate-100';
      appendInlineMarkdown(h, trimmed.slice(2));
      parent.appendChild(h);
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      const row = document.createElement('div');
      row.className = 'flex gap-2';
      const bullet = document.createElement('span');
      bullet.className = 'font-bold text-brand-light';
      bullet.textContent = '•';
      const body = document.createElement('span');
      appendInlineMarkdown(body, trimmed.slice(2));
      row.append(bullet, body);
      parent.appendChild(row);
    } else if (/^\d+\.\s/.test(trimmed)) {
      const dot = trimmed.indexOf('. ');
      const row = document.createElement('div');
      row.className = 'flex gap-2';
      const num = document.createElement('span');
      num.className = 'font-semibold text-brand-light';
      num.textContent = trimmed.slice(0, dot + 2);
      const body = document.createElement('span');
      appendInlineMarkdown(body, trimmed.slice(dot + 2));
      row.append(num, body);
      parent.appendChild(row);
    } else {
      const p = document.createElement('p');
      p.className = 'leading-relaxed';
      appendInlineMarkdown(p, line);
      parent.appendChild(p);
    }
  }
  if (inCode) flushCode();
}

// ---- AI actions ----

async function selectConversation(id: string): Promise<void> {
  if (id === activeConversationId) return;
  activeConversationId = id;
  aiMessages = [];
  aiStreaming = false;
  aiStreamingText = '';
  aiActiveToolCall = null;
  clearAiError();
  renderAi();

  try {
    const res = await window.ai.listMessages(id);
    if (res.ok) {
      if (activeConversationId === id) {
        aiMessages = res.messages;
        renderAi();
      }
    } else {
      showAiError(res.error || 'Failed to load messages.');
    }
  } catch (err) {
    showAiError('Failed to load messages.');
    console.error(err);
  }
}

async function newAiConversation(): Promise<void> {
  if (aiStreaming) await window.ai.stop();
  aiStreaming = false;
  aiStreamingText = '';
  aiActiveToolCall = null;
  activeConversationId = null;
  aiMessages = [];
  clearAiError();
  renderAi();

  try {
    const res = await window.ai.createConversation();
    if (res.ok) {
      await loadConversations();
      activeConversationId = res.conversation.id;
      aiMessages = [];
      renderAi();
    } else {
      showAiError(res.error || 'Could not create the conversation.');
    }
  } catch (err) {
    showAiError('Could not create the conversation.');
    console.error(err);
  }
}

/** Serialises the active conversation into a readable plain-text dump. */
function buildConversationContext(): string {
  const active = conversations.find((c) => c.id === activeConversationId);
  const title = active?.title ?? 'DailyPlanner AI';
  const lines: string[] = [`# ${title}`, ''];
  for (const m of aiMessages) {
    if (m.role === 'user') {
      lines.push('## User');
      if (m.images.length > 0) lines.push(`[${m.images.length} image(s) attached]`);
    } else if (m.role === 'assistant') {
      lines.push('## Assistant');
      if (m.toolCalls.length > 0) {
        lines.push(`Tool calls: ${m.toolCalls.map((t) => t.name).join(', ')}`);
      }
    } else {
      lines.push(`## Tool: ${m.toolName ?? 'unknown'}`);
    }
    if (m.content.trim() !== '') lines.push(m.content);
    lines.push('');
  }
  return lines.join('\n').trim();
}

async function renameAiConversation(): Promise<void> {
  if (!activeConversationId) return;
  const current =
    conversations.find((c) => c.id === activeConversationId)?.title ?? '';
  const title = await showPrompt({ title: 'Rename conversation', value: current });
  if (title === null) return;
  const trimmed = title.trim();
  if (!trimmed) return;
  try {
    const res = await window.ai.renameConversation(activeConversationId, trimmed);
    if (res.ok) {
      await loadConversations();
      renderAi();
    } else {
      showAiError(res.error || 'Could not rename the conversation.');
    }
  } catch (err) {
    showAiError('Could not rename the conversation.');
    console.error(err);
  }
}

async function deleteAiConversation(id?: string): Promise<void> {
  const conversationId = id ?? activeConversationId;
  if (!conversationId) return;
  if (!(await showConfirm({ message: 'Delete this conversation? This cannot be undone.', danger: true }))) return;
  try {
    if (aiStreaming) await window.ai.stop();
    const res = await window.ai.deleteConversation(conversationId);
    if (!res.ok) {
      showAiError(res.error || 'Could not delete the conversation.');
      return;
    }
    if (activeConversationId === conversationId) {
      activeConversationId = null;
      aiMessages = [];
      aiStreaming = false;
      aiStreamingText = '';
      aiActiveToolCall = null;
    }
    await loadConversations();
    renderAi();
  } catch (err) {
    showAiError('Could not delete the conversation.');
    console.error(err);
  }
}

async function sendAiMessage(): Promise<void> {
  if (aiStreaming) return;
  const text = aiComposer.value.trim();
  const attachments = aiAttachments;
  const images = aiImageAttachments.map((a) => a.dataUrl);
  if (!text && attachments.length === 0 && images.length === 0) return;
  if (aiSettings.apiKey.trim() === '') {
    showAiError('Add your DeepSeek API key in Settings first.');
    return;
  }
  if (images.length > 0 && !aiModelSupportsVision(aiSettings.model)) {
    showAiError(
      'Photos need a vision model. Select "deepseek-flash" in Settings → DeepSeek AI.'
    );
    return;
  }

  const combined = aiCombine(text, attachments);
  aiAttachments = [];
  aiImageAttachments = [];
  aiComposer.value = '';
  renderAiAttachments();
  clearAiError();
  aiStreaming = true;
  aiStreamingText = '';
  aiActiveToolCall = null;

  // Show the user message immediately (optimistic) so it always precedes the
  // assistant stream that follows; it is replaced by the persisted row once
  // the send round-trip resolves.
  const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  aiMessages.push({
    id: localId,
    conversationId: activeConversationId ?? '',
    role: 'user',
    content: combined,
    images,
    toolCalls: [],
    toolCallId: null,
    toolName: null,
    createdAt: '',
  });
  renderAiChat();

  try {
    const res = await window.ai.send(combined, activeConversationId, images);
    if (!res.ok) {
      aiMessages = aiMessages.filter((m) => m.id !== localId);
      aiStreaming = false;
      showAiError(res.error || 'Something went wrong.');
      renderAiChat();
      return;
    }
    if (!activeConversationId) {
      activeConversationId = res.conversationId;
      await loadConversations();
    }
    const idx = aiMessages.findIndex((m) => m.id === localId);
    if (idx !== -1) {
      aiMessages[idx] = res.userMessage;
    } else if (!aiMessages.some((m) => m.id === res.userMessage.id)) {
      aiMessages.push(res.userMessage);
    }
    renderAiChat();
  } catch (err) {
    aiMessages = aiMessages.filter((m) => m.id !== localId);
    aiStreaming = false;
    showAiError('Could not send the message.');
    console.error(err);
    renderAiChat();
  }
}

async function stopAi(): Promise<void> {
  await window.ai.stop();
}

function saveAiAsNote(content: string): void {
  const body = content.trim();
  if (!body) return;
  openAiNoteModal(body);
}

/** Derives a note title from an AI response: first meaningful line. */
function aiNoteTitle(content: string): string {
  const first = content
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '' && !line.startsWith('```'))
    ?.replace(/^[#>*`\-]+\s*/, '')
    .trim();
  return first ? first : 'AI note';
}

function updateAiNoteTitleCount(): void {
  aiNoteTitleCount.textContent = String(aiNoteTitleInput.value.length);
}

/** Opens the "save to note" prompt, pre-filling a title from the message. */
function openAiNoteModal(content: string): void {
  pendingAiNoteContent = content;
  aiNoteTitleInput.value = aiNoteTitle(content).slice(0, 200);
  setFormError(aiNoteFormError, '');
  updateAiNoteTitleCount();
  aiNoteModal.classList.remove('hidden');
  aiNoteModal.classList.add('flex');
  aiNoteTitleInput.focus();
  aiNoteTitleInput.select();
}

function closeAiNoteModal(): void {
  aiNoteModal.classList.add('hidden');
  aiNoteModal.classList.remove('flex');
  pendingAiNoteContent = null;
}

async function handleAiNoteSubmit(e: Event): Promise<void> {
  e.preventDefault();
  setFormError(aiNoteFormError, '');

  const name = aiNoteTitleInput.value.trim();
  if (name === '') {
    setFormError(aiNoteFormError, 'Note title is required.');
    aiNoteTitleInput.focus();
    return;
  }
  const content = pendingAiNoteContent ?? '';
  if (content === '') {
    setFormError(aiNoteFormError, 'Nothing to save.');
    return;
  }

  aiNoteSaveBtn.disabled = true;
  try {
    const res = await window.notes.create({ name, content });
    if (res.ok) {
      closeAiNoteModal();
      setMessage(`Saved to notes: ${res.note.name}`, 'success');
    } else {
      setFormError(aiNoteFormError, res.error || 'Could not save the note.');
    }
  } catch (err) {
    setFormError(aiNoteFormError, 'Could not save the note.');
    console.error(err);
  } finally {
    aiNoteSaveBtn.disabled = false;
  }
}

async function handleAiFileSelect(): Promise<void> {
  const files = Array.from(aiAttachInput.files ?? []);
  aiAttachInput.value = '';
  for (const file of files) {
    // Only the size matters: every file type is accepted up to the 10 MB cap.
    if (file.size > MAX_ATTACHMENT_BYTES) {
      showAiError(`"${file.name}" is too large (limit 10 MB).`);
      continue;
    }
    try {
      if (file.type.startsWith('image/')) {
        if (aiImageAttachments.length >= MAX_IMAGE_ATTACHMENTS) {
          showAiError(`You can attach up to ${MAX_IMAGE_ATTACHMENTS} photos per message.`);
          continue;
        }
        const dataUrl = await processImageFile(file);
        aiImageAttachments.push({ name: file.name, dataUrl });
      } else {
        const content = await file.text();
        if (content.includes('\u0000') || looksBinary(content)) {
          // Binary file (PDF, ZIP, …): carry it inline as a base64 data URL.
          const dataUrl = await readFileAsDataUrl(file);
          aiAttachments.push({ name: file.name, content: dataUrl });
        } else {
          aiAttachments.push({ name: file.name, content });
        }
      }
    } catch (err) {
      showAiError(`Could not read "${file.name}".`);
    }
  }
  renderAiAttachments();
}

function looksBinary(content: string): boolean {
  const replacement = (content.match(/\uFFFD/g) ?? []).length;
  return replacement > (content.length * 5) / 100;
}

// ---- Photo attachments (downscaled and sent as multimodal image parts) ----

const MAX_IMAGE_DIMENSION = 2048;
const MAX_IMAGE_ATTACHMENTS = 4;
/** Above this many characters a data URL is re-encoded to stay compact. */
const MAX_IMAGE_DATA_URL_LENGTH = 8_000_000;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Not a valid image.'));
    img.src = src;
  });
}

/**
 * Normalises an attached photo into a compact data URL. Small images pass
 * through unchanged; larger ones are downscaled (longest side capped at
 * {@link MAX_IMAGE_DIMENSION}px) and re-encoded as JPEG so the request stays
 * well under the API's body-size limit.
 */
async function processImageFile(file: File): Promise<string> {
  const dataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(dataUrl);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  if (
    width <= MAX_IMAGE_DIMENSION &&
    height <= MAX_IMAGE_DIMENSION &&
    dataUrl.length <= MAX_IMAGE_DATA_URL_LENGTH
  ) {
    return dataUrl;
  }

  const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(width, height));
  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not process the image.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);
  return canvas.toDataURL('image/jpeg', 0.9);
}

// ---- Streaming event handling ----

function handleAiEvent(event: AiEvent): void {
  if (event.conversationId !== activeConversationId) {
    if (!activeConversationId) {
      activeConversationId = event.conversationId;
    } else {
      return; // event for another conversation — ignore
    }
  }

  switch (event.type) {
    case 'delta':
      aiStreamingText += event.text;
      if (mode === 'ai') renderAiMessages();
      break;
    case 'assistant':
      aiMessages.push(event.message);
      aiStreamingText = '';
      aiActiveToolCall = null;
      if (mode === 'ai') renderAiMessages();
      break;
    case 'tool-start':
      aiActiveToolCall = event.call;
      if (mode === 'ai') renderAiMessages();
      break;
    case 'tool-result':
      aiMessages.push(event.message);
      aiActiveToolCall = null;
      if (mode === 'ai') renderAiMessages();
      break;
    case 'approval': {
      void showConfirm({
        title: 'Approve action',
        message: `The assistant wants to run "${event.call.name}" on your data. Allow it?`,
        okLabel: 'Allow',
        cancelLabel: 'Deny',
      }).then((allowed) => window.ai.resolveApproval(allowed));
      break;
    }
    case 'error':
      showAiError(event.message);
      break;
    case 'done':
      aiStreaming = false;
      aiStreamingText = '';
      aiActiveToolCall = null;
      if (mode === 'ai') renderAiChat();
      void loadConversations();
      break;
  }
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

for (const tab of Array.from(document.querySelectorAll<HTMLButtonElement>('.mode-tab'))) {
  tab.addEventListener('click', () => setMode(tab.dataset.mode as Mode));
}

refreshAllBtn.addEventListener('click', () => void refreshAllLinks());

newBtn.addEventListener('click', () => {
  if (mode === 'links') openLinkModal(null);
  else if (mode === 'notes') openNoteModal(null);
  else if (mode === 'kanban') openNoteModal(null, null, activeBoardId);
  else void newAiConversation();
});

openBtn.addEventListener('click', () => void openSelectedLink());
copyUrlBtn.addEventListener('click', () => {
  const link = links.find((l) => l.id === selectedLinkId);
  if (!link) return;
  void copyText(link.url, 'Link address copied.');
});
deleteBtn.addEventListener('click', () => {
  const link = links.find((l) => l.id === selectedLinkId);
  if (link) void deleteLink(link);
});

wireLinkEditing();
wireNoteEditing();
buildNoteMarkdownTools();

copyNoteBtn.addEventListener('click', () => {
  const note = notes.find((n) => n.id === selectedNoteId);
  if (!note) return;
  void copyText(note.content, 'Note content copied.');
});
noteDeleteBtn.addEventListener('click', () => {
  const note = notes.find((n) => n.id === selectedNoteId);
  if (note) void deleteNote(note);
});

linkForm.addEventListener('submit', (e) => void handleLinkSubmit(e));
cancelBtn.addEventListener('click', closeLinkModal);
modal.addEventListener('click', (e) => {
  if (e.target === modal) closeLinkModal(); // click on the backdrop
});

noteForm.addEventListener('submit', (e) => void handleNoteSubmit(e));
noteCancelBtn.addEventListener('click', closeNoteModal);
noteModal.addEventListener('click', (e) => {
  if (e.target === noteModal) closeNoteModal();
});
noteContentInput.addEventListener('input', updateNoteCharCount);

aiNoteForm.addEventListener('submit', (e) => void handleAiNoteSubmit(e));
aiNoteCancelBtn.addEventListener('click', closeAiNoteModal);
aiNoteModal.addEventListener('click', (e) => {
  if (e.target === aiNoteModal) closeAiNoteModal();
});
aiNoteTitleInput.addEventListener('input', updateAiNoteTitleCount);

// ---- Folder wiring ----

folderNewBtn.addEventListener('click', () => openFolderModal('create', null, null));
folderForm.addEventListener('submit', (e) => void handleFolderSubmit(e));
folderCancelBtn.addEventListener('click', closeFolderModal);
folderModal.addEventListener('click', (e) => {
  if (e.target === folderModal) closeFolderModal();
});

// ---- Board wiring ----

boardForm.addEventListener('submit', (e) => void handleBoardSubmit(e));
boardCancelBtn.addEventListener('click', closeBoardModal);
boardModal.addEventListener('click', (e) => {
  if (e.target === boardModal) closeBoardModal();
});

// Scroll the boards bar horizontally with a vertical wheel/trackpad gesture.
kanbanBoardBar.addEventListener(
  'wheel',
  (e) => {
    if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // native horizontal scroll
    if (e.deltaY === 0) return;
    e.preventDefault();
    kanbanBoardBar.scrollLeft += e.deltaY;
  },
  { passive: false }
);

// Keep the boards bar's top scrollbar in sync with scroll/resize.
kanbanBoardBar.addEventListener('scroll', syncBoardScrollbar);
window.addEventListener('resize', syncBoardScrollbar);

// Draggable thumb + clickable track for the boards bar scrollbar.
let boardScrollbarDragging = false;
kanbanBoardScrollbarThumb.addEventListener('pointerdown', (e) => {
  boardScrollbarDragging = true;
  kanbanBoardScrollbarThumb.setPointerCapture(e.pointerId);
  e.preventDefault();
});
kanbanBoardScrollbarThumb.addEventListener('pointermove', (e) => {
  if (boardScrollbarDragging) scrollBoardBarToClientX(e.clientX);
});
const endBoardScrollbarDrag = () => {
  boardScrollbarDragging = false;
};
kanbanBoardScrollbarThumb.addEventListener('pointerup', endBoardScrollbarDrag);
kanbanBoardScrollbarThumb.addEventListener('pointercancel', endBoardScrollbarDrag);
kanbanBoardScrollbar.addEventListener('pointerdown', (e) => {
  if (e.target === kanbanBoardScrollbarThumb) return;
  scrollBoardBarToClientX(e.clientX);
});

// ---- Kanban column wiring ----

kanbanColumnForm.addEventListener('submit', (e) => void handleKanbanColumnSubmit(e));
kanbanColumnCancelBtn.addEventListener('click', closeKanbanColumnModal);
kanbanColumnModal.addEventListener('click', (e) => {
  if (e.target === kanbanColumnModal) closeKanbanColumnModal();
});

kanbanArchivedCloseBtn.addEventListener('click', closeArchivedColumnsModal);
kanbanArchivedModal.addEventListener('click', (e) => {
  if (e.target === kanbanArchivedModal) closeArchivedColumnsModal();
});

// The Backlog sidebar is a persistent drop target for note cards.
attachBacklogDropTarget();

// ---- Note status wiring ----

noteDetailStatus.addEventListener('change', () => {
  const note = notes.find((n) => n.id === selectedNoteId);
  if (!note) return;
  const status = noteDetailStatus.value as NoteStatus;
  if (status === note.status) return;
  void (async () => {
    try {
      const res = await window.notes.update(note.id, {
        name: note.name,
        content: note.content,
        status,
      });
      if (res.ok) {
        setMessage('Note status updated.', 'success');
        await loadNotes();
        if (mode === 'notes') renderNoteDetail();
        if (mode === 'kanban') renderKanban();
      } else {
        setMessage(res.error || 'Could not update the status.', 'error');
        noteDetailStatus.value = note.status;
      }
    } catch (err) {
      setMessage('Could not update the status.', 'error');
      console.error(err);
      noteDetailStatus.value = note.status;
    }
  })();
});

noteDetailFolder.addEventListener('change', () => {
  const note = notes.find((n) => n.id === selectedNoteId);
  if (!note) return;
  const folderId = noteDetailFolder.value || null;
  if (folderId === (note.folder_id ?? null)) return;
  void (async () => {
    try {
      const res = await window.notes.update(note.id, {
        name: note.name,
        content: note.content,
        folder_id: folderId,
      });
      if (res.ok) {
        setMessage(folderId ? 'Note moved.' : 'Note moved to Unfiled.', 'success');
        await loadNotes();
      } else {
        setMessage(res.error || 'Could not move the note.', 'error');
        populateFolderSelect(noteDetailFolder, note.folder_id, { includeNone: true });
      }
    } catch (err) {
      setMessage('Could not move the note.', 'error');
      console.error(err);
      populateFolderSelect(noteDetailFolder, note.folder_id, { includeNone: true });
    }
  })();
});

logoutBtn.addEventListener('click', () => void logout());
settingsBtn.addEventListener('click', () => setSettingsOpen(!settingsOpen));
import QRCode from 'qrcode';

const syncButton = $<HTMLButtonElement>('sync-btn');
const pairingDialog = $<HTMLDialogElement>('sync-dialog');
const syncHost = $<HTMLSelectElement>('sync-host');
const syncCanvas = $<HTMLCanvasElement>('sync-qr');
const manualCode = $<HTMLElement>('sync-code');

function showPairing(codes: string[], name: string): void {
  $('sync-name').textContent = name;
  codes.sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));
  syncHost.replaceChildren(...codes.map(code => new Option(code.split(':')[0], code)));
  syncHost.hidden = codes.length === 1;
  syncHost.onchange = () => {
    manualCode.textContent = syncHost.value;
    syncCanvas.hidden = false;
    void QRCode.toCanvas(syncCanvas, 'dailyplanner:sync:1:' + syncHost.value, { width: 256 })
      .catch(() => { syncCanvas.hidden = true; });
  };
  syncHost.dispatchEvent(new Event('change'));
  pairingDialog.onclose = () => window.settings.cancelSync();
  pairingDialog.showModal();
}

syncButton.addEventListener('click', async () => {
  syncButton.disabled = true;
  try {
    const error = await window.settings.sync(showPairing);
    await Promise.all([loadLinks(), loadNotes()]);
    setMessage(error ?? 'Links and notes synced.', error ? 'error' : 'success');
  } catch { setMessage('Could not complete sync.', 'error'); }
  finally {
    pairingDialog.onclose = null;
    pairingDialog.close();
    syncHost.replaceChildren();
    syncCanvas.width = 0;
    manualCode.textContent = '';
    syncButton.disabled = false;
  }
});
exportSqlBtn.addEventListener('click', () => void exportSqlBackup());
importSqlBtn.addEventListener('click', () => void importSqlBackup());

// ---- AI wiring ----

window.ai.onEvent(handleAiEvent);

aiSendBtn.addEventListener('click', () => {
  if (aiStreaming) void stopAi();
  else void sendAiMessage();
});

aiComposer.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.shiftKey) return;
  e.preventDefault();
  if (aiStreaming) void stopAi();
  else void sendAiMessage();
});

aiAttachBtn.addEventListener('click', () => aiAttachInput.click());
aiAttachInput.addEventListener('change', () => void handleAiFileSelect());
aiOpenSettingsBtn.addEventListener('click', () => setSettingsOpen(true));
aiRenameBtn.addEventListener('click', () => void renameAiConversation());
aiDeleteBtn.addEventListener('click', () => void deleteAiConversation());
aiCopyContextBtn.addEventListener('click', () => {
  if (aiMessages.length === 0) {
    setMessage('Nothing to copy.', 'error');
    return;
  }
  void copyText(buildConversationContext(), 'Conversation copied.');
});

aiSaveKeyBtn.addEventListener('click', () => {
  void (async () => {
    await window.ai.saveApiKey(aiApiKeyInput.value);
    await loadAiSettings();
    setMessage('API key saved.', 'success');
  })();
});
aiApiKeyInput.addEventListener('input', () => {
  aiSaveKeyBtn.disabled = aiApiKeyInput.value.trim() === '';
});

for (const chip of aiModelChips) {
  chip.addEventListener('click', () => {
    const model = chip.dataset.model;
    if (!model) return;
    void (async () => {
      await window.ai.saveModel(model);
      aiSettings.model = model;
      renderAiSettings();
    })();
  });
}

aiReadonly.addEventListener('change', () => {
  void (async () => {
    await window.ai.saveReadOnly(aiReadonly.checked);
    aiSettings.readOnly = aiReadonly.checked;
  })();
});

aiTemperature.addEventListener('input', () => {
  aiTemperatureValue.textContent = Number(aiTemperature.value).toFixed(1);
});
aiTemperature.addEventListener('change', () => {
  const temperature = Number(aiTemperature.value);
  void (async () => {
    await window.ai.saveTemperature(temperature);
    aiSettings.temperature = temperature;
  })();
});

// ---- MCP server wiring ----

mcpTransport.addEventListener('change', syncMcpTransportFields);
mcpSaveBtn.addEventListener('click', () => void saveMcpServer());
mcpTestBtn.addEventListener('click', () => void testMcpServer(mcpFormToServer()));
mcpClearBtn.addEventListener('click', clearMcpForm);
syncMcpTransportFields();

document.addEventListener('keydown', (e) => {
  // Escape: close the top-most modal or the settings panel.
  if (e.key === 'Escape') {
    if (!modal.classList.contains('hidden')) {
      closeLinkModal();
    } else if (!noteModal.classList.contains('hidden')) {
      closeNoteModal();
    } else if (!aiNoteModal.classList.contains('hidden')) {
      closeAiNoteModal();
    } else if (!folderModal.classList.contains('hidden')) {
      closeFolderModal();
    } else if (!boardModal.classList.contains('hidden')) {
      closeBoardModal();
    } else if (!kanbanColumnModal.classList.contains('hidden')) {
      closeKanbanColumnModal();
    } else if (!kanbanArchivedModal.classList.contains('hidden')) {
      closeArchivedColumnsModal();
    } else if (settingsOpen) {
      setSettingsOpen(false);
    }
    return;
  }

  // F2: rename the selected note (inline) or folder (modal).
  if (e.key === 'F2') {
    if (
      modal.classList.contains('hidden') &&
      noteModal.classList.contains('hidden') &&
      folderModal.classList.contains('hidden') &&
      mode === 'notes'
    ) {
      e.preventDefault();
      if (selectedFolderId !== null) {
        const folder = folders.find((f) => f.id === selectedFolderId);
        if (folder) openFolderModal('rename', folder.id, null);
      } else {
        const note = notes.find((n) => n.id === selectedNoteId);
        if (note) {
          noteTitle.focus();
          noteTitle.select();
        }
      }
    }
    return;
  }

  // Ctrl/Cmd+R: re-check all links (instead of reloading the app).
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') {
    if (
      modal.classList.contains('hidden') &&
      noteModal.classList.contains('hidden') &&
      folderModal.classList.contains('hidden') &&
      mode === 'links'
    ) {
      e.preventDefault();
      void refreshAllLinks();
    }
  }
});

// ---- Save on quit ----

/** Persists any in-progress inline edit. Safe to call at any time. */
async function flushPendingEdits(): Promise<void> {
  await Promise.all([saveEditedLink(), saveEditedNote()]);
}

// Best-effort flush if the page is ever unloaded directly.
window.addEventListener('beforeunload', () => {
  void flushPendingEdits();
});

// The main process pauses quitting until we confirm the edits are persisted.
window.app.onFlushRequest(() => {
  void flushPendingEdits().finally(() => window.app.flushDone());
});

// ---- Session ----

async function logout(): Promise<void> {
  await window.auth.logout();
  window.location.href = 'index.html';
}

window.auth.onLoggedOut(() => {
  window.location.href = 'index.html';
});

async function boot(): Promise<void> {
  renderModeChrome();

  const session = await window.auth.session();
  if (!session) {
    window.location.href = 'index.html';
    return;
  }
  greeting.textContent = `Welcome, ${session.username}!`;
  greeting.classList.remove('hidden');
  accountName.textContent = session.username;

  await Promise.all([loadLinks(), loadNotes(), loadFolders(), loadKanbanColumns()]);
  void ensureAiLoaded();
  render();
}

void boot();

