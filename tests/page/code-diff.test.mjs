// Rule: a code comparison shows what git would, whatever it is made from; a comment on a line goes out with file, line and code;
// and what cannot be read is refused with what to send instead.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { sent, until } from '../rig.mjs';
import { browser, openPage, rig } from './browser.mjs';

const code = (data, title = 'The change') => ({ kind: 'code-diff', title, data });
const OLD = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n';
const two = (patch = {}) => code({ name: 'a.txt', old: OLD, new: OLD.replace('nine', 'NINE'), ...patch });
const number = (page, name) => page.getByRole('button', { name: `Comment on ${name}`, exact: true });
const box = (page, name) => page.getByLabel(`Your comment on ${name}`, { exact: true });
/** Every line on the page as a diff writes it: its sign, then its text. */
const drawn = (page) => page.locator('[data-line]').evaluateAll((l) => l.map((b) => { const [sign, text] = [b.nextElementSibling, b.nextElementSibling.nextElementSibling]; return (sign.textContent.replace('−', '-') || ' ') + [...text.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(''); }));
const linesOf = (diff) => { const out = []; let inside = false; for (const l of diff.replace(/\n$/, '').split('\n')) { if (l.startsWith('diff ')) inside = false; else if (l.startsWith('@@')) inside = true; else if (inside && !l.startsWith('\\')) out.push(l); } return out; };
/** git in a directory of the test, with no settings of this machine. */
const gitIn = (dir) => (...args) => { try { return execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CEILING_DIRECTORIES: path.dirname(dir) } }); } catch (e) { if (e.status === 1 && args.includes('--no-index')) return e.stdout; throw e; } };
const arrived = (r, n = 1) => until('the message', () => r.cc.prompts().length === n);

