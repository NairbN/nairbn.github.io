// Jobs page (brian/flynn-homelab#5): recent jobs (read-only, open = job sheet); with quick actions on, quiet mode,
// paused alerts (end early) and "silence one alert". DOM APIs only.
import { api } from './api';
import { h, fmtWhen } from './dom';
import { FLAGS } from '../lib/flags';
import { runAction, showJob, quietRun, quietEndRun, type Job } from './lab';

const $ = (id: string) => document.getElementById(id);
const STATE: Record<string, string> = { queued: 'Queued', running: 'Running', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };

async function loadJobs() {
  const msg = $('jobs-msg'), list = $('jobs-list');
  if (!msg || !list) return;
  let r;
  try { r = await api<{ items: Job[] }>('/api/jobs?limit=30'); } catch { r = null; }
  if (!r || !r.ok) { msg.textContent = r?.status === 401 ? 'Sign in to see jobs.' : 'Jobs are not available right now.'; return; }
  const items = r.data.items ?? [];
  msg.textContent = items.length ? '' : 'No jobs yet.';
  msg.hidden = !!items.length;
  list.replaceChildren(...items.map((j) => h('li', null, h('button', { type: 'button', onClick: () => showJob(j), 'aria-label': `${j.summary || j.label}, ${STATE[j.state] ?? j.state}` },
    h('span', { class: 's-t' }, h('b', null, j.summary || j.label), h('small', null, j.message || fmtWhen(j.created_at))),
    h('span', { class: j.state === 'failed' ? 'res-bad' : j.state === 'done' ? 'res-ok' : '' }, STATE[j.state] ?? j.state)))));
}

async function loadAlerts() {
  if (!FLAGS.quickActions) return;
  let r;
  try { r = await api('/api/alerts'); } catch { r = null; }
  const qmsg = $('quiet-msg')!;
  if (!r || !r.ok) { qmsg.textContent = 'Alert data is not available right now.'; return; }
  const q = r.data.quiet ?? {};
  qmsg.textContent = q.active ? `On until ${new Date(q.until).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}: ${q.count} alerts silenced.` : 'Off. Every alert reaches you.';
  ($('quiet-end') as HTMLButtonElement).hidden = !q.active;
  ($('quiet-start') as HTMLButtonElement).textContent = q.active ? 'Restart quiet mode' : 'Start quiet mode';
  const sil: any[] = r.data.silences ?? [];
  $('sil-empty')!.hidden = sil.length > 0;
  $('sil-list')!.replaceChildren(...sil.map((s) => h('li', null,
    h('span', { class: 's-t' }, h('b', null, String(s.label || s.rule_uid)), h('small', null, `${s.kind === 'maint' ? 'Maintenance' : 'Paused'} until ${new Date(s.ends_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`)),
    h('button', { type: 'button', class: 'btn-ghost btn-sm', 'aria-label': `End the silence on ${s.label || s.rule_uid}`, onClick: () => runAction({ action: 'silence.end', target: String(s.id), title: 'End silence', summary: `Turn ${s.label || s.rule_uid} back on now.`, tier: 1, faceid: false }) }, 'End'))));
  const rules: any[] = (r.data.rules ?? []).filter((x: any) => !x.protected);
  $('rules-list')!.replaceChildren(...rules.map((x) => {
    const broad = x.uid === 'hank-service-down' || x.uid === 'hank-target-down';
    const run = (m: number) => runAction({ action: 'alert.silence', target: String(x.uid), title: 'Silence alert', summary: `Silence “${x.title || x.uid}” for ${m === 60 ? '1 hour' : '1 day'}.`,
      tier: broad ? 2 : 1, faceid: broad, confirm: broad ? String(x.uid) : '', params: { minutes: m },
      note: broad ? 'This silences every monitor or target this rule covers.' : undefined });
    return h('li', null, h('span', { class: 's-t' }, h('b', null, String(x.title || x.uid)), h('small', null, x.silenced_until ? `Silenced until ${fmtWhen(x.silenced_until)}` : String(x.group ?? ''))),
      h('span', { class: 'acts' }, h('button', { type: 'button', class: 'btn-ghost btn-sm', 'aria-label': `Silence ${x.title || x.uid} for 1 hour`, onClick: () => run(60) }, '1 h'),
        h('button', { type: 'button', class: 'btn-ghost btn-sm', 'aria-label': `Silence ${x.title || x.uid} for 1 day`, onClick: () => run(1440) }, '1 day')));
  }));
}

if (FLAGS.quickActions) {
  $('quiet-start')?.addEventListener('click', () => runAction(quietRun()));
  $('quiet-end')?.addEventListener('click', () => runAction(quietEndRun()));
}
document.addEventListener('lab:job', () => { loadJobs(); loadAlerts(); });
loadJobs();
loadAlerts();
setInterval(() => { if (!document.hidden) { loadJobs(); loadAlerts(); } }, 30_000);
const id = new URLSearchParams(location.search).get('id');
if (id && /^\d+$/.test(id)) api<{ job: Job }>(`/api/jobs/${id}`).then((r) => { if (r.ok && r.data?.job) showJob(r.data.job); }).catch(() => null);
