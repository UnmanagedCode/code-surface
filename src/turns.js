// Reads code-conductor's event stream: what one turn contained, and why an ask stopped being the pending one.
import { parseMarkdown } from './blocks.js';

export const MARKER = '[Surface app: automatic message, not from the user]';

const top = (ev) => typeof ev?._seq === 'number' && !ev.parentToolUseId;
export const isTurnEnd = (ev) => ev.kind === 'turn_end' && top(ev);
export const isEcho = (ev) => ev.kind === 'user_echo' && top(ev) && !ev.cliInjected && !ev.skillLoad && !ev.compactSummary;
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
export function isTextAsk(text) {
  const t = String(text ?? '').replace(CLOSERS, '');
  if (!t) return false;
  return t.endsWith('?') || OFFER.test(t.split(/\n[ \t]*\n/).at(-1));
}

export function readTurn(events, end, from) {
  const evs = turnEvents(events, end, from);
  const texts = evs.map(messageText).filter(Boolean);
  const plan = evs.findLast((ev) => isPlan(ev) && !ev.autoApproved) ?? null;
  const question = evs.findLast(isQuestion) ?? null;
  // The "no change" line may close the turn, so the ask is looked for in what is left without it.
  const last = (texts.at(-1) ?? '').replace(/^\s*\[surface: no change\]\s*$/gim, '');
  return {
    noChange: texts.some((t) => parseMarkdown(t).noChange) || parseMarkdown(plan?.plan).noChange,
    plan, question,
    textAsk: !plan && !question && isTextAsk(last),
    reminded: evs.some((ev) => isEcho(ev) && String(ev.text).startsWith(MARKER)),
    failed: end.isError === true || (end.subtype && end.subtype !== 'success') || evs.some((ev) => ev.kind === 'system' && ev.subtype === 'soft_interrupted'),
  };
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
  if (what === 'plan' && text.startsWith('I approve the plan.')) return 'This plan was already approved.';
  if (what === 'plan' && text.startsWith("I'd like to revise the plan.")) return 'This plan was already sent back.';
  return `A message was sent to the conductor after this ${what}, and a new turn started.`;
}
