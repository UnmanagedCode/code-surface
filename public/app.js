import { actions, Component, Draw, drafts, Fallback, getState, html, Part, render, setState, useDraft, useEffect, usePending, useRef, useState, useSurface } from './surface.js';
import { openStream } from './stream.js';

const params = new URLSearchParams(location.search);
const name = params.get('s') ?? '';
const post = async (p, body) => {
  const r = await fetch(`api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface: name, ...body }) });
  const v = await r.json().catch(() => ({ error: `The app answered ${r.status}.` }));
  if (!r.ok) throw new Error(v.error ?? `The app answered ${r.status}.`);
  return v;
};

// Only an item whose own data or component changed is drawn again.
class Item extends Component {
  shouldComponentUpdate(n) { return n.item.stamp !== this.props.item.stamp || n.name !== this.props.name; }
  render({ name: id, item }) {
    return html`<${Part} id=${id} label=${item.title ?? id} as="section" class=${`item kind-${item.kind ?? 'broken'}`}>
      ${item.title && html`<h2>${item.title}</h2>`}
      ${item.error ? html`<${Fallback} title=${`"${id}" cannot be shown`} reason=${item.error} raw=${item.raw} />`
        : html`<${Draw} kind=${item.kind} version=${item.version} data=${item.data} title=${item.title} stamp=${item.stamp} />`}
    </${Part}>`;
  }
}

function Dialog({ session, close }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && close(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  // `in` is ignored by cc. It keeps this URL different from every page around it: a browser blanks a frame that repeats an ancestor's URL.
  return html`<aside class="dialog" role="dialog" aria-label="Session"><header><strong>Session ${session}</strong><button type="button" onClick=${close}>Close</button></header>
    <iframe title="Session" src=${`../../../../?focus=${encodeURIComponent(session)}&in=surface`}></iframe></aside>`;
}

const when = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function Composer({ point, setPoint, error, setError }) {
  const p = usePending();
  const s = useSurface((x) => ({ sent: x.sent, closed: x.closed, problem: x.problem }));
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const extras = [...p.answers.map((a) => ['answers', a, `Answer: ${promptOf(a.ref)}`]), ...p.comments.map((c) => ['comments', c, `On ${c.quote ? `“${c.quote}”` : c.label}`]),
    ...p.ticks.map((t) => ['ticks', t, `Ticked: ${t.rows.join(', ')}`]), ...p.fields.map((f) => ['fields', f, `${f.label}: ${f.value}`])];
  const empty = !p.text.trim() && !extras.length;
  const send = async () => { if (empty || busy) return; setBusy(true); try { await actions.submit(); setOpen(false); } finally { setBusy(false); } };
  useEffect(() => { if (error) setOpen(true); }, [error]);
  return html`<footer class="composer">
    ${error && html`<div class="alert" role="alert">${error}<button type="button" class="quiet" onClick=${() => setError(null)}>Dismiss</button></div>`}
    ${s.sent && html`<p class="sent" role="status">Sent ${when(s.sent.at)}. Waiting for the next update.</p>`}
    ${open && extras.length > 0 && html`<ul class="tray">${extras.map(([section, v, label]) => html`<li key=${section + v.key}><span>${label}</span>
      ${section === 'comments' && html`<textarea rows="1" aria-label=${`Edit: ${label}`} value=${v.text} onInput=${(e) => drafts.set('comments', v.key, { ...drafts.get('comments', v.key), text: e.target.value })}></textarea>`}
      <button type="button" class="quiet" aria-label=${`Remove: ${label}`} onClick=${() => drafts.set(section, v.key, null)}>Remove</button></li>`)}</ul>`}
    <div class="bar">
      <button type="button" class=${point ? 'on' : ''} aria-pressed=${point} title="Tap anything to comment on it" onClick=${() => setPoint(!point)}>${point ? 'Tap something…' : '💬 Point'}</button>
      <textarea rows="1" id="prompt" aria-label="Message to the conductor" placeholder="Message the conductor" value=${p.text} onInput=${(e) => drafts.setText(e.target.value)}
        onKeyDown=${(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }}></textarea>
      ${extras.length > 0 && html`<button type="button" class="count" aria-expanded=${open} onClick=${() => setOpen(!open)}>${extras.length} to send</button>`}
      <button type="button" class="primary" disabled=${empty || busy || s.closed} onClick=${send}>${busy ? 'Sending…' : 'Send'}</button>
    </div></footer>`;
}
const promptOf = (ref) => document.querySelector(`[data-ref="${CSS.escape(ref)}"] legend`)?.textContent ?? ref;

function App() {
  const s = useSurface((x) => x && { ...x, questions: null, plans: null });
  const [online, setOnline] = useState(true);
  const [failed, setFailed] = useState(null);
  const [error, setError] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [point, setPoint] = useState(false);
  const pointing = useRef(false); pointing.current = point;

  useEffect(() => {
    actions.openSession = setDialog;
    actions.submit = async (plan) => {
      const sent = drafts.pending();
      setError(null);
      try {
        await post('submit', { submitId: attempt(sent, plan), ...sent, plan });
        lastAttempt = null;
        drafts.clearSent(sent);
      } catch (e) { setError(e instanceof TypeError ? 'The app could not be reached. What you wrote is still here; sending it again will not send it twice.' : e.message); }
    };
    let on = true;
    const start = () => post('open', { session: params.get('session') }).then(() => openStream(`events?s=${encodeURIComponent(name)}`, { onState: setState, onStatus: setOnline }), (e) => {
      if (!on) return; setFailed(e.message); setTimeout(() => on && start(), 3000);
    }).then(() => setFailed((f) => (getState() ? null : f)));
    start();
    // Point mode: the next tap names the element under it instead of using it.
    const onClick = (e) => {
      if (!pointing.current || e.target.closest('[data-ui], footer, .dialog, .top')) return;
      const host = e.target.closest('[data-ref]');
      e.preventDefault(); e.stopPropagation();
      if (!host) return;
      const { ref, label } = host.dataset;
      const quote = (e.target === host ? '' : (e.target.getAttribute('alt') || e.target.textContent || e.target.tagName.toLowerCase())).replace(/\s+/g, ' ').trim().slice(0, 80);
      const key = quote && quote !== label ? `${ref}#${quote}` : ref;
      if (!drafts.get('comments', key)) drafts.set('comments', key, { ref, label, ...(key === ref ? {} : { quote }), text: '' });
      setPoint(false);
      setPointed(key);
    };
    document.addEventListener('click', onClick, true);
    return () => { on = false; document.removeEventListener('click', onClick, true); };
  }, []);
  const [pointed, setPointed] = useState(null);

  if (!s) return html`<main class="empty"><p>${failed ?? 'Loading…'}</p></main>`;
  return html`<div class=${`shell ${point ? 'pointing' : ''}`}>
    <header class="top"><h1>${s.title}</h1>
      ${!online && html`<span class="tag warn">Reconnecting…</span>`}
      ${s.session && html`<button type="button" onClick=${() => setDialog(dialog ? null : s.session)}>Session</button>`}
      ${s.closed ? html`<button type="button" class="primary" onClick=${() => post('reopen').catch((e) => setError(e.message))}>Reopen</button>`
        : html`<button type="button" onClick=${() => post('close').catch((e) => setError(e.message))}>Close surface</button>`}</header>
    <main>
      ${s.closed && html`<p class="banner">You closed this surface. The conductor is no longer reminded to update it. Reopen it to send.</p>`}
      ${s.problem && html`<p class="banner">${s.problem}</p>`}
      ${s.error && html`<p class="banner">${s.error}</p>`}
      ${s.notice && html`<p class="banner notice" role="status">${s.notice.message} <button type="button" class="link" onClick=${() => setDialog(s.session)}>Open the session</button></p>`}
      ${s.blockError && html`<${Fallback} title="The conductor's last block could not be read" reason=${s.blockError.message} raw=${s.blockError.raw} />`}
      ${s.order.map((id) => html`<${Item} key=${id} name=${id} item=${s.items[id]} />`)}
      ${!s.order.length && html`<p class="muted">Nothing here yet. What the conductor puts on this surface appears here.</p>`}
    </main>
    ${pointed && html`<${PointedBox} key=${pointed} id=${pointed} close=${() => setPointed(null)} />`}
    <${Composer} point=${point} setPoint=${setPoint} error=${error} setError=${setError} />
    ${dialog && html`<${Dialog} session=${dialog} close=${() => setDialog(null)} />`}
  </div>`;
}

