// Requests to code-conductor's HTTP API.
import { refusal } from './refusals.js';

/** This plugin's id: with it, cc records a message as sent by the plugin or from its page. */
export const PLUGIN_ID = 'code-surface';
/** How long cc may take to confirm a reminder. */
export const REMIND_TIMEOUT_MS = 10_000;

/** `mcpUrl`: where its tools are called. */
export function createCc({ ccUrl, mcpUrl }) {
  /** Null when there is no such thing. */
  async function get(p) {
    let r;
    try { r = await fetch(`${ccUrl}${p}`, { signal: AbortSignal.timeout(8000) }); } catch (e) { throw refusal('OFFLINE', `code-conductor could not be reached: ${e.message}`); }
    if (r.status === 404) return null;
    if (!r.ok) throw refusal('OFFLINE', `code-conductor answered ${r.status}`);
    return r.json();
  }
  /** Where a project, or one of its worktrees, is: `{system, remoteId, path}`, or null. */
  async function locate(project, worktree) {
    const base = `/api/projects/${encodeURIComponent(project)}`;
    const at = await get(`${base}/location`);
    if (!at || !worktree) return at && { system: at.system, remoteId: at.remoteId, path: at.path };
    const list = await get(`${base}/worktrees`);
    const w = (Array.isArray(list) ? list : list?.worktrees ?? []).find((x) => x.worktreeName === worktree);
    return w ? { system: at.system, remoteId: at.remoteId, path: w.worktreePath } : null;
  }
  /** Runs a read-only command on another system: `{code, stdout}` as bytes. */
  async function exec(place, argv, { maxOutputBytes, timeoutMs = 20_000 }) {
    let r; let out = null;
    try {
      r = await fetch(`${ccUrl}/api/exec`, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs + 5000),
        body: JSON.stringify({ system: place.system, cwd: '/', argv, encoding: 'base64', timeoutMs, maxOutputBytes, ...(place.remoteId != null ? { remoteId: place.remoteId } : {}) }) });
      out = await r.json();
    } catch (e) { throw refusal('OFFLINE', `code-conductor could not be reached: ${e.message}`); }
    if (r.status !== 200) throw refusal('UNREACHABLE', `${place.system} could not run the command (${out?.code ?? r.status}: ${out?.error ?? 'no reason given'})`);
    return { code: out.exitCode, stdout: Buffer.from(out.stdout ?? '', 'base64') };
  }
  /** The rows of all sessions. */
  async function sessions() {
    const rows = await get('/api/instances');
    if (!rows) throw refusal('OFFLINE', 'code-conductor does not list its sessions');
    return rows;
  }
  /** The latest events of a running session, `limit` of them at most. */
  async function events(id, limit) {
    const r = await get(`/api/instances/${id}/events${limit ? `?limit=${limit}` : ''}`);
    if (!r) throw refusal('SESSION', 'The conductor session is not running.');
    return r.events;
  }
  /** A page of them, as cc pages back: `{events, hasMore, nextBefore}`, the latest ones without `before`. */
  async function page(id, before) {
    const r = await get(`/api/instances/${id}/events?limit=500${before === undefined ? '' : `&before=${before}`}`);
    if (!r) throw refusal('SESSION', 'The conductor session is not running.');
    return r;
  }
  /** Sends the session a message as this plugin's own. Code `UNSURE`: it may have arrived, so it must not be sent again. */
  async function sendAsPlugin(sessionId, text) {
    let r; let out;
    try {
      r = await fetch(`${mcpUrl}/tools/send_prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(REMIND_TIMEOUT_MS), body: JSON.stringify({ sessionId, text, plugin: PLUGIN_ID }) });
      out = await r.json();
    } catch (e) { throw refusal('UNSURE', `code-conductor did not confirm it: ${e.message}`); }
    if (!r.ok || out?.ok === false) throw refusal('REFUSED', `code-conductor refused: ${out?.reason ?? out?.code ?? r.status}`); // a refusal of the tool itself is a 200
  }
  return { sessions, events, page, locate, exec, sendAsPlugin };
}
