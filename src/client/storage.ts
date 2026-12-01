// Storage + backups page (brian/flynn-homelab#5). GET /api/storage, GET /api/backups; DOM APIs only.
import { api } from './api';
import { h, fmtWhen } from './dom';

const $ = (id: string) => document.getElementById(id);
const GB = 1024 ** 3;

function meter(label: string, pct: number | null, text: string, warn = 80, bad = 90): HTMLElement {
  const w = pct === null ? 0 : Math.max(0, Math.min(100, Math.round(pct)));
  const state = pct === null ? 'ok' : pct >= bad ? 'bad' : pct >= warn ? 'warn' : 'ok';
  const bar = h('div', { class: 'mt-bar', role: 'meter', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': '100',
    'aria-valuenow': pct === null ? undefined : String(w), 'aria-valuetext': text }, h('i', { class: `w${w}` }));
  return h('div', { class: 'mt', 'data-state': state }, h('div', { class: 'mt-h' }, h('span', null, label), h('b', null, text)), bar);
}

async function storage() {
  const msg = $('st-msg')!, cap = $('st-cap')!, drives = $('st-drives')!;
  let r;
  try { r = await api('/api/storage', { timeout: 12000 }); } catch { r = null; }
  if (!r || !r.ok) { msg.textContent = 'Storage data is not available right now.'; return; }
  const d = r.data;
  const rows: HTMLElement[] = [];
  for (const f of d.filesystems ?? []) {
    const fc = typeof f.forecast_30d_used_pct === 'number' ? `, ${Math.round(f.forecast_30d_used_pct)} % in 30 days` : '';
    rows.push(meter(`Host disk (${f.name})`, f.used_pct, `${Math.round(f.used_pct)} % used, ${(f.avail_bytes / GB).toFixed(0)} GB free${fc}`));
  }
  if (d.thinpool) rows.push(meter('Guest disks (thin pool)', d.thinpool.data_pct, `${Math.round(d.thinpool.data_pct)} % data, ${Math.round(d.thinpool.meta_pct ?? 0)} % metadata`));
  for (const p of d.pools ?? []) {
    const fc = typeof p.forecast_30d_used_pct === 'number' ? `, ${Math.round(p.forecast_30d_used_pct)} % in 30 days` : '';
    const extra = `${p.health}${p.errors ? `, ${p.errors} errors` : ''}${p.scrub_at ? `, scrubbed ${fmtWhen(new Date(p.scrub_at * 1000).toISOString())}` : ''}`;
    rows.push(meter(`Pool ${p.name}`, p.used_pct, `${p.used_pct === null ? '?' : Math.round(p.used_pct)} % used${fc}; ${extra}`));
  }
  if (d.portal_dump && d.portal_dump.total_bytes) {
    const pct = (100 * d.portal_dump.used_bytes) / d.portal_dump.total_bytes;
    rows.push(meter('Portal backup store', pct, `${(d.portal_dump.used_bytes / GB).toFixed(0)} of ${(d.portal_dump.total_bytes / GB).toFixed(0)} GB`));
  }
  cap.replaceChildren(...rows);
  msg.textContent = d.pool_note ? String(d.pool_note) : `Updated ${fmtWhen(d.generated_at)}`;
  drives.replaceChildren(...(d.drives ?? []).map((x: any) => h('li', null,
    h('span', { class: 's-t' }, h('b', null, String(x.name)), h('small', null, String(x.model ?? ''))),
    h('span', { class: x.healthy === false || (x.grown_defects ?? 0) > 0 ? 'res-bad' : '' },
      [x.temp_c !== null && x.temp_c !== undefined ? `${x.temp_c} °C` : '', x.healthy === false ? 'health check failed' : x.healthy ? 'healthy' : '',
        x.grown_defects ? `${x.grown_defects} defects` : ''].filter(Boolean).join(' · ')))));
  if (!drives.children.length) drives.append(h('li', null, h('span', { class: 'muted' }, 'No drive data yet.')));
}

async function backups() {
  const msg = $('bk-msg')!, list = $('bk-list')!, exp = $('exp-list')!, expMsg = $('exp-msg')!;
  let r;
  try { r = await api('/api/backups', { timeout: 15000 }); } catch { r = null; }
  if (!r || !r.ok) { msg.textContent = 'Backup data is not available right now.'; return; }
  msg.textContent = `Updated ${fmtWhen(r.data.generated_at)}`;
  const now = Date.now();
  list.replaceChildren(...(r.data.guests ?? []).map((g: any) => {
    const age = g.newest_at ? (now - Date.parse(g.newest_at)) / 36e5 : null;
    const t = g.last_restore_test;
    return h('li', null,
      h('span', { class: 's-t' }, h('b', null, `${g.name || 'Service'} (${g.vmid})`),
        h('small', null, t ? `Restore test ${t.result} ${fmtWhen(t.at)}` : 'No restore test from the portal yet')),
      h('span', { class: age === null || age > 36 ? 'res-bad' : '' }, g.newest_at ? fmtWhen(g.newest_at) : 'no backup'));
  }));
  const items: any[] = r.data.expiry ?? [];
  exp.replaceChildren(...items.map((e) => h('li', null, h('span', { class: 's-t' }, h('b', null, String(e.name)), h('small', null, String(e.expires_at ?? ''))),
    h('span', { class: typeof e.days_left === 'number' && e.days_left < 30 ? 'res-bad' : '' }, typeof e.days_left === 'number' ? `${e.days_left} days` : ''))));
  expMsg.hidden = items.length > 0;
}

storage();
backups();
setInterval(() => { if (!document.hidden) { storage(); backups(); } }, 120_000);
