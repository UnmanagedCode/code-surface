import { useAddress, useDraft } from '@surface/kit';
import { Textarea } from '@surface/ui';
import { useFinished } from '@/state/inputs';
export const about = { description: 'A text field for an open question. Everything can be commented on without it.', example: { prompt: 'What worries you most?', placeholder: 'Anything' } };
export const fields = { prompt: 'text', placeholder: 'text' };
export const check = (d: any) => (typeof d.prompt === 'string' && d.prompt ? null : '"prompt" must say what to write about.');
export default function Comment({ data }: { data: any }) {
  const ref = useAddress();
  const [f, setF] = useDraft('fields', ref);
  const closed = useFinished();
  return <label className="block"><span className="mb-1.5 block font-semibold">{data.prompt}</span><Textarea rows={3} data-input={ref} data-label={data.prompt} disabled={closed} placeholder={data.placeholder ?? ''} value={f?.value ?? ''}
    onChange={(e) => setF(e.target.value ? { ref, label: data.prompt, value: e.target.value } : null)} /></label>;
}
