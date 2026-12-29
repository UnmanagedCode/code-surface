// Components and templates to use again: those the user saved, for one project or for all, and the built-in ones.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BUILT_IN, COMPONENT_RE, componentOf, isBuiltIn, kindOf, NAME_RE } from '../shared/names.js';
import { change, isObject } from './context.js';
import { componentsIn, hash } from './items.js';
import { refusal } from './refusals.js';
import { readJson, writeAtomic } from './store.js';
import { exampleProblems, formOf, idLists, keyedEntries, toSave } from './template.js';
import { exportsOf, usesOf } from './workshop/compile.js';
import { toBuild } from './workshop/index.js';

const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
/** A project name is also a directory name in the library. */
const PROJECT_RE = /^(?!\.+$)[^/\\]+$/;
/** An entry whose description can name a file beside it: `{dir}` there stands for its directory. */
const withDir = (dir, e) => ({ ...e, description: e.description.replaceAll('{dir}', () => dir) });
const PLURAL = { component: 'components', template: 'templates' };

/** `abouts`: built-in component → `{description, example, keyed?}`; `shippedDir` holds the components and templates that come with the plugin, `srcDir` the source of what components import. */
export function createLibrary({ dataDir, shippedDir, srcDir, abouts, store, surfaces, updates, workshop, cc }) {
  const root = path.join(dataDir, 'library');
  const scopeDir = (project) => (project ? path.join(root, 'projects', project) : path.join(root, 'all'));

  /** A source of the page as a component of an agent can have it: `@surface/ui` holds what these files hold. */
  const sourceOf = (f) => fs.readFileSync(path.join(srcDir, f), 'utf8').replace(/@\/(lib\/utils|components\/ui\/[\w-]+)/g, '@surface/ui');
  /** The kinds whose source is shown: they import only what an agent's component may. */
  const shown = Object.fromEntries(['MessageBar', 'TopStrip'].map((n) => [n, sourceOf(`components/${n}.tsx`)]));

  const imported = [...fs.readdirSync(path.join(srcDir, 'components/ui')).map((f) => ['ui', `components/ui/${f}`]), ['kit', 'runtime/kit.tsx']].map(([type, f]) => {
    const source = sourceOf(f);
    const names = exportsOf(source);
    return { type, name: path.basename(f, '.tsx'), scope: 'built-in', description: names.join(', '), names, source };
  });

  function saved(type, name, project) {
    const dir = path.join(scopeDir(project), PLURAL[type], name);
    const newest = dirs(dir).map(Number).filter((n) => n > 0).sort((a, b) => b - a)[0];
    if (!newest) return null;
    const own = path.join(dir, `${newest}`); const e = readJson(path.join(own, 'entry.json'));
    const components = Object.fromEntries(e.components.map((n) => [n, fs.readFileSync(path.join(own, `${n}.tsx`), 'utf8')]));
    return withDir(own, { ...e, type, name, scope: project ? 'project' : 'all', components });
  }
  /** A component that comes with the plugin, in the form of a saved one. With an `example` of null it draws no kind and only gives its parts. */
  function shipped(name) {
    const dir = path.join(shippedDir, PLURAL.component, name);
    if (!COMPONENT_RE.test(name) || !fs.existsSync(path.join(dir, 'component.json'))) return null;
    return withDir(dir, { type: 'component', name, scope: 'built-in', ...readJson(path.join(dir, 'component.json')), components: { [name]: fs.readFileSync(path.join(dir, `${name}.tsx`), 'utf8') } });
  }
  function builtIn(type, name) {
    if (type === 'component') return shipped(name) ?? (isBuiltIn(name) && abouts[name] ? { type, name, scope: 'built-in', ...abouts[name], components: shown[name] ? { [name]: shown[name] } : {} } : null);
    const dir = path.join(shippedDir, PLURAL.template, name);
    if (!NAME_RE.test(name) || !fs.existsSync(path.join(dir, 'template.json'))) return null;
    return withDir(dir, { type, name, scope: 'built-in', ...readJson(path.join(dir, 'template.json')), guide: fs.readFileSync(path.join(dir, 'guide.md'), 'utf8'), components: {} });
  }
  /** What a kind says of the keys of its entries, for `keyedEntries`. */
  const keyedOf = (kind) => (isBuiltIn(componentOf(kind)) ? abouts[componentOf(kind)]?.keyed : null);
  /** The first of that name: the project's, then the one for all projects, then the built-in one. */
  const find = (type, name, project) => (project ? saved(type, name, project) : null) ?? saved(type, name, null) ?? builtIn(type, name);
  const names = (type, project) => new Set([...(project ? dirs(path.join(scopeDir(project), PLURAL[type])) : []), ...dirs(path.join(scopeDir(null), PLURAL[type])), ...dirs(path.join(shippedDir, PLURAL[type])), ...(type === 'component' ? BUILT_IN.filter((n) => abouts[n]) : [])]);

  /** `source`: whether a kind is to come with its source, which is long. A component that draws none is nothing without it. */
  function inFull(e, source) {
    if (e.type === 'component') return { type: e.type, name: kindOf(e.name), scope: e.scope, description: e.description, format: e.example ? JSON.stringify(e.example, null, 2) : '', guide: '', source: e.example && !source ? '' : e.components[e.name] ?? '' };
    if (e.type !== 'template') return { type: e.type, name: e.name, scope: e.scope, description: e.description, format: '', guide: '', source: e.source };
    const lines = (v, line) => Object.entries(v).map(line).join('\n');
    const lists = idLists(e.context); const keyed = keyedEntries(e.layout, e.context, keyedOf);
    return { type: e.type, name: e.name, scope: e.scope, description: e.description, format: lines(e.context, ([n, x]) => `${n} = ${formOf([x], lists, false, keyed)}`), guide: e.guide, source: lines(e.layout, ([n, node]) => `${n}: ${JSON.stringify(node)}`) };
  }
  /** What a match says in full, after its first line. */
  function body(h) {
    if (h.type === 'template') return ['Its layout:', h.source, 'To "set":', h.format, '', h.guide];
    const from = h.type === 'component' ? `components/${componentOf(h.name)}` : h.type;
    if (!h.format) return [`Import from '@surface/${from}'. Source:`, h.source];
    return [`Give it data like this, with {"kind": "${h.name}", "bind": "<path>"}:`, h.format, ...(h.source ? ['', 'Source:', h.source] : [])];
  }
  const outcome = (s, text) => surfaces.update(s, (st) => { st.outcomes = [...(st.outcomes ?? []), text].slice(-20); });

  const library = {
    find, keyedOf,
    /** A component and those it uses, saved on its own or one that comes with the plugin: name → source. Null when there is none. */
    component(name, project) {
      return ((project ? saved('component', name, project) : null) ?? saved('component', name, null) ?? shipped(name))?.components ?? null;
    },
    async checkProject(name) { if (!PROJECT_RE.test(name) || !await cc.locate(name)) throw refusal('INVALID', `There is no project "${name}".`); },
    takeOutcomes(s) { const { outcomes = [] } = store.state(s); if (outcomes.length) surfaces.update(s, (st) => { st.outcomes = []; }); return outcomes; },
    search({ query, name, project, source }, surface) {
      const scope = project ?? (surface ? store.meta(surface).project : null);
      if (scope && !PROJECT_RE.test(scope)) throw refusal('INVALID', 'That is no project name.');
      if (name) {
        const hits = [find('template', name, scope), find('component', /^[A-Z]/.test(name) ? name : componentOf(name), scope), ...imported.filter((e) => e.name === kindOf(name) || e.names.includes(name))].filter(Boolean).map((e) => inFull(e, source === true));
        if (!hits.length) throw refusal('INVALID', `There is no template or component "${name}".`);
        const text = hits.map((h) => [`${h.type} ${h.name} (${h.scope}): ${h.description}`, ...body(h)].join('\n')).join('\n\n');
        return { structured: { matches: hits }, text };
      }
      const wanted = String(query ?? '').toLowerCase().split(/\W+/).filter((w) => w.length > 2);
      const all = ['template', 'component'].flatMap((type) => [...names(type, scope)].map((n) => find(type, n, scope)).filter(Boolean)).concat(imported);
      const scored = all.map((e) => { const text = `${e.name} ${kindOf(e.name)} ${e.description} ${e.guide ?? ''}`.toLowerCase(); return { e, score: wanted.filter((w) => text.includes(w)).length }; });
      const hits = scored.filter((x) => !wanted.length || x.score).sort((a, b) => b.score - a.score).map(({ e }) => ({ type: e.type, name: e.type === 'component' ? kindOf(e.name) : e.name, scope: e.scope, description: e.description, format: '', guide: '', source: '' }));
      return { structured: { matches: hits }, text: hits.map((h) => `${h.type} ${h.name} (${h.scope}): ${h.description}`).join('\n') || 'Nothing matches. Leave out the query to see everything.' };
    },

    /** Puts a proposal on the surface, once its example has been drawn, if it has one. */
    async propose(s, a) {
      const problems = []; const bad = (at, message) => problems.push({ at, message });
      const meta = store.meta(s);
      if (a.project !== undefined) await library.checkProject(a.project);
      if (!a.description?.trim()) bad('description', 'Say what it is for: that is how it is found again.');
      let example = null; let parts; let sources = {}; let layout; let context; let made = new Map(); let name = a.name;
      const take = (n) => { if (sources[n] || !meta.components[n]) return; sources[n] = store.componentSource(s, n, meta.components[n]); usesOf(sources[n]).forEach(take); };
      if (a.type === 'component') {
        if (!/^[A-Z]/.test(name)) name = componentOf(name);
        if (!meta.components[name]) bad('name', `The surface has no component "${name}" of its own.`);
        else take(name);
      } else {
        if (!NAME_RE.test(name)) bad('name', 'A template name is lower-case letters, digits and dashes.');
        if (!a.guide?.trim()) bad('guide', 'A template needs a guide: when it fits, what to ask first, how to update it, when it is done.');
        if (a.layout !== undefined && !isObject(a.layout)) bad('layout', '"layout" must be an object: item name → what is to differ from the surface\'s, or null to leave the item out.');
        layout = toSave(meta.layout, store.read(s).order, isObject(a.layout) ? a.layout : {});
        if (!Object.keys(layout).length) bad('layout', 'A template needs a layout, and there is no item to save.');
        if (a.context !== undefined && !isObject(a.context)) bad('context', '"context" must be an object: context path → example data for the layout.');
        const example = change({}, {}, { set: isObject(a.context) ? a.context : {} }, () => null); ({ context } = example);
        const tried = exampleProblems(layout, context); ({ made } = tried); problems.push(...example.problems, ...tried.problems);
        componentsIn([layout, ...[...made.values()].map((r) => r.item)]).forEach(take);
      }
      const fail = () => refusal('INVALID', `Nothing was proposed.\n${problems.map((p) => `- ${p.where ?? p.at}: ${p.message}`).join('\n')}`, { problems: problems.map(({ takes: _, ...p }) => p) });
      if (problems.length) throw fail();
      const versions = Object.fromEntries(Object.keys(sources).map((n) => [n, meta.components[n]]));
      const build = toBuild(versions, (n) => sources[n]);
      const known = Object.keys(meta.components);
      // A file without a default export draws no kind: it gives its parts to other components, and there is nothing to show of it.
      if (a.type === 'component' && !exportsOf(sources[name]).includes('default')) parts = exportsOf(sources[name]);
      else if (a.type === 'component') {
        example = a.example;
        if (!example) example = (await workshop.tryOut({ components: build, known })).abouts[name]?.example;
        if (!isObject(example)) { bad('example', `Give example data, here or as "about.example" in ${name}.tsx.`); throw fail(); }
        example = { kind: kindOf(name), data: example };
      }
      const items = parts ? [] : a.type === 'component' ? [{ address: name, spec: example, versions }] : [...made].filter(([, r]) => !r.waiting).map(([address, r]) => ({ address, spec: r.item, versions }));
      problems.push(...(await workshop.tryOut({ components: build, known, items })).problems);
      if (problems.length) throw fail();

      const content = { type: a.type, name, description: a.description.trim(), project: a.project ?? null, components: versions, ...(a.type === 'component' ? { example, ...(parts ? { parts } : {}) } : { layout, context, guide: a.guide }) };
      for (const p of store.proposals(s)) if (p.type === a.type && p.name === name) store.removeProposal(s, p.id);
      const id = crypto.randomUUID().slice(0, 8);
      store.putProposal(s, { id, at: Date.now(), hash: hash(content), ...content });
      const broken = await updates.prepare(s);
      if (broken.length) surfaces.tell(s, broken);
      const shows = Object.entries(store.read(s).items).some(([n, item]) => componentsIn(item).includes('SaveOffer')
        || Object.entries(store.record(s, n).components).some(([c, version]) => usesOf(store.componentSource(s, c, version)).includes('SaveOffer')));
      const unseen = shows ? '' : 'no item of kind `save-offer` is on the surface. Put one there with update_surface, such as "layout": {"offers": {"kind": "save-offer"}}.';
      return { structured: { proposal: id, ...(unseen ? { problems: [`The user does not see the proposal: ${unseen}`] } : {}) },
        text: `Offered (${id})${unseen ? `, but the user does not see it: ${unseen}` : '.'} Whether the user saved it comes with a later tool answer.` };
    },
    /** The user pressed Save on exactly this. The only way into the library. */
    save(s, { id, hash: seen }) {
      const p = [store.proposal(s, String(id)), ...store.proposals(s)].find((x) => x?.hash === seen); // the same offer made again is still that offer
      if (!p) throw refusal('STALE', 'The proposal changed. Nothing was saved.');
      const dir = path.join(scopeDir(p.project), PLURAL[p.type], p.name);
      const n = Math.max(0, ...dirs(dir).map(Number).filter(Number.isInteger)) + 1;
      const names_ = Object.keys(p.components);
      const tmp = path.join(dir, `.${n}.${process.pid}`);
      for (const c of names_) writeAtomic(path.join(tmp, `${c}.tsx`), store.componentSource(s, c, p.components[c]));
      writeAtomic(path.join(tmp, 'entry.json'), JSON.stringify({ savedAt: Date.now(), description: p.description, components: names_, ...(p.type === 'component' ? { example: p.example?.data ?? null } : { layout: p.layout, context: p.context, guide: p.guide }) }, null, 2));
      fs.renameSync(tmp, path.join(dir, `${n}`));
      store.removeProposal(s, p.id);
      outcome(s, `the user saved the ${p.type} ${p.name} for ${p.project ? `the project ${p.project}` : 'all projects'}.`);
    },
    dismiss(s, { id }) {
      const p = store.proposal(s, String(id));
      if (!p) return;
      store.removeProposal(s, p.id);
      outcome(s, `the user did not want to save the ${p.type} ${p.name}.`);
    },
  };
  return library;
}
