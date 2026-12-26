// Finds ```surface blocks in the markdown of a plan. Anything inside another fence is an example, not an instruction.
import { NAME_RE } from '../shared/names.js';
import { isObject } from './items.js';
const FIELDS = ['surface', 'title', 'items', 'remove', 'order'];
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/;

function readBlock(raw) {
  let v;
  try { v = JSON.parse(raw); } catch (e) { return { error: `not valid JSON: ${e.message}` }; }
  if (!isObject(v)) return { error: 'the block must be a JSON object' };
  const unknown = Object.keys(v).filter((k) => !FIELDS.includes(k));
  if (unknown.length) return { error: `the block has no field ${unknown.map((k) => `"${k}"`).join(', ')}: it can have ${FIELDS.map((k) => `"${k}"`).join(', ')}` };
  if (v.surface !== undefined && !NAME_RE.test(String(v.surface))) return { error: `bad surface name ${JSON.stringify(v.surface)}` };
  if (v.items !== undefined && !isObject(v.items)) return { error: '"items" must be an object keyed by item name' };
  if (v.remove !== undefined && !Array.isArray(v.remove)) return { error: '"remove" must be a list of item names' };
  if (v.order !== undefined && !Array.isArray(v.order)) return { error: '"order" must be a list of item names' };
  if (!Object.keys(v.items ?? {}).length && !v.remove?.length && !v.order && v.title === undefined) return { error: 'the block changes nothing: it has no "items", "remove", "order" or "title"' };
  return { value: v };
}

export function readBlocks(text) {
  const blocks = [];
  let fence = null;
  for (const line of String(text ?? '').split('\n')) {
    const m = FENCE.exec(line);
    if (fence) {
      if (m && m[1][0] === fence.mark[0] && m[1].length >= fence.mark.length && !m[2].trim()) {
        if (fence.surface) blocks.push(readBlock(fence.lines.join('\n')));
        fence = null;
      } else fence.lines.push(line);
    } else if (m) fence = { mark: m[1], surface: m[2].trim() === 'surface', lines: [] };
  }
  if (fence?.surface) blocks.push({ error: 'the block is never closed' });
  return blocks;
}
