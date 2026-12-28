// What acts on the whole surface: sending what is queued, deciding a plan, finishing, and opening the session.
import { post } from './api';
import * as drafts from './drafts';
import { calledOf, isOld, pending, usePending } from './entries';
import { isJudged, itemOf, placed, waitsAt } from '../../../shared/names.js';
import { sentValues } from './values';
import { getState, setState, subscribe as watchPage, useSurface, type At, type Decision, type Refusal } from './page';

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
  /** It is why a send was refused. */
  held: boolean;
  /** It is not sent now, since what it is about waits for its data. */
  waits: boolean;
  /** It answers the conductor's AskUserQuestion. */
  asked: boolean;
  /** Puts other words in a message, a comment or a field. */
  edit: (words: string) => void;
  remove: () => void;
};
/** The same entry in the same version. */
const same = (a: At, b: At) => a.section === b.section && a.key === b.key && a.rev === b.rev;
const has = (list: At[], e: At) => list.some((x) => same(x, e));
/** Everything that a Send without a choice would carry: the message first, then in the order of the sections. */
export function queued(p: Omit<drafts.Pending, 'textRev'> & { textRev?: string } = pending()): Entry[] {
  const { items, refusals, finished } = getState();
  const at = (d: any) => placed(d, items[itemOf(d.ref)]?.keys);
  const entry = (section: At['section'], d: any, label: string, says: string): Entry => ({
    section, key: d.key, rev: d.rev, ref: at(d).ref, label, says, old: isOld(section, d, items[itemOf(d.ref)] ?? { keys: {}, entries: {} }),
    held: refusals.some((r) => has(r.held, { section, key: d.key, rev: d.rev })), asked: d.question !== undefined, waits: d.question === undefined && isJudged(section, d) && waitsAt(items, d.ref),
    edit: (words) => {
      if (finished || section === 'answers' || section === 'ticks') return;
      if (section === 'text') drafts.setText(words); else drafts.set(section, d.key, { ...drafts.get(section, d.key), [section === 'comments' ? 'text' : 'value']: words });
    },
    remove: () => { if (!finished) drafts.set(section, d.key, null); },
  });
  return [
    ...(p.text.trim() ? [entry('text', { key: '', rev: p.textRev, ref: '' }, 'Message', p.text)] : []),
    ...p.answers.map((a) => entry('answers', a, a.label ?? a.ref, [...(a.labels ?? a.picks), ...(a.words ? [a.words] : [])].join(', '))),
    ...p.comments.map((c) => entry('comments', c, calledOf(c) ?? at(c).label, c.text)),
    ...p.ticks.map((t) => entry('ticks', t, t.label ?? t.ref, 'Ticked')),
    ...p.fields.map((f) => entry('fields', f, f.label ?? f.ref, String(f.value))),
  ];
}

/** What is not sent: picks whose field, or what was picked, is no longer there, answers to a question that is no longer open, and what waits with its item or part. */
const goneNow = () => { const { gone, kept } = pending(); return queued({ text: '', comments: [], ticks: kept.ticks, answers: [...kept.answers, ...gone.answers], fields: [...kept.fields, ...gone.fields] }); };
export const useGone = (): Entry[] => { useQueued(); return goneNow(); };
export const useQueued = (): Entry[] => { usePending(); useSurface((s) => [s.refusals, s.finished, Object.values(s.items).map((i) => i.keys)]); return queued(); };

/** A refusal as it stands now. `entries` and `decision`: what of it has still not arrived; `rest`: what `label` would send. */
export type Standing = { id: number; message: string; unsure: boolean; entries: Entry[]; decision?: { label: string; says: string }; label?: string; rest: Entry[] };
/** Whether the decision could still be missed: nobody made one here, and the plan is the one it was about. That cc has stopped waiting,
 *  as it does after any message, does not make it arrive. */
