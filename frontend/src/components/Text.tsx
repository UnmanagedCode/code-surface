import { Md } from '@surface/kit';
export const about = { description: 'Text in markdown.', example: { text: 'Some **markdown**.' } };
export const fields = { text: 'text' };
export const check = (d: any) => (typeof d.text === 'string' ? null : '"text" must be a string.');
export default function Text({ data }: { data: { text: string } }) { return <Md text={data.text} />; }
