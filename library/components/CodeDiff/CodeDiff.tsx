import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Card, useAddress, useDraft, useFresh, useKept, useQueue, useSurface } from '@surface/kit';
import { Button, Textarea } from '@surface/ui';

// Every field the data may have: an item with another one is refused, so that nothing you send goes missing unseen.
export const fields = { name: 'text', old: 'text', new: 'text', diff: 'text' };

const MOST_PAIRS = 4_000_000; // of lines to compare: more would take longer than a drawing may
const CONTEXT = 3; // unchanged lines that stay beside a change
const INSTEAD = 'Send "diff" as "git diff" writes it, without options such as --binary or --cc, or send "old" and "new" in its place.';
/** What stands between the hunks of a diff. The first kind tells nothing that is not shown elsewhere. */
const KNOWN = /^(index |(dis)?similarity index )|^(old mode|new mode|new file mode|deleted file mode|rename from|rename to|copy from|copy to|Binary files) /;
const fileIn = (path) => path.replace(/\t.*/s, '').replace(/^("?)[abciwo]\//, '$1');

/** Rows of a hunk, `{id, sign, text, raw, old, new}`: `raw` is the line as the data has it, `id` its number, by which it is commented on. */
function rows(from, to) {
  const out = []; let o = from; let n = to;
  const add = (sign, text, raw = text) => out.push({ sign, text, raw, id: sign === '-' ? `o${o}` : `n${n}`, old: sign === '+' ? '' : o++, new: sign === '-' ? '' : n++ });
  return { out, add, next: () => [o, n] };
}

/** The files of a diff, `{name, notes, hunks: [{head, rows}]}`, or what is wrong with it. */
function parse(diff) {
  if (!diff.trim()) return []; // git found no difference
  const lines = diff.replace(/\n$/, '').split('\n'); const files = []; let file; let next = [1, 1];
  const start = (name) => { files.push(file = { name, notes: [], hunks: [] }); next = [1, 1]; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]; const hunk = /^@@ -(\d+)(,\d+)? \+(\d+)(,\d+)? @@/.exec(line);
    if (line.startsWith('diff --git ')) { const both = line.slice(11); start(fileIn(both.slice((both.length + 1) / 2))); } // the same path twice; a renamed file has lines that name it
    else if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      if (!file || file.hunks.length) start('');
      const [a, b] = [line, lines[++i]].map((l) => fileIn(l.slice(4))); file.name = b === '/dev/null' ? a : b;
    } else if (hunk && file) {
      // A side without lines gives the number of the line before it.
      let [o, n] = [hunk[2], hunk[4]].map((c) => (c ? Number(c.slice(1)) : 1)); const from = Number(hunk[1]) + (o ? 0 : 1); const to = Number(hunk[3]) + (n ? 0 : 1);
      const at = i; const { out, add, next: end } = rows(from, to); let fits = from >= next[0] && to >= next[1];
      while (fits && (o || n)) {
        const l = lines[++i]; const sign = l === '' ? ' ' : l?.[0];
        if (sign === '\\' && out.length) { out.at(-1).bare = true; continue; }
        fits = (sign === ' ' && o > 0 && n > 0) || (sign === '-' && o > 0) || (sign === '+' && n > 0);
        if (fits) { add(sign, l.slice(1), l); if (sign !== '+') o--; if (sign !== '-') n--; }
      }
      if (!fits) return `The hunk in line ${at + 1} of "diff", ${JSON.stringify(line)}, does not fit: its counts are not those of its lines, or it begins before the one above it ends. ${INSTEAD}`;
      if (lines[i + 1]?.startsWith('\\')) { out.at(-1).bare = true; i++; }
      file.hunks.push({ head: line, rows: out }); next = end();
    } else if (file && KNOWN.test(line)) { if (!/^index |similarity /.test(line)) file.notes.push(line); }
    else return `Line ${i + 1} of "diff" does not belong there: ${JSON.stringify(line.slice(0, 80))}. ${INSTEAD}`;
  }
  return files;
}

