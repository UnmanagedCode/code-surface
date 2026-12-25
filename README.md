# Code Surface

A **surface** is one full-screen page shaped to a single job, on which the user works with one [code-conductor](https://github.com/UnmanagedCode/code-conductor) ("cc") conductor session instead of in its chat. The conductor chooses what to show and in what form; the user answers, comments and approves on the page. What proves useful is saved, with the user's consent, to a library for the next job.

It is a cc plugin: a page (React), a backend (Node), four tools for conductor sessions, and a convention with a skill that tells a conductor how to use them.

- This file: using it, installing it, keeping it in step with cc, testing it.
- [docs/architecture.md](docs/architecture.md): how it works, the rules it keeps, storage, limits.
- [conventions/use-a-surface.md](conventions/use-a-surface.md): what a conductor reads, with examples of a plan block, a component and a library from the web.

## Use it

Say "use a surface for this" in any conductor session. The conductor picks a template that fits, puts the first items up and gives you a link. **Surface** in cc's Apps menu lists all surfaces.

A surface is empty until the conductor puts something on it, and shows only that: also the bar to write in and the strip at the top are there only if it sent them. The last column names the item a row needs; an agent's own component can do the same ([Components from an agent](#components-from-an-agent)).

| You do | Effect | Needs an item of kind |
|---|---|---|
| Type in the message box, then **Send** (Ctrl/⌘+Enter) | Goes to the conductor as your own message, together with everything below, as one message | `message-bar` |
| Pick an option, tick a row, fill a field, comment on a part | A draft in this browser, shared by its tabs. It survives updates, reloads and refused sends. Nothing is sent yet | the question, table or field; a comment button is on every card |
| Change a value that is shown, such as a slider | A draft too; put back before the send, it is none. Once sent, the new value stays on the page until the conductor sends the item again or its file changes | one that takes values, such as `form` |
| **Point**, then tap anything | A comment on that element | `message-bar` |
| **Enlarge** under a diagram | Shows it over the whole page: all of it where that can be read, else larger, with zoom and **Fit**. In its card a wide diagram or table scrolls sideways | `diagram` |
| **N to send** | Lists the drafts, to edit or remove | `message-bar` |
| **Approve** / **Send back** | Decides the pending plan. Unsent drafts go along as notes, and the button counts them | `plan` |
| **Save** / **Not now** on a proposal, which shows an example, or the names of the parts it holds, and a template's guide | Saves the component or template for the project or for all projects, or not. Nothing else writes to the library | `save-offer` |
| **Session** | Opens the session's own cc page beside the surface (over it on a phone) | `top-strip` |
| Tap **N waiting on you** or **N changed** | Shows the next one, and after the last the first ([marks](#what-waits-and-what-changed)) | `top-strip` |
| **Refresh** under an item from another System | Reads its files now | any with a card |
| **Finish** / **Reopen** | Finishing stops the reminders and leaves the page to read, with nothing to enter or send. Closing the tab does not. What you had not sent can be edited again after **Reopen** | `top-strip`; the list of surfaces has **Reopen** too |

### What waits and what changed

| Mark | Means | Ends |
|---|---|---|
| **Waiting on you**: filled, with a frame. A part too low for the words has the frame only | A question to answer, a plan to decide, or something the conductor marked | When you have sent an answer, a decision, or for what the conductor marked anything about it. A comment on a question does not answer it |
| **Not sent yet**: dashed | You entered something here that has not gone out. It is no longer counted as waiting | With the send |
| **New**, **Changed**: outlined, and a bar beside the paragraph, step, option, section or row | It is not as you last saw it in this browser. Several updates while you were away add up | The count goes down once you have had it on screen for a moment. The mark stays while you read, until that item is updated, you send something, or you leave the page |

- On a table row, what waits has the frame alone.
- An item that waits is not counted as changed as well.
- What changed only through a file or a new version of a component is marked, but not counted.
- "Changed" is per browser: a phone and a desktop each keep their own. "Waiting on you" is the same everywhere, and the list of surfaces shows it too.
- An agent's own component has these marks only where it uses `Card`, `Part` or the marks of `@surface/kit`.

### Sending and changes

- After a send, "Waiting for the next update" shows until the conductor updates the surface or says that nothing changes.
- Every pick, tick, decision and save counts only for what was on your screen. If that has changed, nothing is sent, the page says why, and **Send without this** sends the rest. On a plan the button is **Approve without this**, and takes along what you entered since.
- A send that is refused is said where you pressed, or in the message bar. If the surface has no place for it, a message appears at the bottom of the screen. The message names each thing that did not arrive until it is sent or you remove it, also when something else went through. A decision on a plan is named too, until you decide again or dismiss it. **Send again** sends exactly what was refused; what you changed since is an ordinary draft.
- If it is unknown whether a send arrived, there is no **Send again**: the page says to check the session, and keeps what you entered.
- cc's own bar above the page is always there: **Close plugin** or **Dock to side** leads to the chat, also when a surface has no way to write.
- A pick or tick on something that changed since is no longer shown as made; a notice names it. Make it again if it still holds, or **Discard** it.
- What you typed always goes out. If its subject changed or was removed since, the page tells you, and the message tells the conductor.
- A question stays open until you answer it on the surface, or the conductor changes it. An answer in chat does not close it.
- A finished surface shows files as long as they exist: once one is gone, a restart of the plugin leaves a note in its place.
- A part that fails in your browser is replaced by a short notice; the conductor hears of it at once.
- A conductor that ends a turn without updating the surface gets one automatic reminder. If the next turn is no better, a notice with a link to the session appears.
- To go on with a surface whose session is gone, ask a new conductor to continue it by name.

### Library

- **Templates** that come with it: the directories in [library/templates](library/templates).
- **Kinds** that come with it: the components in [frontend/src/components](frontend/src/components); `search_library` shows each with an example.
- **Ready-made components**: the directories in [library/components](library/components). Each is a kind, or parts to import, written as an agent writes one; `search_library` shows its source too, and an agent's own version under the same name takes its place. How to add one: [docs/architecture.md](docs/architecture.md#ready-made-components).
- **Parts for an agent's own components**, `@surface/ui`: copies of cc's own components in [frontend/src/components/ui](frontend/src/components/ui); `search_library` lists them and shows the source of each, and that of `@surface/kit`, `message-bar` and `top-strip`.
- A name is looked up in the surface's project, then in what was saved for all projects, then among the ready-made components and templates, then among the built-in kinds.
- A surface keeps its own copy of the components it uses, so changing or deleting a library entry never changes a surface.

### Components from an agent

A conductor can send a component as TSX source. It gets no frame, can fill the screen or dock a bar at an edge of it, and it can send, point, open the session and finish as the built-in bar and strip do. It runs in the page with cc's origin and is **not sandboxed**: agents in cc already have full access. It may load any library and data from the web; `useLibrary` is the supported way ([convention](conventions/use-a-surface.md)). A download that fails is said in that component only, with a **Try again** button.

## Install

Needs Node as in `engines` of [package.json](package.json), and network access for the packages.

1. Add this directory to cc as a project and run `npm install` in it. That also builds the page.
2. In cc, **Settings → Plugins**: enable **Code Surface**. This also switches on the convention "Use a surface" for conductors.
3. Switch on **Auto-start** there if reminders should work without opening a surface first after cc restarts.

- A conductor session reads its tools, convention and skill when it is launched or resumed. One that is already running can call the tools from `run_code` meanwhile.
- After updating: `npm install`, then restart the plugin in Settings → Plugins. Open pages reload themselves once no text field has the focus.

## Keep the components in step with cc

Colours and fonts come live from cc. The files in `frontend/src/components/ui` are copies, unedited except `button.tsx`, whose long labels wrap. To refresh them:

```sh
for f in frontend/src/components/ui/*.tsx; do cp <cc checkout>/web/src/components/ui/$(basename $f) $f; done
```

- `git diff` then shows what cc changed. Put the wrapping back into `button.tsx`: `tests/page/layout.test.mjs` fails without it.
- To add a component, copy its file from cc and add its line to `frontend/src/runtime/ui.ts`.
- `npm run e2e` fails when a copy differs from the cc checkout it is given. It does not compare `button.tsx`.

## Test

| Command | Covers |
|---|---|
| `npm test` | Types, the workshop, the server against a stub cc, and the page in Chromium. Needs `npx playwright install chromium` once |
| `npm run test:server`, `test:workshop`, `test:page`, `typecheck` | One of these; they can run side by side |
| `npm run e2e -- <cc checkout> [screenshot directory]` | The plugin inside a real cc with its fake CLI. `CC_BASE_PATH=/x` serves cc under a path; `E2E_PART=2` runs one of its parts, which can go side by side; `E2E_ONLY=words` the steps with those words in their name |
| `npm run try -- <cc checkout> [screenshot directory]` | Boots such a cc with a filled surface to look at, until Ctrl+C; with a directory it takes pictures and ends |

- The last two clone cc into a temp directory, run it there with its own HOME, port and projects root, and remove it all afterwards.
- Tests use the built page and components: run `npm run build` after changing `frontend/`.
- `tests/fixtures/format-1` is a store as this version writes it. Never edit it: it shows that later versions still read it.
