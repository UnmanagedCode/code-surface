# How Code Surface works

```
conductor ── update_surface ─► POST /api/mcp ─► workshop draws it ─► store ─ SSE ─► page
          ── plan with a ```surface block ─► cc /ws events ─┘                        │
user ◄─────────────────────────────────────────────────────────────────────────────┤
     ── POST api/submit ─► checks against cc ─► /ws `mode` + `prompt` frames ─► conductor
```

| Path | Holds |
|---|---|
| `server.js` | Routes, the event stream, the content policy, starting it all |
| `src/mcpTools.js` | The four tools and who may call them |
| `src/updates.js` | Applying a change: all of it or none, after the workshop has drawn what it touches |
| `src/workshop/` | A child process that compiles, styles and draws components once |
| `src/confirm.js` | What only a browser can show: effects and diagrams |
| `src/surfaces.js` | Following sessions, plan blocks, the end-of-turn check, reminders, submits, the state sent to the page |
| `src/asks.js`, `src/turns.js`, `src/message.js`, `src/blocks.js` | Where a choice stands with its AskUserQuestion; what a turn contained; the text of a submit; reading `surface` blocks |
| `src/files.js` | Files that items name, local and on other Systems |
| `src/library.js` | Lookup, proposals, saving |
| `src/store.js`, `src/items.js` | Storage; what an item is and what can be read from one |
| `src/ccLink.js`, `src/cc.js` | cc's WebSocket and HTTP API |
| `shared/names.js` | Kind and component names, for server, page and workshop |
| `shared/seen.js` | What became of the element an input was made on: the one check, for server and page |
| `frontend/src/runtime/` | What components import (`@surface/kit`, `@surface/ui`) and how a kind is drawn, the same in page and workshop; `fields.ts` finds what a kind does not know |
| `frontend/src/state/` | Page state, drafts, the reconnecting stream, requests; `press.ts` holds changes back while the user presses; `inputs.ts` stamps what is entered; `gate.ts` watches a first try |
| `frontend/src/components/`, `pages/` | The built-in kinds; the list and the surface |
| `library/templates/<name>/` | Built-in templates: `template.json` (description, order, example items) and `guide.md` |

`npm run build` makes two builds: `frontend/dist` for the browser and `frontend/dist-node` for the workshop. `scripts/after-build.mjs` adds the shipped stylesheet, the list of its classes, and `about.json` with a build id and each kind's description and example. The id names the cache directory and makes open pages reload after an update.

## Rules it keeps

### Updates
- An update applies whole or not at all, and a refusal names every problem with its place in the TSX or the item.
- Items are keyed by name and drawn again only when they change, so scroll, focus and typed text stay. A new version of a component waits while a text field in that item has the focus; `useDraft` and `useKept` values survive it.
- One active surface per session. Another session can take a surface over only when its own has ended or the surface is finished. Workers are refused.

- **Nothing sent is dropped silently.** Each built-in kind exports the `fields` it draws. An item with any other field is refused with the names it could have had; an extra key in a table row is told to the conductor, and the row is shown. So is an unknown field in an item that a file holds as a whole, since its writer sees no refusal. A list or object where a kind takes any value is drawn in words (`words`, `runtime/data.ts`).
- Items stand in the order they were sent, after those already there; with a template, after the template's. `order` overrides it.

### Input counts for what was on screen
`shared/seen.js` decides this for server and page alike; nothing else compares versions of an element.

1. **What is drawn.** The page notes which version of each item it has drawn (`onScreen`, `state/page.ts`), as it was sent. Components get a copy of the data (`own`, `runtime/data.ts`), so one that sorts it in place changes neither the note nor another part. While a pointer or key is down nothing on the page changes (`released`, `state/press.ts`).
2. **What an input belongs to.** Each draft carries a stamp (`seenAt`) of its element in the version drawn when it was made: for words the element they stand at; for a tick in the built-in table its row, with title and columns; for anything else the whole part. An agent-made component counts with its source.
3. **What is stale.** `judge` compares the stamp with a version: `same`, `changed` or `gone`. The same content sent again, or put back, is `same`, and a change elsewhere does not matter.
4. **What is refused.** A pick, tick or value is tied: unless it is `same` it is not shown as made, a notice names it, and the server refuses it. So it does when the screen it was sent from showed another version of the element. A plan is decided only from a screen with the open version of its item, and an offer is saved only in the version shown.
5. **What is marked.** Words the user typed (comments, text fields, an own answer without a pick) always go out, under the name they were written for. When their element is `changed` or `gone`, the line says so to the conductor (`MARK`, `src/message.js`), and the page says so to the user. Later typing does not renew the stamp.
6. **What the user can do.** *Still right* stamps an input anew and takes its name from the screen; it is offered only where the page can tell what would go out. What is gone can only be discarded or, if typed, sent marked.
7. **Nothing blocks the rest.** A refusal lists the drafts that caused it (`details.held`), and the page offers to send without them. A draft of the wrong form is put right or held by itself (`tidy`).

Whether a text field counts as typed is seen from the page (`isTyped`, `state/inputs.ts`): a text field sets the value, or holds it. No component has to say so. `tests/page/inputs.test.mjs` tries each kind of input against each kind of change.

### Plans and answers
- **A plan can be approved** only while the item shown has the content that came in that plan's own block and cc reports the plan as pending. cc checks neither, so the server reads cc afresh right before sending, and again between leaving plan mode and sending the approval. If that look or the send fails, it restores plan mode.
- **Whether a choice was answered in chat is worked out, never recorded**: `askState` (`src/asks.js`) derives it from cc's events and the item as it is now, so it does not depend on what arrived first or whether the backend ran. `lookBack` (`src/surfaces.js`) reads older history for a question that is not in cc's snapshot.
- An answer to a pending AskUserQuestion goes out in cc's own format, so cc pairs them. A choice belongs to it only if its `prompt` has the question's words (`questionIndex`, `src/message.js`). Any other answer names its own question.
- **No draft goes out twice**: each has the id of its last edit, and the server leaves out the ids it has sent. If cc does not confirm a send, the server looks for the message in the session's record; if it cannot tell, it says so and does not retry.
- A block seen late never replaces an item updated after its turn; one from replayed history replaces nothing, unless it is the plan cc still waits on.

### Reminders
When a turn ends, one reminder at most is sent, if the turn neither updated the surface nor said `no_change`, or if it ended on an ask that the surface does not show.

| The turn ended on | Shown by |
|---|---|
| ExitPlanMode | the `plan` item in that plan's own block |
| AskUserQuestion | an open choice with the question's words, from any turn |
| a question in plain text (`isTextAsk`, `src/turns.js`) | an open choice in an item that the same turn sent |

- An update counts for the turn in which it was made, also when following began in the middle of that turn: at the first open, at **Reopen** or at a restart of the plugin. For such a turn (`joinedIn`, `src/surfaces.js`) the time of the last update is compared with the end of the turn before it.
- None is sent when a new turn has started, after finishing, before the first open, for a turn that ended while the backend was not following, or while a shown plan or question waits. To cc a reminder is a user message and would settle it.
- If a later turn asks something else in plain text over a shown ask, the page shows a notice and nothing is sent.
- A failed or interrupted turn gets the notice.
- A part that fails only in the browser and leaves a gap uses the last turn's reminder, if that is unused.
- A change in a file that an item names is not the conductor's update.
- The history is read again from its start (`startOver`) on cc's `reset_snapshot` and `history_replayed`. A replayed turn is never checked.

## The workshop

- The child compiles TSX (Rolldown), checks imports, makes one stylesheet per page (Tailwind) with the shipped classes and the components' own, and draws each item with its data. Limits: the defaults of `createWorkshop` and the memory flag in `src/workshop/index.js`.
- A component that hangs, exits or runs out of memory costs that child only. It counts only if it happens again in a fresh child, so a busy machine is not blamed on a component.
- An item with an agent-made component or a diagram is stored as `unconfirmed`, with the version that worked in `last`. One visible page at a time gets to try it; the start is on disk before the page may freeze. No report within the lease (`leaseMs`, `src/confirm.js`): it counts as never finished. The same version sent again is refused once, with that reason, and then gets another try.
- Success drops `last`. Failure makes `last` the item again, for page and rules alike. Without one, the page shows a neutral line. The conductor gets the error and its place; the user never sees error text.
- The lease runs only while the page is being painted. A hidden tab, a folded frame and a wait for a download stop it (`state/gate.ts`), and the try starts again afterwards. A failed download is a note to the conductor, and no failure of the component.

## Content policy

`csp` in `server.js` allows scripts, styles, fonts, connections, workers and frames from any https address. The page's import map gives a library that imports `react` the page's own copy. cc frames the page; no other site can.

## Files

- An item takes a value of its `data` from a file with `files`, or is a file as a whole with `file`. Limits and intervals are constants in `src/files.js`.
- Local files are looked at on every poll while a page is open or the session is followed. Files on another System are read through cc's `POST /api/exec`, only while a page is open, and less often while they do not change. An unreachable System is said on the item, which keeps what was read.
- Changed content is drawn in the workshop first. If it fails, the page keeps the last content that worked, and the conductor hears of it once the file has stayed that way for a moment.
- A picture is served only at an address made from a file that the surface names.
- cc's proxy does not tell a plugin that a browser has gone. A page therefore says goodbye when it leaves and is heard from regularly; one that is silent for `GONE_MS` (`server.js`) no longer counts as open.

## Storage

In `CONDUCTOR_PLUGIN_DATA_DIR`. The backend is the only writer while it runs.

```
store.json                          format of the store
surfaces/<name>/surface.json        title, session, project, template, order, current component versions
                items/<item>.json   the item, when it was sent, the component versions that draw it, unconfirmed, last
                components/<Name>/<hash>.tsx
                proposals/<id>.json
                state.json          opened, finished, answers, plan, sent drafts and submits, notice, how each ask ended
