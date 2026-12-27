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
| `GET /file/<surface>/<id>` | A picture that an item of the surface names. Any other id is a 404 |
| `GET /api/surfaces` | `{surfaces: [{name, title, finished, waits, running, at}], unreadable: [<name>]}` |
| `GET /api/events?s=<surface>&page=<page id>` | The state of the surface, as server-sent events. 404 `NO_SURFACE` |

- **The stream** sends `event: state` with the whole state, at once and whenever it changes. Its type is `ServerState` in `frontend/src/state/page.ts`. Comment lines (`: ping`) keep it open.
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
| `answers` | Drafts with `picks`: the ids of the chosen options |
| `comments` | Drafts with `text`. For something inside the element at `ref`, picked with **Point**: `quote`, its words, if it has any; and `spot`, where these are not enough, which one it is: its tag, what is around it, and its number among those with the same words, or without words among those like it (`spotOf`, `frontend/src/state/spot.ts`). Both stay as they were at the tap |
| `ticks` | Drafts of ticked rows |
| `fields` | Drafts with `value` |
| `plan` | `{action: "approve" \| "reject", toolUseId, item, key}`: the plan, the item that shows it, and the content key it was read in |

Every draft has:

| Field | Holds |
|---|---|
| `ref` | The address of its element: `<item>/<id>/…` |
| `label` | What the page calls it |
| `rev` | The id of its last edit. One that has gone out is left out |
| `seen` | The content key of the element when it was entered |
| `about` | For `comments` and `fields`: address → content key, of the entries that `ref` names. When one has changed or gone, the words go out marked. Without it, `seen` decides that |
| `itemAt` | When the conductor had sent the item it was entered on |
| `place` | Only for `comments` at a position, such as a line of code: `{ref, label, key}`, where that thing stands now and the content key of the version that this holds for; null when it is not there for certain. The message names that address. With null, or a `key` that is not the present one, it names the element around it. `ref` stays the address it was written at: marks and what it settles go by that |
| `given` | Only for `fields` that were picked from a list: address → content key, of the entries that the pick is about, as `about` has them: the field, and what was picked if that is an entry of its own, such as a lane. They are of the version shown when the page knows the option to be there, else of the one it was picked in. When one has changed the field is refused, and when one has gone it is left out (`pickIs`, `shared/names.js`). A pick whose option is gone is not sent at all |
| `key` | Its key in the queue of the page |

- **Answer**: `{ok: true, text, left?}` with the message as sent, and in `left` as `[{section, key}]` the picks that were left out because their field is gone, or `{ok: true, repeated: true}` when all of it had gone out before.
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

A file that cannot be read, such as one on a System that is not reachable, is no refusal: the update holds, and the answer names it in `problems`.

A link to a surface in an answer has the form `http://cc.internal/#plugin/code-surface/?s=<name>`; cc turns it into its own address.

## Backend and cc

### HTTP

| Request | For |
|---|---|
| `GET /api/instances` | The sessions |
| `GET /api/instances/<id>/events[?limit=<n>]` | The latest events of a session |
| `GET /api/projects/<project>/location`, `…/worktrees` | Where a project or worktree is |
| `POST /api/exec` | Reading a file on another System: `{system, remoteId?, cwd, argv, encoding: "base64", timeoutMs, maxOutputBytes}` → `{exitCode, stdout}` |
| `POST <CONDUCTOR_MCP_URL>/tools/send_prompt` | A reminder, as the plugin's own message: `{sessionId, text, plugin: "code-surface"}`. A refusal is an HTTP error, or 200 with `ok: false` |

### WebSocket `/ws`

| Frame out | For |
|---|---|
| `{t: "subscribe", id}`, `{t: "unsubscribe", id}` | The events of a session |
| `{t: "prompt", id, text, reqId}` | A message as the user |
| `{t: "mode", id, mode, reqId}` | Leaving plan mode right before an approval, and going back if that fails |

| Frame in | Used for |
|---|---|
| `ack` | `{reqId, ok, error?}`: the answer to a frame with a `reqId` |
| `instances`, `status` | Which sessions run, and whether one is in a turn or waits on the user |
| `snapshot`, `reset_snapshot`, `event` | The events of a session, ordered by `_seq` |

Events that count: `plan_request`, `user_question`, `turn_end`, and `system` with the subtype `soft_interrupted` or `history_replayed`. One with a `parentToolUseId` comes from a subagent and is left out.

## Formats

### Plan block

A fenced block with the info string `surface` in the text of a plan, holding a JSON object. Inside another fence it is an example and is ignored. Its fields are `FIELDS` in `src/blocks.js`, with the meaning they have in `update_surface`; any other field is refused. The conductor hears of a refusal as a [reminder](architecture.md#reminders).

### Item

| Field | Holds |
|---|---|
| `kind` | The component that draws it |
| `title` | |
| `data` | What the component gets. In a list, `id` names an entry; `parts` holds items of their own, each with an `id` |
| `files` | Key of `data` → file that gives its value |
| `file` | The file that holds the whole item, in place of the other fields |
| `needs_you` | `true` for the whole item, or a list of ids in it |

A file is `{path, project?, worktree?}`: inside its project, or an absolute path without one. A worktree needs its project.

### Message to the conductor

One text, made in `src/message.js`. Its parts, separated by an empty line, in this order; those without content are left out:

1. The decision on a plan, or the answer to a question that cc waits on, in cc's own wording, so that cc pairs them. A plan takes the rest as its notes.
2. What was written in the message box.
3. The other answers, the comments, the ticks and the fields: one line each, for ticks one per table, with the address in brackets.

A comment on something inside an element names that first, then in square brackets its `spot`, if it has one:

```
On "some words here" in Notes (x): why?
On "Edit" [<button> in <li> "Play Take one card. Edit"] in Rules (guide): too small
On "Yes" [<li>, number 2 of 2 with these words] in Rules (guide): no
On an element without text [<canvas>, number 1 of 2 like it] in Load (load): too low
```

`[written about an earlier version of it]` marks words whose subject has changed since.

A reminder starts with `MARKER` (`src/reminders.js`), which tells the conductor that it is not from the user.
