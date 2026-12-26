import { useLayoutEffect, useRef } from 'react';
import { Card, Inline, Md, needList, Part, useAddress, useSurface, useValues } from '@surface/kit';

// Every field the data may have: an item with another one is refused, so that nothing you send goes missing unseen.
export const fields = { lanes: [{ id: 'text', label: 'text' }], cards: [{ id: 'text', title: 'text', text: 'text', lane: 'text' }] };

export function check(data) {
  const missing = needList(data, 'lanes', ['id', 'label']) ?? needList(data, 'cards', ['id', 'title']);
  if (missing) return missing;
  const labels = data.lanes.map((l) => l.label);
  const twice = labels.find((label, i) => labels.indexOf(label) < i);
  // A move is told to you as the lane's label.
  if (twice !== undefined) return `Two lanes have the label ${JSON.stringify(twice)}. Give each lane a label of its own.`;
  const ids = data.lanes.map((l) => l.id);
  const lost = data.cards.find((c) => !ids.includes(c.lane));
  if (lost) return `The card "${lost.id}" has the "lane" ${JSON.stringify(lost.lane) ?? 'missing'}. Give it the "id" of a lane: ${ids.map((id) => `"${id}"`).join(', ') || 'there are none, so add one to "lanes"'}.`;
  return null;
}

// As an Input looks.
const SELECT = 'mt-2 h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring disabled:opacity-50 md:text-sm dark:bg-input/30';
const WORDS = '[overflow-wrap:anywhere]';

export default function Board({ data, title }) {
  const at = useAddress(); const closed = useSurface((s) => s.finished);
  const { valueOf, enter } = useValues();
  const root = useRef(null); const held = useRef(null); const dragged = useRef(null);
  // A card that changes its lane is drawn anew: what had the focus in it gets it back.
  useLayoutEffect(() => {
    if (!held.current || (document.activeElement && document.activeElement !== document.body)) return;
    const [id, tag] = held.current;
    const e = root.current.querySelector(`[data-card="${id}"] ${tag}`);
    e?.focus(); e?.setSelectionRange?.(e.value.length, e.value.length);
  });
  const cards = data.cards.map((c) => {
    const start = data.lanes.find((l) => l.id === c.lane).label;
    const value = valueOf(`${at}/${c.id}`, start);
    return { ...c, start, value, shown: data.lanes.find((l) => l.label === value)?.id ?? c.lane };
  });
  const move = (c, label) => enter(`${at}/${c.id}`, c.title, label, c.start);
  const drop = (label) => (e) => {
    const c = cards.find((x) => x.id === dragged.current);
    if (!c || closed) return;
    e.preventDefault(); dragged.current = null;
    if (c.value === label) return;
    document.activeElement?.blur?.(); held.current = [c.id, 'SELECT']; move(c, label);
  };

  return <Card title={title}>
    <div ref={root} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] items-start gap-3">{data.lanes.map((lane) => {
      // What the user moved stands at the end.
      const here = cards.filter((c) => c.shown === lane.id).sort((a, b) => (a.value !== a.start) - (b.value !== b.start));
      return <div key={lane.id} role="group" aria-label={lane.label} onDragOver={(e) => { if (dragged.current && !closed) e.preventDefault(); }} onDrop={drop(lane.label)} className="min-w-0 self-stretch rounded-lg border p-2.5">
        <h3 className={`mb-3 font-semibold ${WORDS}`}>{lane.label} <span className="font-normal text-muted-foreground">{here.length}</span></h3>
        <ul className="space-y-3">{here.map((c) => <Part key={c.id} as="li" id={c.id} label={c.title} data-card={c.id}
          onFocus={(e) => { held.current = [c.id, e.target.tagName]; }} onBlur={(e) => { if (document.activeElement !== e.target) held.current = null; }}
          className={`rounded-lg border bg-background p-2.5 ${WORDS}`}>
          {/* Only the words are dragged: in the whole card the mouse could not select text in an open comment. */}
          <div draggable={!closed} onDragStart={() => { dragged.current = c.id; }} onDragEnd={() => { dragged.current = null; }} className={closed ? '' : 'cursor-grab'}>
            <h4 className="font-semibold"><Inline text={c.title} /></h4>
            {c.text && <Md text={c.text} className="mt-1 text-sm" />}
          </div>
          {/* A lane that is gone stays among the choices while it is what the user picked. */}
          <select aria-label={`Lane of ${c.title}`} value={c.value} disabled={closed} onChange={(e) => move(c, e.target.value)} className={`clear-both ${SELECT}`}>
            {[...new Set([...data.lanes.map((l) => l.label), c.value])].map((label) => <option key={label}>{label}</option>)}
          </select>
        </Part>)}</ul>
      </div>;
    })}</div>
  </Card>;
}
