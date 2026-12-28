// What cc says of an AskUserQuestion, as the pieces of the context that Code Surface writes itself: `$ask`, the question, and
// `$answer`, whether cc still waits on it and what was said. Names that start with "$" are its own.
import { isObject } from './context.js';
import { hash } from './items.js';
import { ccPrefix } from './message.js';

export const NO_ASK = { $ask: { id: '', questions: [] }, $answer: { waits: false, said: {} } };

const text = (v) => (typeof v === 'string' ? v : '');
/** Those of these fields that are a text. */
const texts = (from, keys) => Object.fromEntries(keys.filter((k) => typeof from[k] === 'string').map((k) => [k, from[k]]));
/** Only the fields that a surface shows, so that one of cc that no component knows never refuses anything. */
function question(id, given) {
  const x = isObject(given) ? given : {};
  const options = (Array.isArray(x.options) ? x.options.filter(isObject) : []).map((o, i) => ({ id: String(i + 1), label: text(o.label), ...texts(o, ['description', 'preview']) }));
  return { id, ...texts(x, ['header']), question: text(x.question), multiSelect: x.multiSelect === true, options };
}
/** The value of `$ask` for an event of cc, or null when it is no question. The ids are new with each ask, though its wording may not be. */
export function askOf(ev) {
  if (ev?.kind !== 'user_question' || ev.parentToolUseId || typeof ev.toolUseId !== 'string' || !ev.toolUseId || !Array.isArray(ev.questions)) return null;
  const base = hash(ev.toolUseId);
  return { id: ev.toolUseId, questions: ev.questions.map((x, i) => question(`${base}-${i + 1}`, x)) };
}
/** Question id → the answer as the agent reads it, out of a message in cc's answer format. */
export function answersIn(questions, message) {
  const lines = String(message ?? '').split('\n');
  if (questions.length > 1 && lines[0] !== 'My answers:') return {};
  return Object.fromEntries(questions.flatMap((x, i) => {
    const prefix = ccPrefix(x, i, questions.length); const line = questions.length === 1 ? lines[0] : lines[i + 1];
    const said = line?.startsWith(prefix) ? line.slice(prefix.length) : '';
    return said && said !== '(no answer)' ? [[x.id, said]] : [];
  }));
}
/** The pieces of a context, or their times, that Code Surface writes. */
export const ownPieces = (of) => Object.fromEntries(Object.entries(of).filter(([k]) => k.startsWith('$')));
