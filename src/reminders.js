// What the conductor must hear without asking: that its turn left the surface as it was, and what does not work on the page.
import { itemOf } from '../shared/names.js';
import { background } from './background.js';
import { str } from './message.js';
import { isPlan, pending } from './open.js';
import { problemLine } from './updates.js';
import { placeIn } from './workshop/positions.js';

export const MARKER = 'Automatic message from Code Surface, not from the user.';

/** `graceMs`: how long after a turn's end it is judged. `session(sid)`: the row of a live session, read afresh. */
export function createReminders({ store, link, cc, cacheDir, graceMs = 800, tracked, update, tell, locked, open, session }) {
  const { allKeys, isShown } = open;
  function turnEnded(t, before) {
    const end = t.lastEnd; const { spoke: spoken } = store.state(t.name);
    const about = { silent: !!before && !(spoken?.id === t.instId && spoken.seq >= before._seq), failed: end.isError === true || (end.subtype ?? 'success') !== 'success' || t.interrupted > (before?._seq ?? -1), reminded: t.reminded };
    t.reminded = false;
    setTimeout(() => remind(t, about), graceMs).unref();
  }
  /**
   * Sends the session what it must hear, if there is something and it is idle: that its last turn was silent, that it waits on
   * something the surface does not show, or that a part failed on the page or a plan's block was refused. Nothing while an ask that is shown
   * waits: the next step is the user's. A reminder leaves cc waiting on the ask it is about, so each ask is reminded about once. A turn that was itself a reminder is followed by a notice instead.
   */
  async function remind(t, { silent = false, failed = false, reminded = false } = {}) {
    const { lastEnd } = t; const s = t.name;
    await t.applying;
    await background(`a reminder for ${s}`, () => locked(t.sid, async () => {
      if (!link.isOpen()) return;
      const row = await session(t.sid);
      if (tracked.get(s) !== t || t.lastEnd !== lastEnd || row?.status !== 'idle' || t.row?.status !== 'idle') return;
      const open = pending(row, t.ask); const broken = (store.state(s).problems ?? []).filter((p) => p.due);
      if (open && isShown(s, row, open)) return;
      const ask = open?.toolUseId === store.state(s).remindedAsk ? null : open;
      if (!ask && !silent && !broken.length) return;
      const what = ask && (isPlan(ask) ? 'plan' : 'question');
      const why = what ? `The conductor ${what === 'plan' ? 'presented' : 'asked'} a ${what} that is not shown here.` : silent ? 'The last turn ended without an update here.' : 'A part of this surface does not work.';
      const giveUp = (message) => update(s, (st) => { st.notice = { message }; });
      if (failed) return void giveUp('The last turn failed or was interrupted.');
      if ((reminded && !broken.length) || row.overageStoppedUnarmed || row.overageActive) return void giveUp(why);
      const faults = broken.length ? [`Something you sent to the surface "${s}" does not work:`, ...broken.map(problemLine)] : [];
      const lines = what ? [
        `Your last turn ended on a ${what} that the surface "${s}" does not show, so the user cannot see it. This message is NOT the user's answer${what === 'plan' ? ' or approval' : ''}.`, ...faults,
        what === 'plan' ? 'Present the plan again: call ExitPlanMode with a ```surface block holding a "plan" item inside the plan text.'
          : 'Bind an item to it with update_surface: "layout": {"question": {"kind": "ask", "bind": "$ask"}}, and give it its place in "order". Do not ask again: the question still waits.',
      ] : broken.length ? [...faults, 'Correct it with update_surface now.']
        : [`Your last turn ended without updating the surface "${s}", which is where the user is looking.`, 'Call update_surface now with what changed, or with no_change: true.'];
      t.reminded = true;
      if (broken.length) update(s, (st) => { for (const p of st.problems) delete p.due; });
      try { await cc.sendAsPlugin(t.sid, [MARKER, ...lines, 'Do nothing else for this message.'].join('\n')); } catch (e) {
        giveUp(`${why} ${e.code === 'UNSURE' ? 'The reminder may not have arrived' : 'The reminder could not be sent'}: ${e.message}`);
        if (e.code !== 'UNSURE') { t.reminded = false; return; } // it starts no turn
      }
      if (ask) update(s, (st) => { st.remindedAsk = ask.toolUseId; });
    }));
  }
  /** Where in a component's source it went wrong. What failed is told without that when the source cannot be read. */
  const placeOf = (s, stack) => { try { return placeIn(cacheDir, (n, v) => store.componentSource(s, n, v), stack); } catch (e) { console.error(`the place of an error in ${s}:`, e.message); return {}; } };
  const problemOf = (s, { at, message, stack }) => ({ at: str(at).slice(0, 200) || 'page', message: `In the user's browser: ${str(message).slice(0, 1000)}`, ...placeOf(s, stack) });
  /** A part of the item failed on a page, in the version `key`. The session hears of each version once. */
  function failed(s, body) {
    const name = itemOf(body.at); const r = store.record(s, name);
    if (!r) return tell(s, [problemOf(s, body)]); // the example of a proposal
    if (r.failed === body.key || allKeys(s)[name] !== body.key) return;
    store.save(s, { layout: { ...store.meta(s).layout, [name]: { ...r, failed: body.key } } });
    tell(s, [{ ...problemOf(s, body), due: true }]);
    if (tracked.has(s)) void remind(tracked.get(s));
  }
  /** Something went wrong that leaves the page as it is: an error in a handler, or a download that failed. */
  function noted(s, body) { const p = problemOf(s, body); if (!body.stack || p.where) tell(s, [p]); }
  return { remind, turnEnded, failed, noted };
}
