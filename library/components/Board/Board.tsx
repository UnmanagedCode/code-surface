import { useLayoutEffect, useRef } from 'react';
import { Card, Inline, Md, needList, Part, useAddress, useSurface, useValues } from '@surface/kit';

// Every field the data may have: an item with another one is refused, so that nothing you send goes missing unseen.
// Each holds 'text' (also a number), 'flag' (true or false), 'any', { one: [words] }, [a list of one of these] or fields again.
// There is no 'number': for what must be one, write 'any' and check it in `check`.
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
const DRAG = 'application/x-board-card';

export default function Board({ data, title }) {
  const at = useAddress(); const closed = useSurface((s) => s.finished);
  const { valueOf, goneOf, enter } = useValues();
  const root = useRef(null); const dropped = useRef(null);
  // A redraw can move a card, and with it take the focus from what is in it. Only then, and after a drop, is focus put there.
  const focused = typeof document === 'undefined' ? null : document.activeElement;
  const was = root.current?.contains(focused) ? focused : null;
  const lane = was?.closest('[role=group]');
  useLayoutEffect(() => {
    const find = (id) => root.current.querySelector(`[data-card="${id}"]`);
    if (dropped.current) { find(dropped.current)?.querySelector('select').focus(); dropped.current = null; return; }
    if (!was || document.activeElement !== document.body) return;
    // Moved among the cards of its lane it is the same element; in another lane it is a new one, in the same place of its card.
    if (was.isConnected) return was.focus();
    const old = was.closest('[data-card]'); const card = old && find(old.dataset.card);
    if (!card || card.closest('[role=group]') === lane) return;
    const e = card.querySelectorAll(was.tagName)[[...old.querySelectorAll(was.tagName)].indexOf(was)];
    e?.focus(); e?.setSelectionRange?.(was.selectionStart, was.selectionEnd);
  });
  const labels = data.lanes.map((l) => l.label);
  const cards = data.cards.map((c) => {
    const start = data.lanes.find((l) => l.id === c.lane).label;
    const value = valueOf(`${at}/${c.id}`, start, labels);
    return { ...c, start, value, gone: goneOf(`${at}/${c.id}`, labels), shown: data.lanes.find((l) => l.label === value)?.id ?? c.lane };
  });
  const move = (c, label) => enter(`${at}/${c.id}`, c.title, label, c.start, `${at}/${data.lanes.find((l) => l.label === label)?.id}`);
  // A drag says which card of which board it holds, so that nothing else that is dropped moves one.
  const drop = (label) => (e) => {
    const [from, id] = JSON.parse(e.dataTransfer.getData(DRAG) || '[]');
    const c = from === at && !closed && cards.find((x) => x.id === id);
    if (!c) return;
    e.preventDefault();
    if (c.value === label) return;
    dropped.current = id; move(c, label);
  };

  return <Card title={title}>
    <div ref={root} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] items-start gap-3">{data.lanes.map((lane) => {
      // What the user moved stands at the end.
      const here = cards.filter((c) => c.shown === lane.id).sort((a, b) => (a.shown !== a.lane) - (b.shown !== b.lane));
      return <div key={lane.id} role="group" aria-label={lane.label} onDragOver={(e) => { if (!closed && e.dataTransfer.types.includes(DRAG)) e.preventDefault(); }} onDrop={drop(lane.label)} className="min-w-0 self-stretch rounded-lg border p-2.5">
        <h3 className={`mb-3 font-semibold ${WORDS}`}>{lane.label} <span className="font-normal text-muted-foreground">{here.length}</span></h3>
        <ul className="space-y-3">{here.map((c) => <Part key={c.id} as="li" id={c.id} label={c.title} data-card={c.id} data-whole
          className={`rounded-lg border bg-background p-3 pt-4 ${WORDS}`}>
          {/* Only the words are dragged: in the whole card the mouse could not select text in an open comment. */}
          <div draggable={!closed} onDragStart={(e) => e.dataTransfer.setData(DRAG, JSON.stringify([at, c.id]))} className={closed ? '' : 'cursor-grab'}>
            <h4 className="font-semibold"><Inline text={c.title} /></h4>
            {c.text && <Md text={c.text} className="mt-1 text-sm" />}
          </div>
          {/* Without a choice when the lane that the user picked is gone: the card stands where the data has it. What was sent stays in the list. */}
          <select aria-label={`Lane of ${c.title}`} value={c.value} disabled={closed} onChange={(e) => move(c, e.target.value)} className={`clear-both ${SELECT}`}>
            {[...new Set([...(c.value ? [] : ['']), ...labels, c.value])].map((label) => <option key={label} value={label}>{label || 'Choose…'}</option>)}
          </select>
          <p role="status" className="text-sm">{c.gone && `“${c.gone}” is no longer a lane, so this move is not sent.`}</p>
        </Part>)}</ul>
      </div>;
    })}</div>
  </Card>;
}
