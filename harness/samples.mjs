// A surface with something of everything, for `npm run try` and the screenshots.
import fs from 'node:fs';
import { sent } from '../tests/sent.mjs';

export const plan = (title = 'Add the schema') => ({ kind: 'plan', title: 'Move to SQLite', data: { summary: 'Two steps, no downtime.', items: [{ id: 'one', title, text: 'One table, with an index on `day`.', verified: true, basis: 'Ran it on a copy' }, { id: 'two', title: 'Switch the reader', text: 'Behind a flag, so it can be turned back.' }] } });
/** What the conductor asks on the surface `asks`, once it is sent START there, and again for AGAIN. */
export const QUESTIONS = [
  { question: 'Which store should the new reader use?', header: 'Store', multiSelect: false, options: [
    { label: 'SQLite', description: 'One file, with **transactions**.', preview: 'CREATE TABLE day (id INTEGER PRIMARY KEY, at TEXT NOT NULL);\nCREATE INDEX day_at ON day (at);' },
    { label: 'JSON files', description: 'One file per day, readable by hand.', preview: 'data/2026/day-reader-export-with-a-very-long-name-that-has-no-place-to-break.json' }] },
  { question: 'What goes into the first release?', header: 'Scope', multiSelect: true, options: [
    { label: 'Import', description: 'Reads the old files once.' }, { label: 'Export', description: 'Writes them back.' }] },
];
export const block = (v) => `\`\`\`surface\n${JSON.stringify(v)}\n\`\`\``;
export const PLAN_TEXT = `# Move to SQLite\n\nThe whole reasoning, as the conductor wrote it.\n\n${block(sent({ plan: plan() }))}`;
/** The strip and the bar, which a surface has only when it is sent them. */
export const bars = { top: { kind: 'top-strip' }, bar: { kind: 'message-bar' } };
export const asking = sent({ ...bars, question: { kind: 'ask', title: 'Before I go on', bind: '$ask' }, notes: { kind: 'text', title: 'Notes', data: { text: 'The benchmarks are done.' } } });
export const items = {
  ...bars,
  now: { kind: 'text', title: 'Where we are now', data: { text: 'The benchmarks are **done**. SQLite wins on speed; files are easier to read by hand.\n\n- 10 000 rows: 4 ms against 210 ms\n- Both survive a crash' } },
  options: { kind: 'compare', title: 'Where to keep the data', data: { criteria: [{ id: 'speed', label: 'Speed' }, { id: 'ops', label: 'Upkeep' }], options: [
    { id: 'sqlite', title: 'SQLite', summary: 'One file, with transactions.', recommended: true, values: { speed: 'Fast', ops: 'None' }, pros: ['Transactions', 'One file to back up'], cons: ['Not readable by hand'] },
    { id: 'files', title: 'JSON files', summary: 'One file per day.', values: { speed: 'Slow above 10k rows', ops: 'None' }, pros: ['Readable'], cons: ['No transactions'] }] } },
  store: { kind: 'choice', data: { prompt: 'Which store?', options: [{ id: 'sqlite', label: 'SQLite', description: 'One file', recommended: true }, { id: 'files', label: 'JSON files' }] } },
  flow: { kind: 'diagram', title: 'How it fits', data: { mermaid: 'flowchart LR; App[Phone app]-->Gate[Access check]; Gate-->Reader[Day reader]; Reader-->Cache[Warm cache]; Cache-->Store[(SQLite file)]; Store-->Copy[Nightly copy]; Worker-->Store', caption: 'Only the reader changes' } },
  risks: { kind: 'table', title: 'Risks', data: { tick: true, columns: [{ id: 'name', label: 'Risk' }, { id: 'days', label: 'Days' }, { id: 'known', label: 'Seen before' }, { id: 'sign', label: 'First sign' }, { id: 'answer', label: 'What we do' }], rows: [{ id: 'lock', name: 'Lock-in', days: 3, known: false, sign: 'Queries that only SQLite understands', answer: 'Keep every query behind the reader' }, { id: 'loss', name: 'Data loss', days: 1, known: true, sign: 'A nightly copy that is smaller than the last', answer: 'Compare the row counts and stop the writer' }] } },
  idea: { kind: 'idea', title: 'Weekly digest', needs_you: ['missing'], data: { pitch: 'One mail on Friday with what changed.', sections: [{ id: 'who', title: 'Who it is for', text: 'People who skip the daily feed.', status: 'assumption' }, { id: 'cost', title: 'Cost', text: 'Two days.', status: 'settled' }], parts: [{ id: 'missing', kind: 'comment', data: { prompt: 'What is missing?' } }] } },
  load: { kind: 'load-bars', title: 'Load per hour', data: { bars: [{ id: 'h9', label: '09:00', value: 34 }, { id: 'h12', label: '12:00', value: 88 }, { id: 'h15', label: '15:00', value: 61 }] } },
};
export const components = { LoadBars: `import { Card, useKept, Part } from '@surface/kit';
import { Button } from '@surface/ui';
export const about = { description: 'Bars with a value each.', example: { bars: [{ id: 'a', label: 'A', value: 40 }] } };
export const check = (d) => (Array.isArray(d.bars) ? null : '"bars" must be a list.');
export default function LoadBars({ data, title }) {
  const [numbers, setNumbers] = useKept('numbers', true);
  const most = Math.max(...data.bars.map((b) => b.value));
  return <Card title={title}><div className="space-y-2">
    {data.bars.map((b) => <Part key={b.id} id={b.id} label={b.label}><div className="flex items-center gap-3"><span className="w-14 text-sm text-muted-foreground">{b.label}</span>
      <div className="h-6 rounded bg-primary/80" style={{ width: (b.value / most) * 70 + '%' }} />{numbers && <span className="text-sm">{b.value}</span>}</div></Part>)}
    <Button variant="outline" size="sm" onClick={() => setNumbers(!numbers)}>{numbers ? 'Hide' : 'Show'} the numbers</Button>
  </div></Card>;
}` };
/** A release as the user left it, and as they find it again: for the pictures of what waits and what changed. */
const row = (id, name, state, tests) => ({ id, name, state, tests });
const step = (id, title, text, verified = true) => ({ id, title, text, verified });
const releasePlan = (half) => ({ kind: 'plan', title: 'Switch the customers over', data: { summary: 'Three steps. Customers notice nothing.', items: [step('copy', 'Copy the data', 'One night, while the old version keeps running.'), step('half', 'Switch half of the customers', half, false), step('rest', 'Switch the rest', 'After two quiet days.')] } });
const releaseItems = ({ fast, half, rows, risk }) => ({
  ...bars,
  now: { kind: 'text', title: 'Where we are now', data: { text: ['Six of nine changes are merged. The import runs on a copy of the real data.', 'The nightly export failed on Tuesday because the disk of the build machine was full. It has run without errors since.', fast, 'Still to do: the help pages, and the notes for the users.'].join('\n\n') } },
  plan: releasePlan(half),
  work: { kind: 'table', title: 'The nine changes', data: { columns: [{ id: 'name', label: 'Change' }, { id: 'state', label: 'State' }, { id: 'tests', label: 'Tests' }], rows } },
  compare: { kind: 'text', title: 'Two ways to send the notes', data: { text: 'By mail: everyone gets them, few read them. In the app: only who opens it sees them, at the moment that it matters.' } },
  notes: { kind: 'choice', data: { prompt: 'How do the users hear about this release?', options: [{ id: 'app', label: 'In the app', description: 'A short message after signing in.' }, { id: 'mail', label: 'By mail', description: 'On the morning of the release.' }] } },
  risks: { kind: 'text', title: 'Risks', data: { text: `- The old version cannot read data written by the new one.\n- ${risk}` } },
  walk,
  check: { kind: 'page', title: 'Try the new sign-in page', needs_you: true, data: { intro: 'Sign in once on your own phone and say here what you noticed. I cannot check the look on a real phone myself.', parts: [{ id: 'noticed', kind: 'comment', data: { prompt: 'What did you notice?' } }] } },
});
/** Steps with no gap between them, several of which wait. */
const walk = { kind: 'walk', title: 'Before Monday', needs_you: ['backup', 'mail', 'phone'], data: { steps: [
  step('backup', 'Restore a backup once', 'Nobody has tried it this year.'), step('mail', 'Read the mail to the users', 'It goes out at 07:00.'), step('phone', 'Name who answers the phone', 'For the first two days.')] } };
