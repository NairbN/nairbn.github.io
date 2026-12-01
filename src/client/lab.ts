// v2.1a lab actions (brian/flynn-homelab#5). Contract: system/lab-portal/v2/API.md "v2.1a" in flynn-homelab.
// One flow for every action: action sheet (what, tier, note, typed name for Tier 2, duration, free space) ->
// Face ID step-up when needed -> POST /api/actions -> job sheet polling /api/jobs/<id>.
// Everything from the API reaches the page through textContent (dom.h), never innerHTML. Same-origin only.
import { api, errText, Offline, type Res } from './api';
import { stepUp } from './stepup';
import { h, toast, segmented, fmtWhen } from './dom';
import { FLAGS } from '../lib/flags';

export interface LabAction { action: string; label: string; tier: number; faceid: boolean; confirm: string; enabled: boolean; note: string }
export interface LabGuest { vmid: number; name: string; type: string; status: string; managed: boolean; snapshot_mode: string; busy_job: number | null; actions: LabAction[] }
export interface Job { id: number; action: string; label: string; summary: string; target_name: string; tier: number; state: string; steps: { label: string; state: string }[]; created_at: string; finished_at: string | null; message: string; cancellable: boolean }
interface Guests { guests: LabGuest[]; actions_enabled: boolean; catalog: any }

const GB = 1024 ** 3;
export const MAINT_CHOICES: [number, string][] = [[30, '30 min'], [60, '1 h'], [120, '2 h'], [240, '4 h']];
export const QUIET_CHOICES: [number, string][] = [[60, '1 h'], [120, '2 h'], [240, '4 h'], [480, '8 h'], [1440, '24 h']];
const QUIET_T1_MAX = 240;
const DANGER = new Set(['guest.stop', 'superlab.stop', 'guest.rollback', 'guest.maintenance.start', 'infra.restart']);

let guestsP: Promise<Res<Guests> | null> | null = null;
export function loadGuests(fresh = false): Promise<Res<Guests> | null> {
  if (fresh || !guestsP) guestsP = api<Guests>('/api/lab/guests', { timeout: 10000 }).catch(() => null);
  return guestsP;
}

const el = (id: string) => document.getElementById(id);

export interface Run {
  action: string; target: string; title: string; summary: string; tier: number; faceid: boolean; confirm?: string; note?: string;
  params?: Record<string, unknown>; minutes?: { choices: [number, string][]; value: number; t2Above?: number; t2Confirm?: string };
  preview?: () => Promise<{ text: string; allowed: boolean } | null>;
}

