// Board page runtime (brian/flynn-homelab#7). Reads lydia GET /api/board (same origin), renders cards with DOM APIs
// only (no innerHTML of board data), refreshes every 60 s. Phone: one column at a time via the state picker.
import { api } from './api';

interface Card { number: number; title: string; labels: string[]; updated_at: string; assignee: string | null; url: string }
interface Col { title: string; count: number; cards: Card[] }
interface BoardData { columns: Col[]; board_url: string; generated_at: string; stale: boolean }

const CAP: Record<string, number> = { Backlog: 12, Idea: 12 };
const WHO: Record<string, string> = { claude: 'flynn', tuco: 'Tuco', brian: 'Brian' };
const TYPE: Record<string, string> = { 'type/story': 'Story', 'type/bug': 'Bug', 'type/task': 'Task', 'type/chore': 'Chore' };
const root = document.getElementById('board') as HTMLElement | null;
const KEY = 'hl-board-col';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function ago(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

// Board links may only point at the Gitea origin, injected at INTERNAL build time (PUBLIC_GITEA_ORIGIN).
// Unset = no external links rendered.
const ORIGIN = ((import.meta.env.PUBLIC_GITEA_ORIGIN as string | undefined) ?? '').replace(/\/+$/, '');
const safe = (u: string | undefined): string => (ORIGIN && typeof u === 'string' && u.startsWith(`${ORIGIN}/`) ? u : '');

function cardEl(c: Card): HTMLLIElement {
  const li = el('li');
  const a = el('a', 'bcard plate');
  const href = safe(c.url) || (ORIGIN ? `${ORIGIN}/brian/flynn-homelab/issues` : '');
  if (href) a.href = href;
  a.target = '_blank'; a.rel = 'noopener';
  const top = el('span', 'bcard-top');
  top.append(el('span', 'bcard-n', `#${c.number}`), el('b', 'bcard-t', c.title));
  const chips = el('span', 'bcard-chips');
  for (const l of c.labels) {
    if (TYPE[l]) chips.append(el('span', `chip-l chip-${l.slice(5)}`, TYPE[l]));
    else if (l.startsWith('area/')) chips.append(el('span', 'chip-l chip-area', l.slice(5)));
    else if (l === 'prio/high') chips.append(el('span', 'chip-l chip-high', 'High'));
    else if (l === 'needs/brian') chips.append(el('span', 'chip-l chip-you', 'Needs you'));
  }
  const meta = el('span', 'bcard-meta');
  const who = el('span', 'bcard-who');
  const dot = el('span', `dot who-${c.assignee ? (WHO[c.assignee] ?? 'other').toLowerCase() : 'none'}`);
  dot.setAttribute('aria-hidden', 'true');
  who.append(dot, document.createTextNode(c.assignee ? (WHO[c.assignee] ?? c.assignee) : 'Unassigned'));
  const when = el('span', '', ago(c.updated_at));
  when.title = `Updated ${c.updated_at}`;
  meta.append(when, who);
  a.append(top, chips, meta);
  li.append(a);
  return li;
}

function render(d: BoardData) {
  if (!root) return;
  let total = 0;
  for (const col of d.columns) {
    total += col.count;
    root.querySelectorAll<HTMLElement>(`[data-count="${col.title}"]`).forEach((n) => { n.textContent = String(col.count); });
    const list = root.querySelector<HTMLUListElement>(`[data-cards="${col.title}"]`);
    const empty = list?.parentElement?.querySelector<HTMLElement>('.bcol-empty');
    const more = root.querySelector<HTMLAnchorElement>(`[data-more="${col.title}"]`);
    if (!list) continue;
    const cap = CAP[col.title] ?? 60;
    list.replaceChildren(...col.cards.slice(0, cap).map(cardEl));
    if (empty) empty.hidden = col.count > 0;
    if (more) {
      const rest = col.count - Math.min(cap, col.cards.length);
      more.hidden = rest <= 0;
      more.textContent = `+ ${rest} more in Gitea`;
      const u = safe(d.board_url);
      if (u) more.href = u;
    }
  }
  const open = document.getElementById('board-open') as HTMLAnchorElement | null;
  if (open && safe(d.board_url)) open.href = safe(d.board_url);
  const meta = document.getElementById('board-meta');
  if (meta) meta.textContent = `${total} open · updated ${ago(d.generated_at)}${d.stale ? ' · Gitea not answering, showing the last copy' : ''}`;
}

function select(col: string, remember = true) {
  if (!root) return;
  root.dataset.sel = col;
  root.querySelectorAll<HTMLButtonElement>('.bsw-b').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.col === col)));
  if (remember) { try { localStorage.setItem(KEY, col); } catch { /* storage blocked */ } }
}

async function load() {
  const meta = document.getElementById('board-meta');
  try {
    const r = await api<BoardData>('/api/board', { timeout: 15000 });
    if (r.ok && Array.isArray(r.data?.columns)) render(r.data);
    else if (meta) meta.textContent = 'The board is not available right now. Open it in Gitea instead.';
  } catch {
    if (meta) meta.textContent = 'Offline: the board could not be loaded. Open it in Gitea instead.';
  }
}

if (root) {
  let saved: string | null = null;
  try { saved = localStorage.getItem(KEY); } catch { /* ignore */ }
  if (saved && root.querySelector(`.bsw-b[data-col="${saved}"]`)) select(saved, false);
  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.bsw-b');
    if (b?.dataset.col) select(b.dataset.col);
  });
  root.addEventListener('keydown', (e) => {   // arrow keys move between tabs (WAI-ARIA tabs pattern)
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.bsw-b');
    if (!b || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    const all = [...root.querySelectorAll<HTMLButtonElement>('.bsw-b')];
    const next = all[(all.indexOf(b) + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
    next.focus(); if (next.dataset.col) select(next.dataset.col);
  });
  load();
  setInterval(load, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
}
