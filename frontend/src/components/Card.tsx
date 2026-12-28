// The frame of the built-in kinds: a border, a title, a comment button, and where its files came from.
import { useContext, useState, type ReactNode } from 'react';
import { LINK } from '@/lib/link';
import { clock } from '@/lib/time';
import { cn } from '@/lib/utils';
import { Address, Framed, Marked } from '@/runtime/host';
import { refresh } from '@/state/actions';
import { useMarkAt } from '@/state/marks';
import { useSurface, type ItemState } from '@/state/page';
import { useComment } from './CommentBox';
import { Mark } from './Mark';
import { Warn } from './Tag';

/** As wide as cc's own column, and a little in from the edges of the screen. */
export const CARD = 'part mx-auto mt-3 mb-4 w-[calc(100%-1.25rem)] max-w-(--cc-session-width,72rem) rounded-xl border bg-card p-3 pt-4 md:w-[calc(100%-2rem)] md:p-4';

function Sources({ list }: { list: NonNullable<ItemState['sources']> }) {
  const [busy, setBusy] = useState(false);
  return <p className="mt-3 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
    {list.map((s) => <span key={s.project + s.system}>{s.unreachable ? `${s.system} cannot be reached. ${s.at ? `Showing what was read at ${clock(s.at)}.` : ''}` : `From ${s.project} on ${s.system}, read ${clock(s.at)}`}</span>)}
    <button type="button" className={LINK} disabled={busy} onClick={() => { setBusy(true); void refresh().finally(() => setBusy(false)); }}>{busy ? 'Reading…' : 'Refresh'}</button></p>;
}

type Props = { title?: string; mark?: boolean; className?: string; children?: ReactNode };
/** Who frames an element does so once: in `parts` the part has done it, and a `Card` without a title of its own would only repeat that. */
export function Card({ mark: asked, untitled, ...rest }: Props & { untitled?: string }) {
  const ref = useContext(Address); const around = useContext(Marked); const mark = asked ?? around ?? true;
  const part = useContext(Framed);
  return part?.ref === ref && (!rest.title || rest.title === part.title) ? <Marked.Provider value={mark}>{rest.children}</Marked.Provider> : <Frame {...rest} untitled={untitled} mark={mark} />;
}
function Frame({ title, untitled, mark, className, children }: Props & { untitled?: string }) {
  const ref = useContext(Address);
  const item = useSurface((s) => { const i = s.items[ref]; return i ? { title: i.title, sources: i.sources, older: i.older } : null; });
  const name = title ?? item?.title ?? ref;
  const { button, box } = useComment(ref, name, 'float-right -mt-1.5 mb-1.5 ml-1');
  const waits = useMarkAt(ref) === 'waiting' && mark;
  return <Marked.Provider value={mark}><section className={cn(CARD, 'part-card', waits && 'waits', className)} data-ref={ref} data-label={name}>{button}{mark && <Mark className="-top-px -left-px" />}
    {(title || untitled) && <h2 className="mb-2.5 text-lg font-semibold">{title || untitled}</h2>}
    {item?.older?.map((file) => <Warn key={file}><span className="[overflow-wrap:anywhere]">{file}</span> is gone or cannot be used: what comes from it is not up to date.</Warn>)}{children}
    {item?.sources && <Sources list={item.sources} />}
    {box && <div className="clear-both mt-2" data-ui>{box}</div>}</section></Marked.Provider>;
}
