// Finds ```surface blocks in the markdown of a plan; `updates.apply` checks what they hold. Anything inside another fence is an example, not an instruction.
import { NAME_RE } from '../shared/names.js';
import { isObject } from './context.js';

export const CHANGES = ['title', 'layout', 'set', 'remove', 'list_order', 'sources', 'needs_you', 'order'];
const FIELDS = ['surface', ...CHANGES];
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/;

function readBlock(raw) {
  let v;
  try { v = JSON.parse(raw); } catch (e) { return { error: `not valid JSON: ${e.message}` }; }
  if (!isObject(v)) return { error: 'the block must be a JSON object' };
  const unknown = Object.keys(v).filter((k) => !FIELDS.includes(k));
  if (unknown.length) return { error: `the block has no field ${unknown.map((k) => `"${k}"`).join(', ')}: it can have ${FIELDS.map((k) => `"${k}"`).join(', ')}` };
  if (v.surface !== undefined && !NAME_RE.test(String(v.surface))) return { error: `bad surface name ${JSON.stringify(v.surface)}` };
  if (!CHANGES.some((k) => v[k] !== undefined)) return { error: `the block changes nothing: it has none of ${CHANGES.map((k) => `"${k}"`).join(', ')}` };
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
