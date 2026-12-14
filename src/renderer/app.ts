import type {
  Link,
  LinkCreateInput,
  LinkUpdateInput,
  Note,
  NoteCreateInput,
  NoteUpdateInput,
} from '../types';
import { NOTE_CONTENT_MAX } from '../types';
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

type Mode = 'links' | 'notes';

const MODE_KEY = 'dailyplanner.mode';

function restoreMode(): Mode {
  try {
    return localStorage.getItem(MODE_KEY) === 'notes' ? 'notes' : 'links';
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
let selectedLinkId: number | null = null;
let linkSearch = '';
/** Links whose HTTP check is currently in flight. */
const checkingIds = new Set<number>();
let refreshingAll = false;

/** Drag-and-drop reorder state for the links sidebar. */
let draggingLinkId: number | null = null;
let draggingGroup: 'pinned' | 'unpinned' | null = null;

// Notes state
let notes: Note[] = [];
let selectedNoteId: number | null = null;
let noteSearch = '';
/** Whether the note detail shows the rendered Markdown preview. */
let notePreviewMode = false;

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

// Markdown note editor
const noteModeLabel = $<HTMLSpanElement>('note-mode-label');
const noteModeEdit = $<HTMLButtonElement>('note-mode-edit');
const noteModePreview = $<HTMLButtonElement>('note-mode-preview');
const noteFormatBar = $<HTMLElement>('note-format-bar');
const notePreviewEl = $<HTMLDivElement>('note-preview');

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
  appSidebar.classList.toggle('hidden', settingsOpen);
  setShown(linksView, !settingsOpen && isLinks, 'flex');
  setShown(notesView, !settingsOpen && !isLinks, 'flex');
  setShown(settingsView, settingsOpen, 'flex');
  settingsBtn.setAttribute('aria-pressed', String(settingsOpen));
  settingsBtn.title = settingsOpen ? 'Back to workspace' : 'Settings';
  settingsBtn.setAttribute('aria-label', settingsOpen ? 'Back to workspace' : 'Settings');

  listTitle.textContent = isLinks ? 'Links' : 'Notes';
  newBtn.textContent = isLinks ? '+ New link' : '+ New note';
  newBtn.title = isLinks ? 'New link' : 'New note';
  refreshAllBtn.classList.toggle('hidden', !isLinks);
  itemCountLabel.textContent = isLinks ? 'link(s)' : 'note(s)';

  searchInput.value = isLinks ? linkSearch : noteSearch;
  searchInput.placeholder = isLinks ? 'Search links…' : 'Search notes…';
  searchInput.setAttribute('aria-label', isLinks ? 'Search links' : 'Search notes');
  syncSearchClear();
}

function setMode(next: Mode): void {
  if (mode === next) return;
  mode = next;
  clearMessage();
  persistMode(mode);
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
  } else {
    renderNotes();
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
async function handleLinkDrop(targetId: number, before: boolean): Promise<void> {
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

  if (notes.length === 0) {
    sidebarEmpty.textContent = 'No notes yet.';
    sidebarEmpty.classList.remove('hidden');
    sidebarNoMatch.classList.add('hidden');
    return;
  }
  sidebarEmpty.classList.add('hidden');

  const matches = visibleNotes();
  if (matches.length === 0) {
    sidebarNoMatch.textContent = 'No notes match your search.';
    sidebarNoMatch.classList.remove('hidden');
    return;
  }
  sidebarNoMatch.classList.add('hidden');

  for (const note of matches) {
    sidebarList.appendChild(makeNoteItem(note));
  }
}

const NOTE_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" ' +
  'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>' +
  '<path d="M14 2v6h6"></path><path d="M16 13H8"></path><path d="M16 17H8"></path>' +
  '<path d="M10 9H8"></path></svg>';

function makeNoteItem(note: Note): HTMLLIElement {
  const item = document.createElement('li');
  item.dataset.id = String(note.id);
  item.className =
    'mb-1 flex cursor-pointer select-none items-center gap-3 rounded-lg px-3 py-2 text-left transition ' +
    (note.id === selectedNoteId ? 'bg-brand/20 ring-1 ring-brand' : 'hover:bg-base-700');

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
  sub.textContent = `${shortTimestamp(note.updated_at)} · ${notePreview(note.content)}`;

  textWrap.append(title, sub);
  item.append(icon, textWrap);
  item.addEventListener('click', () => selectNote(note.id));
  return item;
}

function renderNoteDetail(): void {
  const note = notes.find((n) => n.id === selectedNoteId);
  setShown(notesEmpty, note === undefined, 'flex');
  setShown(noteDetail, note !== undefined, 'flex');
  if (!note) return;

  noteTitle.value = note.name || 'Untitled';
  noteTitle.readOnly = true;
  noteMeta.textContent = `Created ${fmt(note.created_at)} · Updated ${fmt(note.updated_at)}`;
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
  } else {
    noteSearch = searchInput.value;
    renderNotes();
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

function selectLink(id: number): void {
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

async function checkLink(id: number): Promise<void> {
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

  const checkOne = async (id: number): Promise<void> => {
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
    const editingId = linkIdInput.value ? Number(linkIdInput.value) : null;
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

function selectNote(id: number): void {
  selectedNoteId = id;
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
    const editingId = noteIdInput.value ? Number(noteIdInput.value) : null;
    let res;
    if (editingId !== null) {
      const input: NoteUpdateInput = { name, content };
      res = await window.notes.update(editingId, input);
    } else {
      const input: NoteCreateInput = { name, content };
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
// Wiring
// ---------------------------------------------------------------------------

for (const tab of Array.from(document.querySelectorAll<HTMLButtonElement>('.mode-tab'))) {
  tab.addEventListener('click', () => setMode(tab.dataset.mode === 'notes' ? 'notes' : 'links'));
}

refreshAllBtn.addEventListener('click', () => void refreshAllLinks());

newBtn.addEventListener('click', () => {
  if (mode === 'links') openLinkModal(null);
  else openNoteModal(null);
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

logoutBtn.addEventListener('click', () => void logout());
settingsBtn.addEventListener('click', () => setSettingsOpen(!settingsOpen));
exportSqlBtn.addEventListener('click', () => void exportSqlBackup());
importSqlBtn.addEventListener('click', () => void importSqlBackup());

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!modal.classList.contains('hidden')) {
    closeLinkModal();
  } else if (!noteModal.classList.contains('hidden')) {
    closeNoteModal();
  } else if (settingsOpen) {
    setSettingsOpen(false);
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

  await Promise.all([loadLinks(), loadNotes()]);
  render();
}

void boot();

