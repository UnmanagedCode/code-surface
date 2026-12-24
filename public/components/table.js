import { html, needList, useAddress, useDraft } from '../surface.js';
export const check = (d) => needList(d, 'columns', ['id', 'label']) ?? needList(d, 'rows');
const cmp = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true }));
export default function Table({ data, title }) {
  const ref = useAddress();
  const [sort, setSort] = useDraft('ui', `sort:${ref}`);
  const [ticks, setTicks] = useDraft('ticks', ref, { ids: [], rows: [] });
  const name = (r) => String(r.label ?? r[data.columns[0].id] ?? r.id);
  const rows = sort ? [...data.rows].sort((a, b) => cmp(a[sort.col], b[sort.col]) * (sort.down ? -1 : 1)) : data.rows;
  const tick = (r) => {
    const ids = ticks.ids.includes(r.id) ? ticks.ids.filter((x) => x !== r.id) : [...ticks.ids, r.id];
    setTicks(ids.length ? { ref, label: title ?? ref, ids, rows: data.rows.filter((x) => ids.includes(x.id)).map(name) } : null);
  };
  const by = (id) => setSort(sort?.col === id ? (sort.down ? null : { col: id, down: true }) : { col: id, down: false });
  return html`<div class="scroll"><table><thead><tr>${data.tick && html`<th></th>`}
    ${data.columns.map((c) => html`<th key=${c.id} aria-sort=${sort?.col === c.id ? (sort.down ? 'descending' : 'ascending') : 'none'}><button type="button" onClick=${() => by(c.id)}>${c.label}${sort?.col === c.id ? (sort.down ? ' ↓' : ' ↑') : ''}</button></th>`)}<th></th></tr></thead>
    <tbody>${rows.map((r) => html`<${Row} key=${r.id} r=${r} name=${name(r)} data=${data} on=${ticks.ids.includes(r.id)} tick=${() => tick(r)} />`)}</tbody></table></div>`;
}
const show = (v) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
function Row({ r, name, data, on, tick }) {
  const ref = useAddress();
  const at = `${ref}/${r.id}`;
  const [c, setC] = useDraft('comments', at);
  return html`<tr class="row" data-ref=${at} data-label=${name}>${data.tick && html`<td><input type="checkbox" aria-label=${`Tick ${name}`} checked=${on} onClick=${tick} /></td>`}
      ${data.columns.map((col) => html`<td key=${col.id} class=${typeof r[col.id] === 'number' ? 'num' : ''}>${show(r[col.id])}</td>`)}
      <td class="act"><button type="button" class="comment-btn inline ${c ? 'on' : ''}" data-ui aria-label=${`Comment on ${name}`} onClick=${() => setC(c ? (c.text ? c : null) : { ref: at, label: name, text: '' })}>💬</button></td></tr>
    ${c && html`<tr data-ui><td colspan=${data.columns.length + 2}><textarea rows="2" aria-label=${`Your comment on ${name}`} placeholder=${`Comment on ${name}`} value=${c.text} onInput=${(e) => setC({ ...c, text: e.target.value })}></textarea></td></tr>`}`;
}
