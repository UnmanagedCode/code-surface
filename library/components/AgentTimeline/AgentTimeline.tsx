import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Card, Md, needList, Part, useKept } from '@surface/kit';
import { Button } from '@surface/ui';

// `events` comes from a file that agents write: a field that one of them adds must not stop all the others, so it is judged here alone.
export const fields = { events: 'any', roster: [{ id: 'text', name: 'text', task: 'text', session: 'text' }], types: [{ id: 'text', name: 'text', color: 'text', sign: 'text' }] };

const TYPES = {
  start: { word: 'Started', sign: '›', node: 'border-primary bg-card text-primary' },
  note: { word: 'Note', sign: '•', node: 'border-muted-foreground bg-card text-muted-foreground' },
  finding: { word: 'Finding', sign: '!', node: 'border-primary bg-primary text-primary-foreground' },
  problem: { word: 'Problem', sign: '×', node: 'border-destructive bg-destructive text-card' },
  done: { word: 'Done', sign: '✓', node: 'border-success bg-success text-card' },
};
/** The colours that a job can give the types it adds in `types`. */
const COLORS = {
  primary: 'border-primary bg-primary text-primary-foreground', news: 'border-news bg-news text-card', warning: 'border-warning bg-warning text-[#1c1200]',
  success: 'border-success bg-success text-card', danger: 'border-destructive bg-destructive text-card', muted: 'border-muted-foreground bg-card text-muted-foreground',
};

export function check(data) {
  if (typeof data?.events === 'string') return '"events" is a text. Name its file in "sources" with "list": true beside its "path".';
  const wrong = needList(data, 'events') ?? needList(data, 'roster', ['id', 'name'], { optional: true }) ?? needList(data, 'types', ['id', 'name'], { optional: true });
  if (wrong) return wrong;
  for (const t of data.types ?? []) {
    if (Object.hasOwn(TYPES, t.id)) return `The type "${t.id}" is a standard one and cannot be added.`;
    if (t.color !== undefined && !Object.hasOwn(COLORS, t.color)) return `The "color" of the type "${t.id}" can be ${Object.keys(COLORS).map((c) => `"${c}"`).join(', ')}.`;
    if (t.sign !== undefined && [...String(t.sign)].length !== 1) return `The "sign" of the type "${t.id}" must be one character.`;
  }
  return null;
}

// Pixels. Every event has a column of its own, so LEAST is more than NODE; a long pause is cut to MOST.
const NODE = 30, LEFT = 24, RIGHT = 90, LEAST = 38, MOST = 130, PER_SECOND = 4, LABEL = 96, AT_END = 40;

