// Rule: the script that agents post with loses no event and changes no text, however many post at once and whatever the feed ends with.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { listFrom } from '../../src/files.js';

const SCRIPT = fileURLToPath(new URL('../../library/components/AgentTimeline/post.mjs', import.meta.url));
const feedIn = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-post-')); t.after(() => fs.rmSync(dir, { recursive: true })); return path.join(dir, 'feed.jsonl'); };
const post = (...args) => new Promise((done) => { const p = spawn(process.execPath, [SCRIPT, ...args], { stdio: ['ignore', 'ignore', 'pipe'] }); let said = ''; p.stderr.on('data', (d) => { said += d; }); p.on('close', (code) => done({ code, said })); });
const read = (feed) => { const { value, broken } = listFrom(fs.readFileSync(feed, 'utf8')); assert.deepEqual(broken, []); return value; };

test('twenty agents that post at once: every event is in the feed, with its time', async (t) => {
  const feed = feedIn(t); const ids = Array.from({ length: 20 }, (_, i) => `a${i}`); const from = Date.now();
  assert.deepEqual((await Promise.all(ids.map((id) => post(feed, id, 'note', `from ${id}`)))).map((x) => x.code), ids.map(() => 0));
  const all = read(feed); assert.deepEqual(all.map((e) => [e.agent, e.type, e.text]).sort(), ids.map((id) => [id, 'note', `from ${id}`]).sort());
  for (const e of all) assert.ok(Date.parse(e.at) >= from && Date.parse(e.at) <= Date.now() && e.at.endsWith('Z'), e.at);
});

test('a line that another writer left without a newline does no harm to it or to the new one', async (t) => {
  const feed = feedIn(t); fs.writeFileSync(feed, '{"agent":"a","text":"open"}'); await post(feed, 'b', 'note', 'next');
  assert.deepEqual(read(feed).map((e) => e.text), ['open', 'next']);
});

test('the text arrives as it was given', async (t) => {
  const feed = feedIn(t); const words = 'It said "no" \\ `rm $HOME`,\nthen – für 日本 – it’s fine';
  await post(feed, 'a', 'note', words); assert.deepEqual(read(feed).map((e) => e.text), [words]);
});

test('a wrong call says how to use it, ends with code 2 and writes nothing', async (t) => {
  const feed = feedIn(t);
  for (const args of [[], [feed, 'a', 'note'], [feed, 'a', 'note', 'two', 'words'], [feed, 'a', 'note', ''], [feed, '', 'note', 'x']]) { const { code, said } = await post(...args); assert.equal(code, 2, args.join()); assert.match(said, /^Usage: node post\.mjs <feed file>/); }
  assert.ok(!fs.existsSync(feed)); assert.notEqual((await post(path.join(feed, 'none', 'feed.jsonl'), 'a', 'note', 'x')).code, 0, 'a directory that is not there');
});
