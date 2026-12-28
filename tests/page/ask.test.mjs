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
    <input aria-label={'Own words on ' + q.question} disabled={!open} value={a.words} onChange={(e) => write(q.id, e.target.value)} />{a.answered && <p>Said: {a.picked.join()} {a.words}</p>}</Part>; })}</Card>; };`;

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
    await at('one').getByText('Said: 1 for now').waitFor();
    assert.equal(await pressed(at('one'), 'SQLite'), true, 'it stays chosen');
    assert.equal(await at('one').getByRole('button', { name: 'Files' }).isDisabled(), true);
    await noCount(page);
  });

  test('two places share one draft, and close together', async (t) => {
    const { r, page, at } = await shown(t, [STORE], ['one', 'two']);
    await press(at('one'), 'Files'); assert.equal(await pressed(at('two'), 'Files'), true);
    await page.getByRole('button', { name: '1 to send' }).waitFor();
    await page.send(); await until('the message', () => r.cc.prompts().length);
    for (const name of ['one', 'two']) await at(name).getByText('Said: 2').waitFor();
  });

  test('a pick for an earlier ask is listed as not sent, shows nowhere, and never goes out', async (t) => {
    const { r, page, at } = await shown(t);
    await press(at('one'), 'Files');
    r.cc.ask([STORE]); // the same words, another ask
    const tray = page.getByRole('button', { name: '1 not sent' }); await tray.click();
    await page.getByText('(no longer asked, so not sent)').waitFor();
    assert.equal(await pressed(at('one'), 'Files'), false);
    await page.box.fill('and this'); await page.send(); await until('the message', () => r.cc.prompts().length);
    assert.equal(r.cc.prompts()[0], 'and this\n\nYour question "Which store?" was not answered and no longer waits: ask again if you still need it.');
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

  for (const [how, lose] of [
    ['cc did not confirm it', ({ r }) => { r.cc.hooks.prompt = () => 'arrive-unconfirmed'; }],
    ["the plugin's reply was lost", ({ page }) => page.route('**/api/submit*', async (route) => { await route.fetch(); await route.abort(); })],
  ]) test(`an answer that arrived though ${how} is done, and is never called not sent`, async (t) => {
    const { r, page, at } = await shown(t);
    await lose({ r, page });
    await page.evaluate(() => { window.said = []; new MutationObserver(() => { if (document.body.innerText.includes('not sent')) window.said.push(1); }).observe(document.body, { subtree: true, childList: true, characterData: true }); });
    await press(at('one'), 'Files'); await page.send();
    await at('one').getByText('Said: 2').waitFor();
    await until('nothing to be left to send', async () => !(await page.getByRole('button', { name: /to send|not sent/ }).count()));
    assert.equal(await page.evaluate(() => localStorage.getItem(Object.keys(localStorage).find((k) => k.includes(':answers:')) ?? '')), null);
    assert.equal(await page.evaluate(() => window.said.length), 0);
    assert.equal(r.cc.prompts().length, 1);
  });

  test('an answer that may not have arrived is not called not sent, until a send of it is refused', async (t) => {
    const { r, page, at } = await shown(t);
    r.cc.hooks.prompt = () => 'vanish';
    await press(at('one'), 'Files'); await page.send();
    await page.getByRole('alert').waitFor();
    r.cc.hooks.prompt = null;
    r.cc.echo('never mind'); // closes the question without an answer
    await until('it to be closed', async () => at('one').getByRole('button', { name: 'Files' }).isDisabled());
    await page.getByRole('button', { name: '1 to send' }).waitFor();
    assert.equal(await page.getByText('not sent', { exact: false }).count(), 0);
    await page.send();
    await page.getByRole('button', { name: '1 not sent' }).waitFor();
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

  test('the message bar says before a send that it ends a question which is not answered in full', async (t) => {
    const { page, at } = await shown(t, [STORE, TAGS]);
    const warned = (words) => page.getByText(`Sending also closes your conductor's questions: ${words} no answer yet.`).waitFor();
    const quiet = () => page.getByText('Sending also closes', { exact: false }).waitFor({ state: 'detached' });
    await quiet(); // nothing is queued
    await page.box.fill('one moment'); await warned('2 of 2 have');
    await press(at('one'), 'Files'); await warned('1 of 2 has');
    await page.getByLabel('Own words on Which tags?').fill('C'); await quiet();
    await press(at('one'), 'Files'); await warned('1 of 2 has');
  });

  test('for one question the warning names it, and cuts a long one', async (t) => {
    const long = 'May I delete the old script and everything that only it still reads?';
    const { page } = await shown(t, [{ question: long, options: [{ label: 'Yes' }] }]);
    await page.box.fill('one moment');
    await page.getByText('Sending also closes “May I delete the old script and everyth…”, which has no answer yet.').waitFor();
  });

  test('the message bar says nothing of a question that the surface does not show', async (t) => {
    const r = await rig(t);
    r.cc.echo('go'); r.cc.ask([STORE]);
    const page = await openPage(t, r);
    await until('the question', () => r.view().ask.waits);
    await page.box.fill('one moment'); await sleep(150);
    assert.equal(await page.getByText('Sending also closes', { exact: false }).count(), 0);
  });

  for (const [how, answer] of [
    ['in chat', ({ r }) => r.cc.echo('Answer to "Which store?": "Files"')],
    ['by a message that does not answer it', async ({ page }) => { await page.box.fill('later'); await page.send(); }],
  ]) test(`a question that the user ends ${how} does not count as a change; only a new one does`, async (t) => {
    const { r, page, at } = await shown(t);
    const quiet = () => until('no mark and no count', async () => !(await page.locator('.mark:visible, .count').count()));
    await waiting(page, 1);
    await answer({ r, page });
    await until('it to be closed', async () => at('one').getByRole('button', { name: 'Files' }).isDisabled());
    await sleep(100); await quiet();
    r.cc.ask([TAGS]);
    await waiting(page, 1); await pillIs(at('one'), 'Waiting on you');
  });

  test('a question that ends counts as seen only where it is shown: what else changed in its item stays unseen', async (t) => {
    const r = await rig(t);
    await r.put(undefined, { set: { about: { text: 'one' } }, layout: { p: { kind: 'page', parts: [{ id: 'about', kind: 'text', bind: 'about' }, { id: 'ask', kind: 'ask', bind: '$ask' }] } } });
    const page = await openPage(t, r);
    const part = (id) => page.locator(`[data-ref="p/${id}"]`);
    await part('about').getByText('one').waitFor();
    r.cc.echo('go'); await r.put(undefined, { set: { about: { text: 'two' } } }); await part('about').getByText('two').waitFor();
    r.cc.ask([STORE]); await waiting(page, 1);
    r.cc.echo('Answer to "Which store?": "Files"'); await part('ask').getByText('You answered').waitFor();
    await page.getByRole('button', { name: '1 changed' }).waitFor();
    await sleep(100); assert.deepEqual([await part('about').getAttribute('data-mark'), await part('ask').locator('[data-mark]').count(), await part('ask').getAttribute('data-mark')], ['changed', 0, null]);
  });

  test('an item that is put up for a question that already waits does not count as a change once it ends', async (t) => {
    const r = await rig(t);
    r.cc.echo('go');
    const page = await openPage(t, r);
    r.cc.ask([STORE]); await until('the question', () => r.view().ask.waits);
    await r.put(undefined, { layout: { q: { kind: 'ask', bind: '$ask' } } }); await waiting(page, 1);
    r.cc.echo('Answer to "Which store?": "Files"'); await page.getByText('You answered').waitFor();
    await sleep(100); assert.equal(await page.locator('.mark:visible, .count').count(), 0);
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
    await at('one').getByText('Said: 2').waitFor();
    assert.equal(await at('one').getByRole('button', { name: 'SQLite' }).isDisabled(), true);
  });
});

