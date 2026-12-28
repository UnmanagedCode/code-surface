// What cc says of an AskUserQuestion, as the pieces of the context that Code Surface writes itself: `$ask`, the question, and
// `$answer`, whether cc still waits on it and what was said. Names that start with "$" are its own.
import { isObject } from './context.js';
import { hash } from './items.js';
import { ccAnswer, ccPrefix } from './message.js';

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
/** A JSON string literal, as cc quotes each label, note and own answer. */
const QUOTED = /^"(?:[^"\\\u0000-\u001f]|\\.)*"/;
function unquote(s) {
  const found = QUOTED.exec(s)?.[0];
  if (!found) return null;
  try { return { value: JSON.parse(found), rest: s.slice(found.length) }; } catch { return null; }
}
/** The `{labels, words}` of one answer in cc's format, or null when the text is not in that format. */
function parts(body) {
  if (body.startsWith('(own answer) ')) { const own = unquote(body.slice('(own answer) '.length)); return own && !own.rest ? { labels: [], words: [own.value] } : null; }
  const labels = []; let at = unquote(body);
  while (at) {
    labels.push(at.value);
    if (!at.rest.startsWith(', ')) break;
    at = unquote(at.rest.slice(2));
  }
  if (!at) return null;
  if (!at.rest) return { labels, words: [] };
  const note = at.rest.startsWith(' (note: ') && unquote(at.rest.slice(' (note: '.length));
  return note && note.rest === ')' ? { labels, words: [note.value] } : null;
}
/** `{picks, words}` of an answer: a quoted label that is exactly an option's is that option, and all else is own words. */
function answer(question, body) {
  const read = parts(body);
  if (!read) return { picks: [], words: body };
  const found = read.labels.map((label) => ({ label, id: question.options.find((o) => o.label === label)?.id }));
  return { picks: [...new Set(found.flatMap((x) => x.id ?? []))], words: [...found.filter((x) => !x.id).map((x) => x.label), ...read.words].join(', ') };
}
/** The answers in cc's format, `said` as in `$answer`; null when it holds none. */
export const written = (questions, said) => ccAnswer(questions, questions.map((x) => said[x.id] && { labels: x.options.filter((o) => said[x.id].picks.includes(o.id)).map((o) => o.label), words: said[x.id].words }));
/** Question id → `{picks, words}`, out of a message in cc's answer format. */
export function answersIn(questions, message) {
  const lines = String(message ?? '').split('\n');
  if (questions.length > 1 && lines[0] !== 'My answers:') return {};
  return Object.fromEntries(questions.flatMap((x, i) => {
    const prefix = ccPrefix(x, i, questions.length); const line = questions.length === 1 ? lines[0] : lines[i + 1];
    const body = line?.startsWith(prefix) ? line.slice(prefix.length) : '';
    return body && body !== '(no answer)' ? [[x.id, answer(x, body)]] : [];
  }));
}
/** The pieces of a context, or their times, that Code Surface writes. */
export const ownPieces = (of) => Object.fromEntries(Object.entries(of).filter(([k]) => k.startsWith('$')));
