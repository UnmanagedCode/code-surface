// A surface with something of everything, for `npm run try` and the screenshots.
export const plan = (title = 'Add the schema') => ({ kind: 'plan', title: 'Move to SQLite', data: { summary: 'Two steps, no downtime.', items: [{ id: 'one', title, text: 'One table, with an index on `day`.', verified: true, basis: 'Ran it on a copy' }, { id: 'two', title: 'Switch the reader', text: 'Behind a flag, so it can be turned back.' }] } });
export const block = (v) => `\`\`\`surface\n${JSON.stringify(v)}\n\`\`\``;
export const PLAN_TEXT = `# Move to SQLite\n\nThe whole reasoning, as the conductor wrote it.\n\n${block({ items: { plan: plan() } })}`;
export const items = {
  now: { kind: 'text', title: 'Where we are now', data: { text: 'The benchmarks are **done**. SQLite wins on speed; files are easier to read by hand.\n\n- 10 000 rows: 4 ms against 210 ms\n- Both survive a crash' } },
  options: { kind: 'compare', title: 'Where to keep the data', data: { criteria: [{ id: 'speed', label: 'Speed' }, { id: 'ops', label: 'Upkeep' }], options: [
    { id: 'sqlite', title: 'SQLite', summary: 'One file, with transactions.', recommended: true, values: { speed: 'Fast', ops: 'None' }, pros: ['Transactions', 'One file to back up'], cons: ['Not readable by hand'] },
    { id: 'files', title: 'JSON files', summary: 'One file per day.', values: { speed: 'Slow above 10k rows', ops: 'None' }, pros: ['Readable'], cons: ['No transactions'] }] } },
  store: { kind: 'choice', data: { prompt: 'Which store?', options: [{ id: 'sqlite', label: 'SQLite', description: 'One file', recommended: true }, { id: 'files', label: 'JSON files' }] } },
  flow: { kind: 'diagram', title: 'How it fits', data: { mermaid: 'flowchart LR; App[Phone app]-->Gate[Access check]; Gate-->Reader[Day reader]; Reader-->Cache[Warm cache]; Cache-->Store[(SQLite file)]; Store-->Copy[Nightly copy]; Worker-->Store', caption: 'Only the reader changes' } },
  risks: { kind: 'table', title: 'Risks', data: { tick: true, columns: [{ id: 'name', label: 'Risk' }, { id: 'days', label: 'Days' }, { id: 'known', label: 'Seen before' }, { id: 'sign', label: 'First sign' }, { id: 'answer', label: 'What we do' }], rows: [{ id: 'lock', name: 'Lock-in', days: 3, known: false, sign: 'Queries that only SQLite understands', answer: 'Keep every query behind the reader' }, { id: 'loss', name: 'Data loss', days: 1, known: true, sign: 'A nightly copy that is smaller than the last', answer: 'Compare the row counts and stop the writer' }] } },
  idea: { kind: 'idea', title: 'Weekly digest', data: { pitch: 'One mail on Friday with what changed.', sections: [{ id: 'who', title: 'Who it is for', text: 'People who skip the daily feed.', status: 'assumption' }, { id: 'cost', title: 'Cost', text: 'Two days.', status: 'settled' }], parts: [{ id: 'missing', kind: 'comment', data: { prompt: 'What is missing?' } }] } },
  load: { kind: 'load-bars', title: 'Load per hour', data: { bars: [{ id: 'h9', label: '09:00', value: 34 }, { id: 'h12', label: '12:00', value: 88 }, { id: 'h15', label: '15:00', value: 61 }] } },
};
export const components = { LoadBars: `import { useKept, Part } from '@surface/kit';
import { Button } from '@surface/ui';
export const about = { description: 'Bars with a value each.', example: { bars: [{ id: 'a', label: 'A', value: 40 }] } };
export const check = (d) => (Array.isArray(d.bars) ? null : '"bars" must be a list.');
export default function LoadBars({ data }) {
  const [numbers, setNumbers] = useKept('numbers', true);
  const most = Math.max(...data.bars.map((b) => b.value));
  return <div className="space-y-2">
    {data.bars.map((b) => <Part key={b.id} id={b.id} label={b.label}><div className="flex items-center gap-3"><span className="w-14 text-sm text-muted-foreground">{b.label}</span>
      <div className="h-6 rounded bg-primary/80" style={{ width: (b.value / most) * 70 + '%' }} />{numbers && <span className="text-sm">{b.value}</span>}</div></Part>)}
    <Button variant="outline" size="sm" onClick={() => setNumbers(!numbers)}>{numbers ? 'Hide' : 'Show'} the numbers</Button>
  </div>;
}` };
export const order = ['now', 'options', 'store', 'plan', 'flow', 'load', 'risks', 'idea'];
