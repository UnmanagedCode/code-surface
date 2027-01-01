# Let the user follow several agents

## 1. Files

- Make one new directory outside every project, and use absolute paths. In it: `feed.jsonl`, one feed for all agents, and `<agent id>.json`, a report per agent.
- Create no report files: an agent can then write its own without reading it first.
- Post the first event yourself, as agent `conductor`, before the update. That makes the feed: the items wait until it is there. `post.mjs` is beside this guide:

  ```sh
  node "<path of post.mjs>" "<directory>/feed.jsonl" conductor note 'Two agents start on the docs.'
  ```

## 2. The update

```json
{ "layout": {
    "top": { "kind": "top-strip" },
    "timeline": { "kind": "agent-timeline", "title": "What happens", "bind": { "events": "events", "roster": "roster" } },
    "agents": { "kind": "agent-cards", "title": "Agents", "bind": { "roster": "roster", "events": "events", "reports": "reports" } },
    "bar": { "kind": "message-bar" } },
  "order": ["top", "timeline", "agents", "bar"],
  "set": { "roster": [{ "id": "docs", "name": "Docs agent", "task": "Check the README" }], "reports": {} },
  "sources": { "events": { "file": { "path": "<directory>/feed.jsonl", "list": true } },
               "reports/docs": { "file": { "path": "<directory>/docs.json" } } } }
```

- Every agent in `roster` needs a source `reports/<id>` of its own: without it, its report never shows.
- `no_data` names each report that is not written yet. That is no fault.
- For types of your job, add `"types": "types"` to the `bind` of the timeline and set `types` to a list of `{id, name, color, sign}`: `color` is `primary`, `news`, `warning`, `success`, `danger` or `muted`, `sign` one character.
- Once a worker runs, set `roster/docs/session` to its session id: its card then has a button that opens the session, and shows code-conductor's own state of it in place of Working and Waiting.
- A component of your own can bind the same list. Let its `check` judge only that `events` is a list, skip an entry without `agent` or `text` when you draw, and if it exports `fields`, list every key you bind there, with `events: 'any'`. Otherwise one faulty line stops the feed for every item bound to it, the ready-made ones too.

## 3. The brief

Put this in the brief of each agent, with its id, the paths and the types of your job filled in:

```markdown
The user follows your work live. Your agent id is `docs`.

Post an event when something happens, never saved up for the end: one or two sentences, about 5 to 12 events in all.

    node "<path of post.mjs>" "<directory>/feed.jsonl" docs <type> '<text>'

Keep the text in single quotes, without apostrophes in it. Types:
- `start`: you begin. Again only when you are given a new job.
- `note`: a part is finished, or something is good to know. Also a correction after `done`.
- `finding`: something you confirmed.
- `problem`: you are blocked.
- `done`: your result in one sentence.

Write your report to `<directory>/docs.json`, the whole file each time: at the start, after each part and at the end. It is valid JSON of this form, with `status` one of `working`, `done` and `blocked`:

    {"status": "working", "now": "what you do now", "summary": "markdown, at most three sentences", "findings": [{"id": "f1", "text": "one sentence"}]}

Never rewrite the feed, and never touch the report of another agent.
```

## 4. Without the script

An agent that has no Node appends one line per event in a single write: a JSON object ended by a newline, with the same four keys and `at` in UTC.

```json
{"at":"2026-03-02T10:00:00Z","agent":"docs","type":"note","text":"The commands are checked."}
```

## 5. One more agent while the others work

Before you brief it: `set` `roster/<id>` to its entry, and add the source `reports/<id>`.

## 6. Who cannot write to the feed

| Worker | What to do |
|---|---|
| In plan mode | It writes no files. Tell it to report to you, with `notify_conductor` for what the user should see at once and otherwise in its reply, and post under its id yourself. Once its plan is approved it posts by itself |
| On another System than cc's | The same: the script and the feed are not on its machine |
| All of them on one other System | Keep the files in a project there, name them by `project` and `path` in `sources`, and let the agents append as in 4. The page follows more slowly |