const FULL = [{ header: 'Store', question: 'Which store?', options: [{ label: 'SQLite', description: 'One **file**.', preview: 'data/\n  app.db' }, { label: 'Files' }] }, TAGS];

/** A page with the ready-made component where the question is to stand, before anything was asked. */
async function ready(t, items = {}) {
  const r = await rig(t, { items });
  await r.put(undefined, { layout: { q: { kind: 'ask', bind: '$ask' } } });
  r.cc.echo('go');
  const page = await openPage(t, r);
  return { r, page, q: page.locator('.item[data-ref=q]'), button: page.getByRole('button', { name: /^Send answer/ }) };
}

describe('the ready-made component', { concurrency: 4 }, () => {
  test('shows nothing until cc asks, then the whole question, and sends the answer once each has one', async (t) => {
    const { r, page, q, button } = await ready(t);
    await page.box.waitFor(); assert.equal(await q.innerText(), '');
    r.cc.ask(FULL);
    for (const words of ['Store', 'Which store?', 'One file.', 'app.db', 'Which tags?']) await q.getByText(words, { exact: false }).first().waitFor();
    assert.equal(await button.isDisabled(), true);
    await q.getByRole('radio', { name: /^SQLite/ }).click();
    await q.getByLabel('Your own words on Which store?').fill('for now');
    assert.equal(await button.isDisabled(), true, 'one question is left');
    await q.getByRole('checkbox', { name: 'B', exact: true }).click();
    assert.equal(await button.innerText(), 'Send answer');
    await button.click();
    await until('the message', () => r.cc.prompts().length);
    assert.equal(r.cc.prompts()[0], 'My answers:\n1. "Which store?": "SQLite" (note: "for now")\n2. "Which tags?": "B"');
    await q.getByText('You answered, with the note: for now').waitFor(); await q.getByText('You answered.', { exact: true }).waitFor();
    assert.deepEqual([await button.count(), await q.getByRole('textbox').count(), await q.getByRole('radio', { name: 'Files' }).isDisabled()], [0, 0, true]);
    assert.deepEqual(await Promise.all([q.getByRole('radio', { name: /^SQLite/ }), q.getByRole('checkbox', { name: 'B', exact: true }), q.getByRole('checkbox', { name: 'A', exact: true })].map((x) => x.isChecked())), [true, true, false]);
  });

  test('its button says that it takes along what else is queued, and does', async (t) => {
    const { r, page, q, button } = await ready(t);
    r.cc.ask([STORE]);
    await q.getByLabel('Your own words on Which store?').fill('Redis');
    await q.getByRole('button', { name: 'Comment on Files' }).click(); await page.keyboard.type('too many');
    await until('the label', async () => await button.innerText() === 'Send answer with 1 note');
    await page.box.fill('and this');
    await until('the label', async () => await button.innerText() === 'Send answer with 2 notes');
    await button.click(); await until('the message', () => r.cc.prompts().length);
    assert.match(r.cc.prompts()[0], /^Answer to "Which store\?": \(own answer\) "Redis"\n\nand this\n\nOn the option "Files" of your question "Which store\?": too many$/);
  });

  test('marks what an answer in chat chose, and shows the rest of it as the user wrote it', async (t) => {
    const { r, q } = await ready(t);
    r.cc.ask([TAGS]); await q.getByText('Which tags?').waitFor();
    r.cc.echo('Answer to "Which tags?": "B", "C" (note: "say \\"when\\"")');
    await q.getByText('You answered, with the note: C, say "when"').waitFor();
    assert.equal(await q.getByRole('checkbox', { name: 'B', exact: true }).isChecked(), true);
  });

  test('takes no layout that binds it to less than the whole question, and is called "Question" without a title', async (t) => {
    const { r, page, q } = await ready(t);
    assert.match((await r.tool('update_surface', { surface: 'demo', layout: { half: { kind: 'ask', bind: { questions: '$ask/questions' } } } })).error, /bind the item to "\$ask"/);
    await r.put(undefined, { layout: { inner: { kind: 'page', parts: [{ id: 'p', kind: 'ask', bind: '$ask' }] } } });
    r.cc.ask([STORE]); await q.getByRole('heading', { name: 'Question' }).waitFor();
    const part = page.locator('.item[data-ref=inner]'); await part.getByText('Which store?').waitFor();
    assert.equal(await part.getByRole('heading', { name: 'Question' }).count(), 0, 'as an entry of parts it has no frame of its own');
  });

  test('says that a question which closed without an answer is not waited for, or on a finished surface not answered here', async (t) => {
    const { r, q, button } = await ready(t);
    r.cc.ask([STORE]); await q.getByText('Which store?').waitFor();
    r.cc.echo('never mind');
    await q.getByText('Not answered here. The conductor no longer waits for this.').waitFor();
    assert.equal(await button.count(), 0);
    await r.post('finish');
    await q.getByText('Not answered here.').waitFor();
  });
});