test('what git writes is read right: several files, a new, a deleted and a renamed one, lines that look like headers, no newline at the end', async (t) => {
  const r = await rig(t); const dir = path.join(r.dir, 'repo'); fs.mkdirSync(dir); const git = gitIn(dir); const write = (n, s) => fs.writeFileSync(path.join(dir, n), s);
  git('init', '-q'); write('query.sql', `-- all users\nselect *\nfrom users;\n${OLD}-- the end\n`); write('gone.txt', 'bye\n'); write('old name.txt', OLD); write('helpers.js', 'help\nme\n'); write('utils.js', 'a\nb\nc\n'); write('run.sh', 'ls\n'); write('pic.bin', Buffer.from([0, 1, 2])); write('last.txt', 'a\nb'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one');
  write('query.sql', `select id\nfrom users;\n${OLD}++ more\n`); fs.rmSync(path.join(dir, 'gone.txt')); fs.renameSync(path.join(dir, 'old name.txt'), path.join(dir, 'new name.txt')); fs.mkdirSync(path.join(dir, 'src/lib'), { recursive: true }); fs.renameSync(path.join(dir, 'helpers.js'), path.join(dir, 'src/lib/string helpers.js')); write('src/copy.js', 'a\nb\nc\n'); fs.chmodSync(path.join(dir, 'run.sh'), 0o755); write('pic.bin', Buffer.from([0, 3])); write('last.txt', 'a\nb\n'); write('new.txt', 'hello\n'); write('empty.txt', '');
  git('add', '-A'); const diff = git('diff', '--cached', '-M', '-C', '--find-copies-harder');
  assert.ok(diff.includes('\n--- all users') && diff.includes('\n+++ more') && diff.includes('\\ No newline') && diff.includes('\ncopy to src/copy.js\n'), 'the output has what this test is about');
  assert.deepEqual((await r.put({ x: { kind: 'code-diff', title: 'The change', data: { diff: r.file('all.diff', diff) } } })).problems, []);
  const page = await openPage(t, r); await page.getByRole('heading', { name: 'query.sql' }).waitFor();
  assert.deepEqual(await drawn(page), linesOf(diff));
  const heads = (await page.locator('main h3').allInnerTexts()).map((s) => s.trim()); const named = git('diff', '--cached', '-M', '-C', '--find-copies-harder', '--name-only').trim().split('\n');
  assert.deepEqual(heads.map((h) => h.replace(/ \+\d+ −\d+$/, '')), named); assert.ok(heads.includes('query.sql +2 −3'));
  for (const words of ['new file mode 100644', 'deleted file mode 100644', 'rename from old name.txt', 'rename to new name.txt', 'new mode 100755', 'Binary files a/pic.bin and b/pic.bin differ']) assert.ok(await page.getByText(words, { exact: true }).count(), words);
  assert.equal(await page.getByText('(no newline at end of file)').count(), 1);
});

test('two texts give the lines that git gives, folded to the same context, and all of them once unfolded', async (t) => {
  const r = await rig(t); const git = gitIn(r.dir); const page = await openPage(t, r);
  const long = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`); const edit = (f) => { const l = [...long]; f(l); return `${l.join('\n')}\n`; };
  const pairs = {
    'changes far apart and at both ends': [edit(() => {}), edit((l) => { l[0] = 'first'; l.splice(18, 2, 'x', 'y', 'z'); l[39] = 'last'; })],
    'only added': ['', 'a\nb\n'], 'only removed': ['a\nb\n', ''], 'a new last line end': ['a\nb', 'a\nb\n'], 'other line ends': ['a\r\nb\n', 'a\nb\n'],
    'mixed': ['a\nb\nc\nd\ne\nf\n', 'b\nq\nd\nr\ns\nf\ng\n'],
  };
  for (const [what, [old, now]] of Object.entries(pairs)) {
    r.file('old', old); r.file('new', now); const given = (u) => linesOf(git('diff', '--no-index', '--minimal', `-U${u}`, 'old', 'new')).map((l) => l.replace(/^([+-].*)\r$/, '$1␍'));
    await r.put({ x: code({ old, new: now }, what) }); await page.getByRole('heading', { name: what }).waitFor();
    assert.deepEqual(await drawn(page), given(3), what);
    for (const b of await page.getByRole('button', { name: /^Show \d+ unchanged/ }).elementHandles()) await b.click();
    assert.deepEqual(await drawn(page), given(1000), what);
  }
  await r.put({ x: code({ old: OLD, new: OLD }, 'The same') }); await page.getByRole('heading', { name: 'The same' }).waitFor(); await page.getByText('No difference').waitFor();
  await r.put({ x: code({ diff: '' }, 'Nothing') }); await page.getByRole('heading', { name: 'Nothing' }).waitFor(); await page.getByText('No difference').waitFor();
});

test('what cannot be shown whole is refused, with what to send instead', async (t) => {
  const r = await rig(t); const why = async (data) => (await r.tool('update_surface', sent({ x: code(data) }))).error ?? '';
  for (const data of [{}, { old: 'a' }, { new: 'a' }, { old: 'a', new: 'b', diff: '' }, { old: 'a', diff: '' }]) assert.match(await why(data), /Send either "old" and "new", two texts to compare, or "diff"/, JSON.stringify(data));
  assert.match(await why({ old: { a: 1 }, new: 'b' }), /"old" must be text\. A \.json file arrives as data: for that, send "diff"/);
  assert.match(await why({ diff: ['a'] }), /"diff" must be text/); assert.match(await why({ diff: '', name: 'a' }), /"name" goes with "old" and "new".*leave it out/);
  assert.match(await why({ old: 'a', new: 'b', language: 'js' }), /no field "language".*It takes/);
  const many = (word) => Array.from({ length: 2100 }, (_, i) => `${word}${i}`).join('\n');
  assert.match(await why({ old: many('a'), new: many('b') }), /a stretch of 2100 by 2100 lines.*Send "diff" in their place/);
  assert.equal(await why({ old: `${many('a')}\nx`, new: `${many('a')}\ny` }), '', 'what both begin with costs nothing');
  const head = '--- a/x\n+++ b/x\n'; const instead = /as "git diff" writes it.*or send "old" and "new"/;
  for (const [hunk, line] of [['@@ -1,2 +1,2 @@\n-a\n+b', 3], ['@@ -1 +1 @@\n-a\n-b\n+c', 3], ['@@ -5 +5 @@\n-a\n+b\n@@ -1 +1 @@\n-a\n+b', 6]]) { const e = await why({ diff: head + hunk }); assert.match(e, new RegExp(`hunk in line ${line} of "diff"`)); assert.match(e, instead); }
  for (const [diff, line] of [[`${head}@@ -1 +1 @@\n-a\n+b\n+c`, 6], ['Here it is:\n', 1], ['@@ -1 +1 @@\n-a\n+b', 1], ['diff --cc x\n', 1]]) { const e = await why({ diff }); assert.match(e, new RegExp(`Line ${line} of "diff" does not belong there`)); assert.match(e, instead); }
});

test('by keyboard alone: one stop for the numbers, arrows between them, and the comments go out with file, line and code', async (t) => {
  const diff = '--- a/src/a.js\n+++ b/src/a.js\n@@ -7,2 +7,2 @@ run()\n-old();\n+new();\n same();\n--- a/b.js\n+++ b/b.js\n@@ -1 +1,2 @@\n x\n+y\n';
  const r = await rig(t, { items: { x: code({ diff }) } }); const page = await openPage(t, r); const keys = page.keyboard;
  const [removed, added, y] = ['src/a.js, old line 7: old();', 'src/a.js, line 7: new();', 'b.js, line 2: y'];
  await page.getByRole('button', { name: 'Comment on The change' }).focus(); const has = (l) => until('the focus', () => l.evaluate((e) => e === document.activeElement));
  await keys.press('Tab'); await has(number(page, removed)); await keys.press('Enter'); await has(box(page, removed)); await keys.type('why?');
  await keys.press('Shift+Tab'); await has(number(page, removed)); await keys.press('ArrowDown'); await has(number(page, added)); await keys.press('Enter'); await has(box(page, added)); await keys.press('Shift+Tab'); await keys.press('Enter');
  await box(page, added).waitFor({ state: 'detached' }); await has(number(page, added)); await keys.press('End'); await has(number(page, 'src/a.js, line 8: same();'));
  await keys.press('Tab'); await has(number(page, 'b.js, line 1: x')); await keys.press('ArrowDown'); await keys.press('Enter'); await has(box(page, y)); await keys.type('good');
  await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], `On "${removed}" (x/o7:src:a.js): why?\nOn "${y}" (x/n2:b.js): good`);
  await box(page, y).waitFor({ state: 'detached' });
});

test('a comment is kept over a refused send, a reload, in another tab and in a fold, and goes along with its line', async (t) => {
  const context = await (await browser()).newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); t.after(() => context.close());
  const r = await rig(t, { items: { x: two() } }); const page = await openPage(t, r, { context }); const line = 'a.txt, line 2: two';
  await page.getByRole('button', { name: 'Show 5 unchanged lines' }).tap(); await number(page, line).tap(); await box(page, line).fill('rename');
  r.cc.hooks.prompt = () => 'refuse'; await page.send(); await page.getByRole('alert').waitFor(); r.cc.hooks.prompt = null;
  const n = r.cc.prompts().length; await page.reload(); await box(page, line).waitFor(); const other = await openPage(t, r, { context }); for (const p of [page, other]) assert.equal(await box(p, line).inputValue(), 'rename');
  await box(page, line).fill(''); await box(page, line).pressSequentially('call it 2'); // emptied on the way, it stays open
  await r.put({ x: two({ old: `zero\n${OLD}`, new: `zero\n${OLD}`.replace('nine', 'NINE') }) }); const now = 'a.txt, line 3: two'; for (const p of [page, other]) { await box(p, now).waitFor(); assert.equal(await box(p, now).inputValue(), 'call it 2'); assert.equal(await p.getByPlaceholder('Comment on this line').count(), 1); }
  await page.send(); await arrived(r, n + 1); assert.equal(r.cc.prompts().at(-1), `On "${now}" (x/n3) [written about an earlier version of it]: call it 2`);
});

test('only the lines that are new since the last look are marked, also from a diff, in a fold and in the parts of a page', async (t) => {
  const diff = (word) => `--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n same\n-was\n+${word}\n`; const page2 = (word) => ({ kind: 'page', title: 'All', data: { parts: [{ id: 'a', kind: 'code-diff', data: { diff: diff(word) } }] } });
  const r = await rig(t, { items: { x: two(), y: code({ diff: diff('is') }), z: page2('is'), still: code({ diff: diff('is') }) } }); const page = await openPage(t, r);
  const marked = (item) => page.locator(`.item[data-ref=${item}] .fresh`).evaluateAll((l) => l.filter((e) => getComputedStyle(e, '::before').display !== 'none').map((e) => e.dataset.label ?? e.textContent)); assert.deepEqual(await marked('x'), []);
  await r.put({ x: two({ old: OLD.replace('two', 'TWO'), new: OLD.replace('two', 'TWO').replace('nine', 'Nine') }), y: code({ diff: diff('will') }), z: page2('will') }); await number(page, 'a.txt, line 9: Nine').waitFor();
  assert.deepEqual(await marked('x'), ['Show 5 unchanged lines', 'a.txt, line 9: Nine']); assert.deepEqual(await marked('y'), ['x, line 2: will']); assert.deepEqual(await marked('z'), ['x, line 2: will']); assert.deepEqual(await marked('still'), []);
  await page.getByRole('button', { name: 'Show 5 unchanged lines' }).click(); assert.deepEqual(await marked('x'), ['a.txt, line 2: TWO', 'a.txt, line 9: Nine']);
});

test('long lines and names wrap: nothing scrolls sideways and every control is on the screen, on a small phone too', async (t) => {
  const word = 'x'.repeat(400); const name = `src/${'deep/'.repeat(30)}${'n'.repeat(120)}.js`; const old = `${Array.from({ length: 1200 }, (_, i) => i).join('\n')}\n${word}\n`;
  const diff = `diff --git a/${name} b/${name}\nold mode 100644\nnew mode 100755\n--- a/${name}\n+++ b/${name}\n@@ -99998,2 +99998,2 @@ ${word}\n ${word}\n-${word}\n+\t\t${word}\n`;
  const r = await rig(t, { items: { x: code({ name, old, new: `${old}${word}y\n` }), y: code({ diff }) } });
  for (const width of [320, 390, 1280]) {
    const page = await openPage(t, r, { width }); const b = page.locator('[data-label*="line 99999"] [data-line], [data-label*="line 1202"] [data-line]'); await b.first().waitFor();
    for (const x of await b.all()) await x.click(); assert.equal(await page.getByPlaceholder('Comment on this line').count(), 3);
    const out = await page.locator('main').evaluate((m) => [m.scrollWidth > innerWidth && 'the page scrolls', ...[...m.querySelectorAll('.item section *')].filter((e) => { const b = e.getBoundingClientRect(); const c = e.closest('section').getBoundingClientRect(); return b.width && !e.closest('.sr-only') && (b.left < c.left || b.right > c.right); }).map((e) => e.outerHTML.slice(0, 120))].filter(Boolean));
    assert.deepEqual(out, [], `${width} px`); assert.ok((await page.getByPlaceholder('Comment on this line').first().boundingBox()).width > 200, `${width} px`); assert.ok((await b.first().boundingBox()).height >= 24);
    await page.context().close(); // with its drafts
  }
});

test('on a finished surface no unsent comment shows until Reopen, no line takes one, and a fold still opens', async (t) => {
  const r = await rig(t, { items: { x: two() } }); const page = await openPage(t, r); const line = 'a.txt, line 9: NINE'; assert.equal(await page.getByText('Tap a line number').count(), 1);
  await number(page, line).click(); await box(page, line).fill('loud'); await page.getByRole('button', { name: 'Finish' }).click(); await page.getByText('This surface is finished').waitFor();
  assert.equal(await box(page, line).count(), 0); await page.getByRole('button', { name: 'Show 5 unchanged lines' }).click(); await number(page, 'a.txt, line 1: one').waitFor();
  assert.equal(await page.locator('[data-line]:enabled').count(), 0); assert.equal(await page.getByText('Tap a line number').count(), 0);
  await page.getByRole('button', { name: 'Reopen' }).click(); await box(page, line).waitFor(); assert.equal(await box(page, line).inputValue(), 'loud');
});

test('a comment stays with its file when the next diff has others before it, and so does what was unfolded; no two files share an address', async (t) => {
  const file = (name, word = 'new') => `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1,9 +1,9 @@\n-old\n+${word}\n${'2345678'.split('').map((n) => ` ${n}\n`).join('')} 9\n`;
  const r = await rig(t, { items: { x: code({ diff: file('b.js') + file('c.js') }) } }); const page = await openPage(t, r); const line = 'c.js, line 1: new';
  await number(page, line).click(); await page.keyboard.type('fix '); await page.getByRole('button', { name: 'Show 5 unchanged lines' }).nth(1).click(); await number(page, line).click();
  await r.put({ x: code({ diff: file('a.js') + file('b.js') + file('c.js') }) }); await page.getByRole('heading', { name: 'a.js' }).waitFor(); await page.keyboard.type('this');
  assert.equal(await box(page, line).inputValue(), 'fix this'); assert.equal(await page.getByPlaceholder('Comment on this line').count(), 1);
  await number(page, 'c.js, line 9: 9').waitFor(); assert.equal(await page.getByRole('button', { name: 'Show 5 unchanged lines' }).count(), 2);
  // A path and one that would read the same with its marks left out, two paths with signs an address cannot have, and one path twice, as when a file becomes a link.
  const names = ['a/b', 'a.b', 'a_b', 'a-b', 'a:b', 'a b', 'a+b', 'a/+b', 'a+/b', 'a/2b/b', 'é', '.a/b', 'a/b', 'a/b/2', 'a/b'];
  await r.put({ x: code({ diff: names.map((n) => file(n)).join('') }) }); await page.getByRole('heading', { name: 'a:b' }).waitFor();
  const refs = await page.locator('[data-ref]:has(> * > [data-line])').evaluateAll((l) => l.map((e) => e.dataset.ref)); assert.equal(refs.length, names.length * 5); assert.equal(new Set(refs).size, refs.length);
  for (const ref of refs) assert.match(ref, /^x\/[no]\d+:[\w.:-]+$/); assert.ok(refs.includes('x/n1:a:b'));
});

test('a line that waits on the user says so, also in an unchanged stretch, until it is answered', async (t) => {
  const old = Array.from({ length: 30 }, (_, i) => `l${i + 1}`).join('\n'); const x = { ...code({ name: 'a.txt', old, new: old.replace('l3\n', 'L3\n') }), needs_you: ['n3', 'n15'] };
  const r = await rig(t, { items: { x } }); const page = await openPage(t, r); const row = (n) => page.locator(`[data-ref="x/n${n}"]`); const waits = (n) => row(n).getByText('Waiting on you');
  await waits(3).waitFor(); await waits(15).waitFor(); assert.equal(await page.locator('main').getByText('Waiting on you').count(), 2); assert.equal(await row(25).count(), 0);
  const jump = page.getByRole('button', { name: /waiting on you/ }); await jump.click(); await jump.click(); await until('the jump', () => row(15).evaluate((e) => e === document.activeElement));
  await number(page, 'a.txt, line 15: l15').click(); await page.keyboard.type('yes'); await waits(15).waitFor({ state: 'detached' }); await page.send(); await arrived(r); assert.equal(await waits(3).count(), 1);
  // Point on the code, on the mark and on the empty column of the sign all name the line: its comment is that of its number.
  const point = (to) => page.getByRole('button', { name: 'Point', exact: true }).click().then(to); await point(() => row(3).getByText('L3', { exact: true }).click()); await page.keyboard.type('a'); await page.send(); await arrived(r, 2); assert.equal(r.cc.prompts()[1], 'On "a.txt, line 3: L3" (x/n3): a');
  await r.put({ x: { ...x, needs_you: ['n5'] } }); await waits(5).waitFor(); const b = await waits(5).boundingBox(); await point(() => page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)); await page.keyboard.type('b'); await page.send(); await arrived(r, 3); assert.equal(r.cc.prompts()[2], 'On "a.txt, line 5: l5" (x/n5): b');
  await point(() => row(5).locator('[data-line] + span').click()); await page.keyboard.type('c'); await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByRole('button', { name: '1 to send' }).waitFor();
  assert.equal(await number(page, 'a.txt, line 5: l5').getAttribute('aria-expanded'), 'true'); assert.equal(await box(page, 'a.txt, line 5: l5').inputValue(), 'c');
});

test('the way that the description writes a line for `needs_you` is its address', async (t) => {
  const { description } = JSON.parse(fs.readFileSync(new URL('../../library/components/CodeDiff/component.json', import.meta.url), 'utf8')); const [, name, id] = /in (\S+) it is `([^`]+)`/.exec(description);
  const r = await rig(t, { items: { x: { ...code({ diff: `--- a/${name}\n+++ b/${name}\n@@ -7 +7 @@\n-a\n+b\n` }), needs_you: [id] } } }); const page = await openPage(t, r);
  await page.locator('[data-label*="line 7: b"]').getByText('Waiting on you').waitFor();
});

test('typing goes on through an update that moves the line, and a box that is opened moves nothing else', async (t) => {
  const old = Array.from({ length: 60 }, (_, i) => `l${i + 1}`).join('\n'); const at = (n, top = '') => code({ name: 'a.txt', old, new: top + old.replace('l15\n', 'L15\n').replace(`l${n}\n`, `L${n}\n`) });
  const r = await rig(t, { items: { x: at(15) } }); const page = await openPage(t, r);
  await number(page, 'a.txt, line 15: L15').click(); await page.keyboard.type('hello '); await r.put({ x: at(28, 'top\n') }); await number(page, 'a.txt, line 29: L28').waitFor(); await page.keyboard.type('world'); assert.equal(await box(page, 'a.txt, line 16: L15').inputValue(), 'hello world');
  await r.put({ x: at(28) }); await number(page, 'a.txt, line 28: L28').waitFor(); await page.getByRole('button', { name: /^Show 29 unchanged/ }).click(); await number(page, 'a.txt, line 45: l45').click(); await page.keyboard.type('x'); await page.keyboard.press('Backspace'); await page.keyboard.type('y');
  assert.equal(await box(page, 'a.txt, line 45: l45').inputValue(), 'y'); await number(page, 'a.txt, line 60: l60').waitFor();
});

// Rule: a comment stands at the line it was written on or at none, and what goes out names that line or none.
describe('an unsent comment, when the code around its line changes', { concurrency: 4 }, () => {
  const MARKED = ' [written about an earlier version of it]'; const NAME = 'src/limiter.js';
  /** The working copy against ten lines, as a diff of the lines near the changes, or as two whole texts. */
  const BASE = ['a();', 'b();', 'c();', 'd();', 'e();', 'f();', 'g();', 'h();', 'i();', 'j();'];
  const whole = (now, old = BASE) => code({ name: NAME, old: `${old.join('\n')}\n`, new: `${now.join('\n')}\n` });
  const asDiff = (dir) => (now, old = BASE) => { for (const [n, l] of [['old', old], ['new', now]]) fs.writeFileSync(path.join(dir, n), `${l.join('\n')}\n`); return code({ diff: gitIn(dir)('diff', '--no-index', 'old', 'new').replaceAll('a/old', `a/${NAME}`).replaceAll('b/new', `b/${NAME}`) }); };
  const edit = (f, from = BASE) => { const l = [...from]; f(l); return l; };
  const WAS = edit((l) => { l[8] = 'limit();'; });
  const tray = async (page) => { await page.getByRole('button', { name: '1 to send' }).click(); const words = await page.locator('.tray li span').first().innerText(); await page.getByRole('button', { name: '1 to send' }).click(); return words; };
  const begin = async (t, form, line = 'line 9: limit();', was = WAS) => {
    const r = await rig(t); const make = form === 'diff' ? asDiff(r.dir) : whole; await r.put({ x: make(was) }); const page = await openPage(t, r);
    await number(page, `${NAME}, ${line}`).click(); await page.keyboard.type('too low');
    const at = (id) => `x/${id}${form === 'diff' ? ':src:limiter.js' : ''}`;
    /** After an update: the line that has the box, if any, and the message. */
    const after = async (item) => { await r.put({ x: item, zz: { kind: 'text', data: { text: 'it is there' } } }); await page.getByText('it is there').waitFor(); const l = page.locator('main [data-ref]:has(> [data-ui] textarea)'); return await l.count() ? l.evaluateAll((all) => all.map((e) => e.dataset.label).join()) : null; };
    const message = async () => { await page.send(); await arrived(r); return r.cc.prompts()[0]; };
    return { r, page, make, at, after, message };
  };
  for (const form of ['diff', 'texts']) {
    for (const [what, now, id, line] of [['added', edit((l) => { l.unshift("'use strict';"); }, WAS), 'n10', 'line 10: limit();'], ['removed', edit((l) => { l.splice(0, 2); }, WAS), 'n7', 'line 7: limit();']]) test(`${form}: with a line ${what} above it, it stands at its line, and goes out with that address`, async (t) => {
      const { page, make, at, after, message } = await begin(t, form); assert.equal(await after(make(now)), `${NAME}, ${line}`); assert.match(await tray(page), new RegExp(`On ${NAME}, ${line.replace('()', '\\(\\)')}`));
      assert.equal(await message(), `On "${NAME}, ${line}" (${at(id)})${MARKED}: too low`);
    });
    test(`${form}: an unchanged line and a removed one keep theirs too`, async (t) => {
      for (const [line, id, now] of [['line 8: h();', 'n9', 'line 9: h();'], ['old line 9: i();', 'o9', 'old line 9: i();']]) {
        const { make, at, after, message } = await begin(t, form, line); assert.equal(await after(make(edit((l) => { l.unshift('new();'); }, WAS))), `${NAME}, ${now}`); assert.equal(await message(), `On "${NAME}, ${now}" (${at(id)})${MARKED}: too low`);
      }
    });
    for (const [what, now] of [['changed', edit((l) => { l[8] = 'limit(2);'; }, WAS)], ['changed in its white space only', edit((l) => { l[8] = ' limit();'; }, WAS)], ['removed', edit((l) => { l.splice(8, 1); }, WAS)], ['there twice', edit((l) => { l.unshift('limit();'); }, WAS)]]) test(`${form}: with its line ${what}, it is under no line, stays in the queue and goes out with the words of its line, naming none; it is back with the line`, async (t) => {
      const { r, page, make, after, message } = await begin(t, form); assert.equal(await after(make(now)), null); assert.match(await tray(page), /line 9: limit\(\); \(changed or removed since\)/);
      await r.put({ x: make(WAS) }); await box(page, `${NAME}, line 9: limit();`).waitFor(); await r.put({ x: make(now) }); await box(page, `${NAME}, line 9: limit();`).waitFor({ state: 'detached' });
      assert.equal(await message(), `On "${NAME}, line 9: limit();" (x)${MARKED}: too low`);
    });
    test(`${form}: one on a line that had a double is under none after a change, also when one of the two is left`, async (t) => {
      const twice = edit((l) => { l[7] = 'limit();'; }, WAS); const { make, after, message } = await begin(t, form, 'line 9: limit();', twice);
      assert.equal(await after(make(edit((l) => { l.splice(7, 1); }, twice))), null); assert.equal(await message(), `On "${NAME}, line 9: limit();" (x)${MARKED}: too low`);
    });
  }
  for (const form of ['diff', 'texts']) for (const [what, was, now, line] of [
    ['a removed line is put back, and one like it is removed', (l) => { l.splice(9, 1); }, (l) => { l.splice(29, 1); }, 'old line 10: flush();'], ['an added line goes, and one like it is added', (l) => { l.splice(9, 0, 'add();'); }, (l) => { l.splice(29, 0, 'add();'); }, 'line 10: add();'],
  ]) test(`${form}: when ${what} elsewhere, it is under none`, async (t) => {
    const r = await rig(t); const make = form === 'diff' ? asDiff(r.dir) : whole; const isRemoved = line.startsWith('old'); const long = Array.from({ length: 40 }, (_, i) => (isRemoved && (i === 9 || i === 29) ? 'flush();' : `l${i + 1}`)); await r.put({ x: make(edit(was, long), long) }); const page = await openPage(t, r);
    await number(page, `${NAME}, ${line}`).click(); await page.keyboard.type('why'); await r.put({ x: make(edit(now, long), long) }); await number(page, `${NAME}, ${line.replace('10', '30')}`).waitFor(); assert.equal(await page.getByPlaceholder('Comment on this line').count(), 0);
    await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], `On "${NAME}, ${line}" (x)${MARKED}: why`);
  });
  for (const form of ['diff', 'texts']) test(`${form}: an added line is the same with one of its neighbours, and with neither it is not`, async (t) => {
    for (const [change, stands] of [[(l) => { l[7] = 'x'; }, true], [(l) => { l[9] = 'x'; }, true], [(l) => { l[7] = 'x'; l[9] = 'x'; }, false]]) { const { make, after } = await begin(t, form); assert.equal(await after(make(edit(change, WAS))), stands ? `${NAME}, line 9: limit();` : null); }
  });
  test('an unchanged line of a diff is not taken for one like it that was not shown before', async (t) => {
    const long = Array.from({ length: 40 }, (_, i) => (i === 7 || i === 29 ? 'return null;' : `l${i + 1}`)); const r = await rig(t); const make = asDiff(r.dir); await r.put({ x: make(edit((l) => { l[8] = 'x'; }, long), long) }); const page = await openPage(t, r);
    await number(page, `${NAME}, line 8: return null;`).click(); await page.keyboard.type('why'); await r.put({ x: make(edit((l) => { l[30] = 'x'; }, long), long) });
    await number(page, `${NAME}, line 30: return null;`).waitFor(); assert.equal(await page.getByPlaceholder('Comment on this line').count(), 0); await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], `On "${NAME}, line 8: return null;" (x)${MARKED}: why`);
  });
  test('the line that now has its old number takes a comment of its own, by its number and by Point', async (t) => {
    const { page, r, make, at, after } = await begin(t, 'diff'); await after(make(edit((l) => { l.unshift('new();'); }, WAS)));
    const point = async (id, text) => { await page.getByRole('button', { name: 'Point', exact: true }).click(); await page.locator(`[data-ref="${at(id)}"]`).getByText(text, { exact: true }).click(); };
    const field = page.getByLabel('Your comment', { exact: true });
    await point('n9', 'h();'); await field.fill('fine'); await page.getByRole('button', { name: 'Add', exact: true }).click();
    assert.equal(await box(page, `${NAME}, line 9: h();`).inputValue(), 'fine'); assert.equal(await box(page, `${NAME}, line 10: limit();`).inputValue(), 'too low');
    await number(page, `${NAME}, line 9: h();`).click(); assert.equal(await page.getByPlaceholder('Comment on this line').count(), 2);
    await point('n10', 'limit();'); assert.equal(await field.inputValue(), 'too low'); await page.getByRole('button', { name: 'Update', exact: true }).click();
    await after(make(edit((l) => { l.unshift('newer();', 'new();'); }, WAS))); await page.send(); await arrived(r);
    assert.equal(r.cc.prompts()[0], [`On "${NAME}, line 11: limit();" (${at('n11')})${MARKED}: too low`, `On "${NAME}, line 10: h();" (${at('n10')})${MARKED}: fine`].join('\n'));
  });
  test('in a tab that is closed meanwhile, it goes out naming no line', async (t) => {
    const Own = `import { Card, Draw, useAddress } from '@surface/kit';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@surface/ui';
import CodeDiff from '@surface/components/CodeDiff';
export default ({ data }) => <Card title="It"><Tabs defaultValue="a"><TabsList><TabsTrigger value="a">Code</TabsTrigger><TabsTrigger value="b">Notes</TabsTrigger></TabsList><TabsContent value="a"><CodeDiff data={data} /></TabsContent><TabsContent value="b">Other</TabsContent></Tabs></Card>;`;
    const own = (now) => ({ kind: 'own', data: whole(now).data }); const r = await rig(t); await r.put({ x: own(WAS) }, { components: { Own } }); const page = await openPage(t, r);
    await number(page, `${NAME}, line 9: limit();`).click(); await page.keyboard.type('too low'); await page.getByRole('tab', { name: 'Notes' }).click(); await r.put({ x: own(edit((l) => { l.unshift('new();'); }, WAS)), zz: { kind: 'text', data: { text: 'it is there' } } }); await page.getByText('it is there').waitFor();
    await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], `On "${NAME}, line 9: limit();" (x)${MARKED}: too low`);
  });
});
