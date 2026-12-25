// The app's one WebSocket to code-conductor: acked frames as the user, and session events in.
// Adapted from code-live's src/ccLink.js. Reconnects with capped backoff; nothing is resent.
import { EventEmitter } from 'node:events';

const fail = (code, message) => Object.assign(new Error(message), { code });

const ACK_TIMEOUT_MS = 10_000;
const BASE_DELAY_MS = 300;
const MAX_DELAY_MS = 8000;

export function createCcLink({ url }) {
  const link = new EventEmitter();
  const wsUrl = `${url.replace(/^http/, 'ws').replace(/\/+$/, '')}/ws`;
  const pending = new Map();
  let ws = null; let stopped = false; let attempt = 0; let n = 0; let timer = null;

  function connect() {
    if (stopped) return;
    const sock = new WebSocket(wsUrl);
    ws = sock;
    let down = false;
    sock.addEventListener('open', () => { attempt = 0; link.emit('open'); });
    sock.addEventListener('message', (m) => {
      let f; try { f = JSON.parse(m.data); } catch (e) { console.error('dropped a frame from code-conductor that is not JSON:', e.message); return; }
      if (f?.t === 'ack') {
        const p = pending.get(f.reqId);
        if (!p) return;
        pending.delete(f.reqId); clearTimeout(p.timer);
        if (f.ok) p.resolve(); else p.reject(fail('REFUSED', `code-conductor refused: ${f.error ?? 'no reason given'}`));
      } else if (f?.t) link.emit('frame', f);
    });
    const onDown = () => {
      if (down) return; down = true;
      if (ws === sock) ws = null;
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(fail('UNSURE', 'the connection to code-conductor dropped before it confirmed')); }
      pending.clear();
      link.emit('close');
      if (!stopped) timer = setTimeout(connect, Math.min(BASE_DELAY_MS * 2 ** attempt++, MAX_DELAY_MS));
    };
    sock.addEventListener('close', onDown);
    sock.addEventListener('error', onDown);
  }

  link.isOpen = () => ws?.readyState === 1;
  link.post = (frame) => { if (link.isOpen()) ws.send(JSON.stringify(frame)); };
  link.request = (frame) => new Promise((resolve, reject) => {
    if (!link.isOpen()) return reject(fail('OFFLINE', 'not connected to code-conductor right now'));
    const reqId = `surface-${++n}`;
    const t = setTimeout(() => { pending.delete(reqId); reject(fail('UNSURE', 'code-conductor did not confirm in time')); }, ACK_TIMEOUT_MS);
    pending.set(reqId, { resolve, reject, timer: t });
    ws.send(JSON.stringify({ ...frame, reqId }));
  });
  link.start = connect;
  link.stop = () => { stopped = true; clearTimeout(timer); ws?.close(); };
  return link;
}