/** Two texts as one file with one hunk, or why they cannot be compared: the longest list of lines that both have in the same order. */
function compare({ name = '', old, new: now }) {
  const [a, b] = [old, now].map((s) => s.match(/[^\n]*\n|[^\n]+$/g) ?? []); // with their line ends, which can differ too
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0; while (e < a.length - s && e < b.length - s && a.at(-1 - e) === b.at(-1 - e)) e++;
  const h = a.length - s - e; const w = b.length - s - e;
  if (h * w > MOST_PAIRS) return `"old" and "new" differ in a stretch of ${h} by ${w} lines, too long to compare here. Send "diff" in their place, the output of "git diff".`;
  const best = new Uint16Array((h + 1) * (w + 1)); const at = (i, j) => best[i * (w + 1) + j]; // from line i and j on; the shorter side has at most 2000 lines
  for (let i = h - 1; i >= 0; i--) for (let j = w - 1; j >= 0; j--) best[i * (w + 1) + j] = a[s + i] === b[s + j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const { out, add } = rows(1, 1); const bare = old && now && old.endsWith('\n') !== now.endsWith('\n');
  const put = (sign, line) => { add(sign, line.replace(/\n$/, '')); if (bare && !line.endsWith('\n')) out.at(-1).bare = true; };
  let added = []; const flush = () => { for (const l of added) put('+', l); added = []; }; // after what was removed, as git does
  const same = (l) => { flush(); put(' ', l); };
  a.slice(0, s).forEach(same);
  for (let i = 0, j = 0; i < h || j < w;) {
    if (i < h && j < w && a[s + i] === b[s + j]) { same(a[s + i++]); j++; } else if (i < h && (j === w || at(i + 1, j) >= at(i, j + 1))) put('-', a[s + i++]); else added.push(b[s + j++]);
  }
  a.slice(a.length - e).forEach(same); flush();
  return [{ name, notes: [], hunks: [{ rows: out }] }];
}

export function check(data) {
  const two = data.old !== undefined || data.new !== undefined;
  if (two === (data.diff !== undefined) || (two && (data.old === undefined || data.new === undefined))) return 'Send either "old" and "new", two texts to compare, or "diff", the output of "git diff".';
  for (const k of two ? ['old', 'new'] : ['diff']) if (typeof data[k] !== 'string') return `"${k}" must be text. ${two ? 'A .json file arrives as data: for that, send "diff", the output of "git diff".' : INSTEAD}`;
  if (!two && data.name !== undefined) return '"name" goes with "old" and "new". A diff names its files itself: leave it out.';
  const read = two ? compare(data) : parse(data.diff);
  return typeof read === 'string' ? read : null;
}

/** The rows of a hunk, with `{fold, rows}` for each unchanged stretch that is longer than its context. */
function folded(all) {
  const out = []; const isNear = (i) => all.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some((r) => r.sign !== ' ');
  for (let i = 0; i < all.length;) {
    let end = i; while (end < all.length && !isNear(end)) end++;
    if (end - i > 1) { out.push({ fold: all[i].id, rows: all.slice(i, end) }); i = end; } else out.push(all[i++]);
  }
  return out;
}

const LOOK = { '+': 'bg-success/12', '-': 'bg-destructive/12', ' ': '' };
const RING = 'outline-none focus-visible:ring-[3px] focus-visible:ring-ring';

const Line = memo(function Line({ row, at, label, digits, fresh, stop, onStop, closed }) {
  const [draft, set] = useDraft('comments', at); const box = useRef(null); const button = useRef(null); const goTo = useRef(null);
  useEffect(() => { goTo.current?.current?.focus(); goTo.current = null; }, [!draft]);
  const open = () => { if (draft?.text) return box.current.focus(); goTo.current = draft ? button : box; set(draft ? null : { label, text: '' }); };
  return <div className={fresh ? 'fresh' : ''} data-ref={at} data-label={label}>
    <div className={`flex ${LOOK[row.sign]}`}>
      <button ref={button} type="button" data-ui data-line disabled={closed} tabIndex={stop ? 0 : -1} onFocus={() => onStop(row.id)} onClick={open} aria-label={`Comment on ${label}`} aria-expanded={!!draft}
        className={`flex flex-none items-start gap-1.5 rounded-sm px-1 text-right tabular-nums select-none enabled:cursor-pointer ${draft ? 'bg-primary text-primary-foreground' : 'text-muted-foreground enabled:hover:bg-accent'} ${RING}`}>
        {[row.old, row.new].map((n, i) => <span key={i} style={{ width: `${digits}ch` }}>{n}</span>)}</button>
      <span className="w-5 flex-none text-center select-none">{row.sign === '-' ? '−' : row.sign}</span>
      {/* A line end of Windows shows on a changed line, where it can be the whole change. */}
      <span className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] [tab-size:4]">{row.sign === ' ' ? row.text : row.text.replace(/\r$/, '␍')}{row.bare && <i className="text-muted-foreground select-none"> (no newline at end of file)</i>}</span>
    </div>
    {draft && <div data-ui className="p-2 font-sans">
      {draft.label !== label && <p className="mb-1 text-sm text-muted-foreground">You wrote this on “{draft.label}”, which has changed. It goes out under that name.</p>}
      <Textarea ref={box} rows={2} disabled={closed} aria-label={`Your comment on ${label}`} placeholder="Comment on this line" value={draft.text} onChange={(e) => set({ ...draft, text: e.target.value })} />
      {!closed && <Button type="button" variant="link" size="sm" className="px-0" onClick={() => { goTo.current = button; set(null); }}>Remove</Button>}</div>}
  </div>;
});

