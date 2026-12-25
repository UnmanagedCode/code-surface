import { checkParts, Md, Parts } from '@surface/kit';
export const about = { description: 'Any parts, in order, as one item.', example: { intro: 'So far:', parts: [{ id: 'a', kind: 'text', title: 'First', data: { text: 'It works.' } }] } };
export const fields = { intro: 'text', parts: 'any' };
export const check = (d: any) => (d.parts ? checkParts(d) : '"parts" must be a list.');
export default function Page({ data }: { data: any }) { return <>{data.intro && <Md text={data.intro} />}<Parts parts={data.parts} /></>; }
