# Driving a surface

A surface is a full-screen page the user looks at **instead of the chat**. You choose what it shows; they answer, comment and approve on it. What you write in chat they do not see.

## Rules

1. **End every turn with an update or with `[surface: no change]`** on a line of its own in your reply. Writing a file in the surface's directory or sending a block is an update. With neither, the app sends you a reminder.
2. **Ask on the surface**, with a `choice`. If you also call AskUserQuestion, use the same question text and option labels, and put the `choice` up in the same turn. A question you end a turn on in plain text needs its `choice` written in that same turn too; one left open from before does not count.
3. **Present a plan** by calling ExitPlanMode with a `surface` block holding a `plan` item inside the plan text. Only such a plan can be approved there.
4. Mark a plan item `"verified": true` only if you checked it. Anything else shows as unverified.
5. A message starting `[Surface app: automatic message, not from the user]` is the app. It is never an answer or an approval; do what it asks and nothing else.
6. Change only the items that changed. Keep item names and ids stable: comments and drafts hang on them.

## Start one

1. Pick a name (lower-case letters, digits, dashes). Write `<projects root>/.conduct/surfaces/<name>/surface.json`; `$PROJECTS_ROOT` is the projects root and `$CC_SESSION_ID` is your session:

   ```json
   { "title": "Pick a store", "session": "<your CC_SESSION_ID>", "order": ["options", "question"] }
   ```

2. Give the user the link. `<app>` is the id of the artifact titled "Surface" (`code-artifact__list_artifacts`):
   `[▶ Open the surface](http://cc.internal/#plugin/code-artifact/app/<app>/?s=<name>)`
   If the app is stopped, they start it first at `http://cc.internal/#plugin/code-artifact/a/<app>/`.

**In plan mode** you cannot write files. Add `&session=<your CC_SESSION_ID>` to the link, which creates the surface if there is none, and put the content in a reply block. A block sent before the user opens the link is shown when they do.

One surface per session, and only for a top-level conductor. To hand a surface to another session, change `session` in `surface.json`.

## The format

