import { useEffect, useState } from 'react';
import { Tag } from '@/components/Tag';
import { Button } from '@/components/ui/button';
import { post } from '@/state/api';
type Row = { name: string; title: string; finished: boolean; waits: boolean; running: boolean; at: number };
export function List({ go }: { go: (name: string) => void }) {
  const [list, setList] = useState<{ surfaces: Row[]; unreadable: string[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const look = () => { if (!document.hidden) fetch('api/surfaces').then((r) => { if (!r.ok) throw new Error(`The plugin answered ${r.status}.`); return r.json(); }).then((v) => { setList(v); setFailed(false); }, () => setFailed(true)); };
  const reopen = (surface: string) => { setRefused(null); post('reopen', { surface }).then(look, (e) => setRefused(e instanceof TypeError ? 'The plugin could not be reached.' : e.message)); };
  useEffect(() => {
    document.title = 'Code Surface';
    look();
    const timer = setInterval(look, 5000);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look); };
  }, []);
  const Group = ({ title, rows }: { title: string; rows: Row[] }) => (rows.length ? <section className="mt-6"><h2 className="mb-2 text-sm font-semibold text-muted-foreground">{title}</h2>
    <ul className="space-y-2">{rows.map((s) => <li key={s.name} className="flex items-center gap-2"><a className="flex min-w-0 flex-1 flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-3 hover:bg-accent" href={`?s=${s.name}`} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(s.name); }}>
      <span className="min-w-0 flex-1 basis-48"><strong className="block font-semibold [overflow-wrap:anywhere]">{s.title}</strong><span className="text-sm text-muted-foreground">{new Date(s.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span></span>
      {s.waits && <Tag tone="warn">Waiting on you</Tag>}{!s.finished && !s.running && <Tag tone="warn">Session not running</Tag>}</a>
      {s.finished && <Button type="button" variant="outline" aria-label={`Reopen ${s.title}`} onClick={() => reopen(s.name)}>Reopen</Button>}</li>)}</ul></section> : null);
  return <main className="h-full overflow-y-auto p-4"><div className="mx-auto max-w-2xl">
    <h1 className="text-xl font-semibold">Code Surface</h1>
    <p className="mt-1 text-sm text-muted-foreground">Ask a conductor to “use a surface for this” and it opens one here.</p>
    {failed && <p role="alert" className="mt-4 rounded-lg bg-muted px-3 py-2 text-sm">The plugin cannot be reached. Trying again.</p>}
    {refused && <p role="alert" className="mt-4 rounded-lg bg-muted px-3 py-2 text-sm">{refused}</p>}
    {list && !list.surfaces.length && <p className="mt-6">There are none yet.</p>}
    <Group title="Active" rows={list?.surfaces.filter((s) => !s.finished) ?? []} />
    <Group title="Finished" rows={list?.surfaces.filter((s) => s.finished) ?? []} />
    {!!list?.unreadable.length && <p className="mt-6 text-sm text-muted-foreground">Not readable, and left as they are: {list.unreadable.join(', ')}</p>}
  </div></main>;
}