const missing = (d: Decision) => { const p = getState().plans[d.item]; return p?.toolUseId === d.toolUseId && p.key === d.key && !p.decided; };
function standing(r: Refusal, all: Entry[]): Standing | null {
  if (getState().finished && (r.at.length || r.plan)) return null; // it names what was not sent; it is there again after Reopen
  // One that the refusal was about may be listed as not sent by now: it is named all the same.
  const entries = [...all, ...goneNow().filter((e) => e.held)].filter((e) => has(r.at, e)); const held = entries.filter((e) => e.held);
  const what = !r.plan ? 'Send' : r.plan.action === 'approve' ? 'Approve' : 'Send back';
  const decision = r.plan && !r.over && missing(r.plan) ? { label: what, says: getState().items[itemOf(r.plan.item)]?.title ?? r.plan.item } : undefined;
  // What names nothing, such as why a plan could not be decided, stands until it is dismissed or something else is sent.
  if (!entries.length && !decision && (r.later || (!r.over && (r.at.length || r.plan)))) return null;
  const message = !r.unsure && (r.later || (r.held.length && !held.length)) ? 'Not sent yet:' : r.message;
  const rest = (held.length && (r.plan || r.all) ? all : entries).filter((e) => !e.held);
  const label = r.unsure || getState().finished ? undefined
    : held.length ? (rest.length || r.plan ? `${what} without ${held.length > 1 ? 'these' : 'this'}` : undefined)
      : rest.length && !r.plan ? 'Send again' : undefined;
  return { id: r.id, message, unsure: !!r.unsure, entries, decision, label, rest };
}
export function useRefusals(): Standing[] {
  const all = useQueued();
  useSurface((s) => Object.entries(s.plans).map(([item, p]) => [p.toolUseId, p.key, p.decided, s.items[itemOf(item)]?.title])); // what `standing` judges by
  return useSurface((s) => s.refusals).flatMap((r) => standing(r, all) ?? []);
}
let lastId = 0;
/** Says that something other than a send was refused, in place of the last such word; null: it is being tried again. */
export const say = (message: string | null) => setState({ refusals: [...getState().refusals.filter((r) => r.at.length || r.plan), ...(message ? [{ id: ++lastId, message, at: [], held: [] }] : [])] });
/** Lets go of what no entry of the queue stands for: the decision, or the message itself. */
export const dismiss = (id: number) => setState({ refusals: getState().refusals.flatMap((r) => (r.id !== id ? r : r.at.length ? { ...r, plan: undefined, over: undefined } : [])) });
/** What is tried again is no longer refused. All else that did not arrive stays so. */
function trying(chosen: At[], plan?: Decision) {
  say(null);
  setState({ refusals: getState().refusals.flatMap((r) => {
    const at = r.at.filter((a) => !has(chosen, a)); const decision = plan ? undefined : r.plan;
    return at.length || decision ? [{ ...r, at, plan: decision }] : [];
  }) });
}
function refused(r: Omit<Refusal, 'id'>) {
  // Presses that fail for the same reason are told once, and sent again together.
  const alike = r.held.length || r.plan || r.unsure ? undefined : getState().refusals.find((x) => x.message === r.message && !x.held.length && !x.plan && !x.unsure && x.at.length);
  if (alike) setState({ refusals: getState().refusals.map((x) => (x === alike ? { ...x, at: [...x.at.filter((a) => !has(r.at, a)), ...r.at], later: false } : x)) });
  else setState({ refusals: [...getState().refusals, { id: ++lastId, ...r }] });
}

/** The versions of the answers to the AskUserQuestion that are on their way right now. */
const going = new Set<string>();
/** An answer that may have arrived is done once cc reports an answer to its question. */
function done() {
  for (const [id, d] of Object.entries(drafts.all('answers'))) if (d.tried && !going.has(drafts.stored('answers', id)!.rev) && getState().ask.said[id]) drafts.set('answers', id, null);
}
watchPage(done); drafts.subscribe(done);