const WALK = `import { Card, Part } from '@surface/kit';
export const about = { description: 'Steps one under another.', example: { steps: [{ id: 'a', title: 'Draw', text: 'Take one card.' }] } };
export const check = (d) => (Array.isArray(d.steps) ? null : '"steps" must be a list.');
export default ({ data, title }) => <Card title={title}>{data.steps.map((s) => <Part key={s.id} id={s.id} label={s.title} className="border-t py-3"><b className="block">{s.title}</b><p className="text-sm text-muted-foreground">{s.text}</p></Part>)}</Card>;`;
const later = { later: { kind: 'text', title: 'Moved to the next release', data: { text: '- Sign in with a passkey\n- Import from Google Sheets' } } };
const HALF = 'On Monday at 07:00 instead of Friday. Going back takes two minutes.';
export const release = {
  before: { ...releaseItems({ fast: 'The import is still slow: 40 000 rows in 44 seconds.', half: 'On Friday at 07:00. Going back takes two minutes.', risk: 'Two customers use their own import.',
    rows: [row('import', 'Faster import', 'In review', 190), row('signin', 'New sign-in page', 'Merged', 48), row('excel', 'Export to Excel', 'Not started', 0), row('dark', 'Dark theme', 'Merged', 9), row('help', 'Help pages', 'Not started', '–')] }), ...later },
  after: { ...releaseItems({ fast: '**The import is now four times as fast**: 40 000 rows in 11 seconds. That was the last measurement we were waiting for.', half: HALF, risk: 'Two customers use their own import.',
    rows: [row('import', 'Faster import', 'Merged', 212), row('signin', 'New sign-in page', 'Merged', 48), row('excel', 'Export to Excel', 'In review', 31), row('dark', 'Dark theme', 'Merged', 9), row('help', 'Help pages', 'Not started', '–')] }),
    help: { kind: 'text', title: 'First help page', data: { text: 'Draft of the page about importing, ready to read. The pictures follow tomorrow.' } }, ...later },
  components: { Walk: WALK },
  order: ['top', 'now', 'plan', 'work', 'compare', 'notes', 'risks', 'walk', 'check', 'help', 'later', 'bar'],
  planText: block(sent({ plan: releasePlan(HALF) })),
};
/** A component with marks of its own look, on a surface without a strip or a bar. */
const TILES = [['import', 'Faster import', '40 000 rows in 11 seconds'], ['signin', 'New sign-in page', 'Merged on Tuesday'], ['excel', 'Export to Excel', 'Columns follow the screen'], ['dark', 'Dark theme', 'Merged on Monday'], ['passkey', 'Sign in with a passkey', 'First version to look at'], ['help', 'Help pages', 'The page about importing']].map(([id, name, text]) => ({ id, name, text }));
export const deliveries = {
  before: { board: { kind: 'deliveries', title: 'Release 4.2', data: { tiles: TILES.filter((x) => x.id !== 'passkey') } } },
  after: { board: { kind: 'deliveries', title: 'Release 4.2', needs_you: ['excel', 'help'], data: { tiles: TILES } } },
  components: { Deliveries: `import { Part, SendStatus, useAddress, useAttention, useDraft, useMark } from '@surface/kit';
import { Button } from '@surface/ui';
export const about = { description: 'What was delivered, each with a verdict.', example: { tiles: [{ id: 'a', name: 'Dark theme', text: 'Merged on Monday' }] } };
export const check = (d) => (Array.isArray(d.tiles) ? null : '"tiles" must be a list.');
function Tile({ name, text }) {
  const is = useMark(); const [, enter, sendThis] = useDraft('fields', useAddress());
  const say = (value) => { enter({ label: name, value }); sendThis(); };
  return <div className={'flex h-32 flex-col gap-1.5 rounded-xl border px-4 py-3.5 ' + (is === 'waiting' ? 'border-warning bg-warning/15' : 'bg-card')}><strong className="font-semibold">{name}</strong><span className="text-sm text-muted-foreground">{text}</span>
    <span className="mt-auto flex items-center gap-2 text-[13px] font-semibold">{is === 'waiting' ? <><Button size="sm" onClick={() => say('Good')}>Good</Button><Button size="sm" variant="outline" onClick={() => say('Not yet')}>Not yet</Button></>
      : is === 'new' || is === 'changed' ? <><i className="size-2.25 rounded-full bg-news" /><span className="text-news">New since you last looked</span></> : <span className="text-muted-foreground">Done</span>}</span></div>;
}
/** With a key of its length, so that the list has as many hooks each time. */
function News({ at }) { const n = at.map((x) => useMark(x)).filter((is) => is === 'new' || is === 'changed').length; return n > 0 && <span className="text-muted-foreground">, {n} {n === 1 ? 'is' : 'are'} new</span>; }
export default function Deliveries({ data, title }) {
  const own = useAddress(); const { waiting, changed, jump } = useAttention();
  return <div className="mx-auto max-w-[75rem] p-4 md:p-6"><p className="text-sm text-muted-foreground">{title}</p>
    <button className="mt-0.5 mb-4.5 cursor-pointer text-left text-[26px] leading-tight font-semibold tracking-tight" onClick={() => jump(waiting.length ? waiting : changed)}>{waiting.length} deliveries wait for your verdict<News key={data.tiles.length} at={data.tiles.map((x) => own + '/' + x.id)} /></button>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3">{data.tiles.map((x) => <Part key={x.id} id={x.id} label={x.name} mark={false} className="[&>.comment-btn]:hidden"><Tile name={x.name} text={x.text} /></Part>)}</div><SendStatus /></div>;
}` },
};
export const order = ['top', 'now', 'options', 'store', 'plan', 'flow', 'load', 'risks', 'idea', 'bar'];
/** Steps in steps, of which the line that opens one stands outside of its `Part`, and in one a line that opens the part; a paragraph, and an option that is high: for the pictures of Point mode. */
export const guide = sent({ ...bars, guide: { kind: 'steps', title: 'How a turn goes', data: { steps: [
    { id: 'draw', name: 'Draw', line: 'Take one card.', text: 'Always from the pile, never from the discards.', steps: [{ id: 'empty', name: 'If the deck is empty', line: 'Shuffle the discards.', text: 'They are the new deck.' }, { id: 'full', name: 'If your hand is full', line: 'Discard one first.', text: 'Seven cards is the most.' }] },
    { id: 'play', name: 'Play', line: 'Put one card down.', text: 'Face up, so that everyone can see it.', more: 'Which cards may be put down' }] } },
  words: { kind: 'text', title: 'Before the first turn', data: { text: 'Shuffle **all** the cards, then deal `7` to each player and put the rest face down.' } },
  ask: { kind: 'ask', title: 'House rule', data: { id: 'rule', questions: [{ id: 'q', header: 'Rule', question: 'How is a tie settled?', options: [
    { id: 'card', label: 'One more card each', description: 'The higher card wins.', preview: Array.from({ length: 40 }, (_, i) => `${i + 1}. Each tied player draws; the higher card wins, else draw again.`).join('\n') },
    { id: 'split', label: 'Split the points', description: 'No more cards.' }] }] } } }, {
  components: { Steps: `import { Card, Part } from '@surface/kit';
export const about = { description: 'Steps in steps.', example: { steps: [{ id: 'a', name: 'Draw', line: 'Take one card.', text: 'From the pile.' }] } };
export const check = (d) => (Array.isArray(d.steps) ? null : '"steps" must be a list.');
const Step = ({ s }) => <li><button type="button" className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted">
    <svg className="mt-0.5 size-5 shrink-0" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 8l5 5 5-5" /></svg><span><b className="block">{s.name}</b><span className="block text-sm text-muted-foreground">{s.line}</span></span></button>
  <Part id={s.id} label={s.name} className="ml-4 border-l-2 py-1 pl-4">{s.more && <div className="flex"><button type="button" className="flex flex-1 items-center justify-between rounded-md bg-muted px-2 py-1.5 text-left"><b>{s.more}</b><span>+</span></button></div>}<p>{s.text}</p>{s.steps && <ul className="mt-1 space-y-1">{s.steps.map((x) => <Step key={x.id} s={x} />)}</ul>}</Part></li>;
export default ({ data, title }) => <Card title={title}><ul className="space-y-2">{data.steps.map((s) => <Step key={s.id} s={s} />)}</ul></Card>;` },
});
/** One list that a board and a table show, each with its own keys; parts by entry; and what waits for its data, as an item, as a part and as a file (`file`: its source). */
export const context = (file) => ({
  layout: { ...bars,
    work: { kind: 'board', title: 'Work', bind: { lanes: 'board/lanes', cards: { each: 'board/cards', bind: { title: 'title', text: 'text', lane: 'lane' } } } },
    owners: { kind: 'table', title: 'Who does what', bind: { rows: 'board/cards' }, settings: { columns: [{ id: 'title', label: 'Task' }, { id: 'owner', label: 'Who' }, { id: 'lane', label: 'Lane' }] } },
    review: { kind: 'page', title: 'Findings', bind: 'review', parts: [{ each: 'findings', kind: 'text', title: { bind: 'name' }, bind: { text: 'words' } }, { each: 'extras' }, { id: 'sum', title: 'Conclusion', kind: 'text', bind: 'summary' }] },
    measured: { kind: 'table', title: 'Measured', bind: { rows: 'measured' }, settings: { columns: [{ id: 'name', label: 'Run' }, { id: 'ms', label: 'ms' }] } },
    notes: { kind: 'text', title: 'Notes', bind: 'notes' } },
  set: { board: { lanes: [{ id: 'todo', label: 'To do' }, { id: 'busy', label: 'Busy' }, { id: 'done', label: 'Done' }], cards: [{ id: 'c11', title: 'Import', text: 'From the old reader.', lane: 'todo', owner: 'Ada' }, { id: 'c12', title: 'Export', lane: 'todo', owner: 'Bo' }, { id: 'c13', title: 'Print', lane: 'busy', owner: 'Cy' }] },
    review: { intro: 'What the review found.', findings: [{ id: 'f1', name: 'Slow start', words: 'Four seconds on a phone.' }, { id: 'f2', name: 'No undo', words: 'A removed card is gone.' }], extras: [{ id: 'risk', kind: 'table', title: 'By risk', data: { columns: [{ id: 'n', label: 'Finding' }, { id: 'r', label: 'Risk' }], rows: [{ id: 'a', n: 'Slow start', r: 'Low' }] } }] } },
  sources: { measured: { file } }, order: ['top', 'work', 'owners', 'review', 'measured', 'notes', 'bar'],
});
/** The component in the skill that fills the screen and sends a press at once. */
export const VERDICT = /```tsx\n([^`]*function Verdict[^]*?)```/.exec(fs.readFileSync(new URL('../conventions/use-a-surface.md', import.meta.url), 'utf8'))[1];

/** What is at work now, by cc's own state: for the pictures of it. `busy` and `quiet` are sessions that run, one of them in a turn. */
export const atWork = (busy, quiet) => sent({
  ...bars,
  cards: { kind: 'agent-cards', title: 'Agents', data: { roster: [{ id: 'docs', name: 'Docs agent', task: 'Check the README', session: busy }, { id: 'tests', name: 'Test agent', task: 'Find slow tests', session: quiet }, { id: 'style', name: 'Style agent', task: 'Look at the wording', session: 'ab12cd34' }],
    events: [{ id: 'line-1', agent: 'docs', type: 'start', text: 'Reading the README beside the code.' }, { id: 'line-2', agent: 'tests', type: 'start', text: 'Running the suite once as it is.' }, { id: 'line-3', agent: 'style', type: 'start', text: 'Reading the page texts.' }] } },
  live: { kind: 'session-status', title: 'Who is at work', data: { sessions: [{ id: 'me', name: 'Conductor' }, { id: 'docs', name: 'Docs worker', session: busy }, { id: 'tests', name: 'A worker with a long name that tests everything', session: quiet }, { id: 'style', name: 'Style worker', session: 'ab12cd34' }] } },
});