// One id per content: pressing Send again after a lost reply is recognised as the same submit.
let lastAttempt = null;
function attempt(sent, plan) {
  const content = JSON.stringify([sent, plan]);
  if (lastAttempt?.content !== content) lastAttempt = { content, id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}` };
  return lastAttempt.id;
}

function PointedBox({ id, close }) {
  const box = useRef();
  const [c, setC] = useDraft('comments', id);
  useEffect(() => { box.current?.focus(); }, []);
  if (!c) return null;
  // Judged from the draft itself, not from what was last drawn: this must never drop typed text.
  const done = () => { if (!drafts.get('comments', id)?.text.trim()) setC(null); close(); };
  return html`<div class="pointed" data-ui><strong>On ${c.quote ? `“${c.quote}” in ${c.label}` : c.label}</strong>
    <textarea ref=${box} rows="3" aria-label="Your comment" value=${c.text} onInput=${(e) => setC({ ...c, text: e.target.value })}></textarea>
    <button type="button" class="primary" onClick=${done}>Done</button></div>`;
}

document.title = name || 'Surface';
if (name) { drafts.load(name); render(html`<${App} />`, document.getElementById('app')); } else {
  fetch('api/surfaces').then((r) => r.json()).then((list) => render(html`<main class="empty"><h1>Surfaces</h1>${list.length ? list.map((x) => html`<p><a href=${`?s=${x.name}`}>${x.title}</a></p>`) : html`<p>There are none yet.</p>`}</main>`, document.getElementById('app')));
}
