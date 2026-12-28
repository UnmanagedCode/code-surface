// Turns one submit into the text the conductor reads. Everything is called by its name on the page, on one line.
// The plan texts and the question-answer grammar are code-conductor's (shared/planApproval.ts,
// shared/userQuestionAnswers.ts): it recognises its own wording and pairs it with the pending card.
const squash = (s, fallback = '') => (typeof s === 'string' && s.trim() ? s : fallback).replace(/\s+/g, ' ').trim();
const q = (s) => JSON.stringify(s);
/** What came from outside, as words. */
export const str = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).trim();

/** Which of an AskUserQuestion's questions `prompt` is, or -1. */
export const questionIndex = (questions, prompt) => questions.findIndex((x) => squash(x?.question) === squash(prompt));

const withNotes = (n, some, none) => (n ? some(n) : none);
export const approveText = (notes) => withNotes(notes, (n) => `I approve the plan. Additional notes: ${n}\n\nPlease proceed with the implementation.`, 'I approve the plan. Please proceed with the implementation.');
export const rejectText = (notes) => withNotes(notes, (n) => `I'd like to revise the plan. Refinement notes:\n${n}`, "I'd like to revise the plan. Please refine it.");

function ccBody(ccQuestion, a) {
  if (!a) return '(no answer)';
  const offered = new Set((ccQuestion.options ?? []).map((o) => o?.label));
  const known = a.labels.filter((l) => offered.has(l)); const own = a.labels.filter((l) => !offered.has(l));
  if (known.length && (ccQuestion.multiSelect || (known.length === 1 && !own.length))) {
    const note = [...own.map((o) => `also: ${o}`), ...(a.words ? [a.words] : [])].join('; ');
    return known.map(q).join(', ') + (note ? ` (note: ${q(note)})` : '');
  }
  return `(own answer) ${q(said(a))}`;
}
/** An answer, `{prompt, labels, words}`, in one line. */
export const said = ({ labels, words }) => labels.join(', ') + (words && labels.length ? ` (${words})` : words);

/** What code-conductor's answer text puts before the answer to question `i` of `total`: the message itself for one, its line for several. */
export const ccPrefix = (question, i, total) => `${total === 1 ? 'Answer to ' : `${i + 1}. `}${q(squash(question?.question, total === 1 ? 'Question' : `Question ${i + 1}`))}: `;

/** The answers in code-conductor's format, and in `left` those that match none of its questions. `text` is null when none does. */
export function ccAnswer(questions, answers) {
  const picked = questions.map((_, n) => answers.find((a) => questionIndex(questions, a.prompt) === n));
  if (!picked.some(Boolean)) return { text: null, left: answers };
  const lines = questions.map((x, i) => `${ccPrefix(x, i, questions.length)}${ccBody(x ?? {}, picked[i])}`);
  return { text: questions.length === 1 ? lines[0] : `My answers:\n${lines.join('\n')}`, left: answers.filter((a) => !picked.includes(a)) };
}

const name = (d) => squash(d.label, d.ref);
const mark = (d) => (d.changed ? ' [written about an earlier version of it]' : '');
/** What a comment is on: an element, or something in it, by its words and, where these are not enough, which one it is. */
const on = (c) => (c.quote || c.spot ? `${c.quote ? `"${squash(c.quote)}"` : 'an element without text'}${c.spot ? ` [${squash(c.spot)}]` : ''} in ${name(c)}` : `"${name(c)}"`);
/** Everything but the plan decision and the answers that already went out in code-conductor's format. `ticks`: `[{ref, label, of}]`, with `of` the title around it. */
export function plainParts({ text, answers, comments, ticks, fields }) {
  const tables = Map.groupBy(ticks, (t) => t.ref.slice(0, t.ref.lastIndexOf('/')));
  return [
    text,
    answers.map((a) => `My answer to "${squash(a.prompt)}" (${a.ref}): ${a.labels.length ? a.labels.map((l) => squash(l)).join(', ') + (a.words ? `. Note: ${a.words}` : '') : `(own answer) ${a.words}`}`).join('\n'),
    comments.map((c) => `On ${on(c)} (${c.ref})${mark(c)}: ${c.text}`).join('\n'),
    [...tables].map(([ref, rows]) => `Ticked in "${squash(rows[0].of, ref)}" (${ref}): ${rows.map(name).join(', ')}`).join('\n'),
    fields.map((f) => `"${name(f)}" (${f.ref})${mark(f)}: ${f.value}`).join('\n'),
  ].filter(Boolean).join('\n\n');
}
