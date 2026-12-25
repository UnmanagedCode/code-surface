// Reads code-conductor's event stream: what one turn contained, and why an ask stopped being the pending one.
import { readBlocks } from './blocks.js';

export const MARKER = '[Surface app: automatic message, not from the user]';

const top = (ev) => typeof ev?._seq === 'number' && !ev.parentToolUseId;
export const isTurnEnd = (ev) => ev.kind === 'turn_end' && top(ev);
export const isEcho = (ev) => ev.kind === 'user_echo' && top(ev) && !ev.cliInjected && !ev.skillLoad && !ev.compactSummary;
// What code-conductor or the CLI writes into a session in the user's place (cc's shared/promptOrigin.ts, isInjectedUserTurn).
const INJECTED = ['[[cc:', '--- FORWARDED WORKER OUTPUT (verbatim', 'Your context was just renewed (cleared) at your own request', 'Your conductor is asking you to renew your context now', '✅ CodeConductor has restarted successfully',
  '⚠️ CodeConductor stopped unexpectedly', "⚠️ CodeConductor's restart was aborted", '/effort ', '<command-name>/clear</command-name>', '<command-name>/effort</command-name>', '<local-command-stdout>'];
const injected = (text) => text === '/clear' || INJECTED.some((lead) => text.startsWith(lead)) || (text.startsWith('The rate-limit window has reset.') && !text.includes('\n\nWhile paused you queued '));
/** A message that settles what the conductor asked, as opposed to a wake-up or a notice. */
export const isUserMessage = (ev) => isEcho(ev) && !injected(String(ev.text ?? ''));
export const isPlan = (ev) => ev.kind === 'plan_request' && top(ev);
export const isQuestion = (ev) => ev.kind === 'user_question' && top(ev) && Array.isArray(ev.questions);
/** Closes the history cc replays from disk after a restart. That history holds no turn ends. */
export const isReplayMark = (ev) => ev.kind === 'system' && ev.subtype === 'history_replayed';
/** An event that shows a turn is under way. */
export const startsTurn = (ev) => top(ev) && (ev.kind === 'user_echo' || ev.kind === 'message_start' || ev.kind === 'assistant_message' || (ev.kind === 'system' && ev.subtype === 'init'));

export function messageText(ev) {
  if (ev.kind !== 'assistant_message' || !top(ev) || !Array.isArray(ev.message?.content)) return '';
  return ev.message.content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('');
}

/**
 * The events of the turn that `end` closes. It starts after the previous turn's end and after any replayed history, and
 * never before `from`: older events were read back from disk, without turn ends.
 */
export function turnEvents(events, end, from = 0) {
  let before = from - 1;
  for (const ev of events) if ((isTurnEnd(ev) || isReplayMark(ev)) && ev._seq < end._seq) before = Math.max(before, ev._seq);
  return events.filter((ev) => typeof ev._seq === 'number' && ev._seq > before && ev._seq <= end._seq);
}

// code-conductor's rule for "this turn ended by asking" (src/awaitingUser.ts, isTextAsk), minus its "let me know":
// a turn that ends "it is on the surface, let me know" asks nothing the surface fails to show.
const CLOSERS = /[\s*_`)"']+$/;
const OFFER = /\b(should i|shall i|want me to|would you like|do you want)\b/i;
const LET_ME_KNOW = /\blet me know\b/i;
const closing = (text) => String(text ?? '').replace(CLOSERS, '').split(/\n[ \t]*\n/).at(-1);
export const isTextAsk = (text) => closing(text).endsWith('?') || OFFER.test(closing(text));

export function readTurn(events, end, from) {
  const evs = turnEvents(events, end, from);
  const texts = evs.map(messageText).filter(Boolean);
  // A message from the user within the turn settles what was asked before it.
  const since = evs.slice(evs.findLastIndex(isUserMessage) + 1).map(messageText).filter(Boolean);
  const plan = evs.findLast((ev) => isPlan(ev) && !ev.autoApproved) ?? null;
  const question = evs.findLast(isQuestion) ?? null;
  const last = since.at(-1) ?? '';
  return {
    /** A surface block in a reply: nobody reads those. */
    replyBlock: texts.some((x) => x.includes('surface') && readBlocks(x).length > 0),
    plan, question,
    textAsk: isTextAsk(last),
    /** cc waits on these too, though the user misses nothing when the surface does not show them. */
    invites: isTextAsk(last) || LET_ME_KNOW.test(closing(last)),
    reminded: evs.some((ev) => isEcho(ev) && String(ev.text).startsWith(MARKER)),
    failed: end.isError === true || (end.subtype && end.subtype !== 'success') || evs.some((ev) => ev.kind === 'system' && ev.subtype === 'soft_interrupted'),
  };
}

const decisionIn = (text) => (text.startsWith('I approve the plan.') ? 'approve' : text.startsWith("I'd like to revise the plan.") ? 'reject' : null);
/** What the user decided about a plan, on the surface or in chat: `approve`, `reject` or null. */
export function decisionOn(events, toolUseId) {
  const at = events.findLast((ev) => isPlan(ev) && ev.toolUseId === toolUseId);
  if (at?.autoApproved) return 'approve';
  const first = at && events.find((ev) => ev._seq > at._seq && isEcho(ev));
  return first ? decisionIn(String(first.text ?? '')) : null;
}

/** Why the ask `toolUseId` is not the pending one, in the user's words, or null when nothing later replaced it. */
export function whyStale(events, toolUseId, what) {
  const at = events.findLast((ev) => (isPlan(ev) || isQuestion(ev)) && ev.toolUseId === toolUseId);
  if (!at) return `This ${what} is no longer in the conductor's session.`;
  const later = events.filter((ev) => typeof ev._seq === 'number' && ev._seq > at._seq);
  const echoes = later.filter(isEcho);
  if (at.autoApproved) return `This ${what} was approved automatically.`;
  if (echoes.some((ev) => ev.questionAnswer?.toolUseId === toolUseId)) return `This ${what} was already answered in chat.`;
  if (later.some((ev) => (isPlan(ev) || isQuestion(ev)) && ev.toolUseId !== toolUseId)) return `This ${what} was replaced by a newer plan or question.`;
  const first = echoes[0];
  if (!first) return null;
  const text = String(first.text ?? '');
  if (text.startsWith(MARKER)) return `The conductor was asked to present this ${what} again. Wait for the new one.`;
  if (what === 'plan' && decisionIn(text) === 'approve') return 'This plan was already approved.';
  if (what === 'plan' && decisionIn(text) === 'reject') return 'This plan was already sent back.';
  return `A message was sent to the conductor after this ${what}, and a new turn started.`;
}