/** Open the action sheet; resolves with the queued job or null. */
export async function runAction(run: Run): Promise<Job | null> {
  const dlg = el('lab-sheet') as HTMLDialogElement | null;
  if (!dlg) return null;
  const body = el('ls-body')!, err = el('ls-error')!, go = el('ls-go') as HTMLButtonElement, cancel = el('ls-cancel') as HTMLButtonElement;
  el('ls-title')!.textContent = run.title;
  el('ls-summary')!.textContent = run.summary;
  el('ls-note')!.textContent = run.note ?? '';
  el('ls-note')!.hidden = !run.note;
  err.hidden = true;
  let minutes = run.minutes?.value ?? 0;
  const tierNow = () => (run.minutes?.t2Above && minutes > run.minutes.t2Above ? 2 : run.tier);
  const confirmWord = () => (tierNow() >= 2 ? (run.confirm || run.minutes?.t2Confirm || '') : '');
  const typed = h('input', { class: 'field', id: 'ls-typed', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-describedby': 'ls-typed-h' }) as HTMLInputElement;
  const typedWrap = h('div', { class: 'ls-typed' }, h('label', { for: 'ls-typed', id: 'ls-typed-l' }, ''), typed, h('small', { id: 'ls-typed-h', class: 'muted' }, 'Typing the name makes sure this is the right one.'));
  const tierEl = h('p', { class: 'tier', id: 'ls-tier' });
  const previewEl = h('p', { class: 'ls-preview', role: 'status' });
  const refresh = () => {
    const t = tierNow(), w = confirmWord();
    tierEl.textContent = t >= 2 ? 'Tier 2: Face ID and the typed name' : run.faceid ? 'Needs Face ID' : 'Tier 1: one tap';
    tierEl.setAttribute('data-t', String(t));
    typedWrap.hidden = !w;
    (typedWrap.firstChild as HTMLElement).textContent = `Type “${w}” to confirm`;
    go.textContent = t >= 2 || run.faceid ? 'Continue with Face ID' : run.title;
    go.classList.toggle('btn-danger', DANGER.has(run.action));
  };
  const kids: Node[] = [tierEl];
  if (run.minutes) kids.push(h('div', { class: 'ls-dur' }, h('b', { id: 'ls-dur-l' }, 'How long'),
    segmented(run.minutes.choices.map(([v, t]) => [String(v), t]), String(minutes), 'How long', (v) => { minutes = Number(v); refresh(); })));
  if (run.preview) kids.push(previewEl);
  kids.push(typedWrap);
  body.replaceChildren(...kids);
  refresh();
  go.disabled = false;
  if (run.preview) {
    go.disabled = true;
    previewEl.textContent = 'Checking free space…';
    run.preview().then((p) => { previewEl.textContent = p ? p.text : 'Free space could not be checked.'; go.disabled = !(p && p.allowed); });
  }
  const params = (): Record<string, unknown> => {
    const p: Record<string, unknown> = { ...(run.params ?? {}) };
    if (run.minutes) p.minutes = minutes;
    const w = confirmWord();
    if (w) p.confirm = typed.value.trim().toLowerCase();
    return p;
  };
  const ok = await new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (v: boolean) => { if (done) return; done = true; go.removeEventListener('click', onGo); cancel.removeEventListener('click', onCancel); dlg.removeEventListener('cancel', onCancel); dlg.close(); resolve(v); };
    const onCancel = (e?: Event) => { e?.preventDefault(); finish(false); };
    const onGo = () => {
      const w = confirmWord();
      if (w && typed.value.trim().toLowerCase() !== w) { err.textContent = `Type “${w}” exactly to continue.`; err.hidden = false; typed.focus(); return; }
      finish(true);
    };
    go.addEventListener('click', onGo); cancel.addEventListener('click', onCancel); dlg.addEventListener('cancel', onCancel);
    dlg.showModal();
  });
  if (!ok) return null;
  const p = params();
  let token: string | undefined;
  if (tierNow() >= 2 || run.faceid) {
    const t = await stepUp(run.action, run.target, p);
    if (!t) return null;
    token = t;
  }
  let r: Res;
  try { r = await api('/api/actions', { body: { action: run.action, target: run.target, params: p }, stepup: token, timeout: 20000 }); }
  catch (e) { toast(e instanceof Offline ? 'The control service is offline.' : 'The action could not be sent.', 'bad'); return null; }
  if (r.status !== 202 || !r.data?.job) { toast(errText(r, 'The action was refused.'), 'bad'); return null; }
  showJob(r.data.job as Job);
  document.dispatchEvent(new CustomEvent('lab:job', { detail: r.data.job }));
  return r.data.job as Job;
}

/** A guest action from GET /api/lab/guests as a Run. */
export function guestRun(g: LabGuest, a: LabAction, extra: Partial<Run> = {}): Run {
  const run: Run = { action: a.action, target: String(g.vmid), title: a.label, summary: `${a.label} ${g.name}`, tier: a.tier, faceid: a.faceid, confirm: a.confirm, note: a.note, ...extra };
  if (a.action === 'guest.maintenance.start') {
    run.minutes = { choices: MAINT_CHOICES, value: 60 };
    run.summary = `Maintenance on ${g.name}: snapshot, silence its alerts, then stop.`;
  }
  if (a.action === 'guest.backup' || (g.snapshot_mode === 'vzdump' && (a.action === 'guest.snapshot' || a.action === 'guest.stop'))) {
    run.preview = () => backupPreview(g.vmid);
  }
  if (a.action === 'guest.backup') run.summary = `Back up ${g.name} to the portal backup store (only the newest copy is kept).`;
  if (a.action === 'guest.restore_test') run.summary = `Restore the newest backup of ${g.name} into a scratch copy with no network, boot it, then remove it.`;
  return run;
}

