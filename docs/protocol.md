# Routes, messages and formats

What passes between the page, the backend, cc and the conductor. What it is for: [features.md](features.md). How it is kept right: [architecture.md](architecture.md).

## Environment

cc sets `PORT`, `CONDUCTOR_URL`, `CONDUCTOR_MCP_URL` and `CONDUCTOR_PLUGIN_DATA_DIR` when it starts the plugin. `server.js` ends with a message when one is missing. It listens on 127.0.0.1 only; browsers reach it through cc, under `/plugins/code-surface/`.

## Page and backend

### Reading

| Route | Answer |
|---|---|
| `GET /health` | `{ok, built}`; `built` is false when the page has not been built |
| `GET /` | The page, with its content policy. 503 when it has not been built |
| `GET /styles.css`, `/theme-init.js`, `/runtime/…`, `/assets/…` | Files of the built page |
| `GET /c/<Name>.<hash>.js`, `/c/page-<hash>.css` | A compiled component, a stylesheet. Named by content, cached for good |
| `GET /file/<surface>/<id>` | A picture that a [source](#source) of the surface names, read first if need be. Any other id is a 404. In the context stands this address, with `?v=<hash of the content>` |
| `GET /api/surfaces` | `{surfaces: [{name, title, finished, waits, running, at}], unreadable: [<name>]}` |
| `GET /api/events?s=<surface>&page=<page id>` | The state of the surface, as server-sent events. 404 `NO_SURFACE` |

- **The stream** sends `event: state` with the whole state, at once and whenever it changes. Its type is `ServerState` in `frontend/src/state/page.ts`.
- **`event: sessions`** carries what cc says of all its sessions, apart from the state: `{now, sessions}`, of the type `SessionsEvent` in `frontend/src/state/sessions.ts`. `sessions` is session id → `{state, since}`, or null while the plugin does not hear cc; `since` is null for a state that nobody saw begin; `now` is the server's clock, which `since` counts by. A session that left cc's rows is `gone`, and only `KEEP_GONE` (`src/sessions.js`) of those are kept: an id that is not there is `gone` too. It is sent on connecting, before the first `state`, whenever `sessions` changes, and as the keepalive.
- **When something was sent** stands beside the items, since a new time is no reason to draw one again:

  | Field | Holds |
  |---|---|
  | `at` | When the conductor last updated the surface |
  | `sentAt` | Address → when the conductor last sent what is there: for each item, part and entry. Any other address has the time of the nearest around it (`keyAt`, `shared/names.js`) |
  | `askedAt` | Address of a mark of the conductor → when it was asked for |
- **`older`** of an item lists the files that are gone or cannot be used, while the item holds what was read of them before.
- **An item that waits** for its data has `waiting`: `file` or `content`. A part that waits is one of the kind `waiting`.
- **`ask`** is the latest AskUserQuestion: `{id, questions, waits, said}` as in [`$ask` and `$answer`](#context), with `waits` false on a finished surface and on one that no session is followed for, and `at`: address of an item or part that shows it → the question ids there.
- **`build`** in the state is the id of the built page. A page with another id reloads.
- **A page** is known by an id it makes itself, in `page` of every request. It says goodbye when it leaves, and counts as gone after `GONE_MS` (`src/pages.js`) of silence, because cc's plugin proxy does not close the upstream request when a browser goes.

### Writing

`POST /api/<route>` with `content-type: application/json` and `{surface, page, …}`. The answer is `{ok: true}` unless the table says otherwise.

| Route | Further fields | Does |
|---|---|---|
| `open` | | Follows the session of the surface |
| `finish`, `reopen` | | |
| `submit` | [below](#submit) | Sends what the user entered, or decides a plan |
| `page` | `leaving: true`, or none | Goodbye, or a sign of life |
| `failed` | `at`, `key`, `message`, `stack` | A part failed to draw: `at` is its address, `key` its content key |
| `note` | `message`, optional `at` and `stack` | Another error on the page, told to the conductor |
| `refresh` | | Reads the files of the surface now |
| `save` | `id`, `hash` | Saves a proposal, if it still has that hash |
| `dismiss` | `id` | Drops a proposal |

### Submit

| Field | Holds |
|---|---|
| `text`, `textRev` | The message, and the id of its last edit |
| `answers` | Drafts with `picks`: the ids of the chosen options. One with `question`, a question id of [`$ask`](#context), answers cc's AskUserQuestion, and can have own words or a note in `words`; any other is a pick on a `choice` |
| `comments` | Drafts with `text`. For something inside the element at `ref`, picked with **Point**: `quote`, the start of its words, if it has any; and `spot`, where these are not enough, which one it is: its tag, what is around it, and its number among those that a tap can name with the same words, or without words among those like it (`spotOf`, `frontend/src/state/spot.ts`). Both stay as they were at the tap |
| `ticks` | Drafts of ticked rows |
| `fields` | Drafts with `value`. One that takes the place of a value in the data has that in `start`; until the conductor has written the entry, the tools list it in `unwritten` |
| `plan` | `{action: "approve" \| "reject", toolUseId, item, key}`: the plan, the item that shows it, and the content key it was read in |

Every draft has:

| Field | Holds |
|---|---|
| `ref` | The address of its element: `<item>/<id>/…` |
| `label` | What the page calls it |
| `rev` | The id of its last edit. One that has gone out is left out |
| `seen` | The content key of the element when it was entered |
| `about` | For `comments` and `fields`: address → content key, of the entries that `ref` names. When one has changed or gone, the words go out marked. Without it, `seen` decides that |
| `itemAt` | The `at` of the state it was entered on |
| `place` | Only for `comments` at a position, such as a line of code: `{ref, label, key}`, where that thing stands now and the content key of the version that this holds for; null when it is not there for certain. The message names that address. With null, or a `key` that is not the present one, it names the element around it. `ref` stays the address it was written at: marks and what it settles go by that |
| `given` | Only for `fields` that were picked from a list: address → content key, of the entries that the pick is about, as `about` has them: the field, and what was picked if that is an entry of its own, such as a lane. They are of the version shown when the page knows the option to be there, else of the one it was picked in. When one has changed the field is refused, and when one has gone it is left out (`pickIs`, `shared/names.js`). A pick whose option is gone is not sent at all |
| `key` | Its key in the queue of the page |

- **Answer**: `{ok: true, text, left?}` with the message as sent, and in `left` as `[{section, key}]` what was left out: picks whose field is gone, and answers, ticks and values whose item or part waits for its data, or `{ok: true, repeated: true}` when all of it had gone out before.
- **An answer to the AskUserQuestion** is accepted only if, by cc read afresh: its latest ask is that question, it waits on it, and no message is stamped with it; `$ask` is that ask and `$answer.waits`; `question` is one of its ids, `picks` are ids of that question's options, and no more than one unless it is `multiSelect`. The labels in the message are those of the question. Else the whole send is `STALE`.
- **`STALE`** for picks, ticks and `fields` with `given` has `details.held: [{section, key}]`: the drafts that no longer hold, also when nothing else was sent than picks whose field is gone.

### Refusals

`{code, error, details?}`, with `error` in words for the user. The HTTP status of each code is `STATUS` in `server.js`.

| Code | Means |
|---|---|
| `INVALID` | The request is malformed, or there is nothing to send |
| `NO_SURFACE` | There is no such surface |
| `HAS_SURFACE` | The session works on another surface |
| `SESSION` | The session is not running, this surface is not the one that follows it, or the surface is finished |
| `STALE` | What it is about has changed. Nothing was done |
| `REFUSED` | cc refused |
| `OFFLINE` | cc cannot be reached. Nothing was sent |
| `UNSURE` | cc did not confirm: it may have arrived, so do not send it again |
| `ERROR` | Anything unexpected. The backend's log has the stack |

## Tools

cc calls `POST /api/mcp` with `{tool, arguments, caller: {sessionId, …}, format: "text" | "json"}`. The answer is always HTTP 200: `{text}`, `{structured}` for `json`, or `{error, code?, details?}`.

The tools with their fields and descriptions are in [conductor.plugin.json](../conductor.plugin.json). They use the codes above, and:

| Code | Means |
|---|---|
| `NOT_CONDUCTOR` | The caller is a worker, or no running conductor |
| `FINISHED` | The surface is finished |
| `OTHER_SESSION` | Another running session works on the surface; `details.session` names it |
| `WORKSHOP_FAILED` | The workshop itself failed, not the component |
| `TOOL_UNKNOWN` | There is no such tool |

What `update_surface` answers beside a refusal:

| Case | Answer |
|---|---|
| A file that does not exist yet | The update holds. `no_data` names what shows it, and the file |
| A file that is gone, or on a System that is not reachable | The update holds, and `problems` names the path. The page keeps what was last read from that file, or shows that it waits |
| A file that is there but cannot be used: too large, not valid JSON, no access, an unknown project | A refusal |
| A [list](#list) with lines that cannot be used | The update holds without them, and `problems` names them |
| A path that nothing on the surface shows | The update holds, and `problems` names it |
| Something is bound to a path where nothing stands | The update holds, and `no_data` names it |
| The user sent a value, such as a moved card, that has not been written since | `unwritten` has its place on the page (`ref`), what the page showed (`value`), and the entry in the context that the change belongs to (`path`, empty when that is no one path). The server does not know which field of the entry it is: the agent sets that, for a lane its `id`, or changes the file that fills it |
| The call takes the pending plan away from what the user can approve | The update holds, and `problems` says at each such item that **Approve** is off and that `ExitPlanMode` has to be called again. Not on a call with `finished: true` |
| A field that the tool does not have | A refusal, in every tool |
| A `template` that the library does not have | A refusal |
| A [template](#template) has an item of a name that stands on the surface with another node, and it is not [left out](#template) | A refusal, which holds the template's node |
| A `template` was named | `guide` holds its guide, and `no_data` names each name of its example that has nothing in the context and that no source fills as a whole, once and with its form, where something shows it |

`propose_save` answers with `problems` when no item of kind `save-offer` shows the proposal.

A link to a surface in an answer has the form `http://cc.internal/#plugin/code-surface/?s=<name>`; cc turns it into its own address.

## Backend and cc

### HTTP

| Request | For |
|---|---|
| `GET /api/instances` | The sessions. Of a row are read `id`, `sessionId`, `status`, `mode`, `conducted`, `awaitingUser`, `awaitingUserSource`, `overageActive`, `overageStoppedUnarmed`, and for [the live status](features.md#live-status) `displayStatus`, `awaitingWake`, `waitingOnJob`, `backgroundRuns` |
| `GET /api/instances/<id>/events[?limit=<n>]` | The latest events of a session |
| `GET /api/projects/<project>/location`, `…/worktrees` | Where a project or worktree is |
| `POST /api/exec` | Reading a file on another System: `{system, remoteId?, cwd, argv, encoding: "base64", timeoutMs, maxOutputBytes}` → `{exitCode, stdout}` |
| `POST <CONDUCTOR_MCP_URL>/tools/send_prompt` | A reminder, as the plugin's own message: `{sessionId, text, plugin: "code-surface"}`. A refusal is an HTTP error, or 200 with `ok: false` |

### WebSocket `/ws`

| Frame out | For |
|---|---|
| `{t: "subscribe", id}`, `{t: "unsubscribe", id}` | The events of a session |
| `{t: "prompt", id, text, plugin?, reqId}` | What the user sends. With `plugin: "code-surface"` cc records it as `plugin-page:code-surface`, and the conductor sees it end in `[[cc:author:plugin-page:code-surface]]`. An answer to an AskUserQuestion and a plan decision go without `plugin`, also with other things beside them. With or without it, the message ends what cc waits on |
| `{t: "mode", id, mode, reqId}` | Leaving plan mode right before an approval, and going back if that fails |

| Frame in | Used for |
|---|---|
| `ack` | `{reqId, ok, error?}`: the answer to a frame with a `reqId` |
| `instances`, `status` | Which sessions run, and whether one is in a turn or waits on the user. `instances` carries no rows: they are read again |
| `snapshot`, `reset_snapshot`, `event` | The events of a session, ordered by `_seq` |

Events that count: `plan_request`, `user_question`, `turn_end`, `user_echo` with `questionAnswer` (the message that cc paired with a question), and `system` with the subtype `soft_interrupted` or `history_replayed`. One with a `parentToolUseId` comes from a subagent and is left out.

## Formats

### Plan block

A fenced block with the info string `surface` in the text of a plan, holding a JSON object. Inside another fence it is an example and is ignored. Its fields are `FIELDS` in `src/blocks.js`, with the meaning they have in `update_surface`; any other field is refused. It is applied when the plan reaches a surface that a page has opened, or else [by the conductor's next call](architecture.md#plans-and-answers). The conductor hears of a refusal as a [reminder](architecture.md#reminders), or in the answer of that call.

### Layout

Item name → node, or `null` to remove the item; its data stays in the context.

| Field | Holds |
|---|---|
| `kind` | The component that draws it. Left out: what is bound says it |
| `title` | Words, or `{"bind": path}`. Nothing at that path: no title |
| `bind` | One path: the object there is the `data`. Or an object: key of `data` → path, or → `{"each": path of a list, "bind": {key → path in the entry}}` for a list with only some keys of each entry |
| `settings` | Fixed keys of `data`, such as column headings |
| `parts` | A list of nodes, each with `id` (one part) or `each` (path of a list: one part per entry). Becomes `data.parts` |

```json
{ "review": { "kind": "page", "bind": "review", "parts": [
    { "id": "sum", "kind": "text", "bind": "summary" },
    { "each": "findings", "kind": "finding", "title": { "bind": "name" } },
    { "id": "who", "kind": "table", "bind": { "rows": "/people" }, "settings": { "columns": [ { "id": "name", "label": "Who" } ] } } ] } }
```

- **Scope**, what a path starts from:

  | Paths of | Start from |
  |---|---|
  | An item | The root of the context |
  | The bound title and the parts of a node with a one-path `bind` | The piece at that path |
  | Those of a node with an object `bind`, or none | The scope around the node |
  | A node with `each`, its title and its parts | The entry |

  `/` in front starts at the root anywhere. `.` is the scope itself.
- **`each`**: a part has the address `<parent>/<entry id>`. `bind` is `.`, the entry, when left out.
- **Without `kind`**, a node needs a one-path `bind` or `each`, and has no `title`, `settings` or `parts`: the piece is `{kind, title?, data}`.
- **The `id` of an entry** that is bound as a whole is not in its `data`. `{"record": "."}` gives the entry with its id.
- **What is shown elsewhere is left out**: with a one-path `bind`, `data` is without the keys that the node's own title or its parts name in one relative step. An object `bind` gives exactly what it lists.
- **A key that is not there**: the node waits, for any path of its `bind`. In `{"each", "bind"}` the key is left out of that entry.
- **A file that is not there yet** makes the node wait when it fills a path of its `bind`, or a key directly in the object that its one path names (without `kind`, also one directly in that object's `data`). A key that the title or a part takes does not count.
- **Deeper in**, as in an entry of a list, nothing makes the node wait: it is drawn without what is not there, and `no_data` names it. If the component cannot be drawn so, the update is refused, and the refusal names the files that are not there yet.
- **A key twice**, in `settings` or `parts` and in what is bound, is refused.
- A component of an agent that exports `fields` needs `parts: 'any'` there to hold parts.
- In a list in `data`, `id` names an entry. `parts` in `data` holds items of their own, each with an `id`.

### Context

One JSON object, the data of the surface. A path is steps with `/` between them; a step is a key of an object or the `id` of a list entry: `board/cards/c12/lane`.

| Field of an update | Meaning |
|---|---|
| `set` | Path → value. Replaces what is there; `null` is a value. A list entry stays in its place, a new id is added at the end, and `id` is filled in |
| `remove` | Paths to take out. Ends every source at or in them |
| `list_order` | Path of a list → ids. Those come first, the others follow as they stood |
| `sources` | Path → [source](#source) |
| `needs_you` | Item name → `true` for the whole item, ids in it, or `false`. Replaces the earlier marks of that item, and asks again |

- They are applied in the order `remove`, `set`, `sources`, `list_order`. Two paths of `remove`, of `set` or of `sources` may not lie in one another.
- Every step but the last must exist. There are no indexes: a list whose entries have no ids is set whole.
- A name at the top has the form `ID_RE` (`shared/names.js`). An id is unique in its list.
- A key with `/` in it may stand in the data, and cannot be named: set what is around it.
- A name at the top that starts with `$` is written by Code Surface: `set`, `remove`, `list_order` and `sources` refuse it, a layout may bind to it. Inside a node whose one path is its scope, write it from the root: `/$ask`.

| Piece | Holds |
|---|---|
| `$ask` | The latest AskUserQuestion of the session: `{id, questions}`. `id` is cc's `toolUseId`, `''` before the first. Each question is `{id, header?, question, multiSelect, options}`, each option `{id, label, description?, preview?}`. A question's `id` is made of the ask's and its position, an option's is its position |
| `$answer` | `{waits, said}`: whether cc waits on it, and question id → `{picks, words}` for those that have an answer: the ids of the chosen options, and the own words or note. Of an answer sent from the surface both are what was entered; of one given in chat they are read from cc's format, where a quoted label that is exactly an option's is that option and all else is words |

Both exist on every surface, empty before the first ask. A surface does not show a question that was over when its session got it ([where this fails](architecture.md#accepted-gaps)). [When they change](architecture.md#the-question).

### Source

`{"file": {"path", "project"?, "worktree"?, "list"?}}`: the file is inside its project, or has an absolute path without one. A worktree needs its project.

- JSON becomes data, a picture its address for the `src` of an `image`, anything else a text. In the place of a list entry it must be an object.
- `list: true` makes it a [list](#list), whatever its name. Any other value is refused. With and without it the same file is two sources.
- One piece has one source. `set` at or in it is refused, and so is `set` around it, unless the same update names the source again. `remove` ends it.
- A path that gets another file is empty until that file is read. The same file named again keeps what was read.

### List

A file with one JSON object per line, such as a `.jsonl` that several agents append to (`listFrom`, `src/files.js`).

| Line | Result |
|---|---|
| A JSON object | An entry |
| Empty | Skipped |
| The last one, without a newline, that is no JSON object | Skipped without a word: it is still being written |
| Any other that is not valid JSON or no object, or an object with an id twice in one list inside it | Left out and told |

- **Ids**: an entry is `line-<n>`, with `n` its line in the file from 1, empty and broken lines included. One with a usable `id` of its own (`ID_RE`, `shared/names.js`) keeps that, unless an earlier entry has it or it has the form `line-<number>`. So no entry replaces another, and ids stay as the file grows.
- **Told**: `<path>: Left out of <file>: line 17 is not valid JSON; line 20 is no object.` in `problems`, in the answer that names the source, and for lines that come later in the next tool answer, each line once.

### Template

A library entry that `update_surface` starts a surface from and `propose_save` makes of one. Built in: `library/templates/<name>/` with `template.json` and `guide.md`; saved: `entry.json`, with the source of each of its components beside it.

| Field | Holds |
|---|---|
| `description` | What it is for. `{dir}` in it stands for the entry's directory when it is read, as in that of a component |
| `layout` | A [layout](#layout). Its order is the order of the items |
| `context` | Made-up example data, by name in the [context](#context). It never enters a surface |
| `components` | Saved ones only: the names of the components of the surface that it needs |
| `guide` | What to ask first, what the names do not say about what goes there, how to update, when it is finished |

**Naming one** (`template` of `update_surface`): an ordinary update with the template underneath, so every other field may go with it.

| What | Result |
|---|---|
| An item of the template that the call's `layout` names | The call's node; `null` leaves the item out |
| An item of that name on the surface with the same node | Left as it is, and not counted as sent |
| A `top-strip`, `message-bar` or `ask` of the template where an item of the same kind, for `ask` with the same `bind`, is on the surface or in the call, and the call's `layout` does not name the template's | Left out: that item stands for it, also under the template's name, whatever else the two nodes say. One that the call adds goes up in its place in the order |
| An item of that name on the surface with another node, and neither of the above | A refusal |
| An item of the surface that the template does not name | Left as it is, before those the template adds |
| A component of the template | Comes along; one of that name that the call sends, or the surface has, wins |

The answer of a call that names one has `template_items`, the names its items went up under and which item stands for one of them, and `guide`. An item with a built-in kind that the same call adds is told in `no_data` with the form from its kind's example.

The surface keeps the name in `template`, which `read_surface` shows, and copies of the rest.

**Forms** in `no_data`, from the example (`formOf`, `src/template.js`):

| Form | Value |
|---|---|
| `text` (left out after a key), `number`, `true\|false`, `null` | A value of that type |
| `[<form>]` | A list, with the form of all its entries together; `[]` if the example's is empty |
| `{key, key?: <form>}` | An object; `?` is not in every entry |
| `{<id in list>: <form>}` | An object under a key, whose keys are all ids of the entries of that list of the example |
| `{key, <id in list>: <form>}` | An entry whose kind says which list's ids are its keys (`about.keyed`: `rows` of a `table` by its `columns`), where the example has that list; the other keys are written as they are. A list in `settings` is fixed, and its ids stay keys |
| `kind: "<word>"\|"<word>"` | Under a key `kind`, the words that the example has there |
| `<form>\|<form>` | Either |

**Saving one** (`propose_save` with `type: "template"`):

- The layout is the surface's, in its order, without items of kind `save-offer`; `layout` in the call lies on top, with `null` leaving an item out. Sources are not part of a layout.
- `context` in the call is the example. `$ask` and `$answer` need none and take none: they are drawn as on a new surface, and nothing of them is saved. Refused: a `$` name, a path that the layout waits for and the example does not have, a name that no item shows, and an item that does not draw.

### Message to the conductor

One text, made in `src/message.js`. Its parts, separated by an empty line, in this order; those without content are left out:

1. The decision on a plan, or the answers to the AskUserQuestion, in cc's own wording, so that cc pairs them. A plan takes the rest as its notes.
2. What was written in the message box.
3. The picks on a `choice`, in plain words naming the question, the comments, the ticks and the fields: one line each, for ticks one per table, with the address in brackets.
4. When the message ends an AskUserQuestion that cc waits on and holds no answer to any of its questions: `Your question "…" was not answered and no longer waits: ask again if you still need it.`, or for several one line, `Your questions "…" and "…" were not answered and no longer wait: ask again if you still need them.`

A comment on a question of the AskUserQuestion, or on one of its options, names them in words and has no address:

```
On your question "What about bad rows?": why now?
On the option "Skip" of your question "What about bad rows?": not that
```

A comment on something inside an element names that first, then in square brackets its `spot`, if it has one:

```
On "some words here" in Notes (x): why?
On "Edit" [<button> in <li> "Play Take one card. Edit"] in Rules (guide): too small
On "Yes" [<li>, number 2 of 2 with these words] in Rules (guide): no
On an element without text [<canvas>, number 1 of 2 like it] in Load (load): too low
```

`[written about an earlier version of it]` marks words whose subject has changed since.

A reminder starts with `MARKER` (`src/reminders.js`), which tells the conductor that it is not from the user.
