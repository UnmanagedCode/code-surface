// Turns one submit into the text the conductor reads.
// The plan texts and the question-answer grammar are code-conductor's (shared/planApproval.ts,
// shared/userQuestionAnswers.ts): it recognises its own wording and pairs it with the pending card.
const squash = (s, fallback) => (typeof s === 'string' ? s : fallback).replace(/\s+/g, ' ').trim();
const q = (s) => JSON.stringify(s);

// The words of a question. Only sentence punctuation is dropped, and only at the edge of a word, so "C" and "C++",
// ".env" and "env", or "1.5" and "15" stay different; a hyphen or dash between letters reads as a space.
const words = (s) => squash(s, '').normalize('NFC').toLowerCase().replace(/[\u2018\u2019]/g, "'")
  .replace(/(?<=\p{L})[-\u2010-\u2015](?=\p{L})/gu, ' ').split(' ')
  .map((w) => w.replace(/^[("'\u201c\u201d\u00ab\u00bf\u00a1`[{]+/, '').replace(/[)"'\u201c\u201d\u00bb`\]}.,;:!?\u2026]+$/, ''))
  .filter((w) => w && !/^[-\u2010-\u2015]+$/.test(w)).join(' ');
/** Which of an AskUserQuestion's questions `prompt` asks, or -1: the same text, else the same words. */
export function questionIndex(questions, prompt) {
  const exact = questions.findIndex((x) => squash(x?.question, '') === squash(prompt, ''));
  if (exact >= 0) return exact;
  const w = words(prompt);
  return w ? questions.findIndex((x) => words(x?.question) === w) : -1;
}
/** Whether a message in cc's answer format answers the question `prompt` asks, rather than skipping it. */
export function answersQuestion(questions, text, prompt) {
  const i = questionIndex(questions, prompt);
  const head = questions.length === 1 ? `Answer to ${q(squash(questions[0]?.question, 'Question'))}: ` : `${i + 1}. ${q(squash(questions[i]?.question, `Question ${i + 1}`))}: `;
  const line = String(text ?? '').split('\n').find((l) => l.startsWith(head));
  return !!line && line.slice(head.length) !== NO_ANSWER;
}

export function approveText(notes) {
  const n = (notes ?? '').trim();
  return n ? `I approve the plan. Additional notes: ${n}\n\nPlease proceed with the implementation.` : 'I approve the plan. Please proceed with the implementation.';
}
export function rejectText(notes) {
  const n = (notes ?? '').trim();
  return n ? `I'd like to revise the plan. Refinement notes:\n${n}` : "I'd like to revise the plan. Please refine it.";
}

const NO_ANSWER = '(no answer)';
function ccBody(ccQuestion, a) {
  if (!a) return NO_ANSWER;
  const offered = new Set((ccQuestion.options ?? []).map((o) => o?.label));
  const known = a.labels.filter((l) => offered.has(l));
  const own = [...a.labels.filter((l) => !offered.has(l)), ...(a.other ? [a.other] : [])];
  if (known.length && (ccQuestion.multiSelect || (known.length === 1 && !own.length))) {
    const note = [...own.map((o) => `also: ${o}`), ...(a.note ? [a.note] : [])].join('; ');
    return known.map(q).join(', ') + (note ? ` (note: ${q(note)})` : '');
  }
  const text = [...known, ...own].join(', ') + (a.note ? ` (${a.note})` : '');
  return text.trim() ? `(own answer) ${q(text.trim())}` : NO_ANSWER;
}

/**
 * The answers in code-conductor's format, plus those that match none of its questions. Only the question's own
 * words make an answer belong to it (`questionIndex`). `text` is null when nothing matches.
 */
export function ccAnswer(questions, answers) {
  const left = [...answers];
  const take = (_, n) => {
    const i = left.findIndex((a) => questionIndex(questions, a.prompt) === n);
    return i >= 0 ? left.splice(i, 1)[0] : null;
  };
  const picked = questions.map(take);
  if (!picked.some(Boolean)) return { text: null, left: answers };
  const text = questions.length === 1
    ? `Answer to ${q(squash(questions[0]?.question, 'Question'))}: ${ccBody(questions[0], picked[0])}`
    : `My answers:\n${questions.map((x, i) => `${i + 1}. ${q(squash(x?.question, `Question ${i + 1}`))}: ${ccBody(x ?? {}, picked[i])}`).join('\n')}`;
  return { text, left };
}

/** For words about something that is no longer as it was when they were written (`judge`, shared/seen.js). */
const MARK = { changed: ' [written about an earlier version of it]', gone: ' [about something that was removed since]' };
const mark = (d) => MARK[d.became] ?? '';
const plainAnswer = (a) => {
  const said = [...a.labels, ...(a.other ? [`(own answer) ${a.other}`] : [])].join(', ') || '(no pick)';
  return `My answer to "${squash(a.prompt, 'the question')}" (${a.ref})${mark(a)}: ${said}${a.note ? `. Note: ${a.note}` : ''}`;
};
const comment = (c) => {
  const where = c.quote ? `"${squash(c.quote, '')}" in ${c.label || c.ref}` : `"${c.label || c.ref}"`;
  return `On ${where} (${c.ref})${mark(c)}: ${c.text.trim()}`;
};

/** Everything but the plan decision and the answers that already went out in code-conductor's format. */
export function plainParts({ text, answers = [], comments = [], ticks = [], fields = [] }) {
  return [
    text?.trim(),
    answers.map(plainAnswer).join('\n'),
    comments.filter((c) => c.text?.trim()).map(comment).join('\n'),
    ticks.map((t) => `Ticked in "${t.label || t.ref}" (${t.ref}): ${t.rows.join(', ') || 'nothing'}`).join('\n'),
    fields.filter((f) => f.value?.trim()).map((f) => `"${f.label || f.ref}" (${f.ref})${mark(f)}: ${f.value.trim()}`).join('\n'),
  ].filter(Boolean).join('\n\n');
}
