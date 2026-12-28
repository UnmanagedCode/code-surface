// The conductor's latest AskUserQuestion on the page: one draft per question, wherever it is shown, and only for that ask.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sleep, text, until } from '../rig.mjs';
import { openPage, rig } from './browser.mjs';

const STORE = { question: 'Which store?', options: [{ label: 'SQLite' }, { label: 'Files' }] };
const TAGS = { question: 'Which tags?', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }] };
const PICKER = `import { Card, Part, useAsk } from '@surface/kit';
export default ({ data }) => { const { open, answerOf, pick, write } = useAsk();
  return <Card>{data.questions.map((q) => { const a = answerOf(q.id); return <Part key={q.id} id={q.id} label={q.question} className="pt-4"><p>{q.question}</p>
    {q.options.map((o) => <button key={o.id} type="button" aria-pressed={a.picked.includes(o.id)} disabled={!open} onClick={() => pick(q.id, o.id)}>{o.label}</button>)}
    <input aria-label={'Own words on ' + q.question} disabled={!open} value={a.words} onChange={(e) => write(q.id, e.target.value)} />{a.said && <p>Said: {a.said}</p>}</Part>; })}</Card>; };`;

/** A page whose surface shows the question in the items `names`, each with a component of the agent's own, and which cc asks these questions on. */
async function shown(t, questions = [STORE], names = ['one']) {
  const r = await rig(t);
  await r.put(undefined, { layout: Object.fromEntries(names.map((n) => [n, { kind: 'picker', bind: '$ask' }])), components: { Picker: PICKER } });
  r.cc.echo('go'); r.cc.ask(questions);
  const page = await openPage(t, r);
  const at = (name) => page.locator(`.item[data-ref=${name}]`);
  await at(names[0]).getByText(questions[0].question, { exact: true }).waitFor();
  return { r, page, at };
}
const pressed = async (scope, name) => (await scope.getByRole('button', { name, exact: true }).getAttribute('aria-pressed')) === 'true';
const press = (scope, name) => scope.getByRole('button', { name, exact: true }).click();
const waiting = (page, n) => page.getByRole('button', { name: `${n} waiting on you. Go to the next` }).waitFor();
const pillIs = (scope, words) => until(`a mark “${words}”`, async () => (await scope.locator('.mark').allInnerTexts()).join() === words);
const noCount = (page) => page.locator('.count[data-is=waiting]').waitFor({ state: 'detached' });

describe('the AskUserQuestion on the page', { concurrency: 4 }, () => {
  test("an agent's own component picks and words it; it goes out as cc's answer, and closes", async (t) => {
    const { r, page, at } = await shown(t, [STORE, TAGS]);
    await press(at('one'), 'Files'); await press(at('one'), 'SQLite'); assert.deepEqual([await pressed(at('one'), 'SQLite'), await pressed(at('one'), 'Files')], [true, false], 'one of them');
    await press(at('one'), 'A'); await press(at('one'), 'B'); await press(at('one'), 'A'); assert.deepEqual([await pressed(at('one'), 'A'), await pressed(at('one'), 'B')], [false, true], 'several, and taken back');
    await page.getByLabel('Own words on Which store?').fill('for now');
    await page.send();
    await until('the message', () => r.cc.prompts().length);
    assert.equal(r.cc.prompts()[0], 'My answers:\n1. "Which store?": "SQLite" (note: "for now")\n2. "Which tags?": "B"');
    await at('one').getByText('Said: "SQLite" (note: "for now")').waitFor();
    assert.equal(await at('one').getByRole('button', { name: 'Files' }).isDisabled(), true);
    await noCount(page);
  });

  test('two places share one draft, and close together', async (t) => {
    const { r, page, at } = await shown(t, [STORE], ['one', 'two']);
    await press(at('one'), 'Files'); assert.equal(await pressed(at('two'), 'Files'), true);
    await page.getByRole('button', { name: '1 to send' }).waitFor();
    await page.send(); await until('the message', () => r.cc.prompts().length);
    for (const name of ['one', 'two']) await at(name).getByText('Said: "Files"').waitFor();
  });

  test('a pick for an earlier ask is listed as not sent, shows nowhere, and never goes out', async (t) => {
    const { r, page, at } = await shown(t);
    await press(at('one'), 'Files');
    r.cc.ask([STORE]); // the same words, another ask
    const tray = page.getByRole('button', { name: '1 not sent' }); await tray.click();
    await page.getByText('(no longer asked, so not sent)').waitFor();
    assert.equal(await pressed(at('one'), 'Files'), false);
    await page.box.fill('and this'); await page.send(); await until('the message', () => r.cc.prompts().length);
    assert.equal(r.cc.prompts()[0], 'and this');
    await tray.waitFor({ state: 'detached' }); // it was seen not to be sent
  });

  test('a refusal of an answer is seen, also once the page knows that the question is gone', async (t) => {
    const { r, page, at } = await shown(t);
    await press(at('one'), 'Files');
    const newer = { kind: 'user_question', toolUseId: 'newer', questions: [STORE] };
    r.cc.events.push({ ...newer, _seq: r.cc.events.length }); // the backend has not heard of it
    await page.send();
    const alert = page.getByRole('alert'); await alert.getByText('Nothing was sent', { exact: false }).waitFor();
    assert.deepEqual(r.cc.prompts(), []);
    r.cc.events.pop(); r.cc.emit(newer);
    await alert.getByText('(no longer asked, so not sent)').waitFor();
    assert.equal(await pressed(at('one'), 'Files'), false);
  });

  test('waits on the user in every place, counts once, and until every question has an answer', async (t) => {
    const { page, at } = await shown(t, [STORE, TAGS], ['one', 'two']);
    const both = async (words) => { for (const name of ['one', 'two']) await pillIs(at(name), words); };
    await waiting(page, 1); await both('Waiting on you');
    await press(at('one'), 'Files');
    await both('Waiting on you'); await waiting(page, 1);
    await press(at('two'), 'A');
    await both('Not sent yet'); await noCount(page);
    await press(at('two'), 'A');
    await both('Waiting on you'); await waiting(page, 1);
  });

  test('a finished surface shows nothing that was not sent; after Reopen the pick is back', async (t) => {
    const { r, page, at } = await shown(t);
    await press(at('one'), 'Files');
    await r.post('finish');
    await until('it to be closed', async () => at('one').getByRole('button', { name: 'Files' }).isDisabled());
    assert.equal(await pressed(at('one'), 'Files'), false);
    await r.post('reopen'); await sleep(50);
    await until('the pick', () => pressed(at('one'), 'Files'));
  });

  test('a question answered in chat closes on the page', async (t) => {
    const { r, at } = await shown(t);
    r.cc.echo('Answer to "Which store?": "Files"');
    await at('one').getByText('Said: "Files"').waitFor();
    assert.equal(await at('one').getByRole('button', { name: 'SQLite' }).isDisabled(), true);
  });
});
