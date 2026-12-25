// What acts on the whole surface: sending what is queued, deciding a plan, finishing, and opening the session.
import { post } from './api';
import * as drafts from './drafts';
import { isOld, usePending } from './entries';
import { getState, setState, useSurface, type At, type Decision, type Failure } from './page';

/** One thing the user entered and has not sent. */
export type Entry = At & {
  /** The address of the element it is about; empty for the message itself. */
  ref: string;
  /** What that element is called. */
  label: string;
  /** What was entered, in words. */
  says: string;
  /** Its element has changed or gone since. */
  old: boolean;
  /** It is why the last send was refused. */
  held: boolean;
  /** Puts other words in a message, a comment or a field. */
  edit: (words: string) => void;
  remove: () => void;
};
const same = (a: At, b: At) => a.section === b.section && a.key === b.key;
const find = (all: Entry[], at: At) => all.find((e) => same(e, at));
/** Everything that a Send without a choice would carry: the message first, then in the order of the sections. */
export function queued(): Entry[] {
  const { items, failure, finished } = getState(); const p = drafts.pending();
  const keys = Object.assign({}, ...Object.values(items).map((i) => i.keys));
  const entry = (section: At['section'], d: any, label: string, says: string): Entry => ({
    section, key: d.key, rev: d.rev, ref: d.ref, label, says, old: isOld(d, keys),
    held: !!failure?.held?.some((h) => same(h, { section, key: d.key }) && h.rev === d.rev),
    edit: (words) => {
      if (finished || section === 'answers' || section === 'ticks') return;
      if (section === 'text') drafts.setText(words); else drafts.set(section, d.key, { ...drafts.get(section, d.key), [section === 'comments' ? 'text' : 'value']: words });
    },
    remove: () => { if (!finished) drafts.set(section, d.key, null); },
  });
  return [
    ...(p.text.trim() ? [entry('text', { key: '', rev: p.textRev, ref: '' }, 'Message', p.text)] : []),
    ...p.answers.map((a) => entry('answers', a, a.label ?? a.ref, (a.labels ?? a.picks).join(', '))),
    ...p.comments.map((c) => entry('comments', c, c.quote ? `“${c.quote}”` : c.label, c.text)),
    ...p.ticks.map((t) => entry('ticks', t, t.label ?? t.ref, 'Ticked')),
    ...p.fields.map((f) => entry('fields', f, f.label ?? f.ref, String(f.value))),
  ];
}

const FINISHED = 'This surface is finished. Reopen it to send.';
const UNREACHED = 'The plugin could not be reached. What you wrote is still here; sending it again will not send it twice.';
const placeOf = ({ section, key, rev }: At): At => ({ section, key, rev });
/** Resolves to whether it went. What did not go stays queued, and `failure` says why. */
async function submit(which: (e: Entry) => boolean, plan?: Decision): Promise<boolean> {
  if (getState().finished) { setState({ failure: { message: FINISHED } }); return false; }
  const chosen = queued().filter(which);
  if (!chosen.length && !plan) return false;
  const all = drafts.pending();
  const only = (section: 'answers' | 'comments' | 'ticks' | 'fields') => all[section].filter((d) => find(chosen, { section, key: d.key }));
  const sent = { ...(find(chosen, { section: 'text', key: '' }) ? { text: all.text, textRev: all.textRev } : { text: '' }), answers: only('answers'), comments: only('comments'), ticks: only('ticks'), fields: only('fields') };
  setState({ failure: null });
  try {
    await post('submit', { ...sent, plan });
    drafts.clearSent(sent);
    return true;
  } catch (e) {
    const { message, details } = e as Error & { details?: { held?: At[] } };
    const held = (details?.held ?? []).map((h) => placeOf(find(chosen, h) ?? h));
    const keys = chosen.filter((c) => !held.some((h) => same(h, c))).map(placeOf);
    const what = !plan ? 'Send' : plan.action === 'approve' ? 'Approve' : 'Send back';
    const retry = held.length ? (keys.length || plan ? { label: `${what} without ${held.length > 1 ? 'these' : 'this'}`, keys, plan } : undefined) : plan ? undefined : { label: 'Send again', keys };
    setState({ failure: { message: e instanceof TypeError ? UNREACHED : message, held, retry } });
    return false;
  }
}
/** Over once the user has changed what it names, or nothing of what it could send is left. */
function isOver({ held = [], retry }: Failure) {
  const all = queued();
  return held.some((h) => find(all, h)?.rev !== h.rev) || (!!retry && !retry.plan && !retry.keys.some((k) => find(all, k)));
}
/** Why the last thing the user did was refused, until it is over. */
export function useFailure(): Failure | null {
  usePending();
  const failure = useSurface((s) => s.failure);
  return failure && !isOver(failure) ? failure : null;
}

/** For components: see `@surface/kit`. An event is no choice: `onClick={send}` passes one. */
export const send = (which?: (entry: Entry) => boolean): Promise<boolean> => submit(typeof which === 'function' ? which : () => true);
/** Decides the plan; everything queued goes along as notes. */
export const decide = (plan: Decision) => submit(() => true, plan);
/** Sends what the last refusal left to send. */
export async function retry() {
  const again = getState().failure?.retry;
  return again ? submit((e) => again.keys.some((k) => same(k, e)), again.plan) : false;
}

const act = (route: string) => { setState({ failure: null }); return post(route).then(() => {}, (e) => setState({ failure: { message: e.message } })); };
export const finish = () => act('finish');
export const reopen = () => act('reopen');
export const openSession = (id?: string | null) => setState({ dialog: id === null ? null : typeof id === 'string' ? id : getState().session });
export function showList() { history.pushState(null, '', '.'); dispatchEvent(new PopStateEvent('popstate')); }
