// What a component imports: import { html, Part, Md, Parts, useDraft } from '../surface.js'
import { Component, createContext, h, html, render, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from './vendor/preact.js';
import { marked } from './vendor/marked.js';
import * as drafts from './drafts.js';

export { Component, drafts, h, html, render, useEffect, useLayoutEffect, useMemo, useRef, useState };

// ── The surface's state, as last streamed ──
let state = null;
const listeners = new Set();
export const getState = () => state;
export function setState(next) { state = next; for (const fn of listeners) fn(); }

function useStore(subscribe, read) {
  const [, force] = useState(0);
  const value = read();
  const reader = useRef(); reader.current = read;
  const last = useRef(); last.current = JSON.stringify(value);
  useEffect(() => {
    const look = () => { if (JSON.stringify(reader.current()) !== last.current) force((n) => n + 1); };
    look(); // a change between this render and now
    return subscribe(look);
  }, []);
  return value;
}
export const useSurface = (read) => useStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => read(state));
/** A draft kept in the browser: `[value, set]`. Sections: comments, answers, ticks, fields (all sent), ui (never sent). */
export function useDraft(section, id, fallback = null) {
  const value = useStore(drafts.subscribe, () => drafts.get()[section][id] ?? fallback);
  return [value, (v) => drafts.set(section, id, v)];
}
export const usePending = () => useStore(drafts.subscribe, drafts.pending);

// ── Actions the page provides to components ──
export const actions = { openSession: () => {}, submit: async () => {} };

// ── Building blocks ──
const Path = createContext('');
/** The address of the element this component draws, such as "options" or "options/sqlite". */
export const useAddress = () => useContext(Path);

/** A named element the user can comment on. Its address is its parent's plus `id`. */
export function Part({ id, label, as = 'div', class: cls = 'bare', children, ...rest }) {
  const parent = useContext(Path);
  const ref = parent ? `${parent}/${id}` : id;
  const [draft, setDraft] = useDraft('comments', ref);
  const box = useRef();
  const toggle = () => {
    if (draft && !draft.text) return setDraft(null);
    if (!draft) setDraft({ ref, label: label ?? id, text: '' });
    setTimeout(() => box.current?.focus(), 30);
  };
  return html`<${Path.Provider} value=${ref}><${as} class=${`part ${cls}`} data-ref=${ref} data-label=${label ?? id} ...${rest}>
    ${children}
    <button type="button" class="comment-btn ${draft ? 'on' : ''}" data-ui aria-label=${`Comment on ${label ?? id}`} title="Comment" onClick=${toggle}>💬</button>
    ${draft && html`<div class="comment-box" data-ui><textarea ref=${box} rows="2" aria-label=${`Your comment on ${label ?? id}`} placeholder=${`Comment on ${label ?? id}`} value=${draft.text}
      onInput=${(e) => setDraft({ ...draft, label: label ?? id, text: e.target.value })}></textarea>
      <button type="button" class="quiet" onClick=${() => setDraft(null)}>Remove</button></div>`}
  </${as}></${Path.Provider}>`;
}

export function Md({ text, class: cls = '' }) {
  const out = useMemo(() => marked.parse(String(text ?? '')), [text]);
  return html`<div class=${`md ${cls}`} dangerouslySetInnerHTML=${{ __html: out }}></div>`;
}

/** Markdown on one line, for titles and list entries. */
export function Inline({ text }) {
  const out = useMemo(() => marked.parseInline(String(text ?? '')), [text]);
  return html`<span dangerouslySetInnerHTML=${{ __html: out }}></span>`;
}

export function Fallback({ title, reason, raw }) {
  return html`<div class="fallback" role="note"><strong>${title}</strong><p>${reason}</p>
    ${raw && html`<details><summary>Show the data</summary><pre>${raw}</pre></details>`}</div>`;
}

class Boundary extends Component {
  constructor(p) { super(p); this.state = { error: null, stamp: p.stamp }; }
  static getDerivedStateFromProps(p, s) { return p.stamp !== s.stamp ? { error: null, stamp: p.stamp } : null; }
  componentDidCatch(error) { console.error(error); this.setState({ error }); }
  render({ children, raw, name }, { error }) {
    return error ? html`<${Fallback} title=${`"${name}" could not be drawn`} reason=${error.message} raw=${raw} />` : children;
  }
}

// ── Components by name ──
export const BUILT_IN = ['compare', 'idea', 'plan', 'page', 'text', 'image', 'diagram', 'choice', 'table', 'comment', 'html', 'session-dialog'];
const modules = new Map();
function loadComponent(kind, version) {
  const url = BUILT_IN.includes(kind) ? `./components/${kind}.js` : version ? `./custom/${kind}.js?v=${version}` : null;
  if (!url) return { error: `There is no component called "${kind}".` };
  if (!modules.has(url)) {
    const entry = { waiting: null };
    entry.waiting = import(url).then((m) => { if (typeof m.default !== 'function') throw new Error('it has no default export'); entry.module = m; }, (e) => { entry.error = `Its file could not be loaded: ${e.message}`; })
      .catch((e) => { entry.error = e.message; }).finally(() => { entry.waiting = null; });
    modules.set(url, entry);
  }
  return modules.get(url);
}

/** Draws one `{kind, data}` with the component registered for its kind, or a readable fallback. */
export function Draw({ kind, version = 1, data, title, stamp }) {
  const custom = useSurface((s) => s.components[kind]);
  const [, force] = useState(0);
  const entry = loadComponent(kind, custom);
  const ready = !!(entry.module || entry.error);
  useEffect(() => {
    let on = true;
    // It may have finished loading between the draw and this effect.
    if (!ready) Promise.resolve(entry.waiting).then(() => on && force((n) => n + 1));
    return () => { on = false; };
  }, [entry]);
  const raw = JSON.stringify(data, null, 2);
  const bad = (reason) => html`<${Fallback} title=${title ?? `A "${kind}" that cannot be shown`} reason=${reason} raw=${raw} />`;
  if (entry.error) return bad(entry.error);
  if (!entry.module) return html`<p class="muted">Loading…</p>`;
  const { default: View, check, version: supported = 1 } = entry.module;
  if (version > supported) return bad(`This is version ${version} of "${kind}"; this app draws up to version ${supported}.`);
  let problem;
  try { problem = check?.(data ?? {}); } catch (e) { problem = e.message; }
  if (problem) return bad(problem);
  return html`<${Boundary} stamp=${stamp ?? raw} raw=${raw} name=${kind}><${View} data=${data ?? {}} title=${title} /></${Boundary}>`;
}

/** The `parts` of a layout: a list of `{id, kind, title?, data}`. */
export function Parts({ parts }) {
  if (!parts) return null;
  return parts.map((p) => html`<${Part} key=${p.id} id=${p.id} label=${p.title ?? p.data?.prompt ?? p.id} class="sub">
    ${p.title && html`<h3>${p.title}</h3>`}<${Draw} kind=${p.kind} version=${p.version} data=${p.data} /></${Part}>`);
}

/** For `check`: names what is missing from a list of objects, or returns null. */
export function needList(data, key, fields = ['id'], { optional = false } = {}) {
  const list = data[key];
  if (list === undefined && optional) return null;
  if (!Array.isArray(list)) return `"${key}" must be a list.`;
  for (const [i, e] of list.entries()) for (const f of fields) if (typeof e?.[f] !== 'string' || !e[f]) return `Entry ${i + 1} of "${key}" has no "${f}".`;
  return null;
}
export const checkParts = (data) => needList(data, 'parts', ['id', 'kind'], { optional: true });
