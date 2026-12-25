// Requests to code-conductor's HTTP API.
import { refusal } from './refusals.js';

export function createCc(ccUrl) {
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
  return { get, locate, exec };
}
