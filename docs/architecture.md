# How Code Surface works

What the user sees: [features.md](features.md). Routes, messages and formats: [protocol.md](protocol.md).

```
conductor ── update_surface ─► POST /api/mcp ─► layout + context ─► items ─► workshop draws them ─► store ─ SSE ─► page
          ── plan with a ```surface block ─► cc /ws events ─┘                                                      │
files ────── follower ──────────────────────────────┘                                                              │
user ◄─────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
     ── POST api/submit ─► checks against cc ─► /ws `mode` + `prompt` frames ─► conductor
reminder ─► cc's tool `send_prompt`, with `plugin` ─► conductor
```

| Path | Holds |
|---|---|
| `server.js` | Routes, the content policy, starting it all |
| `src/mcpTools.js` | The tools and who may call them |
| `src/context.js` | The tree of data and its paths: changing one piece, who writes it, when it was written |
| `src/ask.js` | What cc says of an AskUserQuestion, as the context pieces `$ask` and `$answer` |
| `src/layout.js` | The form of a layout, and `resolve`: the item that it makes of the context |
| `src/updates.js` | Applying a change, of the conductor or of files: all of it or none, after the workshop has drawn what it touches |
| `src/workshop/` | A child process that compiles, styles and draws components once |
| `src/surfaces.js` | Following sessions, plan blocks, and what the parts below share |
| `src/sessions.js` | cc's rows of the sessions, and [what is told of each](#live-status) |
| `src/pages.js` | The open pages: streaming the state and the sessions to them, noticing that one has gone |
| `src/open.js` | What is open: questions, plans to decide, what waits on the user |
| `src/reminders.js` | The end-of-turn check, reminders, parts that failed on a page |
| `src/submit.js` | Checking and sending what the user entered |
| `src/view.js` | The state sent to the page |
| `src/message.js`, `src/blocks.js` | The text of a submit; reading `surface` blocks |
| `src/files.js` | Files that fill a piece of the context, local and on other Systems |
| `src/follower.js` | Following those files while a surface is in use: when changed content is shown, and when the conductor hears of it |
| `src/library.js` | Lookup, proposals, saving |
| `src/template.js` | What a template says under an update, the form of its example, and what saving a layout as one takes |
| `src/store.js`, `src/items.js` | Storage; what can be read from an item, its content keys and times |
| `src/background.js` | Work that nobody waits for: its errors go to the log |
| `src/ccLink.js`, `src/cc.js` | cc's WebSocket and HTTP API |
| `shared/names.js` | Names, ids and addresses, for server, page and workshop |
| `frontend/src/runtime/` | What components import (`@surface/kit`, `@surface/ui`, `radix-ui`) and how a kind is drawn, the same in page and workshop; `fields.ts` finds what a kind does not know |
| `frontend/src/state/` | Page state, drafts, the reconnecting stream, requests; `entries.ts` ties what is entered to the version it was entered on; `ask.ts` keeps the answers to the AskUserQuestion, one draft per question; `actions.ts` sends, decides plans, finishes and opens sessions; `marks.ts` decides what is marked as waiting or changed; `values.ts` keeps what was sent on the page; `sessions.ts` keeps what is told of cc's sessions, and `useSession`; `offered.ts` holds what components said of the version they drew: the options of a field, and what stands at a position; `point.ts` takes the taps of Point mode and closes the comment box; `block.ts` says what a tap names, `spot.ts` which element that is, and `words.ts` what an element reads as; `escape.ts` says what Escape closes |
| `frontend/src/components/` | The built-in kinds, among them the bar, the strip and the offers to save; `Item.tsx` and `Card.tsx`, how an item is put on the page; `Dock.tsx`, what stays at an edge of the screen; `Mark.tsx`, the label and frame of what waits or changed, and the counts; `Waiting.tsx`, what stands in place of data that is not there yet; `SendStatus.tsx`, what became of a send; `SessionState.tsx`, the label of a session's status |
| `frontend/src/pages/` | The list and the surface |
| `library/components/<Name>/` | [Ready-made components](#ready-made-components): `<Name>.tsx` and `component.json` (description, example) |
| `library/templates/<name>/` | Built-in [templates](#templates): `template.json` (description, layout, context) and `guide.md` |

`npm run build` makes two builds: `frontend/dist` for the browser and `frontend/dist-node` for the workshop. `scripts/after-build.mjs` adds the shipped stylesheet, the list of its classes, and `about.json` with a build id and each kind's description and example. The id names the cache directory and makes open pages reload after an update.

## The canvas

The page draws the items and nothing of its own (`pages/Surface.tsx`). What a surface looks like is what its items look like.

- **The canvas** is as high as the screen: a part that scrolls (`<main>`), between two rows that have no height until something is docked in them.
- **The part that scrolls** is an ordinary block without padding, and so is what is in it: what a component draws has the width and height it would have on any page. Each item's wrapper has `display: contents`, so the root element of a component stands directly in that part, and `h-full` on it fills the screen from edge to edge, or what docked bars leave of it.
- **Docking.** `Dock` (`components/Dock.tsx`, in the kit) draws its content in the upper or lower row with a React portal, wherever the item stands in the surface's `order`. The strip and the bar use it too. The rows are beside the part that scrolls, not over it, so nothing in the page is ever behind them. `edge="over"` is a layer over all three, as large as the screen and below the page's own layers. What lies on top takes input and what lies under it does not: while the layer holds something, `cover` makes the rows, the part that scrolls and all but its last content `inert`. In the workshop and in the example of an offer there are neither rows nor layer, and the content is drawn in place.
- **`Card`** is the look of the built-in kinds: border, title, comment button, where files came from. The page puts it around a built-in kind unless that kind exports `bare` (`isFramed`, `runtime/host.tsx`). Any other component gets none of it, and can import it from the kit.
- **Who frames an element does so once.** `Parts` draws the title and the comment button of each part and gives its address in `Framed` (`runtime/host.tsx`); a `Card` at exactly that address, with the part's title or none, draws only its children. One with a title of its own stays a card. So a component with a `Card` works as an item and as a part.
- **What the page adds** are layers over the canvas: the comment box of Point and the session dialog, when the user opens them, and a message when a send was refused or the conductor's turn failed and no item says so. `isolate` on the canvas keeps whatever an item draws, at any `z-index`, below them. The comment box stands above the lower row, whose height the page measures into `--docked`; a row taller than half the screen counts as half, so that the box stays on the screen and covers part of the row.
- **In place of a component** that is not drawn stands a line: its data is not there yet, it is loading, or it failed. A kind that waits keeps its card and title, an agent's own too.
- **Point mode** (`state/point.ts`) takes every tap except inside an element with `data-ui`.
  - `named` says what a tap names, `at`, and the addressed element around it, `host`. Hover and tap both use it, so what is outlined is what is named. A host where only its label stands, in an element of its own or in a heading beside a tag, is named itself (`saysLabel`): it compares the words as drawn, and `Inline` says in `data-md` which text it drew, so that a label with markdown is known. Only an address the page gave makes a host (`hostOf`): a `data-ref` in free HTML does not.
  - **What is `at`** (`blockOf`, `state/block.ts`): the smallest element that holds the whole line tapped. A line is a run of text and text-level elements side by side, in a block or in a flex row; items of a grid or a flex column are never in line, and a run without words is no line. A button, field, list to pick from, label or summary (`CONTROL`) is one thing. A bare element (`BARE`: a `div`, link, SVG or text element) that is all there is in an enclosing block gives way to that block, such as a paragraph, list item, cell, heading or code block; where only bare ones are around it, and one of them has something beside it, it is named itself. An SVG without texts, or with only a `title` of its own, is an icon, named as a whole; in any other a shape is itself, and text its `<text>`.
  - **`data-whole`**, on any element, goes before all of this: every tap inside names it, the outermost where marks are nested. On a `Part` the comment has the Part's address and no `quote`; inside a `Part` the marked element is named in that Part; around a `Part` the mark wins, the comment goes to the addressed element around the mark, and the inner Part keeps its comment button. A mark with no addressed element around it names nothing. The value `false` marks nothing, any other value does, so a component can write `data-whole={x}`.
  - **One box for one comment**: while the box of Point is open on a draft, the element's own box for it is left out (`usePointed`: `useComment`, and `code-diff` through the kit), and its comment button or line number moves the focus to the box of Point, which says itself when what was written about has changed.
  - `data-aim` carries the outline (`index.css`): `it` on `at`, `part` on `host`. It goes by the pointer while Point is on, and stays on what was tapped while the comment box is open. Once the item has other content or another version of a component, `it` is taken away, since the element can be drawn as something else by then. In free HTML it works through the page's own sheet, which is loaded there too.
  - A disabled control takes the pointer while Point is on, also one styled not to, such as the `Button` of `@surface/ui` (`index.css`; `:host-context` for free HTML). It gets no `click`, so it is named on `pointerup`; a click that a finger still causes then is dropped. An `iframe` takes no pointer events in Point mode, else it would swallow the tap.
  - `closeComment` keeps the words of the box, or with `cancel` restores `before`, the stored draft as it was when the box opened (null: it had no words, so cancel drops the draft). It restores the entry itself (`drafts.restore`), `rev` and all, so a cancel that changes nothing changes nothing: the server still knows a draft it has sent, and a refusal keeps its mark. A successful send leaves of each entry what `leftOf` (`state/drafts.ts`) says: nothing of one that is not newer than what it carried, so also of an earlier one that a cancel restored meanwhile, and of a newer one the words typed on, or all of it. `clearSent` applies that to the drafts, and `submit` to `before`, so that a cancel restores no more than a draft would keep. Once the draft is gone, sent or removed in the list, the box closes.
  - Escape (`watchEscape`, `state/escape.ts`) closes one thing for each press, in the order in [features.md](features.md#on-a-surface). It listens on `window` in the capture phase, ahead of Radix, which captures on `document`, so a `Dialog` needs no code for it. It ignores a key of an IME composition and leaves a native modal to the browser.
- **A kind whose source is shown** (`shown`, `src/library.js`) imports only `@surface/kit` and files that `@surface/ui` holds, so an agent can send its copy unchanged.

## Layout and context

A surface has a layout, which component stands where and what it is bound to, and a context, one tree of data. Their form: [protocol.md](protocol.md#layout). `resolve` (`src/layout.js`) makes of a node and the context an item, `{kind, title, data}`. Content keys, questions, plans, drafts, marks and components work on items and their addresses alone, and cannot tell who wrote the data. The store works items out once per write (`made`, `src/store.js`).

- **Two rules of the tree** (`src/context.js`): no object stands in it twice, since `put` copies whatever enters; and no change touches the tree it was given. So `pathsIn` can tell the path of an entry by its identity, also when one file fills two paths.
- **Who writes a piece**: Code Surface for a name at the top that starts with `$` ([the question](#the-question)), else the conductor, or the file of its source. `filledBy` alone says which of the last two, and gives the reason of a refusal.
- **Places** (`places`, of `resolve`): address of an item or part → the paths it shows. Refusals name path and component by it, and times go by it.
- **What the layout shows elsewhere is left out** of a node's own data (`takenBy`), since a kind refuses a field that it does not know.
- **Data with more than a kind takes** is refused with the `bind` that leaves the rest out (`wayOut`), to be sent as it stands. What is wrong with several entries, or with several parts of one `each`, is said once.
- **Waiting.** An item with nothing at a path it binds, or at a key directly in the object of its one path that a file is to fill, has `waiting` and is not drawn in the workshop; a part becomes one of the kind `waiting` (`components/Waiting.tsx`). Its components are fetched and its kinds checked all the same, so it can be drawn as soon as its data comes. Nothing in a list entry makes what shows the list wait.
- **What waits is not gone** (`waitsAt`, `shared/names.js`): it has no content keys, so nothing there can be judged. Answers, ticks and values that the user has not sent stay in the browser and out of a send (`isJudged`; `kept`, `state/entries.ts`), and what was sent stays in `answered` and `values`, until it is shown again or leaves the layout. Comments and free words go out, marked. A sent value leaves `unwritten` all the same once its entry is written or taken out (`isWritten`, `src/open.js`).
- **When it was sent**, per address (`timesOf`, `src/items.js`): the newest write at, in or around the paths that it shows, and for an item or a part of the layout also when its layout was sent.
  - `written` in `surface.json` holds the time per path. A write makes the times inside it void (`stamp`).
  - What a list lost or moved is kept at `<list>/`: that counts for what holds the list and for none of its entries.
  - Binding an item, or a part that it had, in another way counts for every address in it (`isRebound`, `boundAt`): the same address can show another piece then. A new title, setting or further part does not.
  - Naming a source is a write; new content of a file is not.
  - An entry with only some keys goes by the paths of those keys.
  - No two updates of a surface have the same time.

`tests/server/context.test.mjs`, `layout.test.mjs` and `update.test.mjs` pin these.

## Rules it keeps

### Updates
- An update applies whole or not at all, and a refusal names every problem with its place: in the TSX, or the item or part with all paths of the update that it shows, those taken out or put in order included.
- An update of the conductor (`apply`) and new content of files (`fill`) go through the same steps (`bring`, `src/updates.js`): resolve every item, fetch the components that are missing, draw what is laid out anew, holds something else or is drawn by another version, then store it all in one write.
- Items are keyed by name and drawn again only when they change, so scroll, focus and typed text stay. A new version of a component replaces the old one at once, and `useDraft` and `useKept` values survive it. The page takes a new state only once the components in it are loaded (`onState`, `pages/Surface.tsx`), so nothing on screen gives way to "Loading".
- One active surface per session. Another session can take a surface over only when its own has ended or the surface is finished. Workers are refused.
- Data with a field that the component does not list in the `fields` it exports is refused, with the names it could have had. This holds for an agent's component too; one without `fields` takes any. An export of that name in another form than `Fields` (`runtime/fields.ts`) is refused itself, on the component (`badFields`). Where a file fills the whole data of an item or part, such a field is ignored, since its writer sees no refusal.
- Items stand in the order they were sent, after those already there. `order` overrides it.

### Input counts for what was on screen
Three questions, each with a rule of its own (`state/entries.ts` on the page, `src/submit.js` on the server):

| Question | Rule |
|---|---|
| Does a **decision** still hold: a pick, a tick, an approval, own words that answer a question, a value picked from a list? | Its content key, `seen`, is the present one: `keysOf` (`src/items.js`) at its address or the nearest around it (`keyAt`, `shared/names.js`). Items, parts and table rows have such a key; for an entry of an own component that is the key of the whole item or part, so a changed title, prompt, scale or other entry refuses a tick. A value from a list is a decision on its option: it holds while the list has that option, by its exact words, or where the page does not know the list, while the field has the same key in `entryKeysOf` |
| Are **words** outdated: a comment, a field, a value? | An entry that their address names has changed or gone (`about`, `isOutdated`), by `entryKeysOf`. An entry that the address only passes through, such as a group or a part, counts with its own content, without the entries in it. What is beside those entries does not count |
| Does a draft answer what **waits**? | It was entered after the conductor last sent what is at its address, and after it asked (`itemAt`, against `sentAt` and `askedAt`), or on the same content by `seen` ([below](#what-waits-and-what-changed)) |

- **A content key** changes when what is shown there may look different: the same content sent again, or put back, has the same key. That of a table row holds the title and the columns too. A new version of a component of the item changes all of them.
- **The entries an address names** (`namedBy`, `shared/names.js`): the nearest one at or around it, as a whole; those that this one lies in, by their own content (the key at `<address>/`); and for each id beyond it the entry of that id beside it or further out. So a comment on `board/group/card` is outdated when the group is renamed, not when another card in it changes. A score at `scores/sqlite/speed` names the option `sqlite` and the criterion `speed`. Which entries there are, at any depth, is `entriesOf`, for the change marks too.
- **An address without an entry**, such as a line of code (`code/n12`), an input in `html` or the `pitch` of an `idea`, names the entry around it, else the item: any change in that makes words there outdated.
- **A draft carries the keys** of the version that was drawn (`enter`, `state/entries.ts`). Typed text keeps those it was begun with. Words without `about` go by `seen`.
- **A finished surface shows nothing that was not sent** (`draftAt`, `state/entries.ts`): every input reads its draft there. `useQueue` is empty then, and a refusal that names drafts or a decision is not shown (`standing`, `state/actions.ts`). All of it is kept, and shows again after Reopen.
- **A pick or tick with another key than the present one** is not shown as made, a notice names it, and the server refuses it. A refusal lists the drafts that caused it (`details.held`), and the page offers to send the others: for a decision or a full send, all that is queued by then. A plan is decided only with the key of its open version.
- **Whatever is typed or entered in a field always goes out**, marked for the conductor and for the user when it is outdated, except into a value or an answer whose item [waits](#layout-and-context). Only a value picked from a list needs its option.
- **A pick whose option is gone** is left out of `pending` (`state/entries.ts`), and with that out of the queue, the marks and what it would answer. The draft is kept, and counts again with its option. A component gives the list to `valueOf` (`useValues`); the kind `html` tells it of its lists and radio buttons. The rule is for drafts that were picked from a list (`option`): words typed before a field had one go out as any words do.
- **A pick is made anew each time**, on the version shown then, so it is about that version and answers what waits there. Typed words keep the version they were begun on.
- **Where the page does not know the list**, as in a closed tab, a pick goes by the entries that it is about (`pickIs`, `shared/names.js`): the field, and what was picked where that is an entry of its own, as a lane is. The same: it goes out. Changed: the server refuses it. Gone: it is not sent, `useQueue` lists it in `gone`, and it leaves with the next full send or decision. An input in `html` is no entry, so there the item counts.
- **`pending` is worked out once per change** of the drafts, the items or what components said (`offered.ts`), and what all fields say in one drawing is told once. `tests/page/recount.test.mjs` pins it.
- **A comment at a position** (`usePositions`, `state/entries.ts`), such as a line of code, keeps the address, keys and time it was written with, so marks and asks go by the rules above. Where its thing stands now is worked out from what makes that thing unique (`holds`), by equality alone, and goes along as `place`. The message has that address, or without one that of the element around it (`placed`, `shared/names.js`). A comment has a key of its own, since the address where it was written can hold another line by then.
- **Which element a comment of Point is on** (`spotOf`, `state/spot.ts`) is said for a reader who has the TSX and the data but no page. `quote` is its words as drawn; for a `<select>` its `aria-label` or `<label>` before its options, and a list to pick from inside a block is left out of the block's words. Only what a tap can name is a look-alike. `spot` is there only when these are not enough: there are none, another element at that address has the same, or the item's data holds them twice, as with a closed step. It names the tag, for an element without words its `class` (not for one with `data-slot`: the classes of `@surface/ui` are not in the agent's source), the row, step or drawing around it by its words, and a number if that is the same too. Draft and key hold both, so two icons have a comment each. They are worked out once, at the tap, since every element at the address is looked at.
- **A line of `code-diff` is the same** when it has the same text, on the same side of the same file, that text is on no other line there, before and after, and (`sameAs`): a removed line has the same number in the old file; an added line, and any line of two whole texts, has the same line directly before or directly after it; an unchanged line of a `diff` has the same number in the old file, since lines like it may not be shown.
- **A press acts on what was there when it began.** Whatever can be pressed has a React key made of its content, so another version is another element. Chromium still gives a touch tap to the replacement, so the page drops a click whose pressed element has gone (`onTap`, `state/point.ts`).
- **There is one queue, and the component decides what goes when.** `send()` sends all of it, `send(which)` a part, and the `send` of a `useDraft` that one draft. A press that sends at once is a draft that is sent alone, so all of these rules hold for it, and the server knows no other kind of send.
- **A refusal is never silent** (`refusals`, `state/page.ts`). It is a mark on drafts of the queue, each by the id of its last edit, and what is shown and sent again is worked out from the queue as it is now (`standing`, `state/actions.ts`). So the mark goes when its draft is changed, removed or sent, and stays whatever else is sent. A decision on a plan that did not arrive is named too, until the user decides again or dismisses it, or the plan is decided, replaced, changed or removed (`missing`). After a send that may have arrived (`UNSURE`) nothing is offered to send again. `SendStatus` shows it where it stands; one that is docked is always in view, so while there is one the others show nothing, and one in the layer over the surface comes before one in a bar. When none is on the page (`statuses`), the page shows it over its bottom edge, as it does a failed or silent turn of the conductor.
- **A value stays on the page once it was sent** (`useValues`, `state/values.ts`). The send clears its draft in `fields` and keeps the value as the `ui` draft `sent:<address>`, with the `sentAt` of its address and the `start` it took the place of: what the component says that the data holds. It counts while both are the same, and is ignored otherwise: writing the entry answers it, also with the same value, and writing one beside it does not; nothing that reads it deletes it, since a tab that is behind cannot judge it. A new version of the component does not end it either. The server keeps the same per address (`values` in `state.json`), and both `update_surface` and `read_surface` list what the conductor has not written yet, with the path of its entry (`unwritten`, `src/open.js`).
- **The last choice counts, also during a send** (`sentValues`). A value put back to what it was is no draft; if the other value goes out all the same, the one put back is queued then. After a refusal there is nothing to put right.
- **No draft goes out twice**: each has the id of its last edit, and the server leaves out the ids it has sent. Of a text that was typed on during a send only the new words stay; a value stays whole (`clearSent`, `state/drafts.ts`).
- **A message calls things by what the page shows**, each on one line. Ids inside an item have the form `ID_RE` (`shared/names.js`).

`tests/page/inputs.test.mjs` tries each kind of input against each kind of change, and each kind of press.

### Plans and answers
- A plan can be approved only while cc reports it as pending and the item has the content that came in that plan's own block. cc checks neither, so the server reads cc afresh right before sending. If the send fails, it restores plan mode.
- A block is applied once. For a surface that is followed, `applyPlan` (`src/surfaces.js`) does it when the plan arrives, or later while cc still waits on that plan.
- **What no event brought is applied first** (`catchUp`): by the conductor's next `update_surface`, `read_surface` or `propose_save`, and before a plan that an event brings. Each plan after what the surface has seen, in order, decided or not.
- **What a surface has seen** is `seen` in `state.json`: ids of cc's latest events (`markOf`), which hold when cc numbers them anew. Reading goes back from the latest events as far as one of them. Where none is there (a rewind past all of them, a renewal) or nothing was noted (reopened while the session was not running), only a plan that cc waits on is applied.
- A surface that gets a session, or is opened again, notes where the session stands (`look`): before what cc waits on, so that a waiting plan is not yet seen. A plan that cc waits on goes on a surface that a call creates or takes over (`begin`), on top of the call.
- `catchUp` and `look` read cc's events from the latest back (`back`), and while cc waits on a plan, at least as far as that plan.
- **A plan is one surface's** (`isDone`): what one has had (`applied`, `had` in `state.json`), no other applies.
- Every read of cc that a call makes comes before its first write.
- `update_surface` compares what can be approved before and after its change, and says what is [no longer](protocol.md#tools).
- A choice is open until it is answered on the surface, or the conductor changes or removes it.
- An answer to cc's AskUserQuestion carries the question id it was made on, and goes out in cc's own format only while cc waits on that very ask ([below](#the-question), [what is checked](protocol.md#submit)). A pick on a `choice` always goes out in plain words that name its question, however cc's own questions are worded.
- After cc confirms such an answer the question is closed at once (`closeAsk`); after `UNSURE` the echo tells.

### The question
The latest AskUserQuestion of the session is data: `$ask` holds the question and `$answer` whether cc still waits on it and what was answered ([shapes](protocol.md#context)). They are two pieces so that answering does not change what is bound to the question. One ask is one `toolUseId` of cc; its question ids are made of it, so the same wording asked again has other addresses, content keys and React keys.

`take` (`src/surfaces.js`) writes both, from the events of the followed session and its row, whenever it refreshes. It saves directly, not through `bring`: a component that cannot draw the question does not keep it out. It takes no lock, since an update holds the surface's lock while it waits for a refresh, and `save` of `bring` takes the `$` pieces as they are by then.

An ask is open exactly while cc waits on it:

| When | `$ask`, `$answer` |
|---|---|
| Asked | the questions; `waits` |
| Answered, on the surface or on cc's card in chat (the `questionAnswer` stamp of the `user_echo`) | `said` by question id; over |
| Any other message of the user, also a comment sent from the surface | over, nothing said |
| Interrupt, worker's wake-up, message of a plugin | unchanged: cc goes on waiting |
| Newer ask; plan | the new questions; over |
| Session not running | not waiting, until it is resumed |
| Rewind | as cc has it then: an earlier ask is the latest again, or over. An answer that the history no longer holds is gone from `said`; one that is only older than the events cc returns stays |
| Events missed (a connection to cc that dropped), or a rewind the plugin only hears of that way | as far as the events that cc sends then show it; a question they do not hold is over |
| A new surface, or another session takes one over | both empty, until a question that cc waits on then or one asked later |
| A finished surface is opened again | its own question stays; one asked and over meanwhile is not shown ([gap](#accepted-gaps)) |

**A surface shows a question only if cc waits on it, or it came after the surface got its session**; the one it holds is followed on. `since` in `state.json` is that point, set when a surface gets a session and when one is opened again: ids of the latest events up to it, which a replay keeps, though it numbers them anew and holds fewer a turn. A question that is such an event, or comes before one, is passed by (`passed`). Where the events that cc hands out hold none of them, every question in them counts as asked since.

Two orders that need a rule:

- **cc says that it waits before it sends the next question** (its flag follows the CLI's `assistant` envelope, the event the end of the block). So one that was seen to be over stays over (`closed`), though cc waits. Only a new replay of the history forgets that.
- **A question can arrive while the rows are read.** `take` then leaves the surface alone: that event has asked for another refresh, whose rows are newer.

A new ask that cc waits on and the surface shows counts as an update of the conductor.

**What the plugin kept about an ask (`ask`, `question`, `stamp`) counts only while it knows every event since.** A snapshot on reconnecting, and the events read for a send, must still hold the last event it noted, where it was, with no gap or replay mark after it (`joins`, `src/surfaces.js`); else it forgets what it kept and goes by what it can see. So an open question stays answerable after any number of events over an unbroken connection, and after a drop or a rewind no pick goes by a question that may be over. A send judges the latest ask and stamp among the events read and what is kept (`createSubmit`).

A draft that is on its way, or may have arrived (`tried`, `state/drafts.ts`), is not listed as not sent, and leaves once cc reports an answer to its question.

On the page a draft of an answer is `answers:<question id>` (`state/ask.ts`), whichever place it was made in, with no content key: it counts while its question is open, and is listed as not sent after that (`now`, `state/entries.ts`), leaving with the next full send. Marks stand on every place that shows its question; the count holds the ask once. It is shown where an innermost item or part would show `$ask/questions/<id>` (`askAt`, `src/open.js`); that decides too whether the [reminder](#reminders) comes, and what waits on the user.

Accepted: a new ask that arrives between the last check of a send and its delivery. The text names its question, so the conductor can tell.

`tests/server/ask.test.mjs` pins the table and the two orders, `tests/page/ask.test.mjs` the drafts and what the page shows.

### What waits and what changed
- **What waits is decided by the server** (`needs`, `src/open.js`), so it is the same on every device: open questions, plans that can be decided, and what the conductor marked with `needs_you` (`markedOf`, `src/items.js`), by its address in the item. A mark of the conductor ends when a draft on that address or in it was sent, or a plan decided. The draft must have been begun after the conductor last sent what is at its address, and after it asked (`askedAt`), or be on the same content; what a file changed since makes no difference to words (`createSubmit`, `src/submit.js`). `replied` in the state holds the `askedAt` that was replied to, so a mark that is set again waits again, and writing data leaves marks as they are. A mark ends too when its entry is taken out. `needs_you` is in no content key: it makes no pick outdated. A new mark on an id that is certainly not in the item is refused (`strangersIn`); in an own component, in what waits, or where a file can bring that very entry (`canCome`, `src/updates.js`), it is taken. By the same rule a mark stays when its entry goes: a file that fills something else in the item, or another entry, does not hold it.
- **What changed is decided by the page** (`state/marks.ts`), against what was last seen in this browser. An item and each entry with an `id` in its data has a hash (`printOf`); white space and the order of keys make no difference. The version of the component that draws an item is part of its hash. **Not sent yet** stands where something unsent shows (`isShown`, `state/entries.ts`): its input is drawn, and a decision still holds. Whoever reads a draft for show says so while it is on the page (`draws`): `useEntry`, `useValues` and the kind `html`. An entry of an own component counts as long as it is in the data, drawn or not: a chart shows one point at a time, and marks the others by this. A comment that Point made on words, or on what has no comment box, is only in the queue: it has no label, but ends the waiting of what it is about. Where something waits that no draft answers, drawn or not, **Waiting on you** goes before it, except at the very entry of a value of `useValues`; the count at the top holds that one too (`isAsked`).
- **A question that stops waiting**, or gets its answer, counts as seen where it is shown, unless its item changed in the same state (`seeAnswered`): its arrival was in front of the user as waiting, so only a new question counts as a change. Where the item holds something else that was not seen, only the question's own addresses are taken as seen: the print of an item keeps them (`asked`), with a hash of the item without them (`rest`).
- **Three snapshots.** `now` is what the surface holds, `seen` what was looked at, `base` what the marks compare with. A mark is `now` against `base`, a count `now` against `seen`. `settle` sets `base` to `seen`: for one item when its content changes, for all at a send and when the page is hidden. `seen` is one entry in `localStorage`, shared by the tabs. Where there is none, this is the first visit and nothing is marked; a surface that was seen empty has one.
- **Seen** is an item when each changed place in it was on screen and uncovered for `LOOK_MS`, and the user has moved, scrolled, tapped or typed since it changed (`look`). What a closed fold or tab holds is seen with its item. A place that the user pressed or typed in was seen at once.
- **A count holds what the conductor sent** (`sentAt`): an item whose content changed without that has the label only. An item that waits, or in which something does, is not in the count of changes; one whose answers are only not sent yet is, since they may rest on what changed.
- **Where the change is**: the smallest named element that changed, unless only some of its text did; then the paragraph or list entry. `isPlace` and the rules for `.bar` and `.fresh` in `index.css` say the same, and change together.
- **`take` runs right before the page draws a state**, so a mark comes with its content. Labels and bars are positioned out of the flow, so nothing moves. A frame and label lie within their element; a `Part` has the room for them at all times (`.part.roomy` in `index.css`, which any class of the author beats; not with `mark={false}`, so a shipped part whose layout needs room gives it in its own classes).
- **Own components** have no mark unless they ask. `Card` and `Part` mark themselves, and the texts of `Md` and the built-in kinds in them, unless `mark={false}`, which holds for all that is inside. A waiting `Part` has a frame, and the label only where its top padding leaves room (`PartMark`). `Mark` and `Attention` use only `useMark` and `useAttention`, so both can be rebuilt.
- **Point on what waits or is not sent**: Chrome paints the outline of an element under its positioned content, so on what waits or is not sent the outlines of Point are further inward, past the amber. On a `Part` with a frame, the frame draws them instead of the part: it starts inside the part's border, whatever its width. Cards and table rows (`.waits`) draw their own.

`tests/page/marks.test.mjs` pins these.

### Reminders
At the end of a turn the server sends the conductor one message at most (`remind`, `src/reminders.js`). Which turn a tool call or a plan belongs to follows from cc's event numbers, not from a clock or from when the server saw it.

| When | It says |
|---|---|
| cc waits on a plan or AskUserQuestion that the surface does not show | a plan: present it again. An AskUserQuestion: bind an item to `$ask`, without asking again |
| the conductor neither called `update_surface` nor submitted a plan with a block since the turn before ended | update, or say `no_change` |
| a part failed in the browser, or a plan's block was refused; also at once when the session is idle | correct it, with the reason. Once per version or plan, and in the next tool answer |

- It goes out as the plugin's own message, not the user's, through cc's tool `send_prompt` ([request](protocol.md#http)). What the user sends from the page goes over cc's WebSocket, and [is marked as sent from there](protocol.md#websocket-ws), except an answer to an AskUserQuestion and a plan decision. A cc whose `send_prompt` does not take `plugin` refuses it.
- cc goes on waiting on an ask after a reminder. So the server remembers which one it reminded about (`remindedAsk` in `state.json`), and applies only the other two rows to it from then on.
- Nothing is sent while cc waits on an ask that the surface shows: the next step is the user's.
- A refusal (HTTP 4xx, or 200 with `ok: false`) puts a notice on the surface. So does no answer within `REMIND_TIMEOUT_MS`; the message may have arrived then, and it is not sent again.
- Nothing is sent once a new turn has started, after finishing, or before the first open.
- A failed or interrupted turn, and a turn that a reminder started and that brought no new mistake, get a notice on the surface instead.

## Live status

- **It travels beside the surface's state, not in it**: an event of its own on the stream ([protocol](protocol.md#reading)) into a store of its own on the page (`state/sessions.ts`). It enters no context, item, content key or stored file, so nothing that judges marks, drafts, ticks or updates can read it.
- **All sessions of cc are told**, not only those a surface seems to name: the server cannot know which ids a component uses, and the page already has cc's origin.
- **Rows are read again** on each `instances` frame. The frame `status` carries the raw status only, so no state is derived from it: a conductor whose turn ends while a worker runs would flash Idle. A read that a later one overtook is dropped.
- **Everything is keyed by the public `sessionId`**, which outlives a renewal, a prune and a resume.
- **`since`** is set when a read shows another state than the read before it.
- **Nothing is told** while the connection to cc is closed, from a read that began before it closed, and after a read that failed. The first read after that has no `since`.
- **A change of status moves nothing**, since the user may be typing below it: the place of a status is settled by the layout, never by its words. `session-status` and `agent-cards` give `SessionState` a line of its own, clear of the floated comment button. The footer of `DialogContent` keeps room for two lines of the line after a send (`sent-line`). Text so large that it needs more room takes it, and is never clipped. `tests/page/sessions.test.mjs` measures it.
- **A send** reads the rows before `sent` appears (`src/submit.js`), so that the line does not start with the state from before it.

## Templates

Their form: [protocol.md](protocol.md#template).

- **The bottom layer of an update**: `startFrom` puts the call's `layout` on the template's, and `apply` (`src/updates.js`) goes on as with any layout. So all or nothing, order, times, waiting and unsent input need no rule of their own. A template never changes or removes an item, so what the user entered there stays.
- **Copies only**: a surface gets the layout and the components, and keeps the name for a conductor that needs the guide again. A change of the library entry changes no surface.
- **The example never enters a surface.** It gives `no_data` the forms, and draws the offer to save.
- **Saving** (`toSave`, `exampleProblems`) takes the layout from the surface and the data from the call, so no data and no file path of a surface is saved. Every item is drawn once with the example, but not one that waits for something under `$ask` or `$answer`, which hold `NO_ASK` then.
- **The offer shows** the drawn example (without an item of kind `ask`, which would be an empty slot), the words that the layout itself has (`fixedTexts`), the components it brings and the guide.

## Components

- **The workshop** (`src/workshop/`) checks a component before it reaches the page. A child process compiles TSX (Rolldown), checks imports, draws each item once with its data and makes one stylesheet per page (Tailwind). What it refuses never replaces what works. A component that hangs, exits or runs out of memory costs that child only. Limits: the defaults of `createWorkshop` and the memory flag in `src/workshop/index.js`.
- **What a component may import** is `FILES` (`src/workshop/compile.js`), each a module of its own in both builds (`RUNTIME`, `frontend/build.ts`). What `@surface/ui` is built on is among them, so the source of one of its components works as an agent's own.
- **What a component gives others** is the components it exports, default or by name; a default export is needed only to draw a kind. A file without one can be saved too, with no example and no trial draw. In the compiled importer they are stand-ins (`live`, `runtime/host.tsx`) that draw the version which the item asks for, so a new version needs no other component to be compiled again.
- **`@surface/ui`** is the files in `frontend/src/components/ui`, copied from cc ([in step with cc](#in-step-with-cc)). `search_library` reads its `ui` entries from the same files, and its `kit` entry from `runtime/kit.tsx`: the comments there are what an agent learns the kit from.
- **A page loads `@surface/ui` or `radix-ui` only for a component that imports it.** So a built-in kind imports the single file, `@/components/ui/<file>`, and never `@surface/ui`. `tests/page/ui.test.mjs` pins it.
- **A stored component that no longer compiles**, as after an update of the plugin, is told once per version to each session that works on the surface (`toldVersions` in `state.json`), when a page opens or the surface changes. One that compiles is drawn, and the page tells if that fails.
- **In the browser** an error boundary around each part (`Boundary`, `runtime/host.tsx`) shows a short notice in its place. The rest of the page and all input go on, and the conductor gets the error with its place in the TSX. It is told for the surface it happened on, also when the page shows another one by the time it is sent.
- **The kind `html`** is drawn in a shadow root with containment, so its styles reach nothing else. DOMPurify keeps only passive content.
- **Content policy**: `csp` in `server.js` allows scripts, styles, fonts, connections, workers and frames from any https address. The page's import map gives a library that imports `react` the page's own copy. cc frames the page; no other site can.
- **What a component uses** is what it imports from `@surface/components/<Name>`, and each kind written as a string in a `<Draw kind=…>` of the kit (`usesOf`, `src/workshop/compile.js`). Only that comes along from the library or into a proposal, and only that can be drawn by its kind, beside the kinds that the item's data names.

## Ready-made components

Entries of the library that come with the plugin: one directory each in `library/components`, nothing to register.

- **`<Name>.tsx`** is written as an agent's component: it imports only what `FILES` (`src/workshop/compile.js`) allows. One that draws a kind has `export default function <Name>(`, which `tests/page/shipped.test.mjs` needs, and exports `fields`, so that a stray field is refused. What it needs beyond that goes into the kit, for agents too. A lookup by name gives its source only with `source: true`, one that draws no kind always; it is read in full either way, so it is kept short.
- **`component.json`** is `{description, example}`. The description holds the words an agent searches by, and for one that takes input how the values come back. The example is the `data` of an item and uses every field; it is null for a file that only gives parts to import.
- **Further files** may stand in the directory, such as a guide. In the description of any entry of the library, a saved one too, `{dir}` is replaced by the directory of that entry (`withDir`, `src/library.js`), so it can tell the agent what to read or run. A saved entry has a directory per version, and saving writes only its sources and `entry.json` there: any other file has to be put beside them.
- **`AgentTimeline`** has `guide.md`, for the conductor that sets it up, and `post.mjs`, which adds an event to a feed. It and `AgentCards` each have the rule for when an agent is done (`isDone`), since a component gives others no functions: change both.
- **Lookup** is `find` and `library.component` in `src/library.js`; the order is in [features.md](features.md#library).
- **A surface gets its own copy** on first use, by a kind or an import (`fetchFor`, `src/updates.js`). Like any library entry, that copy stays when the plugin is updated. It is compiled, styled and loaded only where it is used.
- **Frame and address:** a `Card` around the whole, with `title`, and a `Part` for each thing to comment on.
- **`check`** names the entry and what to send instead. It judges what a file fills too, where stray `fields` are ignored.
- **Values that the user changes** go through `useValues`, on native inputs that are disabled when the surface is finished. A control that only chooses what to look at stays usable then. `Form` is the example with input, `Timeline` the one without. `Ask` answers cc's AskUserQuestion with `useAsk` in place of `useValues`, and draws nothing while there are no questions.
- **Tests:** `tests/page/shipped.test.mjs` and the example test in `tests/page/guide.test.mjs` run over every directory; what only one component does has a file of its own, such as `tests/page/form.test.mjs`. `npm run try` puts all examples on the surface `components`, and takes a picture of each.

## Files

- A source fills a piece of the context from a file ([form](protocol.md#source)). Limits and intervals are constants in `src/files.js` and `src/follower.js`.
- **The content is stored** in the context, with its hash in `sources`. So it is there at once after a restart, and a finished surface keeps it without reading files.
- **When files are read**: on this machine at every poll, as soon as a running session has the surface, also before its page was ever opened. That stops when the surface is finished; for one that was never opened also while its session is not running. On another System through cc's `POST /api/exec`, only while a page is open, and less often while they do not change. Any of them when an update names it, and with **Refresh**.
- **A list** (`listFrom`, `src/files.js`; [form](protocol.md#list)) is asked for by `list` in the reference, not by the name of the file. It is part of what makes a file the same (`refId`, `sameFile`), so one file can be a text at one path and a list at another.
- **Lines of a list that cannot be used** hold up no other. `told` in the source is the last such line of the content that is stored (`storedSource`, `src/context.js`): `fill` tells only those after it, and an update that names the source tells all.
- **Changed content is taken in together** (`takeIn`, `src/follower.js`): files that change together may belong together. If it is refused, the files behind what is refused are left out, and the rest is tried again. So one bad file does not hold up another item.
- **Content that cannot be used** leaves the last that worked. It is tried again when it changes or when the surface does, and the conductor hears of it once it has stayed that way for `SETTLE_MS`, since a file is often written in more than one go.
- **A file that is gone or cannot be reached** leaves what was last read. Where nothing was read yet, what shows the piece waits. An unreachable System is said on the item.
- **Old content** is said on the card too: of a file that has been gone or unusable for `SETTLE_MS`, while the context holds what was read of it. The follower hands the paths to `surfaces`, which keeps them in memory: after a restart it takes a look to say it again. A finished surface says nothing.
- It is no update of the conductor, so it counts for no time and no mark. A kind that a file names and the surface does not have yet is taken from the library, as in an update.
- **A picture** is served only at an address made from a file that the surface names. It is read first when its place is not known, as after a restart.

## In step with cc

Colours and fonts come live from cc. The files in `frontend/src/components/ui` are copies, unedited except `button.tsx`, whose long labels wrap. To refresh them:

```sh
for f in frontend/src/components/ui/*.tsx; do cp <cc checkout>/web/src/components/ui/$(basename $f) $f; done
```

- `git diff` then shows what cc changed. Put the wrapping back into `button.tsx`: `tests/page/layout.test.mjs` fails without it.
- To add a component, copy its file from cc and add its line to `frontend/src/runtime/ui.ts`.
- `npm run e2e` fails when a copy differs from the cc checkout it is given. It does not compare `button.tsx`.

`stateOf` (`src/sessions.js`) follows `stripGroupOf` and `entryReason` of cc's `shared/needsYou.ts`. `npm run e2e` compares the two over every combination of a row's fields.

## Tests

| Files | Run against |
|---|---|
| `tests/server/` | The pure modules `context.js` and `layout.js` alone, and the backend, with a stub cc that speaks the frames and requests it uses (`tests/rig.mjs`). Tools are called over HTTP, as cc does |
| `tests/workshop/` | The workshop alone, on the built runtime (`tests/workshop/shop.mjs`) |
| `tests/page/` | The built page in Chromium, on the same stub cc (`tests/page/browser.mjs`). Requests to the web are answered by the test |
| `harness/e2e.mjs` | A real cc with its fake CLI (`harness/scratch.mjs`), in cc's own frames |

- **A rig is one surface**, `demo`, with its own data directory, stub cc and backend. The workshop is shared by the tests of a file: what it knows is keyed by content.
- **The scratch cc** is a clone in a temp directory, with its own HOME, port and projects root. It is removed afterwards. The fake CLI plays turns that the test writes (`harness/fake.mjs`), and cannot call a tool: the harness makes the call as the session.
- **`e2e` has parts**, each on a cc of its own, so they can run side by side: `E2E_PART=2` runs one. `E2E_ONLY=words` runs the steps with those words in their name. `CC_BASE_PATH=/x` serves cc under a path. A step may use what an earlier step of its part made. One that fails does not stop those after it.
- **`sent`** (`tests/sent.mjs`) makes a call of items as they are shown, `{kind, title, data}`: a layout that binds each to the piece of its own name. `r.put`, `r.call` and the harness use it. `r.file` in the place of an item or a value becomes a source.
- **`tests/fixtures/format-2`** is a store as this version writes it. Never edit it: it shows that later versions can read it.

### Looking at a change of the page

`npm run try -- <cc checkout> <screenshot directory>` is the way to see it: every sample in light and dark, on a desktop and a phone. Without a directory it stays up, to try the change by hand.

- **A new sample** goes into `harness/samples.mjs`: an item in `items` and its name in `order`, and what it draws with in `components`. What is about the layout, a shared list or a file goes into `context` there. To have a picture of it, add it to the list of names and items in `harness/try.mjs`.
- **What waits and what changed** is `release` there: `before` as the user left it, `after` as they find it.
- **A ready-made component** needs nothing: its example is on the surface `components`, with a picture.
- `e2e` takes pictures too when it is given a directory, at the moments its steps name.

## Errors

- **A request or tool call** answers with its error; what has no code is logged too.
- **Work that nobody waits for** runs in `background` (`src/background.js`): what a timer, an event of cc or an opened page starts. Its errors go to the log, a repeated one once, and the backend goes on.
- **A read from the disk** takes only a missing file or directory for an empty one (`ifThere`, `src/store.js`). Any other error is thrown.

`tests/server/storage.test.mjs` pins these.

## Storage

In `CONDUCTOR_PLUGIN_DATA_DIR`. The backend is the only writer while it runs.

```
store.json                          format of the store; one of any other format is refused and left untouched
surfaces/<name>/surface.json        title, session, project, template, order, current component versions, `at`: the last update
                                    layout: item → its node, when it was sent, when it last showed other pieces, the component versions that draw it, the version that failed,
                                            its mark `needs_you` and since when
                                    context: the data, with the last content of its files
                                    sources: path → its file, the hash of the content that is in the context, and of a list `told`, the last line that was left out
                                    written: path → when the conductor wrote it
                components/<Name>/<hash>.tsx
                proposals/<id>.json
                state.json          opened, finished, answers, which marks of the conductor were replied to, values sent and not written yet, plan, the plans applied, the latest events seen, where the session stood when the surface got it, the ask last reminded about, ids of sent drafts, the component versions told as broken, notice, where in cc's events the conductor last spoke, problems to tell
library/all/{components,templates}/<name>/<n>/
library/projects/<project>/{components,templates}/<name>/<n>/
cache/<build>/                      compiled code, source maps, stylesheets; may be deleted while the plugin is stopped
```

An update is one atomic write of `surface.json`; the sources of its components are written before it, by hash. Each save to the library is a new `<n>`, and surfaces hold copies. Drafts are in the browser's `localStorage`, under keys that start with `code-surface:`; what was last seen of a surface is there too.

## Accepted gaps

Those that a user should know before starting are in the [README](../README.md#known-limitations).

Questions and turns:
- After a restart of the plugin, or a dropped connection to cc that missed more than a snapshot holds (cc's last 500 events), an AskUserQuestion that the snapshot does not hold reads as over, though cc may still wait on it.
- After a context renewal and then a restart of cc, the replayed history begins at the renewal: an AskUserQuestion asked before it reads as over, though cc may still wait on it. Guessing which question cc waits on could put an answer on the wrong one.
- A rewind to before an AskUserQuestion that happens while the plugin is not following the session leaves the question's answer on the surface. So does one during a dropped connection, when cc's snapshot does not hold the whole replayed history.
- A rewind while the connection to cc is down can leave a question closed that waits again: what was seen to be over stays over (`closed`). It can still be answered in chat.
- After a context renewal the history begins at the renewal, so rewinding a later message empties the answer of a question asked before it, which then reads as not answered.
- A `choice` answered in chat stays open on the surface until the conductor changes it; on a finished surface it reads "Not answered here".
- An identical question put up again stays answered.
- A question asked only in chat, beside an update, is not announced.
- The first turn after the surface is followed anew without a turn end in cc's history (a restart, resume or rewind) is not checked, nor is a turn that ends while the plugin is stopped or its connection to cc is down.
- A plan that was presented and decided while the plugin was down is shown only from the conductor's next call on.
- A plan that cc still waits on and that is older than its latest 500 events cannot be approved on a surface created after those events, nor after a restart of the plugin or a dropped connection that lost the plan: **Approve** is off, and the page says that the conductor is no longer waiting. Where the surface did not have the plan yet, the conductor's next call puts it there, and **Approve** stays off. It can still be decided in chat.
- After a rewind far back or a context renewal, a plan that was submitted and then approved or sent back while nobody had the page open can be missing from the surface: its steps stand as before, and nothing says so. This happens when cc no longer has any of the last 200 events that the surface has seen. The call that finds this reads all that cc has, which can take a while.
- After a surface is reopened while its session is not running, a plan submitted and decided before the conductor's next call can be missing in the same way. A later plan that changes only one step then stands beside outdated ones.
- The read for a missed plan grows with what the session did since the surface last saw its events.
- A plan of a followed surface whose events cannot be read is applied by the conductor's next call, not before.
- cc has no "send only if idle" or "approve only if pending", so a turn that starts between the last check and the send can still receive a reminder or an approval.
- If cc does not confirm a send, the user is told to check the session, even if the message arrived.

Live status:
- A read of cc's rows that fails shows Status unknown until cc's next frame.
- A prune or restart of a session can show Not running for a moment, and starts the duration anew.
- A state that ended and began again between two reads keeps its duration.
- On a surface without a message bar, the line after a send in an `ask` card can go from one line to two, and moves what is below it down.

Input and components:
- Only an item with a card says that a file of it is gone or unusable: an agent-made component without `Card` shows the old content without a word.
- A picture is served from its file: once that is gone, a page that loads anew cannot show it, though its card says that the file is gone.
- A box in free HTML, or a field in an agent-made component that does not give its options to `useValues`, goes out marked after a change; it is not held.
- An agent-made component that reuses its own elements for other content can take a press meant for the old content.
- The offer of a template does not show item names, paths and ids, numbers, flags and key names in `settings`, text in a component's source that the example does not draw, or what the example has below a name that the layout shows only in part. All of these but the source's text are saved as they are.
- A surface that is opened again while its session is not running can show the last question that was asked meanwhile, once the session is resumed.
- A surface that is opened again can show its own question closed with no answer marked, though it was answered while the surface was finished: when another question was asked meanwhile, the answer to its own is not read.
- A rewind far back, to before the last 200 events that the session had when the surface got it, can show an old question there again.
- Naming a template again brings back the items of it that were taken out.
- A surface that has a component of a name that a template brings keeps its own.
- A component that loops for ever only in the browser freezes the page until the conductor replaces it.
- A component that draws itself without end is stopped only by the limit of the whole job.
- A very busy machine can get a component refused for taking too long; sending it again helps.
- An import name that does not exist is reported without its line.
- An index in a path (`cards/0`) adds an entry with that id: an id may be a number, so it cannot be told from one that is meant.
- One piece shown in two places has a draft in each, and an answer in one leaves the other open. Answers to the AskUserQuestion are not so.
- Of two files that fill one item and do not fit together, neither newer content is shown until they do.
- When a part of an item is bound in another way or taken out, values sent in its other parts show as the data has them, and leave `unwritten`.
- When a whole list of parts (`each`) is taken away, its parts count as gone: an answer given on one does not come back with the list.
- A value that the conductor wrote elsewhere in the context than in the entry it was entered on stays in `unwritten`.
- A misspelt field in a file that fills the whole data, or in a table row, goes unnoticed, as does any field that an agent-made component neither checks nor lists in `fields`.
- When a file changes the value that the user's took the place of, and later puts it back, what was sent shows again.
- When a send ends without a clear answer, a value that the user put back meanwhile is not queued.
- A swipe up or down that starts on a slider scrolls the page and can change its value too: that is the browser's own range input.
- A component gives others no functions, hooks or values, only components: which version an importer gets is known only while an item is drawn. A constant with a capital, such as `SIZES`, is taken for a component, and using it fails.
- The sources that `search_library` shows of `checkbox`, `radio-group` and `select` import icons of `lucide-react`, and those of `input` and `textarea` a helper of cc. In a copy that line must be replaced; the refusal names it.
- The slider of a `chart` goes from point to point, so where dates are uneven its thumb does not stand under the chosen point; the line in the plot does.
- **Point** cannot name something inside an open select or popover: those are drawn outside the card. Nor the content of an `iframe`: a tap there names what is around it.
- An SVG drawing without any text counts as an icon: **Point** names all of it, not a shape in it.
- Text that stands directly in an element beside other blocks, by itself or in a line with inline elements, has no element of its own: **Point** names all of that element.
- **Point** names a code block as a whole, unless each line is a block of its own.
- After a scroll under a mouse that stands still, **Point** can outline nothing until the mouse moves.
- Whether words are enough to find an element is judged by what is on the page and in the data. Words that a component itself writes in several places, or a link that repeats a title, go out alone while only one of them is on the page.
- A second tap with **Point** on an element whose surroundings read differently by then can open a new comment; the first stays queued.
- A comment in `code-diff` on a line with a double, such as a lone `}`, stands at no line after any change of the item. So does one on an unchanged or removed line when the old file changed above it, one on an added line of which both neighbours changed, and one in a file of a single line. In two whole texts an unchanged line needs a neighbour, not the same number.
- A comment in `code-diff` can stand at another line with the same text if its own went and that one came with the same line before or after it, such as an empty one.
- A comment in `code-diff` that went along with its line is marked as written about an earlier version all the same: the item around the line changed.
- A comment in `code-diff` goes out naming no line when its item changed while its component was not drawn, as in a closed tab. A pick in an `html` item is refused then.
- A pick in an agent-made component whose field is no entry with an `id` goes by the whole item: once that field is removed, it is refused until the user removes it or the item is as it was.
- An agent that is blocked after its second `start` reads Working on its card in `agent-cards`: a report has no time, so it cannot be told from one of the first job. Its `problem` stands on the timeline, and on the card until its next event.
- A feed that grows beyond the limit of a text file is no longer read: the page keeps what it had, and the conductor is told.
- An event with an earlier time than those that `agent-timeline` already shows moves the later nodes to the right.
- When a list file is rewritten instead of appended to, `line-<n>` can name another entry, and a broken line before the last one told is not told.
- A score or weight in `scores` above a lowered `max` still shows, with a note, and is sent.
- `code-diff` shows a path as git writes it: in quotes and with codes, if it has letters outside ASCII and `core.quotePath` is on.
- On a surface without a way to send, comments and other drafts wait unsent.
- What belongs to no entry, such as the scale of all scores or the title, makes no words outdated that are about an entry, except on a table row. The title of a part or group does.
- A handler that fails in an agent's own bar is told to the conductor, but the user sees no notice.
- What a closed `Dialog` holds is not tried out before it opens, as with tabs.
- A component with a `Dialog` that is open from the start covers the page with it while it is offered to save; the page stays usable.
- Two bars docked at the same edge stand in the order in which they were first drawn, not in `order`.
- `fixed` or `sticky` on a component's own bar works as on any page: `fixed` covers what is behind it. `Dock` does not.
- Without a bar, each `SendStatus` on a surface says the same.
- The message of the page can cover a docked bar that has no `SendStatus`, until what it names is sent or removed.
- `Card` is also the name of a component in `@surface/ui`, which has no comment button. The import tells them apart, and a search for the name gives both.
- The same button that sends at once, pressed in two tabs within milliseconds, sends twice.
- A reload forgets that a send was refused. What was entered stays queued, but on a surface without a bar or another list of the queue nothing says so.
- If the reply is lost on the way to the page while cc also did not confirm the send, the page offers **Send again** although the message may have arrived.
- Presses that failed for the same reason are listed together, and **Send again** sends them as one message.
- The copies of cc's components lag behind cc until they are refreshed, and a change to cc's `button.tsx` shows only then.
- When the conductor replaces a component, a field in it loses the focus, and its plain `useState` is lost; the text stays.
- Text that is edited, not typed on, while it is being sent stays whole, and goes out again as it then reads. So does text that is edited after a send whose reply was lost.
- What is `w-full` cannot stand beside the comment button: as the first thing in a `Part`, such as a header line, it has an empty row above it. A `flex-1` button in a `flex` div has none.
- In an agent-made component, a long word in a flex row can stick out of its card, and a positioned element with its own `z-index` can cover the comment button.

Marks:
- A change in a closed tab or fold counts as seen with its item.
- Changed content of a component that another one imports is not noticed, nor is it shown where in `html`, a diagram or a picture the change is.
- What was moved or removed gives its item the label, and no place in it a bar.
- In `code-diff` with `old` and `new`, a line that is newly removed from `new` is not marked: it was in `old` already. In a `diff` it is.
- An offer in `save-offer` is not counted: nothing waits on it.
- An id in `needs_you` that an own component does not have, or that a file could bring and does not, is counted all the same, and a tap shows its item.
- `useAttention` lists changed items, not the entries that changed in them.

Running it:
- A page that is killed without a goodbye counts as open until `GONE_MS` has passed.
- Each open surface holds a connection, and a browser allows about six to cc over HTTP/1.1.
