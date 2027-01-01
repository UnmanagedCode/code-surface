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
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{s.name}</span>
        <SessionState session={s.session} />
        <Button size="sm" variant="outline" className="sm:ml-auto" onClick={() => openSession(s.session)}>Open session</Button>
      </div>
    </Part>)}</div>
  </Card>;
}