async function backupPreview(vmid: number): Promise<{ text: string; allowed: boolean } | null> {
  try {
    const r = await api(`/api/lab/guests/${vmid}/backup-preview`, { timeout: 10000 });
    if (!r.ok || !r.data) return null;
    const d = r.data;
    const pool = typeof d.pool_ratio_after === 'number' ? `, pool ${Math.round(d.pool_ratio_after * 100)} % after` : '';
    const base = `About ${(d.estimate_bytes / GB).toFixed(1)} GB; ${(d.dump_free_bytes / GB).toFixed(0)} GB free in the backup store${pool}.`;
    return { text: d.allowed ? base : `${base} Not possible now: ${String(d.reason ?? 'no room')}.`, allowed: !!d.allowed };
  } catch { return null; }
}

// ---- job sheet ----------------------------------------------------------------------------------
const STATE_TEXT: Record<string, string> = { queued: 'Queued', running: 'Running', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
let pollTimer: number | undefined;

export function jobStepsEl(job: Job): HTMLElement {
  return h('ol', { class: 'job-steps' }, ...job.steps.map((s) => h('li', { 'data-s': s.state },
    h('span', { class: 'js-dot', 'aria-hidden': 'true' }), h('span', null, s.label), h('span', { class: 'sr-only' }, ` (${s.state})`))));
}

export function showJob(job: Job) {
  const dlg = el('job-sheet') as HTMLDialogElement | null;
  if (!dlg) return;
  const render = (j: Job) => {
    el('js-title')!.textContent = j.summary || j.label;
    const st = el('js-state')!;
    st.textContent = `${STATE_TEXT[j.state] ?? j.state}${j.finished_at ? ` · ${fmtWhen(j.finished_at)}` : ''}`;
    st.setAttribute('data-s', j.state);
    el('js-steps')!.replaceChildren(...jobStepsEl(j).childNodes);
    el('js-msg')!.textContent = j.message || '';
    (el('js-cancel') as HTMLButtonElement).hidden = !(FLAGS.quickActions && j.cancellable);
    (el('js-cancel') as HTMLButtonElement).dataset.id = String(j.id);
  };
  render(job);
  if (!dlg.open) dlg.showModal();
  window.clearTimeout(pollTimer);
  // Poll with backoff (2 s, 4 s, 8 s, then every 15 s); stop on close, on a final state, or after 3 refusals.
  let delay = 2000, refused = 0;
  const again = () => { pollTimer = window.setTimeout(poll, delay); delay = Math.min(delay * 2, 15000); };
  const poll = async () => {
    if (!dlg.open) return;
    try {
      const r = await api<{ job: Job }>(`/api/jobs/${job.id}`);
      if (r.ok && r.data?.job) {
        refused = 0;
        render(r.data.job);
        if (r.data.job.state === 'queued' || r.data.job.state === 'running') again();
        else document.dispatchEvent(new CustomEvent('lab:job', { detail: r.data.job }));
        return;
      }
      if (r.status >= 400 && r.status < 500 && ++refused >= 3) {
        el('js-msg')!.textContent = r.status === 401 ? 'Signed out: sign in again to follow this job.' : 'This job can no longer be followed here. See Jobs for its result.';
        return;
      }
    } catch { /* offline: retry with backoff */ }
    again();
  };
  if (job.state === 'queued' || job.state === 'running') again();
}

function initJobSheet() {
  const dlg = el('job-sheet') as HTMLDialogElement | null;
  if (!dlg || dlg.dataset.ready) return;
  dlg.dataset.ready = '1';
  el('js-close')?.addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => window.clearTimeout(pollTimer));
  const cancelBtn = el('js-cancel') as HTMLButtonElement | null;
  if (!FLAGS.quickActions) { if (cancelBtn) cancelBtn.hidden = true; return; }  // cancelling is a lab action
  cancelBtn?.addEventListener('click', async (e) => {
    const id = (e.currentTarget as HTMLElement).dataset.id;
    if (!id) return;
    try {
      const r = await api(`/api/jobs/${encodeURIComponent(id)}/cancel`, { body: {} });
      if (r.ok && r.data?.job) { showJob(r.data.job); toast('Job cancelled'); } else toast(errText(r, 'It already started.'), 'bad');
    } catch { toast('The control service is offline.', 'bad'); }
  });
}
initJobSheet();

