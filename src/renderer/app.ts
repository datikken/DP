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
import { initializeVoiceInput } from './voice-input';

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

// Notes state
let notes: Note[] = [];
let selectedNoteId: number | null = null;
let noteSearch = '';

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
const detailName = $<HTMLHeadingElement>('detail-name');
const detailUrl = $<HTMLParagraphElement>('detail-url');
const detailStatus = $<HTMLElement>('detail-status');
const detailCheck = $<HTMLElement>('detail-check');
const detailCreated = $<HTMLElement>('detail-created');
const detailUpdated = $<HTMLElement>('detail-updated');
const openBtn = $<HTMLButtonElement>('open-btn');
const editBtn = $<HTMLButtonElement>('edit-btn');
const deleteBtn = $<HTMLButtonElement>('delete-btn');

const notesEmpty = $<HTMLDivElement>('notes-empty');
const noteDetail = $<HTMLDivElement>('note-detail');
const noteTitle = $<HTMLHeadingElement>('note-title');
const noteMeta = $<HTMLParagraphElement>('note-meta');
const noteContent = $<HTMLPreElement>('note-content');
const noteEditBtn = $<HTMLButtonElement>('note-edit-btn');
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

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function setMessage(text: string, type: 'error' | 'success' | '' = ''): void {
  messageEl.textContent = text;
  messageEl.className =
    'mb-4 min-h-[20px] text-sm ' +
    (type === 'error'
      ? 'text-red-400'
      : type === 'success'
      ? 'text-green-400'
      : 'text-slate-400');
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
    for (const link of pinned) group.appendChild(makeLinkItem(link));
    sidebarList.appendChild(group);
  }

  if (unpinned.length > 0) {
    if (pinned.length > 0) {
      sidebarList.appendChild(makeGroupHeader('All links', unpinned.length));
    }
    const group = makeGroup('unpinned');
    for (const link of unpinned) group.appendChild(makeLinkItem(link));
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
function makeLinkItem(link: Link): HTMLLIElement {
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
  return item;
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

  const hasName = link.name !== null && link.name !== '';
  detailName.textContent = hasName ? link.name : '';
  detailName.classList.toggle('hidden', !hasName);
  detailUrl.textContent = link.url;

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

  const isEmpty = note.content.trim() === '';
  noteTitle.textContent = note.name || 'Untitled';
  noteMeta.textContent = `Created ${fmt(note.created_at)} · Updated ${fmt(note.updated_at)}`;
  noteContent.textContent = isEmpty ? '(empty note)' : note.content;
  noteContent.className =
    'min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border ' +
    'border-base-600 bg-base-800 p-5 font-sans text-sm leading-relaxed ' +
    (isEmpty ? 'italic text-slate-500' : 'text-slate-200');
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
editBtn.addEventListener('click', () => {
  const link = links.find((l) => l.id === selectedLinkId);
  if (link) openLinkModal(link);
});
deleteBtn.addEventListener('click', () => {
  const link = links.find((l) => l.id === selectedLinkId);
  if (link) void deleteLink(link);
});

noteEditBtn.addEventListener('click', () => {
  const note = notes.find((n) => n.id === selectedNoteId);
  if (note) openNoteModal(note);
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

// ---- Session ----

async function logout(): Promise<void> {
  await window.auth.logout();
  window.location.href = 'index.html';
}

window.auth.onLoggedOut(() => {
  window.location.href = 'index.html';
});

initializeVoiceInput();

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