library/all/{components,templates}/<name>/<n>/
library/projects/<project>/{components,templates}/<name>/<n>/
cache/<build>/                      compiled code, source maps, stylesheets; may be deleted while the plugin is stopped
```

| When this changes | Saved work is protected by |
|---|---|
| The store's layout | `format` in each file. A newer format is left untouched; the list names such surfaces |
| A built-in kind's data | `version` on the item. An incompatible change, such as another name for a field, raises it and adds `upgrade(data, from)` to the component |
| What components import | `api` on each library entry (`API`, `src/library.js`) |
| A library entry | Each save is a new `<n>`; surfaces hold copies |

Drafts are in the browser's `localStorage`, under keys that start with `code-surface:`.

## Known limits

- No reminders while the backend is stopped.
- cc has no "send only if idle" or "approve only if pending". A turn that starts between the last check and the send can still receive a reminder or an approval, and a plan that goes stale during an approval leaves plan mode off for an instant.
- cc keeps no turn times on disk. After a cc restart, an identical choice put up again from `run_code`, in a turn from before that restart, still reads as answered; a direct tool call avoids it.
- A plain-text question whose turn ended while the backend was stopped, before a cc restart, is not recognised as shown.
- Whether a message is the user's or cc's own is told by how it starts (`INJECTED`, `src/turns.js`).
- History is read back a bounded number of pages (`LOOK_BACK_PAGES`, `src/surfaces.js`). An older question counts as never asked.
- New data in a file is drawn in the workshop, but not tried in a browser first. A component that worked can still fail in an effect on such data: it then shows the neutral line and the conductor is told.
- A pick in an agent-made component is dropped at any change of its part or source, since the page cannot tell what else in it mattered.
- A field that an agent-made component does not draw is not noticed: only its own `check` can refuse it.
- A long word without a break in a flex row of an agent-made component can stick out of its card, unless the component gives that child `min-width: 0`.
- A component's plain `useState` is lost when its source changes.
- An absolutely positioned element with its own `z-index` in an agent-made component can cover the comment button.
- A page that is killed without a goodbye counts as open until `GONE_MS` has passed.
- Only top-level conductors on cc's own machine. Drafts live in one browser.
- Each open surface holds a connection, and a browser allows about six to cc over HTTP/1.1.
