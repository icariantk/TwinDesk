// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin that's off isn't in the window's memory either (shared/plugin-ui.js, the host's pageQuery):
//   positive  the window loads the window scripts of the plugins that are on, in order; turned on, it loads again at
//             once with that one on, and says which were turned on so their tabs slide in after the load
//             (shared/ui-plugin-moves.js replays it); turned off, it loads again without it once its tabs have folded
//             away; the host's query says which are on (wanted: plugins.json, known before they start)
//   negative  one that's off loads nothing (scripts or styles); a state that changes nothing, a plugin without window
//             scripts, one not in the query, or a state without plugins never loads the window again; turned off and
//             back on before it went: nothing; a stale or broken replay is ignored
// Run with: node shared/test/plugin-window-load.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { PluginHost } = require('../plugin-host.js');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'plugin-ui.js'), 'utf8');
const MOVES = fs.readFileSync(path.join(__dirname, '..', 'ui-plugin-moves.js'), 'utf8');

function storage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}

// The window: its query's plugins, document.write, a location, timers, the state.
function windowWith(pages) {
  const w = { written: [], replaced: [], timers: [], session: storage() };
  let listener = null;
  const ctx = {
    console, URLSearchParams, JSON, Date, Set, Map,
    document: { currentScript: { src: 'file:///app/shared/plugin-ui.js' }, write: (x) => w.written.push(x) },
    location: { search: '?language=en&plugins=' + encodeURIComponent(JSON.stringify(pages)) + '&look=glass', pathname: '/app/linux/app.html', hash: '', replace: (u) => w.replaced.push(u) },
    sessionStorage: w.session,
    setTimeout: (fn, ms) => { w.timers.push({ fn, ms }); return w.timers.length; },
    clearTimeout: (t) => { if (t && w.timers[t - 1]) w.timers[t - 1].fn = null; },
  };
  ctx.window = ctx;
  ctx.macshare = { onState: (fn) => { listener = fn; } };
  vm.runInNewContext(SRC, ctx);
  w.ctx = ctx;
  w.state = (list) => listener({ plugins: { list } });
  w.raw = (st) => listener(st);
  w.run = (ms = Infinity) => { for (const t of w.timers.splice(0)) if (t.fn && t.ms <= ms) t.fn(); else if (t.fn) w.timers.push(t); };
  w.queryOf = (u) => JSON.parse(new URLSearchParams(u.slice(u.indexOf('?'))).get('plugins'));
  return w;
}

const PAGES = [
  { id: 'ping', title: 'Ping', icon: 'link', desc: '', bundled: true }, // a page drawn from data: no window scripts
  { id: 'drop', page: false, ui: ['ui.js', 'ui.css'], on: true },
  { id: 'rezume', page: false, ui: ['ui.js'], on: false },
  { id: 'messages', page: false, ui: ['ui.js'], on: true },
];
const row = (id, on) => ({ id, on, running: on });

{
  const w = windowWith(PAGES);
  // Positive: only the ones that are on, in order; negative: the one that's off, nothing.
  assert.deepStrictEqual(w.written, [
    '<script src="file:///app/shared/plugins/drop/ui.js"></script>',
    '<link rel="stylesheet" href="file:///app/shared/plugins/drop/ui.css">',
    '<script src="file:///app/shared/plugins/messages/ui.js"></script>',
  ]);
  assert.deepStrictEqual([...w.ctx.TdPlugin.loaded], ['drop', 'messages']);

  // Negative: as loaded (and a plugin without window scripts changing) — nothing.
  w.state([row('ping', false), row('drop', true), row('rezume', false), row('messages', true)]);
  w.state([row('ping', true), row('drop', true), row('rezume', false), row('messages', true), row('stranger', true)]);
  w.run();
  assert.deepStrictEqual(w.replaced, []);
  // Negative: a state without plugins, or none.
  w.raw({});
  w.raw(null);
  w.run();
  assert.deepStrictEqual(w.replaced, []);

  // Positive: turned on — loads again at once, with it on, and says so for the slide-in.
  w.state([row('drop', true), row('rezume', true), row('messages', true)]);
  w.run(0);
  assert.strictEqual(w.replaced.length, 1);
  const q = w.queryOf(w.replaced[0]);
  assert.deepStrictEqual(q.filter((p) => p.ui).map((p) => [p.id, p.on]), [['drop', true], ['rezume', true], ['messages', true]]);
  assert.deepStrictEqual(q[0], PAGES[0], 'pages drawn from data kept as they were');
  assert.ok(w.replaced[0].startsWith('/app/linux/app.html?') && w.replaced[0].includes('language=en') && w.replaced[0].includes('look=glass'), 'the rest of the query kept');
  const replay = JSON.parse(w.session.getItem('td.plugins.turnedOn'));
  assert.deepStrictEqual(replay.ids, ['rezume']);
}

