import { Card, needList, openSession, Part, SessionState } from '@surface/kit';
import { Button } from '@surface/ui';

export const fields = { sessions: [{ id: 'text', name: 'text', session: 'text' }] };
export function check(data) {
  const wrong = needList(data, 'sessions', ['id', 'name']);
  if (wrong) return wrong;
  const odd = data.sessions.find((s) => s.session !== undefined && !(typeof s.session === 'string' && /^[A-Za-z0-9_-]+$/.test(s.session)));
  return odd ? `"session" of "${odd.id}" in "sessions" must be a session id, or be left out for your own.` : null;
}

export default function SessionStatus({ data, title }) {
  return <Card title={title}>
    <div className="space-y-2">{data.sessions.map((s) => <Part key={s.id} id={s.id} label={s.name} className="rounded-lg border p-4">
      <h3 className="font-semibold [overflow-wrap:anywhere]">{s.name}</h3>
      {/* A line of its own, clear of the comment button: its words then move nothing. */}
      <div className="clear-right"><SessionState session={s.session} /></div>
      <Button size="sm" variant="outline" className="mt-2" onClick={() => openSession(s.session)}>Open session</Button>
    </Part>)}</div>
  </Card>;
}
