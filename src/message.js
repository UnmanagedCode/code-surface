// Turns one submit into the text the conductor reads.
// The plan texts and the question-answer grammar are code-conductor's (shared/planApproval.ts,
// shared/userQuestionAnswers.ts): it recognises its own wording and pairs it with the pending card.
const squash = (s, fallback) => (typeof s === 'string' ? s : fallback).replace(/\s+/g, ' ').trim();
const q = (s) => JSON.stringify(s);

export function approveText(notes) {
  const n = (notes ?? '').trim();
  return n ? `I approve the plan. Additional notes: ${n}\n\nPlease proceed with the implementation.` : 'I approve the plan. Please proceed with the implementation.';
}
export function rejectText(notes) {
  const n = (notes ?? '').trim();
  return n ? `I'd like to revise the plan. Refinement notes:\n${n}` : "I'd like to revise the plan. Please refine it.";
}

function ccBody(ccQuestion, a) {
  if (!a) return '(no answer)';
  const offered = new Set((ccQuestion.options ?? []).map((o) => o?.label));
  const known = a.labels.filter((l) => offered.has(l));
  const own = [...a.labels.filter((l) => !offered.has(l)), ...(a.other ? [a.other] : [])];
  if (known.length && (ccQuestion.multiSelect || (known.length === 1 && !own.length))) {
    const note = [...own.map((o) => `also: ${o}`), ...(a.note ? [a.note] : [])].join('; ');
    return known.map(q).join(', ') + (note ? ` (note: ${q(note)})` : '');
  }
  const text = [...known, ...own].join(', ') + (a.note ? ` (${a.note})` : '');
  return text.trim() ? `(own answer) ${q(text.trim())}` : '(no answer)';
}

/**
 * The answers in code-conductor's format, plus those that match none of its questions. Questions match by text;
 * a single question on each side matches whatever the wording. `text` is null when nothing matches.
 */
export function ccAnswer(questions, answers) {
  const left = [...answers];
  const take = (question) => {
    const i = left.findIndex((a) => squash(a.prompt, '').toLowerCase() === squash(question?.question, '').toLowerCase());
    if (i >= 0) return left.splice(i, 1)[0];
    return questions.length === 1 && answers.length === 1 ? left.pop() : null;
  };
  const picked = questions.map(take);
  if (!picked.some(Boolean)) return { text: null, left: answers };
  const text = questions.length === 1
    ? `Answer to ${q(squash(questions[0]?.question, 'Question'))}: ${ccBody(questions[0], picked[0])}`
    : `My answers:\n${questions.map((x, i) => `${i + 1}. ${q(squash(x?.question, `Question ${i + 1}`))}: ${ccBody(x ?? {}, picked[i])}`).join('\n')}`;
  return { text, left };
}

const plainAnswer = (a) => {
  const said = [...a.labels, ...(a.other ? [`(own answer) ${a.other}`] : [])].join(', ') || '(no pick)';
  return `My answer to "${squash(a.prompt, 'the question')}" (${a.ref}): ${said}${a.note ? `. Note: ${a.note}` : ''}`;
};
const comment = (c) => {
  const where = c.quote ? `"${squash(c.quote, '')}" in ${c.label || c.ref}` : `"${c.label || c.ref}"`;
  return `On ${where} (${c.ref}): ${c.text.trim()}`;
};

/** Everything but the plan decision and the answers that already went out in code-conductor's format. */
export function plainParts({ text, answers = [], comments = [], ticks = [], fields = [] }) {
  return [
    text?.trim(),
    answers.map(plainAnswer).join('\n'),
    comments.filter((c) => c.text?.trim()).map(comment).join('\n'),
    ticks.map((t) => `Ticked in "${t.label || t.ref}" (${t.ref}): ${t.rows.join(', ') || 'nothing'}`).join('\n'),
    fields.filter((f) => f.value?.trim()).map((f) => `"${f.label || f.ref}" (${f.ref}): ${f.value.trim()}`).join('\n'),
  ].filter(Boolean).join('\n\n');
}