{
  // Turned off: once its tabs have folded away; turned back on before that: nothing.
  const w = windowWith(PAGES);
  w.state([row('drop', false), row('rezume', false), row('messages', true)]);
  w.run(0);
  assert.deepStrictEqual(w.replaced, [], 'not at once: its tabs fold away first');
  w.state([row('drop', true), row('rezume', false), row('messages', true)]);
  w.run();
  assert.deepStrictEqual(w.replaced, [], 'back on before it went: nothing');
  w.state([row('drop', false), row('rezume', false), row('messages', true)]);
  w.state([row('drop', false), row('rezume', false), row('messages', true)]); // the same again: one load
  w.run();
  assert.strictEqual(w.replaced.length, 1);
  assert.deepStrictEqual(w.queryOf(w.replaced[0]).filter((p) => p.ui).map((p) => [p.id, p.on]), [['drop', false], ['rezume', false], ['messages', true]]);
  assert.strictEqual(w.session.getItem('td.plugins.turnedOn'), null, 'turned off: nothing to replay');
}

{
  // An older query (no on): every one loads, as before.
  const w = windowWith([{ id: 'drop', page: false, ui: ['ui.js'] }]);
  assert.strictEqual(w.written.length, 1);
}

// The replay: the tabs of a plugin turned on in the load before slide in on the first state; a stale or broken one
// is ignored.
function moves(saved) {
  const session = storage();
  if (saved !== undefined) session.setItem('td.plugins.turnedOn', saved);
  let listener = null;
  const frames = [];
  const li = { classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); } }, offsetWidth: 1, scrollIntoView() {} };
  const btn = { parentElement: li, getAttribute: () => 'page-rezume', closest: () => null, getClientRects: () => [{}], textContent: 'ReZume', querySelector: () => null };
  const ctx = {
    sessionStorage: session, requestAnimationFrame: (fn) => frames.push(fn), setTimeout: () => 0, matchMedia: () => ({ matches: false }), addEventListener() {},
    document: { querySelectorAll: () => [btn], body: null },
  };
  ctx.window = ctx;
  ctx.macshare = { onState: (fn) => { listener = fn; } };
  ctx.TdPlugin = { places: { rezume: ['rezume'] } };
  vm.runInNewContext(MOVES, ctx);
  listener({ plugins: { list: [{ id: 'rezume', running: true, name: 'ReZume' }] } });
  while (frames.length) frames.shift()();
  return { li, session };
}
{
  const fresh = moves(JSON.stringify({ at: Date.now(), ids: ['rezume'] }));
  assert.ok(fresh.li.classList.contains('td-move-in'), 'turned on in the load before: slides in now');
  assert.strictEqual(fresh.session.getItem('td.plugins.turnedOn'), null, 'replayed once');
  assert.ok(!moves(JSON.stringify({ at: Date.now() - 60000, ids: ['rezume'] })).li.classList.contains('td-move-in'), 'stale: ignored');
  assert.ok(!moves('{broken').li.classList.contains('td-move-in'), 'broken: ignored');
  assert.ok(!moves(undefined).li.classList.contains('td-move-in'), 'nothing saved: nothing');
}

// The host's query: on is wanted (plugins.json), for the ones with window scripts.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-window-load-'));
  const off = { messages: false, drop: false };
  fs.writeFileSync(path.join(dir, 'plugins.json'), JSON.stringify({ on: off, enabled: off, settings: {} }));
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(__dirname, '..', 'plugins'), userDir: path.join(dir, 'user'), dataDir: dir, services: {}, push() {}, log() {} });
  h.scan();
  const q = JSON.parse(h.pageQuery());
  const of = (id) => q.find((p) => p.id === id);
  assert.strictEqual(of('messages').on, false);
  assert.strictEqual(of('drop').on, false);
  assert.strictEqual(of('photos').on, true, 'on by default');
  assert.ok(q.filter((p) => p.ui).every((p) => typeof p.on === 'boolean'), 'every one with window scripts says');
  assert.ok(!('on' in of('ping')), 'a page drawn from data: no window scripts to load');
}

console.log('plugin-window-load: ok');
