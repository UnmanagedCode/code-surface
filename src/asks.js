// Where a choice stands with the AskUserQuestion that asks the same thing: worked out from cc's events and the item as
// it is now, every time. Nothing is recorded, so the order in which the app learned of them cannot matter.
import { answersQuestion, questionIndex } from './message.js';
import { isEcho, isPlan, isQuestion, isReplayMark, isTurnEnd, whyStale } from './turns.js';
import { readBlocks } from './blocks.js';

const UPDATE_TOOL = /__code-surface__update_surface$/;
const blocks = new WeakMap(); // event → the values of the surface blocks in its plan
function blocksOf(ev) {
  if (!isPlan(ev)) return [];
  if (!blocks.has(ev)) blocks.set(ev, readBlocks(ev.plan).flatMap((b) => (b.value ? [b.value] : [])));
  return blocks.get(ev);
}
const isUpdate = (ev) => ev.kind === 'tool_use' && !ev.parentToolUseId && UPDATE_TOOL.test(ev.name ?? '');
const isFailure = (ev) => ev.kind === 'tool_result' && ev.isError === true;
/** Whether this file must keep an event to answer later: everything else may be forgotten. */
export const matters = (ev) => isQuestion(ev) || isPlan(ev) || isEcho(ev) || isTurnEnd(ev) || isReplayMark(ev) || isUpdate(ev) || isFailure(ev);

/** The question cc is waiting on. */
export const pendingAsk = (row, events) => (row?.awaitingUser === 'question' && row.awaitingUserSource === 'tool' ? events.findLast(isQuestion) ?? null : null);
/** The plan cc is waiting on. */
export const pendingPlan = (row, events) => (row?.awaitingUser === 'plan' && row.awaitingUserSource === 'tool' ? events.findLast(isPlan) ?? null : null);
/** The latest AskUserQuestion that asks this. */
export const askFor = (events, prompt) => events.findLast((ev) => isQuestion(ev) && questionIndex(ev.questions, prompt) >= 0) ?? null;

/**
 * `{ask, answered, problem}` for one choice. `answered`: the user answered it in chat. `problem`: why it cannot be
 * answered now, or null. `choice` is `{surface, name, item, prompt}`; `history` is `{events, from, row, letGo, slack}`:
 * events before `from` were read back from disk, `letGo` is the ask the user's last surface message left unanswered,
 * and `slack` is how long after a turn's end its updates may still land.
 */
export function askState(choice, { events, from = 0, row, letGo, slack }) {
  const open = (ask) => ({ ask, answered: false, problem: null });
  const ask = askFor(events, choice.prompt);
  if (!ask) return open(null);
  const after = events.filter((ev) => ev._seq > ask._seq);
  const echoes = after.filter(isEcho);
  const answer = echoes.find((ev) => ev.questionAnswer?.toolUseId === ask.toolUseId);
  // An answer that skips this question leaves it open.
  if (answer && !answersQuestion(ask.questions, answer.text, choice.prompt)) return open(ask);
  if (!answer && (pendingAsk(row, events) === ask || letGo === ask.toolUseId)) return open(ask);
  const why = answer ? null : whyStale(events, ask.toolUseId, 'question');
  if (!answer && !why) return open(ask); // nobody said anything since
  const closing = answer ?? echoes[0] ?? after.find(isQuestion);

  // History read back from disk has no turn ends; there a user message is what separates turns.
  const replayed = Math.max(from, events.findLast(isReplayMark)?._seq ?? 0);
  const ends = after.filter(isTurnEnd);
  const askEnd = ask._seq < replayed ? closing : ends[0];
  // Put up again in a later turn than both the question and what closed it: a new question.
  if (askEnd && putUpAfter(choice, events, Math.max(closing._seq, askEnd._seq), slack)) return open(ask);
  if (answer) return { ask, answered: true, problem: `The question "${choice.prompt}" was already answered in chat.` };

  // Overtaken, not answered: once the turn that overtook it is over and the choice still stands, it is open again.
  const over = askEnd && (ends.some((e) => e._seq > Math.max(closing._seq, askEnd._seq))
    || (closing._seq < replayed && (row?.status === 'idle' || echoes.some((e) => e._seq > closing._seq))));
  return over ? open(ask) : { ask, answered: false, problem: why };
}

/** Whether the conductor's own events show that it wrote the item after event `seq`: in a plan, or by calling the tool. */
export function writtenAfter({ surface, name }, events, seq) {
  const here = (v) => !!v?.items?.[name] && (v.surface ?? surface) === surface;
  return events.some((ev) => ev._seq > seq && (blocksOf(ev).some(here)
    || (isUpdate(ev) && here(ev.input) && !events.some((r) => isFailure(r) && r.toolUseId === ev.toolUseId))));
}
/** Whether the item was written after event `seq`. The conductor's own events tell; a call from a script leaves none, and there the item's own time does. */
function putUpAfter(choice, events, seq, slack) {
  if (writtenAfter(choice, events, seq)) return true;
  const ends = events.filter((ev) => isTurnEnd(ev) && ev.endedAt);
  const before = ends.findLast((ev) => ev._seq <= seq) ?? ends.find((ev) => ev._seq > seq);
  return !!before && choice.item.mtime > before.endedAt + slack;
}
