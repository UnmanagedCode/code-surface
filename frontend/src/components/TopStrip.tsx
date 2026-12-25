import { Attention, Dock, finish, openSession, reopen, showList, useSurface } from '@surface/kit';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export const about = {
  description: "The strip at the top of the screen: back to the list of surfaces, the surface's title, how much waits on the user and has changed, the session beside it, and Finish or Reopen.",
  example: {},
};
export const fields = {};
export const bare = true;

export default function TopStrip() {
  const { title, session, finished, online, dialog } = useSurface((s) => ({ title: s.title, session: s.session, finished: s.finished, online: s.online, dialog: s.dialog }));
  return <Dock edge="top"><header data-ui className="border-b bg-card px-2.5 py-2 md:px-4">
    <div className="flex items-center gap-2">
      <Button type="button" variant="ghost" size="sm" aria-label="All surfaces" title="All surfaces" onClick={showList}>←</Button>
      <h1 className="min-w-0 flex-1 truncate font-semibold">{title}</h1>
      {!online && <Badge variant="outline" className="border-current text-caution">Reconnecting…</Badge>}
      <Attention />
      {session && <Button type="button" variant="outline" size="sm" onClick={() => openSession(dialog ? null : session)}>Session</Button>}
      {finished ? <Button type="button" size="sm" onClick={reopen}>Reopen</Button> : <Button type="button" variant="outline" size="sm" onClick={finish}>Finish</Button>}
    </div>
    {finished && <p className="px-1 pt-1 text-sm text-muted-foreground">This surface is finished. Reopen it to go on.</p>}
  </header></Dock>;
}