const isWords = (v) => typeof v === 'string' && v.trim() !== '';
const clock = (e) => (e.timed ? new Date(e.ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
/** In the order of the file. A correction after `done` leaves an agent done; only a new `start` makes it work again. AgentCards.tsx has the same rule. */
const isDone = (events) => events.findLastIndex((e) => e.type === 'done') > events.findLastIndex((e) => e.type === 'start');

/** The events in order of time with their place, those of each agent, who is done, and how many entries cannot be drawn. */
function arrange(list) {
  const events = []; let ms = 0;
  for (const e of list) {
    const at = typeof e.at === 'string' ? Date.parse(e.at) : NaN; const timed = !Number.isNaN(at);
    if (timed) ms = at;
    if (isWords(e.agent) && isWords(e.text)) events.push({ id: e.id, agent: e.agent, type: isWords(e.type) ? e.type : 'note', text: e.text, ms, timed });
  }
  const missed = list.length - events.length;
  const done = new Set([...Map.groupBy(events, (e) => e.agent)].filter(([, own]) => isDone(own)).map(([agent]) => agent));
  events.sort((a, b) => a.ms - b.ms); // stable: events of one moment stay as in the file
  let x = LEFT; let labelled = -Infinity; let said = '';
  events.forEach((e, i) => {
    if (i) x += Math.min(MOST, Math.max(LEAST, ((e.ms - events[i - 1].ms) / 1000) * PER_SECOND));
    e.x = x; e.tick = e.timed && x - labelled >= LABEL && clock(e) !== said;
    if (e.tick) { labelled = x; said = clock(e); }
  });
  return { events, done, missed, byAgent: Map.groupBy(events, (e) => e.agent) };
}

export default function AgentTimeline({ data, title }) {
  const [picked, setPicked] = useKept('picked', null);
  const [end, setEnd] = useState(true); // whether the newest events are in view
  const [edges, setEdges] = useState('{}'); // agent without a node in view → the ids of its nearest events before and after it; as a text, so that scrolling draws anew only when it changes
  const box = useRef(null); const atEnd = useRef(true); const keepUp = useRef(null);
  const { events, done, missed, byAgent } = useMemo(() => arrange(data.events), [data.events]);
  const types = useMemo(() => ({ ...TYPES, ...Object.fromEntries((data.types ?? []).map((t) => [t.id, { word: t.name, sign: t.sign ?? '•', node: COLORS[t.color ?? 'muted'] }])) }), [data.types]);
  /** A type that nobody declared is a note under its own name. */
  const typeOf = (type) => (Object.hasOwn(types, type) ? types[type] : { ...types.note, word: type });

  const roster = data.roster ?? []; const names = new Map(roster.map((r) => [r.id, r.name])); const nameOf = (id) => names.get(id) ?? id;
  const lines = [...[...byAgent.keys()].filter((id) => !names.has(id)), ...names.keys()];
  const pick = events.findIndex((e) => e.id === picked); const place = pick < 0 ? events.length - 1 : pick; const shown = events[place];
  const follows = pick < 0 && end;

  const toEnd = () => { if (box.current && atEnd.current && pick < 0) box.current.scrollLeft = box.current.scrollWidth; };
  const look = () => {
    const b = box.current; if (!b) return;
    const from = b.scrollLeft + NODE / 2; const to = b.scrollLeft + b.clientWidth - NODE / 2;
    setEdges(JSON.stringify(Object.fromEntries([...byAgent].filter(([, own]) => !own.some((e) => e.x >= from && e.x <= to))
      .map(([id, own]) => [id, { before: own.findLast((e) => e.x < from)?.id, after: own.find((e) => e.x > to)?.id }]))));
  };
  useLayoutEffect(() => { toEnd(); look(); }, [events, pick < 0]);
  useEffect(() => { keepUp.current = () => { toEnd(); look(); }; });
  const some = events.length > 0;
  useEffect(() => {
    if (!some) return undefined;
    const o = new ResizeObserver(() => keepUp.current()); o.observe(box.current);
    return () => o.disconnect();
  }, [some]);
  const scrolled = () => { const b = box.current; atEnd.current = b.scrollLeft + b.clientWidth >= b.scrollWidth - AT_END; setEnd(atEnd.current); look(); };
  const go = (e) => {
    setPicked(e.id);
    const b = box.current;
    if (e.x < b.scrollLeft + NODE || e.x > b.scrollLeft + b.clientWidth - NODE) b.scrollLeft = e.x - b.clientWidth / 2;
  };
  const follow = () => { setPicked(null); atEnd.current = true; setEnd(true); box.current.scrollLeft = box.current.scrollWidth; };

  const left = missed > 0 && <p className="mt-2 text-sm text-muted-foreground">{missed === 1 ? '1 entry is' : `${missed} entries are`} not shown: an event needs “agent” and “text”, both as words.</p>;
  if (!some) return <Card title={title}><p className="text-muted-foreground">No events yet.</p>{left}</Card>;

  const atEdge = JSON.parse(edges); const type = typeOf(shown.type);
  const node = (e, where, side = '', style = undefined) => {
    const { node: look, sign, word } = typeOf(e.type);
    return <button key={e.id} type="button" title={e.text} aria-pressed={e === shown} aria-label={`${[nameOf(e.agent), clock(e), word].filter(Boolean).join(', ')}${side}: ${e.text}`} onClick={() => go(e)} style={style}
      className={`${where} grid size-[30px] cursor-pointer place-content-center rounded-full border-2 text-base leading-none font-bold outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary ${look} ${e === shown ? 'ring-4 ring-primary/40' : ''}`}><span aria-hidden>{sign}</span></button>;
  };
  return <Card title={title}>
    <div ref={box} className="overflow-x-auto pb-2" onScroll={scrolled}>
      <div className="relative min-w-full" style={{ width: events.at(-1).x + RIGHT }}>
        <div className="relative h-6 text-xs text-muted-foreground tabular-nums" aria-hidden>
          {events.filter((e) => e.tick).map((e) => <span key={e.id} className="absolute top-0 whitespace-nowrap" style={{ left: e.x - NODE / 2 }}>{clock(e)}</span>)}
        </div>
        {lines.map((id) => {
          const own = byAgent.get(id) ?? []; const last = own.at(-1);
          // Who is not in the roster, such as the conductor, may only add a word: it is at work once it has said that it starts.
          const works = last && !done.has(id) && (names.has(id) || own.some((e) => e.type === 'start'));
          const [before, after] = ['before', 'after'].map((side) => own.find((e) => e.id === atEdge[id]?.[side]));
          return <div key={id} role="group" aria-label={nameOf(id)} className="relative h-18 border-t">
            <span className="sticky left-0 inline-block max-w-full truncate bg-card pt-1 pr-2 text-sm font-semibold">{nameOf(id)}{!last && <span className="font-normal text-muted-foreground"> has not started</span>}</span>
            {last && <span aria-hidden className="absolute top-[47px] h-0.5 bg-border" style={{ left: own[0].x, width: last.x - own[0].x }} />}
            {works && <span aria-hidden data-works className="absolute top-[47px] right-0 border-t-2 border-dashed border-primary" style={{ left: last.x }} />}
            {own.map((e) => e !== before && e !== after && node(e, 'absolute top-[33px]', '', { left: e.x - NODE / 2 }))}
            {/* The nearest events out of view wait at its edges. */}
            <div className="pointer-events-none absolute inset-x-0 top-[33px] flex">
              {before && node(before, 'pointer-events-auto sticky left-0 opacity-50', ', earlier than the view')}
              {after && node(after, 'pointer-events-auto sticky right-0 ml-auto opacity-50', ', later than the view')}
            </div>
          </div>;
        })}
      </div>
    </div>
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {[...new Set([...Object.keys(types), ...events.map((e) => e.type)])].filter((k) => events.some((e) => e.type === k)).map((k) => { const { node: look, sign, word } = typeOf(k); return <span key={k} className="inline-flex items-center gap-1.5"><span aria-hidden className={`grid size-4 place-content-center rounded-full border text-[10px] leading-none font-bold ${look}`}>{sign}</span>{word}</span>; })}
      <span>Long pauses are shortened</span>
    </div>
    {left}
    {/* Focus in it picks its event: else the next one would take its place, and with it the comment that is being written. */}
    <Part key={shown.id} id={shown.id} label={`${nameOf(shown.agent)}: ${shown.text.slice(0, 60)}`} onFocusCapture={() => setPicked(shown.id)} className="mt-4 min-h-28 rounded-lg border p-4">
      <p className="text-sm text-muted-foreground tabular-nums"><strong className="text-foreground">{nameOf(shown.agent)}</strong> {clock(shown)} <span className={`ml-1 inline-block rounded-full border px-2 text-xs font-semibold ${type.node}`}>{type.word}</span></p>
      <Md text={shown.text} className="mt-1" />
    </Part>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" disabled={place <= 0} onClick={() => go(events[place - 1])}>Previous</Button>
      <Button size="sm" variant="outline" disabled={place >= events.length - 1} onClick={() => go(events[place + 1])}>Next</Button>
      <Button size="sm" variant={follows ? 'default' : 'outline'} aria-pressed={follows} onClick={follow}>Follow latest</Button>
      <span className="text-sm text-muted-foreground">{place + 1} of {events.length}</span>
    </div>
  </Card>;
}
