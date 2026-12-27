// Items written as they are shown, for the tests and the harness, as the update that lays them out.
const isFile = (v) => !!v?.file?.path && Object.keys(v).every((k) => k === 'id' || k === 'file');
/** Items as they are shown, `{kind, title?, data?, needs_you?}`, or null, as an update that lays each out and puts its data in the context under its name.
 *  What `r.file` gives stands for the content of that file: as an item, as a value in its data, or as an entry of a list there. */
export function sent(items, more = {}) {
  const out = { layout: {}, set: {}, sources: {}, needs_you: {} };
  const without = (at, v) => {
    if (Array.isArray(v)) return v.flatMap((e) => (isFile(e) ? (out.sources[`${at}/${e.id}`] = { file: e.file }, []) : [without(`${at}/${e?.id}`, e)]));
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (isFile(x) ? (out.sources[`${at}/${k}`] = { file: x.file }, []) : [[k, without(`${at}/${k}`, x)]])));
  };
  for (const [name, item] of Object.entries(items ?? {})) {
    if (isFile(item)) { out.layout[name] = { bind: name }; out.sources[name] = { file: item.file }; out.needs_you[name] = false; continue; }
    if (!item || typeof item !== 'object') { out.layout[name] = item; continue; }
    const { data, needs_you: marks = false, ...node } = item; out.needs_you[name] = marks;
    // One key that waits for its file makes the item wait.
    const bind = data && Object.values(data).some(isFile) ? Object.fromEntries(Object.keys(data).map((k) => [k, `${name}/${k}`])) : name;
    out.layout[name] = data === undefined ? node : { ...node, bind };
    if (data !== undefined) out.set[name] = without(name, data);
  }
  return { ...Object.fromEntries(Object.entries(out).filter(([, v]) => Object.keys(v).length)), ...more };
}
