// Turns one submit into the text the conductor reads. Everything is called by its name on the page, on one line.
// The plan texts and the question-answer grammar are code-conductor's (shared/planApproval.ts,
// shared/userQuestionAnswers.ts): it recognises its own wording and pairs it with the pending card.
const squash = (s, fallback = '') => (typeof s === 'string' && s.trim() ? s : fallback).replace(/\s+/g, ' ').trim();
const q = (s) => JSON.stringify(s);
/** What came from outside, as words. */
export const str = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).trim();

const withNotes = (n, some, none) => (n ? some(n) : none);
export const approveText = (notes) => withNotes(notes, (n) => `I approve the plan. Additional notes: ${n}\n\nPlease proceed with the implementation.`, 'I approve the plan. Please proceed with the implementation.');
export const rejectText = (notes) => withNotes(notes, (n) => `I'd like to revise the plan. Refinement notes:\n${n}`, "I'd like to revise the plan. Please refine it.");

/** `{labels, words}` as cc words it: the labels with the words as their note, or the words as an answer of their own. */
function ccBody(a) {
  if (!a) return '(no answer)';
  if (!a.labels.length) return `(own answer) ${q(a.words)}`;
  return a.labels.map(q).join(', ') + (a.words ? ` (note: ${q(a.words)})` : '');
}
/** An answer, `{prompt, labels, words}`, in one line. */
export const said = ({ labels, words }) => labels.join(', ') + (words && labels.length ? ` (${words})` : words);

/** What code-conductor's answer text puts before the answer to question `i` of `total`: the message itself for one, its line for several. */
export const ccPrefix = (question, i, total) => `${total === 1 ? 'Answer to ' : `${i + 1}. `}${q(squash(question?.question, total === 1 ? 'Question' : `Question ${i + 1}`))}: `;

/** The answers to an AskUserQuestion in code-conductor's format, one `{labels, words}` or undefined per question in its order; null when there is none. */
export function ccAnswer(questions, answers) {
  if (!answers.some(Boolean)) return null;
  const lines = questions.map((x, i) => `${ccPrefix(x, i, questions.length)}${ccBody(answers[i])}`);
  return questions.length === 1 ? lines[0] : `My answers:\n${lines.join('\n')}`;
}

const name = (d) => squash(d.label, d.ref);
const mark = (d) => (d.changed ? ' [written about an earlier version of it]' : '');
/** What a comment is on: an element, or something in it, by its words and, where these are not enough, which one it is. */
const on = (c) => (c.quote || c.spot ? `${c.quote ? `"${squash(c.quote)}"` : 'an element without text'}${c.spot ? ` [${squash(c.spot)}]` : ''} in ${name(c)}` : `"${name(c)}"`);
/** What a comment on a question of the AskUserQuestion, or on one of its options, is on: its address is made of ids, which say nothing. Null for any other. */
function onAsked(c, questions) {
  const steps = c.ref.split('/'); const at = steps.findIndex((step) => questions.some((x) => x.id === step));
  if (at < 0) return null;
  const question = questions.find((x) => x.id === steps[at]); const option = question.options.find((o) => o.id === steps[at + 1]);
  const what = `${option ? `the option "${squash(option.label)}" of ` : ''}your question "${squash(question.question)}"`;
  return c.quote || c.spot ? `${c.quote ? `"${squash(c.quote)}"` : 'an element without text'}${c.spot ? ` [${squash(c.spot)}]` : ''} in ${what}` : what;
}
const listed = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]);
/** What the conductor is told of the questions that a message ends without an answer, or null when `said` answers each: by their
 *  numbers beside answers in cc's format, which holds them by number, and by their words when there is none. */
export function unanswered(questions, said) {
  const left = questions.flatMap((x, i) => (said[x.id] ? [] : [i]));
  if (!left.length) return null;
  const many = left.length > 1;
  const what = left.length < questions.length ? `Question${many ? 's' : ''} ${listed(left.map((i) => i + 1))}` : `Your question${many ? 's' : ''} ${listed(left.map((i) => q(squash(questions[i].question))))}`;
  return `${what} ${many ? 'were' : 'was'} not answered and no longer wait${many ? '' : 's'}: ask again if you still need ${many ? 'them' : 'it'}.`;
}
/** Everything but the plan decision and the answers that already went out in code-conductor's format. `ticks`: `[{ref, label, of}]`, with `of` the title around it. */
export function plainParts({ text, answers, comments, ticks, fields }, questions = []) {
  const tables = Map.groupBy(ticks, (t) => t.ref.slice(0, t.ref.lastIndexOf('/')));
  return [
    text,
    answers.map((a) => `My answer to "${squash(a.prompt)}" (${a.ref}): ${a.labels.length ? a.labels.map((l) => squash(l)).join(', ') + (a.words ? `. Note: ${a.words}` : '') : `(own answer) ${a.words}`}`).join('\n'),
    comments.map((c) => { const asked = onAsked(c, questions); return `On ${asked ?? `${on(c)} (${c.ref})`}${mark(c)}: ${c.text}`; }).join('\n'),
    [...tables].map(([ref, rows]) => `Ticked in "${squash(rows[0].of, ref)}" (${ref}): ${rows.map(name).join(', ')}`).join('\n'),
    fields.map((f) => `"${name(f)}" (${f.ref})${mark(f)}: ${f.value}`).join('\n'),
  ].filter(Boolean).join('\n\n');
}
