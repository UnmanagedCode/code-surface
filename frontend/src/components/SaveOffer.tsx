import { useState } from 'react';
import { Md, Part } from '@surface/kit';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Address } from '@/runtime/host';
import { say } from '@/state/actions';
import { post } from '@/state/api';
import { useSurface, type Proposal } from '@/state/page';
import { CARD } from './Card';
import { Rows } from './Dock';
import { ItemView } from './Item';

export const about = { description: 'What you offer with propose_save, for the user to save or not. It shows nothing while there is no offer.', example: {} };
export const fields = {};
export const bare = true;

function Offer({ p, saved }: { p: Proposal; saved: (words: string) => void }) {
  const css = useSurface((s) => !!s.css);
  const [busy, setBusy] = useState(false); const [drawn, setDrawn] = useState(false);
  const act = (route: string) => {
    setBusy(true); say(null);
    post(route, { id: p.id, hash: p.hash }).then(() => { if (route === 'save') saved(`Saved “${p.name}” for ${p.scope}.`); }, (e) => say(e.message)).finally(() => setBusy(false));
  };
  const id = `proposal-${p.name.toLowerCase()}`; const brought = Object.keys(p.drawn?.components ?? {});
  return <Part id={id} label={`Proposal: ${p.name}`} as="section" className={cn(CARD, 'proposal border-primary')}>
    <h2 className="mb-1 text-lg font-semibold">Save “{p.name}” to use again?</h2>
    <p className="text-sm">{p.description}</p>
    <p className="mt-1 mb-3 text-sm text-muted-foreground">A {p.type} for {p.scope}. {p.drawn ? 'This is an example of it:' : `It holds parts for other components: ${p.parts?.join(', ')}.`}</p>
    {/* A docked bar is drawn in the example, not in the rows of the page. It clips what sticks out. Its address is outside of this item: an error in it is not one of the item. */}
    {p.drawn && <div inert className="overflow-hidden rounded-lg border border-dashed p-3 opacity-90 [&_.comment-btn]:hidden"><Rows.Provider value={null}><Address.Provider value={id}><Part id="example" label="Example" className="p-0"><ItemView name={`proposal:${p.id}`} item={p.drawn} css={css} onDrawn={() => setDrawn(true)} /></Part></Address.Provider></Rows.Provider></div>}
    {!!p.fixed?.length && <p className="mt-3 text-sm">The same for every job, so none of it should be about this one: {p.fixed.map((t) => `“${t}”`).join(', ')}.</p>}
    {p.asks && <p className="mt-3 text-sm">It has a place for your conductor’s questions.</p>}
    {p.type === 'template' && !!brought.length && <p className="mt-3 text-sm">It brings its own components: {brought.join(', ')}.</p>}
    {p.guide && <><p className="mt-3 mb-1 text-sm text-muted-foreground">Its guide, which is saved with it:</p><Md text={p.guide} className="rounded-lg border border-dashed p-3 text-sm" /></>}
    <div className="mt-3 flex gap-2"><Button type="button" disabled={busy || (!!p.drawn && !drawn)} onClick={() => act('save')}>Save</Button><Button type="button" variant="outline" disabled={busy} onClick={() => act('dismiss')}>Not now</Button></div>
  </Part>;
}
export default function SaveOffer() {
  const { proposals, finished } = useSurface((s) => ({ proposals: s.proposals, finished: s.finished }));
  const [done, setDone] = useState<string | null>(null);
  return <>{!finished && proposals.map((p) => <Offer key={p.id} p={p} saved={setDone} />)}
    {done && <p role="status" className={cn(CARD, 'text-sm')}>{done} <button type="button" className="cursor-pointer px-1 text-muted-foreground underline" onClick={() => setDone(null)}>Dismiss</button></p>}</>;
}