function File({ file, prefix }) {
  const at = `${useAddress()}/${prefix}`; const closed = useSurface((s) => s.finished); const isFresh = useFresh();
  const hunks = useMemo(() => file.hunks.map((h) => ({ ...h, parts: folded(h.rows) })), [file]);
  const [open, setOpen] = useKept(`open:${prefix}`, []); const [last, setLast] = useState('');
  // A stretch opens for a comment in it, as after a reload.
  const commented = useQueue().entries.filter((e) => e.section === 'comments').map((e) => e.key);
  const held = hunks.flatMap((h) => h.parts).filter((p) => p.fold && p.rows.some((r) => commented.includes(at + r.id))).map((p) => p.fold);
  useEffect(() => { if (held.length) setOpen((was) => [...new Set([...was, ...held])]); }, [held.join()]);
  const shown = hunks.flatMap((h) => h.parts).flatMap((p) => (!p.fold ? [p] : open.includes(p.fold) ? p.rows : []));
  const stop = shown.some((r) => r.id === last) ? last : shown[0]?.id; // the numbers are one stop of the Tab key
  const all = hunks.flatMap((h) => h.rows); const digits = String(all.reduce((most, r) => Math.max(most, r.old, r.new), 0)).length;
  const count = (sign) => all.filter((r) => r.sign === sign).length;
  const line = (r) => <Line key={r.id} row={r} at={at + r.id} digits={digits} fresh={isFresh(r.raw)} stop={r.id === stop} onStop={setLast} closed={closed}
    label={`${file.name && `${file.name}, `}${r.sign === '-' ? 'old line' : 'line'} ${r.sign === '-' ? r.old : r.new}${r.text.trim() && `: ${r.text.trim().slice(0, 80)}`}`} />;
  const move = (e) => {
    const numbers = [...e.currentTarget.querySelectorAll('[data-line]')]; const i = numbers.indexOf(e.target);
    const to = i < 0 ? undefined : { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: numbers.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); numbers[to]?.focus(); }
  };
  return <div className="mt-4 first-of-type:mt-0">
    <h3 className="font-semibold [overflow-wrap:anywhere]">{file.name} <span className="text-sm font-normal whitespace-nowrap text-muted-foreground tabular-nums">{all.length === count(' ') ? !file.notes.length && 'No difference' : `+${count('+')} −${count('-')}`}</span></h3>
    {file.notes.map((n) => <p key={n} className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{n}</p>)}
    <div className="md mt-1 font-mono text-[13px] leading-6" onKeyDown={move}>{hunks.flatMap((h, i) => [
      h.head && <div key={i} className="mt-1 bg-muted px-2 text-muted-foreground [overflow-wrap:anywhere]">{h.head}</div>,
      ...h.parts.flatMap((p) => (!p.fold ? [line(p)] : [
        <button key={`fold ${p.fold}`} type="button" data-ui aria-expanded={open.includes(p.fold)} onClick={() => setOpen((was) => (was.includes(p.fold) ? was.filter((x) => x !== p.fold) : [...was, p.fold]))}
          className={`block min-h-9 w-full cursor-pointer rounded-sm bg-muted px-2 text-left font-sans text-sm text-muted-foreground hover:text-foreground ${RING} ${!open.includes(p.fold) && p.rows.some((r) => isFresh(r.raw)) ? 'fresh' : ''}`}>{open.includes(p.fold) ? 'Hide' : 'Show'} {p.rows.length} unchanged lines</button>,
        ...(open.includes(p.fold) ? p.rows.map(line) : [])]))])}</div>
  </div>;
}

export default function CodeDiff({ data, title }) {
  const files = useMemo(() => (data.diff === undefined ? compare(data) : parse(data.diff)), [data]);
  return <Card title={title}>{files.map((f, i) => <File key={i} file={f} prefix={i ? `f${i + 1}:` : ''} />)}{!files.length && <p className="text-muted-foreground">No difference</p>}</Card>;
}
