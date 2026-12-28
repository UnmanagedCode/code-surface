import { useState } from 'react';
import { Card, Md, Part, send, SendStatus, useAddress, useAsk, useQueue, useSurface } from '@surface/kit';
import { Badge, Button, cn, Input } from '@surface/ui';

// Draws what `$ask` holds, and answers it with `useAsk`. To draw your question in your own way, start from here.
export const fields = { id: 'text', questions: [{ id: 'text', header: 'text', question: 'text', multiSelect: 'flag', options: [{ id: 'text', label: 'text', description: 'text', preview: 'text' }] }] };
export const check = (data) => (typeof data.id === 'string' && Array.isArray(data.questions) ? null : 'It needs "id" and "questions": bind the item to "$ask".');

export default function Ask({ data, title }) {
  const { id: latest, open, answerOf, pick, write } = useAsk();
  const address = useAddress();
  const finished = useSurface((s) => s.finished);
  const others = useQueue().entries.filter((e) => !e.asked).length;
  const [busy, setBusy] = useState(false);
  if (!data.questions.length) return null;
  // An example, such as one that is offered to be saved, is not the question that you wait on: it takes no input.
  const current = data.id === latest;
  const active = current && open; const closed = current && !open;
  const answers = data.questions.map((q) => answerOf(q.id));
  const complete = answers.every((a) => a.picked.length || a.words.trim());
  const said = answers.some((a) => a.answered);
  const submit = async () => { setBusy(true); try { await send(); } finally { setBusy(false); } };

  return <Card title={title} untitled="Question">
    {closed && !said && <p className="mb-2 text-sm text-muted-foreground">{finished ? 'Not answered here.' : 'Not answered here. The conductor no longer waits for this.'}</p>}
    {/* The ids are new with every ask, so these are new elements: a press that began on an earlier question does nothing. */}
    {data.questions.map((q, i) => { const a = answers[i]; return <Part key={q.id} id={q.id} label={q.question} className="pt-4 pb-2">
      <div role="group" aria-label={q.question}>
        {q.header && <Badge variant="secondary" className="mb-1">{q.header}</Badge>}
        <p className="pb-2 font-semibold [overflow-wrap:anywhere]">{q.question}</p>
        {closed && said && <p className="mb-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{a.answered ? <>You answered{a.words ? <>{a.picked.length ? ', with the note: ' : ' in your own words: '}<strong className="whitespace-pre-wrap">{a.words}</strong></> : '.'}</> : 'Not answered.'}</p>}
        <div className="clear-right grid grid-cols-1 gap-2">{q.options.map((o) => <Part key={o.id} id={o.id} label={o.label} data-whole className={cn('rounded-lg border px-3 pt-4 pb-2.5', a.picked.includes(o.id) && 'border-primary bg-accent')}>
          <label className={cn('block', active && 'cursor-pointer')}>
            <span className="flex gap-2.5">
              <input className="mt-1 size-4.5 flex-none accent-primary" type={q.multiSelect ? 'checkbox' : 'radio'} name={`${address}/${q.id}`} checked={a.picked.includes(o.id)} disabled={!active} onChange={() => {}} onClick={() => pick(q.id, o.id)} />
              <span className="min-w-0 [overflow-wrap:anywhere]"><strong className="font-semibold">{o.label}</strong>{o.description && <Md text={o.description} className="text-sm text-muted-foreground" />}</span>
            </span>
            {o.preview && <pre className="mt-2 rounded-md border bg-muted px-2.5 py-2 font-mono text-xs whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{o.preview}</pre>}
          </label>
        </Part>)}</div>
        {!closed && <Input className="mt-2" type="text" disabled={!active} placeholder={a.picked.length ? 'Add a note (optional)' : 'Something else…'} aria-label={`Your own words on ${q.question}`} value={a.words} onChange={(e) => write(q.id, e.target.value)} />}
      </div>
    </Part>; })}
    {!closed && <Button type="button" className="mt-3" disabled={!active || !complete || busy} onClick={submit}>{others ? `Send answer with ${others} ${others === 1 ? 'note' : 'notes'}` : 'Send answer'}</Button>}
    <div className="mt-2 empty:hidden"><SendStatus /></div>
  </Card>;
}