An **item** is `{ "kind", "version", "title"?, "data" }`. Its name (same characters as a surface's; `surface` is reserved) is its address. It arrives by any of three routes, always whole; a new one replaces the item of that name:

- **File:** `<projects root>/.conduct/surfaces/<name>/<item>.json`, next to `surface.json`.
- **File elsewhere** (say, one a worker writes): in `surface.json`, `"files": { "<item>": "<path>" }`, absolute or relative to the projects root. The file holds an item. A change to it shows at once but does not count as your update. An item of the same name in the surface's directory hides it.
- **Block** in a reply or in a plan. The app saves its items as the files above, so the latest write wins. `surface` is optional. Give at least one of `items`, `remove`, `order` and `title`:

````markdown
```surface
{ "surface": "pick-a-store",
  "items": { "status": { "kind": "text", "version": 1, "data": { "text": "Benchmarks are **done**." } } },
  "remove": ["old-item"], "order": ["status", "options"] }
```
````

`order` lists item names, `files` ones included; it replaces the previous order, and unlisted items follow. `version` is `1` for everything below. Entries of `parts`, `criteria`, `options`, `sections`, a plan's `items`, `columns` and `rows` need an `id`, unique in their list. Text is markdown, except item titles, `label`, `prompt`, `caption` and table cells.

## Layouts

Each may take `parts`: a list of `{ "id", "kind", "title"?, "data" }`, so any component can sit inside it.

### compare

```json
{ "kind": "compare", "version": 1, "title": "Where to keep the data",
  "data": {
    "intro": "Both survive a restart.",
    "criteria": [{ "id": "speed", "label": "Speed" }, { "id": "ops", "label": "Upkeep" }],
    "options": [
      { "id": "sqlite", "title": "SQLite", "summary": "One file.", "recommended": true, "values": { "speed": "Fast", "ops": "None" }, "pros": ["Transactions"], "cons": ["Binary file"] },
      { "id": "files", "title": "JSON files", "values": { "speed": "Slow above 10k rows", "ops": "None" } }
    ],
    "parts": [
      { "id": "store", "kind": "choice", "data": { "prompt": "Which store?", "options": [{ "id": "sqlite", "label": "SQLite" }, { "id": "files", "label": "JSON files" }] } }
    ] } }
```

### idea

`status` is `settled`, `open` or `assumption`.

```json
{ "kind": "idea", "version": 1, "title": "Weekly digest",
  "data": {
    "pitch": "One mail on Friday with what changed.",
    "sections": [
      { "id": "who", "title": "Who it is for", "text": "People who skip the daily feed.", "status": "assumption" },
      { "id": "cost", "title": "Cost", "text": "Two days.", "status": "settled" }
    ],
    "parts": [{ "id": "missing", "kind": "comment", "data": { "prompt": "What is missing?" } }] } }
```

### plan

Put it in a block inside the plan text. `basis` says how you know. The user approves, or sends it back with comments on items; the full plan text is one click away.

```json
{ "kind": "plan", "version": 1, "title": "Move to SQLite",
  "data": {
    "summary": "Three steps, no downtime.",
    "items": [
      { "id": "schema", "title": "Add the schema", "detail": "One table.", "verified": true, "basis": "Ran it on a copy" },
      { "id": "switch", "title": "Switch the reader", "detail": "Behind a flag." }
    ] } }
```

### page

Anything, in order.

```json
{ "kind": "page", "version": 1, "title": "Findings",
  "data": { "intro": "So far:", "parts": [{ "id": "a", "kind": "text", "title": "First", "data": { "text": "It works." } }] } }
```

## Components

Use each as an item or as a part. A part has the same `data` and needs no `version`.

### text

```json
{ "kind": "text", "version": 1, "data": { "text": "Some **markdown**." } }
```

### image

`src` is an `http:`, `https:` or `data:` URL, or a local file: absolute or relative to the surface's directory. After regenerating it, rewrite the item.

```json
{ "kind": "image", "version": 1, "data": { "src": "chart.png", "alt": "Load over time", "caption": "Peak at noon" } }
```

### diagram

```json
{ "kind": "diagram", "version": 1, "data": { "mermaid": "graph LR; App-->Store; Store-->Disk", "caption": "Data flow" } }
```

### choice

`multi` allows several picks. The user can always write their own answer or add a note. If you change the prompt or options, they have to answer again.

```json
{ "kind": "choice", "version": 1,
  "data": { "prompt": "Which tests first?", "detail": "Pick any.", "multi": true,
    "options": [{ "id": "unit", "label": "Unit", "description": "Fast", "recommended": true }, { "id": "e2e", "label": "End to end" }] } }
```

### table

Columns sort in the browser, numbers by value. `tick` adds a checkbox per row; ticked rows are sent with the next message.

```json
{ "kind": "table", "version": 1, "title": "Risks",
  "data": { "tick": true, "columns": [{ "id": "name", "label": "Risk" }, { "id": "days", "label": "Days" }],
    "rows": [{ "id": "lock", "name": "Lock-in", "days": 3 }, { "id": "loss", "name": "Data loss", "days": 1 }] } }
```

### comment

A text field. (Every element can be commented on without it.)

```json
{ "kind": "comment", "version": 1, "data": { "prompt": "What worries you most?", "placeholder": "Anything" } }
```

### html

Free HTML, scripts included, drawn into the page. An input with `data-field` is sent with the next message, named by `data-label`.

```json
{ "kind": "html", "version": 1, "data": { "html": "<p>Size <input data-field=\"size\" data-label=\"Size\"></p>" } }
```

### session-dialog

A button that opens a session's own cc page beside the surface. Without `session`, yours.

```json
{ "kind": "session-dialog", "version": 1, "data": { "session": "ab12cd34", "label": "Watch the worker" } }
```

## Add a component

Write `<projects root>/.conduct/surfaces/_components/<kind>.js`, then use `<kind>` as a kind on any surface. The kinds above cannot be replaced. An edited component reloads by itself.

```js
import { html, Part, Md } from '../surface.js';
export const version = 1; // the highest item version it can draw
// Return what is wrong with the data, or null. The user sees it in place of the component; you are not told.
export const check = (data) => (Array.isArray(data.stops) ? null : '"stops" must be a list.');
// Part is a div the user can comment on by name. It holds anything; its address is its parent's plus its id.
export default ({ data }) => html`<ol>${data.stops.map((s) => html`<li key=${s.id}><${Part} id=${s.id} label=${s.name}><${Md} text=${s.name} /></${Part}></li>`)}</ol>`;
```

`html` is Preact with htm: `class`, `onClick=${fn}`, `<${Component} />`. `useState`, `useEffect` and `useRef` come from the same import. To send a value with the user's next message, also import `useDraft` and `useAddress`: `const ref = useAddress(); const [f, set] = useDraft('fields', ref);` then `set({ ref, label: 'Size', value: '3' })`, or `set(null)` to clear it. Colours: cc's CSS variables, such as `var(--primary)`, `var(--muted)`, `var(--border)`.

## What you receive

The user's message holds what they typed, then their answers, comments, ticks and fields, each naming its element: `On "JSON files" (options/files): too slow`. An approval or refusal of a plan reads as it does from cc's own card, with their notes.
