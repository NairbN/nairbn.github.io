// Timeline page (brian/flynn-homelab#5). GET /api/timeline?day=&kinds=; DOM APIs only.
import { api } from './api';
import { h, fmtTime } from './dom';

const $ = (id: string) => document.getElementById(id);
const KIND: Record<string, string> = { action: 'Action', task: 'Proxmox', vault: 'Vault', alert: 'Alert' };
let day = new Date();
let kind = '';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const isToday = () => iso(day) === iso(new Date());

async function load() {
  const msg = $('tl-msg')!, list = $('tl-list')!;
  $('tl-date')!.textContent = isToday() ? 'Today' : day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  (document.getElementById('tl-next') as HTMLButtonElement).disabled = isToday();
  msg.textContent = 'Loading…';
  let r;
  try { r = await api(`/api/timeline?day=${iso(day)}${kind ? `&kinds=${kind}` : ''}`, { timeout: 12000 }); } catch { r = null; }
  if (!r || !r.ok) { msg.textContent = 'The timeline is not available right now.'; list.replaceChildren(); return; }
  const items: any[] = r.data.items ?? [];
  msg.textContent = items.length ? `${items.length} event${items.length === 1 ? '' : 's'}` : 'Nothing happened on this day.';
  list.replaceChildren(...items.map((i) => {
    const bad = /^(failed|denied)|error|alerting/i.test(String(i.result ?? ''));
    return h('li', null, h('time', { datetime: String(i.ts) }, fmtTime(i.ts)),
      h('span', { class: 'tl-t' }, h('b', null, String(i.title ?? '').replace(/[._]/g, ' ')),
        h('small', null, [i.detail, i.result].filter(Boolean).map(String).join(' · '), bad ? h('span', { class: 'sr-only' }, ' (problem)') : null)),
      h('span', { class: `tl-k${bad ? ' res-bad' : ''}` }, KIND[i.kind] ?? String(i.kind)));
  }));
}

$('tl-prev')?.addEventListener('click', () => { day = new Date(day.getTime() - 864e5); load(); });
$('tl-next')?.addEventListener('click', () => { if (!isToday()) { day = new Date(day.getTime() + 864e5); load(); } });
$('tl-kinds')?.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-k]');
  if (!b) return;
  kind = b.dataset.k ?? '';
  $('tl-kinds')!.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  load();
});
load();
