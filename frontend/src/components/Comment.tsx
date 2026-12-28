import { useAddress } from '@surface/kit';
import { Textarea } from '@/components/ui/textarea';
import { useEntry, useFinished } from '@/state/entries';
import { Aged } from './CommentBox';
export const about = { description: 'A text field for an open question. Everything can be commented on without it.', example: { prompt: 'What worries you most?', placeholder: 'Anything' } };
export const fields = { prompt: 'text', placeholder: 'text' };
export const check = (d: any) => (typeof d.prompt === 'string' && d.prompt ? null : '"prompt" must say what to write about.');
export default function Comment({ data }: { data: any }) {
  const ref = useAddress(); const { value, old, set } = useEntry('fields', ref);
  return <><label className="block" data-whole><span className="mb-1.5 block font-semibold">{data.prompt}</span><Textarea rows={3} disabled={useFinished()} placeholder={data.placeholder ?? ''} value={value?.value ?? ''}
    onChange={(e) => set(e.target.value ? { ref, label: data.prompt, value: e.target.value } : null)} /></label><Aged old={old} /></>;
}
