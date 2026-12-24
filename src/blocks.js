// Finds ```surface blocks and the "no change" line in a conductor's markdown (a reply or a plan).
// Anything inside another fence is an example, not an instruction.
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NO_CHANGE = /^\s*\[surface: no change\]\s*$/i;
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/;

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function readBlock(raw) {
  let v;
  try { v = JSON.parse(raw); } catch (e) { return { error: `not valid JSON: ${e.message}`, raw }; }
  if (!isObject(v)) return { error: 'the block must be a JSON object', raw };
  if (v.surface !== undefined && !NAME_RE.test(String(v.surface))) return { error: `bad surface name ${JSON.stringify(v.surface)}`, raw };
  if (v.items !== undefined && !isObject(v.items)) return { error: '"items" must be an object keyed by item name', raw };
  if (v.remove !== undefined && !Array.isArray(v.remove)) return { error: '"remove" must be a list of item names', raw };
  if (v.order !== undefined && !Array.isArray(v.order)) return { error: '"order" must be a list of item names', raw };
  const bad = [...Object.keys(v.items ?? {}), ...(v.remove ?? [])].find((n) => !validItemName(n));
  if (bad === 'surface') return { error: 'the item name "surface" is reserved: surface.json describes the surface itself. Use another name', raw };
  if (bad !== undefined) return { error: `bad item name ${JSON.stringify(bad)}: use lower-case letters, digits and dashes`, raw };
  if (!Object.keys(v.items ?? {}).length && !v.remove?.length && !v.order && v.title === undefined) return { error: 'the block changes nothing: it has no "items", "remove", "order" or "title"', raw };
  return { value: v, raw };
}

export const validItemName = (n) => typeof n === 'string' && NAME_RE.test(n) && n !== 'surface';

export function parseMarkdown(text) {
  const blocks = [];
  let noChange = false;
  let fence = null;
  for (const line of String(text ?? '').split('\n')) {
    const m = FENCE.exec(line);
    if (fence) {
      if (m && m[1][0] === fence.mark[0] && m[1].length >= fence.mark.length && !m[2].trim()) {
        if (fence.surface) blocks.push(readBlock(fence.lines.join('\n')));
        fence = null;
      } else fence.lines.push(line);
    } else if (m) fence = { mark: m[1], surface: m[2].trim() === 'surface', lines: [] };
    else if (NO_CHANGE.test(line)) noChange = true;
  }
  if (fence?.surface) blocks.push({ error: 'the block is never closed', raw: fence.lines.join('\n') });
  return { blocks, noChange };
}