const FINISHED = 'This surface is finished. Reopen it to send.';
const UNREACHED = 'The plugin could not be reached. What you wrote is still here; sending it again will not send it twice.';
/** Resolves to whether it went. What did not go stays queued, marked as refused. */
async function submit(chosen: Entry[], { plan, all: everything }: { plan?: Decision; all?: boolean } = {}): Promise<boolean> {
  if (getState().finished) { say(FINISHED); return false; }
  if (!chosen.length && !plan) return false;
  const at = chosen.map(({ section, key, rev }): At => ({ section, key, rev }));
  const all = pending();
  const only = (section: 'answers' | 'comments' | 'ticks' | 'fields') => all[section].filter((d) => has(at, { section, key: d.key, rev: d.rev }));
  const sent = { ...(at.some((a) => a.section === 'text') ? { text: all.text, textRev: all.textRev } : { text: '' }), answers: only('answers'), comments: only('comments'), ticks: only('ticks'), fields: only('fields') };
  const keep = sentValues(sent.fields); const told = everything || plan ? goneNow().filter((e) => !e.waits) : [];
  // Until it is confirmed, an answer to the AskUserQuestion may have arrived, also for a page that is loaded anew.
  const answers = sent.answers.filter((d) => d.question !== undefined);
  for (const d of answers) { going.add(d.rev); drafts.tried(d.key, d.rev, true); }
  const arrived = () => { for (const d of answers) going.delete(d.rev); done(); };
  trying(at, plan);
  try {
    const { left = [] } = await post('submit', { ...sent, plan }) as { left?: At[] }; const isOut = (section: At['section']) => (d: { key: string }) => left.some((l) => l.section === section && l.key === d.key); const went = (section: 'answers' | 'ticks' | 'fields') => sent[section].filter((d) => !isOut(section)(d));
    keep(new Set(sent.fields.filter(isOut('fields')).map((f) => f.key))); drafts.clearSent({ ...sent, answers: went('answers'), ticks: went('ticks'), fields: went('fields') });
    const { pointed, before } = getState(); const open = sent.comments.find((c) => c.key === pointed);
    if (open && before) setState({ before: drafts.leftOf('comments', before, open.rev, open.text) }); // a cancel restores no more than is left of it
    for (const e of goneNow()) if (has(told, e) && !e.waits) e.remove(); // the user could see that these are not sent
    setState({ refusals: getState().refusals.map((r) => ({ ...r, later: true })) });
    arrived();
    return true;
  } catch (e) {
    const { message, code, details } = e as Error & { code?: string; details?: { held?: At[] } };
    // Only a refusal says that it did not arrive.
    if (code !== 'UNSURE' && !(e instanceof TypeError)) for (const d of answers) drafts.tried(d.key, d.rev, false);
    arrived();
    const held = at.filter((a) => details?.held?.some((h) => h.section === a.section && h.key === a.key));
    refused({ message: e instanceof TypeError ? UNREACHED : message, at, held, plan, over: !!plan && code === 'STALE' && !held.length, all: everything, unsure: code === 'UNSURE' });
    return false;
  }
}

/** For components: see `@surface/kit`. An event is no choice: `onClick={send}` passes one. */
export const send = (which?: (entry: Entry) => boolean): Promise<boolean> => (typeof which === 'function' ? submit(queued().filter(which)) : submit(queued(), { all: true }));
/** Decides the plan; everything queued goes along as notes. */
export const decide = (plan: Decision) => submit(queued(), { plan });
/** Does what the button of a refusal says, with what is queued now. */
export async function retry(id: number) {
  const r = getState().refusals.find((x) => x.id === id); const now = r && standing(r, queued());
  return now?.label ? submit(now.rest, r) : false;
}

const act = (route: string) => { say(null); return post(route).then(() => {}, (e) => say(e instanceof TypeError ? 'The plugin could not be reached.' : e.message)); };
export const finish = () => act('finish');
export const reopen = () => act('reopen');
/** Reads the files on other Systems now. */
export const refresh = () => act('refresh');
export const openSession = (id?: string | null) => setState({ dialog: id === null ? null : typeof id === 'string' ? id : getState().session });
export function showList() { history.pushState(null, '', '.'); dispatchEvent(new PopStateEvent('popstate')); }
