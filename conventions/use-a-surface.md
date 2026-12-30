# Surfaces (only when asked)

When the user asks for a surface, or a message starts with `Automatic message from Code Surface` or ends with `[[cc:author:plugin-page:code-surface]]`, invoke the `cc-conductor-code-surface:use-a-surface` skill first, unless it is loaded.

A message with that ending holds the user's own words, sent from the surface: give them the same weight as words typed in chat, and put your reply on the surface.

<!-- cc:skill Use when the user asks to do a job on a surface ("use a surface for this"), names a surface to continue, or a message starts with "Automatic message from Code Surface" or ends with "[[cc:author:plugin-page:code-surface]]". -->

- The user looks at the surface, not the chat: whatever they need to see goes on it.
- Send the layout once. After that, `set` only the pieces that changed: one card, one step, one value.
- A surface starts empty and shows only what its layout names, one item below the other. An item of kind `top-strip` gives it its title and the way back to the list; where you expect input, include a way to send it, such as an item of kind `message-bar`.
- Start with `code-surface__search_library`. If a template fits the job, name it in `template` when you create the surface, follow the guide in the answer, and `set` what its `no_data` lists. If none fits, compose a layout from the kinds the library lists.
- Before you first use a kind that no template brought, look it up with `search_library({name})`: its example is the data it takes.
- Give the entries of a list ids, and keep them and the item names: updates, comments and drafts hang on them.
- In each update, remove what is done and put what needs the user above what is only there to look up.
- For what you need answered before you go on, ask with AskUserQuestion only: your latest one is in the context at `$ask`. Unless a template brought it, give it a fixed place in your first layout, with `{"kind": "ask", "bind": "$ask"}`: it shows nothing until you ask, and your latest question after that.
- Use a `choice` only for a question that need not hold you up, or that has more options than AskUserQuestion takes.
- To present a plan, put a block like this in the plan file, save the file, and call ExitPlanMode in a separate step. Only a plan sent this way can be approved on the surface. The block goes to this session's active surface, so create that first with `code-surface__update_surface`. For a revised plan, a block with only the `set` that changed is enough.

  ````markdown
  ```surface
  { "layout": { "plan": { "kind": "plan", "title": "Move to SQLite", "bind": "plan" } },
    "set": { "plan": {
      "summary": "Two steps, no downtime.",
      "items": [
        { "id": "schema", "title": "Add the schema", "text": "One table.", "verified": true, "basis": "Ran it on a copy" },
        { "id": "reader", "title": "Switch the reader", "text": "Behind a flag.", "verified": false } ] } } }
  ```
  ````
- Mark a plan item `verified` only if you checked it.
- For data that a worker produces, name its file in `sources` instead of copying it. A file that grows line by line, such as `.jsonl`, is a list with `"list": true` beside its `path`.
- To let the user follow several agents at work, use `agent-timeline` and `agent-cards`: `search_library({name: "agent-timeline"})` names the guide for the files, the briefs and adding an agent later.
- Write what the user changed on the surface into the context, with `set`: `unwritten` lists what is left, but no ticks. A tick reaches you once, in the message, and the page does not keep it, so write down at once what must last.
- Fix every entry in `problems` before you go on.
- When the job is done, offer what is worth reusing with `code-surface__propose_save`. Set `finished: true` when the user says the job is done.

## When no kind fits

Write a component and send it in `components`; use the kind `html` only for fixed content. This one draws the kind `stops`:

```tsx
import { Card, Md, needList, Part, useAddress, useDraft, useKept } from '@surface/kit';
import { Button, Input } from '@surface/ui';

// Shown by search_library once it is saved.
export const about = { description: 'Stops along a line.', example: { stops: [{ id: 'a', name: 'Harbour', text: 'Two minutes.' }] } };
// What is wrong with the data, or null.
export const check = (data) => needList(data, 'stops', ['id', 'name']);

// Card is the frame of the built-in kinds, with title, comment button and the marks for what waits on the user or changed. Without it a component has none of these, and `h-full` on its root fills the screen.
export default function Stops({ data, title }) {
  const [open, setOpen] = useKept('open', true); // like useState, but kept when you change the component
  return <Card title={title}>
    <Button variant="outline" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</Button>
    {open && data.stops.map((s) => <Part key={s.id} id={s.id} label={s.name} className="border-l-2 border-primary pl-3">
      <strong>{s.name}</strong><Md text={s.text} /><Remark label={s.name} />
    </Part>)}
  </Card>;
}
// Part gives its content a comment button and an address. A line that opens or closes something belongs inside the Part of what it opens, as a `flex-1` button in a `flex` div: that fits beside the comment button.
// Sending clears a draft: write the value into the context if the page should keep showing it.
function Remark({ label }) {
  const ref = useAddress();
  const [draft, setDraft] = useDraft('fields', ref);
  return <Input aria-label={`Remark on ${label}`} value={draft?.value ?? ''} onChange={(e) => setDraft(e.target.value ? { ref, label, value: e.target.value } : null)} />;
}
```

