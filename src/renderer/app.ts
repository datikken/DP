import type {
  AiEvent,
  AiMessage,
  AiSettings,
  Conversation,
  Folder,
  Link,
  LinkCreateInput,
  LinkUpdateInput,
  Note,
  NoteCreateInput,
  NoteUpdateInput,
  ToolCall,
} from '../types';
import { AI_MODEL_DEFAULT, NOTE_CONTENT_MAX } from '../types';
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

type Mode = 'links' | 'notes' | 'ai';

const MODE_KEY = 'dailyplanner.mode';

function restoreMode(): Mode {
  try {
    const stored = localStorage.getItem(MODE_KEY);
    return stored === 'notes' ? 'notes' : stored === 'ai' ? 'ai' : 'links';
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
let aiError: string | null = null;
/** Set once conversations/settings have been loaded for this session. */
let aiLoaded = false;
/** AI message content awaiting a note title before it is saved. */
let pendingAiNoteContent: string | null = null;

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
const messageEl = $<HTMLParagraphElement>('message');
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

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

let messageTimer: number | null = null;

function clearMessage(): void {
  if (messageTimer !== null) {
    window.clearTimeout(messageTimer);
    messageTimer = null;
  }
  messageEl.textContent = '';
  messageEl.className = 'mb-4 min-h-[20px] text-sm text-slate-400';
}

function setMessage(text: string, type: 'error' | 'success' | '' = ''): void {
  messageEl.textContent = text;
  messageEl.className =
    'mb-4 min-h-[20px] text-sm ' +
    (type === 'error'
      ? 'text-red-400'
      : type === 'success'
      ? 'text-green-400'
      : 'text-slate-400');

  if (messageTimer !== null) window.clearTimeout(messageTimer);
  messageTimer = window.setTimeout(clearMessage, 2000);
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
    (isActive ? 'bg-brand text-white' : 'text-slate-400 hover:text-slate-200');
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
  appSidebar.classList.toggle('hidden', settingsOpen);
  setShown(linksView, !settingsOpen && isLinks, 'flex');
  setShown(notesView, !settingsOpen && isNotes, 'flex');
  setShown(aiView, !settingsOpen && isAi, 'flex');
  setShown(settingsView, settingsOpen, 'flex');
  settingsBtn.setAttribute('aria-pressed', String(settingsOpen));
  settingsBtn.title = settingsOpen ? 'Back to workspace' : 'Settings';
  settingsBtn.setAttribute('aria-label', settingsOpen ? 'Back to workspace' : 'Settings');

  listTitle.textContent = isAi ? 'Chats' : isLinks ? 'Links' : 'Notes';
  newBtn.textContent = isAi ? '+ New chat' : isLinks ? '+ New link' : '+ New note';
  newBtn.title = isAi ? 'New chat' : isLinks ? 'New link' : 'New note';
  refreshAllBtn.classList.toggle('hidden', !isLinks);
  folderNewBtn.classList.toggle('hidden', !isNotes);
  itemCountLabel.textContent = isAi ? 'chat(s)' : isLinks ? 'link(s)' : 'note(s)';

  searchInput.value = isAi ? aiSearch : isLinks ? linkSearch : noteSearch;
  searchInput.placeholder = isAi ? 'Search chats…' : isLinks ? 'Search links…' : 'Search notes…';
  searchInput.setAttribute(
    'aria-label',
    isAi ? 'Search chats' : isLinks ? 'Search links' : 'Search notes'
  );
  syncSearchClear();
}

function setMode(next: Mode): void {
  if (mode === next) return;
  mode = next;
  clearMessage();
  persistMode(mode);
  if (next === 'ai') void ensureAiLoaded();
  renderModeChrome();
  render();
}

function setSettingsOpen(open: boolean): void {
  settingsOpen = open;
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
    label.className = 'text-[9px] font-bold text-white/90';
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
    'truncate text-sm font-semibold ' +
    (note.id === selectedNoteId ? 'text-white' : 'text-slate-200');
  title.textContent = note.name || 'Untitled';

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
    'rounded-md px-2.5 py-1 text-xs font-semibold transition bg-brand text-white';
  const idleTab =
    'rounded-md px-2.5 py-1 text-xs font-semibold transition text-slate-400 hover:text-slate-200';
  noteModeEdit.className =
    'rounded-md px-2.5 py-1 text-xs font-semibold text-white transition bg-brand hover:bg-brand-dark';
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
  box.className = 'h-4 w-4 accent-[#6c5ce7]';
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
  formError.textContent = '';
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
  formError.textContent = '';

  const urlCheck = validateUrl(urlInput.value);
  if (!urlCheck.ok) {
    formError.textContent = urlCheck.error;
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
      formError.textContent = res.error || 'Something went wrong.';
    }
  } catch (err) {
    formError.textContent = 'Something went wrong. Please try again.';
    console.error(err);
  } finally {
    saveBtn.disabled = false;
  }
}

async function deleteLink(link: Link): Promise<void> {
  const label = link.name ? `link "${link.name}"` : `link "${link.url}"`;
  if (!window.confirm(`Delete ${label}? This cannot be undone.`)) return;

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
  folderFormError.textContent = '';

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
  folderFormError.textContent = '';
  const action = folderActionInput.value as FolderModalAction;
  const id = folderIdInput.value;
  const parentId = folderParentSelect.value || null;

  folderSaveBtn.disabled = true;
  try {
    let res;
    if (action === 'rename') {
      const name = folderNameInput.value.trim();
      if (!name) {
        folderFormError.textContent = 'Folder name is required.';
        return;
      }
      res = await window.folders.rename(id, name);
    } else if (action === 'move') {
      res = await window.folders.move(id, parentId);
    } else {
      const name = folderNameInput.value.trim();
      if (!name) {
        folderFormError.textContent = 'Folder name is required.';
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
      folderFormError.textContent = res.error || 'Something went wrong.';
    }
  } catch (err) {
    folderFormError.textContent = 'Something went wrong.';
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
  if (!window.confirm(message)) return;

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

function isNoteModalOpen(): boolean {
  return !noteModal.classList.contains('hidden');
}

function updateNoteCharCount(): void {
  noteContentCount.textContent = String(noteContentInput.value.length);
}

function openNoteModal(note: Note | null): void {
  noteModalTitle.textContent = note ? 'Edit Note' : 'New Note';
  noteIdInput.value = note ? String(note.id) : '';
  noteNameInput.value = note ? note.name : '';
  noteContentInput.value = note ? note.content : '';
  populateFolderSelect(noteFolderSelect, note ? note.folder_id : null, { includeNone: true });
  noteFormError.textContent = '';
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
  noteFormError.textContent = '';

  const name = noteNameInput.value.trim();
  if (name === '') {
    noteFormError.textContent = 'Note title is required.';
    noteNameInput.focus();
    return;
  }
  const content = noteContentInput.value;
  if (content.length > NOTE_CONTENT_MAX) {
    noteFormError.textContent = 'Note content is too long.';
    return;
  }

  noteSaveBtn.disabled = true;
  try {
    const editingId = noteIdInput.value ? noteIdInput.value : null;
    const folderId = noteFolderSelect.value || null;
    let res;
    if (editingId !== null) {
      const input: NoteUpdateInput = { name, content, folder_id: folderId };
      res = await window.notes.update(editingId, input);
    } else {
      const input: NoteCreateInput = { name, content, folder_id: folderId };
      res = await window.notes.create(input);
    }

    if (res.ok) {
      selectedNoteId = res.note.id;
      closeNoteModal();
      setMessage(editingId !== null ? 'Note saved.' : 'Note created.', 'success');
      await loadNotes();
    } else {
      noteFormError.textContent = res.error || 'Something went wrong.';
    }
  } catch (err) {
    noteFormError.textContent = 'Something went wrong. Please try again.';
    console.error(err);
  } finally {
    noteSaveBtn.disabled = false;
  }
}

async function deleteNote(note: Note): Promise<void> {
  const label = note.name ? `note "${note.name}"` : 'this note';
  if (!window.confirm(`Delete ${label}? This cannot be undone.`)) return;

  const res = await window.notes.remove(note.id);
  if (res.ok) {
    if (selectedNoteId === note.id) selectedNoteId = null;
    setMessage('Note deleted.', 'success');
    await loadNotes();
  } else {
    setMessage(res.error || 'Failed to delete.', 'error');
  }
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
  const confirmed = window.confirm(
    'Importing a SQL backup replaces all current accounts, links, and notes. Continue?'
  );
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

const MAX_ATTACHMENT_BYTES = 128 * 1024;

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
      (active ? 'bg-brand text-white' : 'text-slate-400 hover:text-slate-200');
  }
  aiReadonly.checked = aiSettings.readOnly;
  aiTemperature.value = String(aiSettings.temperature);
  aiTemperatureValue.textContent = aiSettings.temperature.toFixed(1);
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
  if (aiError) {
    aiErrorEl.textContent = aiError;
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
  if (message.role === 'user') return makeUserBubble(message.content);
  if (message.role === 'tool') return makeToolChip(message.toolName ?? 'tool', false);
  return makeAssistantBubble(message);
}

function makeUserBubble(content: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'flex flex-col items-end';
  const parsed = aiParse(content);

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
      'max-w-[80%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-brand px-4 py-2 text-sm text-white';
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

function renderAiAttachments(): void {
  aiAttachmentsEl.innerHTML = '';
  aiAttachments.forEach((attachment, index) => {
    aiAttachmentsEl.appendChild(makeAttachmentChip(attachment, index));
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
  const codeLines: string[] = [];

  const flushCode = () => {
    if (codeLines.length > 0) {
      const pre = document.createElement('pre');
      pre.className = 'my-1 overflow-x-auto rounded-lg border border-base-600 bg-base-900 p-3';
      const codeEl = document.createElement('code');
      codeEl.className = 'whitespace-pre-wrap font-mono text-xs text-slate-200';
      codeEl.textContent = codeLines.join('\n');
      pre.appendChild(codeEl);
      parent.appendChild(pre);
      codeLines.length = 0;
    }
  };

  for (const line of lines) {
    if (line.trimStart().startsWith('```')) {
      if (inCode) {
        flushCode();
        inCode = false;
      } else {
        inCode = true;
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

async function renameAiConversation(): Promise<void> {
  if (!activeConversationId) return;
  const current =
    conversations.find((c) => c.id === activeConversationId)?.title ?? '';
  const title = window.prompt('Rename conversation:', current);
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
  if (!window.confirm('Delete this conversation? This cannot be undone.')) return;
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
  if (!text && attachments.length === 0) return;
  if (aiSettings.apiKey.trim() === '') {
    showAiError('Add your DeepSeek API key in Settings first.');
    return;
  }

  const combined = aiCombine(text, attachments);
  aiAttachments = [];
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
    toolCalls: [],
    toolCallId: null,
    toolName: null,
    createdAt: '',
  });
  renderAiChat();

  try {
    const res = await window.ai.send(combined, activeConversationId);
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
  aiNoteFormError.textContent = '';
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
  aiNoteFormError.textContent = '';

  const name = aiNoteTitleInput.value.trim();
  if (name === '') {
    aiNoteFormError.textContent = 'Note title is required.';
    aiNoteTitleInput.focus();
    return;
  }
  const content = pendingAiNoteContent ?? '';
  if (content === '') {
    aiNoteFormError.textContent = 'Nothing to save.';
    return;
  }

  aiNoteSaveBtn.disabled = true;
  try {
    const res = await window.notes.create({ name, content });
    if (res.ok) {
      closeAiNoteModal();
      setMessage(`Saved to notes: ${res.note.name}`, 'success');
    } else {
      aiNoteFormError.textContent = res.error || 'Could not save the note.';
    }
  } catch (err) {
    aiNoteFormError.textContent = 'Could not save the note.';
    console.error(err);
  } finally {
    aiNoteSaveBtn.disabled = false;
  }
}

async function handleAiFileSelect(): Promise<void> {
  const files = Array.from(aiAttachInput.files ?? []);
  aiAttachInput.value = '';
  for (const file of files) {
    try {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        showAiError(`"${file.name}" is too large (limit 128 KB).`);
        continue;
      }
      const content = await file.text();
      if (content.trim() === '') {
        showAiError(`"${file.name}" is empty.`);
        continue;
      }
      if (content.includes('\u0000') || looksBinary(content)) {
        showAiError('Only text files can be attached — DeepSeek is text-only.');
        continue;
      }
      aiAttachments.push({ name: file.name, content });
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
      const allowed = window.confirm(
        `The assistant wants to run "${event.call.name}" on your data. Allow it?`
      );
      void window.ai.resolveApproval(allowed);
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

  await Promise.all([loadLinks(), loadNotes(), loadFolders()]);
  void ensureAiLoaded();
  render();
}

void boot();

