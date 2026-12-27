import { useSurface } from '@surface/kit';
/** What stands in the place of an item or a part until its data is there. It has no `about`, so no agent finds it in the library: a layout whose data is not there gives it. `list`: a whole list of parts is to come. */
export const fields = { for: 'text', list: 'flag' };
export default function Waiting({ data }: { data: { for?: string } }) {
  const finished = useSurface((s) => s.finished);
  return <p className="stand-in text-sm text-muted-foreground">{finished ? 'This was never filled in.' : data.for === 'file' ? 'Waiting for a file to be written.' : 'Waiting for content.'}</p>;
}
