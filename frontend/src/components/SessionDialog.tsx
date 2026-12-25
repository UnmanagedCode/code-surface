import { Button } from '@/components/ui/button';
import { actions } from '@/state/actions';
import { getState } from '@/state/page';
export const about = { description: "A button that opens a session's own page beside the surface: a worker's, or without `session` yours.", example: { session: 'ab12cd34', label: 'Watch the worker' } };
export const fields = { session: 'text', label: 'text' };
export const check = (d: any) => (d.session === undefined || /^[A-Za-z0-9_-]+$/.test(d.session) ? null : '"session" must be a session id.');
export default function SessionDialog({ data }: { data: any }) {
  return <Button type="button" variant="outline" onClick={() => actions.openSession(data.session ?? getState().session)}>{data.label ?? 'Open the session'}</Button>;
}
