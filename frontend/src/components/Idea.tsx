import { checkParts, Inline, Md, needList, Part, Parts } from '@surface/kit';
import { Tag } from './Tag';
export const about = {
  description: 'An idea taking shape: a pitch, and sections that are `settled`, `open` or an `assumption` (`status`).',
  example: {
    pitch: 'One mail on Friday with what changed.',
    sections: [{ id: 'who', title: 'Who it is for', text: 'People who skip the daily feed.', status: 'assumption' }, { id: 'cost', title: 'Cost', text: 'Two days.', status: 'settled' }],
    parts: [{ id: 'missing', kind: 'comment', data: { prompt: 'What is missing?' } }],
  },
};
export const fields = { pitch: 'text', sections: [{ id: 'text', title: 'text', text: 'text', status: { one: ['settled', 'open', 'assumption'] } }], parts: 'any' };
export const check = (d: any) => (typeof d.pitch !== 'string' ? '"pitch" must be a string.' : needList(d, 'sections', ['id', 'title', 'text'], { optional: true }) ?? checkParts(d));
const TAG: Record<string, ['ok' | 'warn', string]> = { settled: ['ok', 'Settled'], open: ['warn', 'Open'], assumption: ['warn', 'Assumption'] };
export default function Idea({ data }: { data: any }) {
  return <><Part id="pitch" label="The pitch" className="text-lg"><Md text={data.pitch} /></Part>
    {(data.sections ?? []).map((s: any) => <Part key={s.id} id={s.id} label={s.title} className="mt-4 border-t pt-4 pb-1">
      <h3 className="mb-2 font-semibold"><Inline text={s.title} /> {TAG[s.status] && <Tag tone={TAG[s.status][0]}>{TAG[s.status][1]}</Tag>}</h3><Md text={s.text} /></Part>)}
    <Parts parts={data.parts} /></>;
}
