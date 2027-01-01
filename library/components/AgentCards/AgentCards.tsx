import { Card, Inline, Md, needList, openSession, Part, SessionState, useSession } from '@surface/kit';
import { Button } from '@surface/ui';

// `events` and `reports` come from files that agents write: a field that one of them adds must not stop the others, so they are judged here alone.
export const fields = { roster: [{ id: 'text', name: 'text', task: 'text', session: 'text' }], events: 'any', reports: 'any' };

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export function check(data) {
  const wrong = needList(data, 'roster', ['id', 'name']);
  if (wrong) return wrong;
  if (typeof data.events === 'string') return '"events" is a text. Name its file in "sources" with "list": true beside its "path".';
  if (data.events !== undefined && !Array.isArray(data.events)) return '"events" must be a list.';
  return data.reports === undefined || isObject(data.reports) ? null : '"reports" must be an object: the id of an agent → its report.';
}

const STATUS = {
  waiting: ['Waiting', 'text-muted-foreground'], working: ['Working', 'text-primary'], done: ['Done', 'text-success'], blocked: ['Blocked', 'text-destructive'],
};
const isWords = (v) => typeof v === 'string' && v.trim() !== '';
/** In the order of the file. A correction after `done` leaves an agent done; only a new `start` makes it work again. AgentTimeline.tsx has the same rule. */
const isDone = (events) => events.findLastIndex((e) => e.type === 'done') > events.findLastIndex((e) => e.type === 'start');

/** What a card says of an agent. A report has no time, so nothing tells whether it is of the first job or a later one: from the second `start` on, its status does not count. */
function stateOf(report, events) {
  const isFirst = events.filter((e) => e.type === 'start').length < 2;
  if (isFirst && (report.status === 'done' || report.status === 'blocked')) return { status: report.status };
  if (isDone(events)) return { status: 'done' };
  if (!events.length && report.status !== 'working') return { status: 'waiting' };
  return { status: 'working', now: (isFirst && report.status === 'working' && report.now) || events.at(-1)?.text };
}

/** With a `session`, cc knows better than the report and the feed whether an agent that is not done or blocked is at work. */
function AgentCard({ agent: a, report, events }) {
  const { status, now } = stateOf(report, events); const [word, tone] = STATUS[status];
  const { state } = useSession(a.session);
  const live = !!a.session && (status === 'working' || status === 'waiting');
  // Of an agent that has stopped, or may have, it is what it did last.
  const over = live && ['idle', 'you', 'crashed', 'gone', 'unknown'].includes(state);
  const findings = [report.findings ?? []].flat().map((f) => (isObject(f) ? f.text : f)).filter((f) => f !== undefined && f !== null && f !== '');
  return <Part id={a.id} label={a.name} className="min-w-0 rounded-lg border p-4">
    {/* The status has a line of its own, clear of the comment button, whatever it says: its words then move nothing. */}
    <h3 className="font-semibold">{a.name} <span className="clear-right block">{live ? <SessionState session={a.session} /> : <span className={`inline-block rounded-full border border-current px-2 align-middle text-xs font-semibold ${tone}`}>{word}</span>}</span></h3>
    {a.task && <p className="text-sm text-muted-foreground">{a.task}</p>}
    {/* As wide for either word, so that the text after it does not wrap anew. */}
    {now && <p className="mt-2"><strong className="inline-block min-w-[3em]">{over ? 'Last:' : 'Now:'}</strong> <Inline text={now} /></p>}
    {report.summary && <Md text={report.summary} className="mt-2" />}
    {findings.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5">{findings.map((f, i) => <li key={i}><Inline text={f} /></li>)}</ul>}
    {a.session && <Button size="sm" variant="outline" className="mt-3" onClick={() => openSession(a.session)}>Open session</Button>}
  </Part>;
}

export default function AgentCards({ data, title }) {
  // The timeline draws no other events, and both must say the same.
  const events = (data.events ?? []).filter((e) => isWords(e?.agent) && isWords(e.text));
  return <Card title={title}>
    <div className="grid gap-3 sm:grid-cols-2">{data.roster.map((a) => {
      const given = Object.hasOwn(data.reports ?? {}, a.id) ? data.reports[a.id] : null;
      return <AgentCard key={a.id} agent={a} report={isObject(given) ? given : {}} events={events.filter((e) => e.agent === a.id)} />;
    })}</div>
  </Card>;
}