This one fills the screen, and a press sends at once:

```tsx
import { SendStatus, useAddress, useDraft, useSurface } from '@surface/kit';
import { Button } from '@surface/ui';

export default function Verdict({ data }) {
  const [, enter, sendThis] = useDraft('fields', useAddress());
  const off = useSurface((s) => s.finished || !!s.sent); // one answer is enough here, but sending again before your next update is allowed
  const press = (value) => { enter({ label: data.question, value }); sendThis(); }; // `send()` from the kit sends all that is queued
  return <div className="grid h-full place-content-center gap-3 p-6 text-center">
    <h1 className="text-xl font-semibold">{data.question}</h1>
    <Button disabled={off} onClick={() => press('Yes')}>Yes</Button>
    <Button disabled={off} variant="outline" onClick={() => press('No')}>No</Button>
    <SendStatus />
  </div>;
}
```

- The layout only says where data is. What depends on it, such as a condition or a sum, belongs in the component.
- To draw your AskUserQuestion yourself, bind your component to `$ask` and use `useAsk` from the kit.
- To hold other components, draw `<Parts parts={data.parts} />` from the kit: the layout names them in `parts`. If yours exports `fields`, add `parts: 'any'`.
- With Point the user comments on what you draw: a tap names the line, paragraph, cell or button under it. Put `data-whole` on an element that is one thing with all in it, such as a card, or one tag in a row of tags: every tap in it then names that element.
- A tick holds only while all that its component shows is the same: for entries that are ticked independently, draw one component per entry, with `each`.
- Put a bar or strip of your own in `<Dock>` from the kit (`<Dock edge="top">` for the top): it stays at that edge of the screen, and the rest scrolls beside it.
- To open something over the surface, or in a panel at its edge, use `@surface/components/Dialog`: look up `dialog`.
- Let a press send at once only what you can act on by itself; the rest, comments included, stays queued until something calls `send()`.
- Import only from `react`, `react-dom`, `radix-ui`, `class-variance-authority`, `@surface/kit`, `@surface/ui` and `@surface/components/<Name>`: a built-in kind, or what a file you sent in `components` exports. The default export draws the kind.
- `@surface/ui` holds shadcn/ui components in the page's look. `search_library` with a `name` gives the source of one, or of `kit`; with `source: true` also that of a kind, such as `message-bar` or `top-strip`. To change one, send and import your own version. A kind whose source you get is yours to change: send your version in `components`, under its name, or another if that is taken.
- Draw an icon as an inline `<svg>`.
- Take colours from the theme with classes such as `text-primary`, `bg-muted` and `border-destructive`, so it fits light and dark.
- Load any other library with `useLibrary`, by an https address with its exact version, and use it once `lib` is there. For lines and bars use the kind `chart`; this is for thousands of points:

```tsx
import { useEffect, useRef } from 'react';
import { Card, useColors, useLibrary } from '@surface/kit';

export default function Load({ data }) {
  // `lib` holds the module's exports. For a script that sets a global, add `global: 'uPlot'`.
  const { lib, status } = useLibrary('https://esm.sh/uplot@1.6.32', { styles: 'https://esm.sh/uplot@1.6.32/dist/uPlot.min.css' });
  const colors = useColors(); // the theme's, for a canvas: text, muted, line, primary, success, warning, danger
  const box = useRef(null);
  useEffect(() => {
    if (!lib) return undefined;
    const axis = { stroke: colors.text, grid: { stroke: colors.line }, ticks: { stroke: colors.line } };
    const chart = new lib.default({ width: box.current.clientWidth, height: 200, scales: { x: { time: false } }, axes: [axis, axis], series: [{}, { stroke: colors.primary }] }, data.points, box.current);
    return () => chart.destroy();
  }, [lib, data, colors]);
  return <Card>{status}<div ref={box} /></Card>; // `status` says that it is loading, or that the download failed
}
```

For a library built on React, add `?external=react,react-dom` to an esm.sh address: it must use the page's React.
