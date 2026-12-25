# code-surface (prototype)

A **surface** is one full-screen page shaped to a single job, through which the user works with one [code-conductor](https://github.com/UnmanagedCode/code-conductor) ("cc") conductor session, so they do not need the chat pane. The conductor chooses what to show and in what form; the user answers, comments and approves on the page.

This is a throwaway prototype. It exists to be used on a few real "decide and explore" jobs, to find out whether a plugin is worth building and which components and actions it needs.

- **Conductors read [docs/authoring.md](docs/authoring.md)**: the data format, one example per kind, the rules. Nothing else is needed to drive a surface.
- This file covers running the app, how it behaves, and how it works.

## Run it

The app is a [code-artifact](https://github.com/UnmanagedCode/code-artifact) app. One running app serves every surface.

1. `npm run stage -- <empty directory>` copies what the app needs.
2. Publish that directory with code-artifact's `publish_artifact`, titled **Surface** (the guide looks it up by that title).
3. Press **Start** on the artifact's page. The first start runs `npm ci`, which needs network access.
4. Open `#plugin/code-artifact/app/<app id>/?s=<surface>`. Without `s`, the page lists the surfaces.

- An app stops when code-artifact's backend restarts; start it again from its page. An open surface reconnects by itself.
- Run one copy only: two would each send reminders.
- In cc on a desktop, cc's sidebar stays beside the surface until it is collapsed. `<cc origin>/plugins/code-artifact/app/<app id>/?s=<surface>` opens the page with nothing around it.

It reads `PORT`, `CONDUCTOR_URL`, `PROJECTS_ROOT` and `DATA_DIR`, all supplied by code-artifact, and refuses to start without them.

## What the user can do

| Action | Effect |
|---|---|
| Type in the message box, then **Send** (Ctrl/⌘+Enter) | Goes to the conductor as the user's own message, together with everything below, as one message |
| Pick an option, tick a row, fill a field, 💬 on a part | A draft in this browser (`localStorage`), shared by its tabs. Survives updates, reloads and refused sends. Sends nothing |
| **💬 Point**, then tap anything | A comment on that element, free HTML included |
| **N to send** | Lists the drafts, to edit or remove |
| **Approve** / **Send back** | Decides the pending plan. Unsent drafts go along as notes, and the button counts them |
| **Session** | Opens cc's own page for the session beside the surface (over it on a phone) |
| **Close surface** / **Reopen** | Closing stops the reminders and disables Send for that session. Closing the tab does not |

After a send, "Waiting for the next update" shows until the conductor updates the surface or says there is no change.

### When a send is refused

Nothing is sent, the reason is shown and the drafts stay, if any answer or the plan in it is out of date: replaced by a newer one, already answered or approved, changed since it was answered, overtaken by a message in chat, or its session has ended. If cc does not confirm a send, the app looks for the message in the session's record; if it cannot tell, it says so and does not retry.

### Answers

An answer to a pending AskUserQuestion goes out in cc's own answer format, so cc pairs them. A choice belongs to it only if its `prompt` has the question's words; letter case, spacing and sentence punctuation do not count (`questionIndex`, `src/message.js`). Any other answer is plain text that names its own question.

To cc any message settles the pending AskUserQuestion. A choice the message did not answer, or that cc's format marks "(no answer)", stays open on the surface, and its answer then goes as plain text.

## Reminders

When a turn ends, the app checks it. It sends **one** reminder if the turn neither updated the surface nor said "no change", or if it ended on a plan or question that the surface does not show. If the turn that follows is no better, a notice with a link to the session appears instead.

- **None is sent** when a new turn has started, after Close, before the surface was first opened, or for a turn that ended while the app was not running. A failed or interrupted turn gets the notice.
- **What counts as shown**, with or without the "no change" line:

  | The turn ended on | Shown by |
  |---|---|
  | ExitPlanMode | the `plan` item in that plan's own block |
  | AskUserQuestion | an open choice with the question's words, from any turn |
  | a question in plain text | an open choice in an item that the same turn wrote or rewrote |

- **None is sent while a plan or question that the surface shows is not settled**, whatever started the turn, such as a worker's wake-up. It can still be decided on the surface. A message from the user settles it, and so does the user's answer. If such a later turn asks something else in plain text, the page shows the notice with the link to the session, and nothing is sent. That notice goes when the user sends something, on the surface or in chat, or when a later turn updates the surface; "no change" leaves it.
- cc says whether a plan or an AskUserQuestion still waits. For plain text the app keeps its own record (`noteTextAsk`, `src/surfaces.js`): cc does not say which text it means, and does not see a question followed by the "no change" line.
- To cc a reminder is a user message, so it cancels a pending plan or question. That is why it asks for it to be presented again.
- A turn starts after the previous turn's end and after any history cc replayed, which holds no turn ends (`turnEvents`, `src/turns.js`). A plan or question from before a cc restart is never the next turn's.
- A change to a file elsewhere that the surface names is not the conductor's update.
- A turn "asks" when it calls ExitPlanMode or AskUserQuestion, or when its last text ends in a question (`isTextAsk`, `src/turns.js`). "Let me know" is no question, but with a choice of the same turn it waits like one.

## How it works

```
conductor ── files ─────────────► <projects root>/.conduct/surfaces/<surface>/*.json ◄─ blocks written as files
          ── reply / plan block ─► cc /ws events ─► app server ─ SSE ─► page
user ── page ── POST api/submit ─► app server ─ checks against cc ─► /ws `mode` + `prompt` frames
```

| File | Holds |
|---|---|
| `server.js` | Routes, the event stream, static files, local images |
| `src/surfaces.js` | Following sessions, applying blocks, the end-of-turn check, reminders, submits, the state sent to the page |
| `src/store.js` | Reading and writing surfaces; the app's own state per surface, in `DATA_DIR/state/` |
| `src/asks.js` | Where a choice stands with its AskUserQuestion |
| `src/blocks.js` | Finding `surface` blocks and the no-change line in markdown |
| `src/turns.js` | What a turn contained; why an ask is no longer pending |
| `src/message.js` | The text of a submit, including the plan and answer wordings copied from cc's `shared/planApproval.ts` and `shared/userQuestionAnswers.ts` |
| `src/ccLink.js` | The WebSocket to cc |
| `public/surface.js` | What components import: `html`, `Part`, `Md`, `Parts`, `useDraft`, … |
| `public/components/` | One file per built-in kind, layouts included |
| `public/app.js`, `drafts.js`, `stream.js` | The page, the drafts, the reconnecting stream |

- **Every route ends in the same files.** A block is written into the surface's directory, so a reload shows the same thing. A block the app sees late never replaces a file written after its turn; one from replayed history replaces no file, unless it is the plan cc still waits on.
- **A plan can be approved** only while the item shown is the one that came in that plan's own block and cc still reports it as pending. cc checks neither, so the server reads cc afresh right before sending, and again between leaving plan mode and sending the approval. If the second look or the send fails, it restores plan mode.
- **Whether a choice was answered in chat is worked out, never recorded**: `askState` (`src/asks.js`) derives it from cc's events and the item as it is now, so it does not depend on what reached the app first or whether it was running. For a choice whose question is not in cc's snapshot, `lookBack` (`src/surfaces.js`) reads older history.
- **A choice put up again** in a later turn than the answer is a new question. The conductor's block or Write/Edit call shows that; for any other write, the file's time against the turn ends.
- **No draft goes out twice.** Each draft has its own `localStorage` entry with the id of its last edit; the server records the ids it sent and leaves them out of any later message.
- **The history is read again from its start** (`startOver`, `src/surfaces.js`) when cc resets it (`reset_snapshot`, a rewind), and when cc marks a replay as done (`history_replayed`, after a resume or a restart): cc streams no replayed events, so the app subscribes again. A replayed turn is never checked.
- **Updates are found by polling** the files, and each one streams the surface's whole state. The page redraws only the items that changed.
- **The comment button floats** as the first child of its part, and the part's content flows around it. It lies above positioned content and below the page's own layers. Free HTML that positions itself absolutely can still slide under it, and so can a positioned custom component with a `z-index` of its own.
- **Nothing is sandboxed.** Free HTML and agent-made components run in the page with cc's origin. Agents here already have full access.

## Test

- `npm test`: the server against a stub cc, the page in Chromium, and every example in the guide. Needs `npm ci` and Playwright's Chromium.
- `npm run e2e -- <code-conductor checkout> <code-artifact checkout> [screenshot directory]`: the acting paths on a real cc with its fake CLI. `E2E_PART=1/2` and `E2E_PART=2/2` run its halves, which can go side by side. It clones both into a temp directory, runs them there with their own HOME, port and projects root, and removes it all afterwards.

## Known limits

- cc has no "send only if idle" or "approve only if pending". A turn that starts in the moment between the last check and the send can still receive a reminder or an approval, and a plan that goes stale in the middle of an approval leaves plan mode off for an instant.
- cc keeps no turn times on disk. After a cc restart, an identical choice put up again by a shell command, in a turn from before that restart, still reads as answered; a block, or the Write or Edit tool, avoids it.
- Whether a message is the user's or cc's own is told by how it starts (`INJECTED`, `src/turns.js`, copied from cc's `shared/promptOrigin.ts`).
- A plain-text question whose turn ended while the app was stopped, before a cc restart, is not recognised as shown: cc's replay does not mark where turns end.
- History is read back a bounded number of pages (`LOOK_BACK_PAGES`, `src/surfaces.js`). A question older than that counts as never asked.
- Only a top-level conductor, one surface per session (the most recently opened one is followed), and only on cc's own machine.
- Drafts live in one browser. A second device does not see them.
- Each open surface tab holds a connection, and a browser allows about six to cc.
- The fake CLI cannot show whether a real model keeps to "end every turn with an update".
