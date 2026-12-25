// Tells the user which of what they entered is about something that has changed or gone, and offers what to do about it.
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { confirm, discard, useFinished, useOne, useUnsure, type Unsure } from '@/state/inputs';
import { useSurface } from '@/state/page';
import { Warn } from './Tag';

const MARKED = 'It goes out marked as written about an earlier version.';
const Act = (p: { onClick: () => void; children: ReactNode }) => <Button type="button" variant="outline" size="sm" {...p} />;
const Acts = ({ children }: { children: ReactNode }) => <span className="mt-1.5 flex flex-wrap gap-2">{children}</span>;
const Quietly = ({ children }: { children: ReactNode }) => <p className="my-2 text-sm text-muted-foreground">{children}</p>;

/** At a comment box: what it was written about has changed. */
export function Aged({ section = 'comments', id }: { section?: 'comments' | 'answers'; id: string }) {
  const u = useOne(section, id); const finished = useFinished();
  if (u?.became !== 'changed' || !u.words || finished) return null;
  return <Quietly>This changed since you wrote about it. {MARKED}{u.now !== null && <Acts><Act onClick={() => confirm(u)}>Still right</Act></Acts>}</Quietly>;
}

const quoted = (list: string[]) => list.map((x) => `“${x}”`).join(', ');
function say({ section, d, rows, became, words, now }: Unsure): ReactNode {
  const what = section === 'comments' ? <>What you wrote on “{d.quote ?? d.label}”</> : section === 'fields' ? <>What you {words ? 'wrote' : 'entered'} at “{d.label ?? d.ref}” ({d.value})</>
    : section === 'answers' ? <>Your answer to “{d.prompt ?? d.ref}”{d.other || d.labels?.length ? ` (${[...(d.labels ?? []), d.other].filter(Boolean).join(', ')})` : ''}</>
    : <>Your tick on {quoted(rows ? d.rows.filter((_: string, i: number) => rows.includes(d.ids[i])) : d.rows)}</>;
  if (became === 'gone') return <>{what} is about something that was removed.{words ? ' It goes out marked so.' : ''}</>;
  if (words) return <>{what} is about something that has changed since. {MARKED}</>;
  return <>{what} was for an earlier version of this. {rows && now !== null ? `It now reads “${now}”.` : now === null ? 'Enter it again if it still holds.' : 'Check it before you send it.'}</>;
}
function List({ all }: { all: Unsure[] }) {
  return <>{all.map((u) => { const acts = <Acts>{u.now !== null && u.became === 'changed' && <Act onClick={() => confirm(u)}>Still right</Act>}<Act onClick={() => discard(u)}>Discard</Act></Acts>;
    return <div key={`${u.section}:${u.key}:${u.became}`} role="status">{u.words ? <Quietly>{say(u)}{acts}</Quietly> : <Warn>{say(u)}{acts}</Warn>}</div>; })}</>;
}
/** Under an item: what was entered on it. */
export function Notices({ name }: { name: string }) {
  const all = useUnsure((n) => n === name).filter((u) => !u.there);
  return useFinished() ? null : <List all={all} />;
}
/** What was entered on items that are no longer there. */
export function Orphans({ className }: { className: string }) {
  const items = useSurface((s) => Object.keys(s.items));
  const all = useUnsure((n) => !items.includes(n));
  return useFinished() || !all.length ? null : <section className={className}><List all={all} /></section>;
}