// ---- guest actions block (services panel) --------------------------------------------------------
export function actionButtons(g: LabGuest, onDone?: () => void): HTMLElement {
  const usable = g.actions.filter((a) => a.action !== 'guest.rollback');
  const wrap = h('div', { class: 'lab-acts', role: 'group', 'aria-label': `Actions for ${g.name}` });
  for (const a of usable) {
    const tierTxt = a.tier >= 2 ? 'Face ID + name' : a.faceid ? 'Face ID' : '';
    wrap.append(h('button', {
      type: 'button', class: `btn-ghost lab-act${DANGER.has(a.action) ? ' btn-danger' : ''}`, disabled: !a.enabled || !!g.busy_job,
      title: a.enabled ? undefined : a.note,
      onClick: async () => { const j = await runAction(guestRun(g, a)); if (j && onDone) onDone(); },
    }, h('span', null, a.label), tierTxt ? h('small', null, tierTxt) : null));
  }
  return wrap;
}

export async function snapshotsBlock(g: LabGuest): Promise<HTMLElement | null> {
  const rb = g.actions.find((a) => a.action === 'guest.rollback');
  let r: Res;
  try { r = await api(`/api/lab/guests/${g.vmid}/snapshots`, { timeout: 10000 }); } catch { return null; }
  if (!r.ok || !Array.isArray(r.data?.snapshots)) return null;
  const snaps: any[] = r.data.snapshots;
  const list = snaps.length ? h('ul', { class: 'snaps' }, ...snaps.slice(0, 12).map((s) => h('li', null,
    h('span', { class: 's-t' }, h('b', null, String(s.name)), h('small', null,
      [s.created_at ? fmtWhen(s.created_at) : '', s.portal ? (s.kept ? 'portal, kept by cleanup' : 'portal, removed by the next cleanup') : 'made outside the portal'].filter(Boolean).join(' · '))),
    rb && rb.enabled ? h('button', { type: 'button', class: 'btn-ghost btn-sm btn-danger', 'aria-label': `Roll back ${g.name} to ${s.name}`,
      onClick: () => runAction(guestRun(g, rb, { summary: `Roll back ${g.name} to ${s.name}. A pre-rollback snapshot is taken first.`, params: { snap: String(s.name) } })) }, 'Roll back') : null)))
    : h('p', { class: 'muted small' }, g.snapshot_mode === 'vzdump' ? 'No snapshots: this one is backed up to the portal backup store instead.' : 'No snapshots yet.');
  return h('section', { class: 'lab-snaps', 'aria-labelledby': `snaps-${g.vmid}` }, h('h4', { id: `snaps-${g.vmid}` }, 'Snapshots'), list);
}

// ---- quiet mode ------------------------------------------------------------------------------------
export function quietRun(): Run {
  return { action: 'quiet.start', target: 'all', title: 'Quiet mode', summary: 'Silence every alert for a while. Security alerts (audit chain, sign-in failures) stay on.',
    tier: 1, faceid: false, minutes: { choices: QUIET_CHOICES, value: 60, t2Above: QUIET_T1_MAX, t2Confirm: 'quiet' },
    note: 'Up to 4 h is one tap; longer asks for Face ID and the word “quiet”.' };
}
export const quietEndRun = (): Run => ({ action: 'quiet.end', target: 'all', title: 'End quiet mode', summary: 'Turn every alert back on now.', tier: 1, faceid: false });
