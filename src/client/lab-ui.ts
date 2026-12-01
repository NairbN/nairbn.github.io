// v2.1a lab action controls on Overview (quick actions) and Services (the service sheet). Inert unless
// FLAGS.quickActions is on AND the backend says actions are enabled AND Brian is signed in.
import { FLAGS } from '../lib/flags';
import { h } from './dom';
import { actionButtons, snapshotsBlock, loadGuests, runAction, guestRun, quietRun, type LabGuest } from './lab';
import type { SessionInfo } from './portal';

let signedIn = false;

async function guests(fresh = false): Promise<{ list: LabGuest[]; enabled: boolean } | null> {
  const r = await loadGuests(fresh);
  if (!r || !r.ok || !Array.isArray(r.data?.guests)) return null;
  return { list: r.data.guests, enabled: !!r.data.actions_enabled };
}

// ---- service sheet ---------------------------------------------------------------------------------
async function onGuest(vmid: number) {
  const body = document.getElementById('panel-body');
  if (!body || !signedIn) return;
  const d = await guests(true);
  const g = d?.list.find((x) => x.vmid === vmid);
  if (!d || !g || !body.isConnected) return;
  const sec = h('section', { class: 'lab-panel', 'aria-labelledby': `acts-${vmid}` }, h('h4', { id: `acts-${vmid}` }, 'Actions'));
  if (!d.enabled) sec.append(h('p', { class: 'muted small' }, 'Lab actions are switched off on the control service.'));
  else if (!g.actions.length) sec.append(h('p', { class: 'muted small' }, g.vmid === 142 ? 'superlab is shown for status only. It can only be stopped while it runs.' : 'This one is shown for status only.'));
  else {
    if (g.busy_job) sec.append(h('p', { class: 'muted small' }, 'A job for this service is still running.'));
    sec.append(actionButtons(g, () => onGuest(vmid)));
  }
  body.append(sec);
  if (d.enabled && g.managed) {
    const snaps = await snapshotsBlock(g);
    if (snaps && body.contains(sec)) body.append(snaps);
  }
}

// ---- overview quick actions -----------------------------------------------------------------------------
function pickGuest(title: string, action: string, list: LabGuest[]) {
  const dlg = document.getElementById('lab-sheet') as HTMLDialogElement | null;
  if (!dlg) return;
  const choices = list.filter((g) => g.actions.some((a) => a.action === action && a.enabled) && !g.busy_job);
  document.getElementById('ls-title')!.textContent = title;
  document.getElementById('ls-summary')!.textContent = choices.length ? 'Choose a service.' : 'No service offers this right now.';
  document.getElementById('ls-note')!.hidden = true;
  document.getElementById('ls-error')!.hidden = true;
  const go = document.getElementById('ls-go') as HTMLButtonElement;
  go.hidden = true;
  const close = () => { go.hidden = false; dlg.close(); };
  document.getElementById('ls-body')!.replaceChildren(h('div', { class: 'lab-acts', role: 'group', 'aria-label': title }, ...choices.map((g) => {
    const a = g.actions.find((x) => x.action === action)!;
    return h('button', { type: 'button', class: 'btn-ghost lab-act', onClick: () => { close(); runAction(guestRun(g, a)); } },
      h('span', null, g.name), a.tier >= 2 ? h('small', null, 'Face ID + name') : null);
  })));
  const cancel = document.getElementById('ls-cancel')!;
  const onCancel = () => { cancel.removeEventListener('click', onCancel); close(); };
  cancel.addEventListener('click', onCancel);
  dlg.addEventListener('close', () => { go.hidden = false; cancel.removeEventListener('click', onCancel); }, { once: true });
  dlg.showModal();
}

async function quick() {
  const host = document.getElementById('quick');
  const sec = host?.closest<HTMLElement>('[data-card="quick"]');
  if (!host || !sec) return;
  const d = await guests();
  if (!d || !d.enabled) return;
  const btn = (title: string, sub: string, onClick?: () => void, disabled = false) =>
    h('button', { type: 'button', class: 'plate qa', disabled, onClick }, h('b', null, title), h('small', null, sub));
  host.replaceChildren(
    btn('Restart', 'Pick a service', () => guests(true).then((x) => x && pickGuest('Restart', 'guest.restart', x.list))),
    btn('Snapshot', 'Pick a service', () => guests(true).then((x) => x && pickGuest('Snapshot now', 'guest.snapshot', x.list))),
    btn('Quiet mode', 'Pause alerts for a while', () => runAction(quietRun())),
    btn('Pause DNS', 'Coming in v2.1b', undefined, true));
  sec.hidden = false;
}

if (FLAGS.quickActions) {
  document.addEventListener('portal:session', (e) => {
    signedIn = (e as CustomEvent<SessionInfo>).detail?.state === 'in';
    if (signedIn) quick();
  });
  document.addEventListener('portal:guest', (e) => { onGuest(Number((e as CustomEvent).detail?.id)); });
}
