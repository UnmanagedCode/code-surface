import { Md, needList, Part, Parts, useAddress, useDraft, useKept, useLibrary, Inline, Draw, checkParts } from '@surface/kit';
import { Alert, Badge, Button, Card, Checkbox, cn, Input, Label, Textarea } from '@surface/ui';
import Table from '@surface/components/Table';
import { useEffect, useState } from 'react';
export const about = { description: 'A number with a remark.', example: { value: 3, marks: [{ id: 'a', label: 'Low' }] } };
export const check = (d) => needList(d, 'marks', ['id', 'label']) ?? checkParts(d);
export default function Meter({ data, title }) {
  const ref = useAddress();
  const [open, setOpen] = useKept('open', true);
  const [draft, setDraft] = useDraft('fields', ref);
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  return <Card className={cn('p-3', open && 'border-primary')}>
    <Badge>{title}</Badge><Alert><Inline text={`value **${data.value}**`} /></Alert><Md text="A *remark*:" />
    <Label>Remark<Input value={draft?.value ?? ''} onChange={(e) => setDraft({ ref, label: 'Remark', value: e.target.value })} /></Label>
    <Checkbox aria-label="Tick" /><Textarea aria-label="More" /><Button onClick={() => setOpen(!open)}>{ready ? 'effects ran' : 'waiting'}</Button>
    {data.marks.map((m) => <Part key={m.id} id={m.id} label={m.label}>{m.label}</Part>)}
    <Draw kind="text" data={{ text: 'drawn by name' }} /><Parts parts={data.parts} />
    <Table data={{ columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'r', n: 1 }] }} />
  </Card>;
}
