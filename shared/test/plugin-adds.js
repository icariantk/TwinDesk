// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Upstream's plugins (3.4.0) in this fork's host (shared/plugin-host.js): what the window's address carries, what the
// window may ask, themes while on, and which computers' own copy gets through (ctx.peer). The capabilities themselves:
// plugins-v2.js. Run with: node shared/test/plugin-adds.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');
const { PAGES, HUB } = require('../plugin-pages.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugin-adds-'));
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const HOUR = 3600e3;

function write(root, m, code) {
  const dir = path.join(root, 'plugins', m.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify({ version: '1.0.0', ...m }));
  if (code) fs.writeFileSync(path.join(dir, 'main.js'), code);
}

const mesh = new Map(); // id → {types, up, down}
function hubOf(id) {
  const me = { types: new Map(), up: [], down: [] };
  mesh.set(id, me);
  const others = () => [...mesh.keys()].filter((x) => x !== id);
  return {
    peers: () => others().map((x) => ({ id: x, name: x.toUpperCase(), os: 'win', connected: true })),
    bus: { connectedIds: others, on: (t, fn) => me.types.set(t, fn), onPeer: (e, fn) => (e === 'welcome' ? me.up : me.down).push(fn),
      send: (to, m) => { const s = JSON.stringify(m); setImmediate(() => { const n = mesh.get(to); const f = n && n.types.get(m.t); if (f) f(JSON.parse(s), id); }); return mesh.has(to); } },
  };
}
const host = (name, services = {}) => new PluginHost({ system: 'win', version: '3.4.1', userDir: path.join(tmp, name, 'plugins'), dataDir: path.join(tmp, name), log() {}, services: { name: () => name, notify() {}, ...services } });

const night = { id: 'night', name: 'Night', light: { background: '#f6f6f4', card: '#ffffff', text: '#1d1d1f', accent: '#1f7a55' }, dark: { background: '#151517', card: '#202023', text: '#f4f4f5', accent: '#b5ead7' } };

(async () => {
  // ---- the names of the pages that are plugins here ----
  const bundled = path.join(__dirname, '../plugins');
  for (const [page, [id, label]] of Object.entries(PAGES)) assert.ok(label && fs.existsSync(path.join(bundled, id, 'twindesk-plugin.json')), `${page}: ${id} is a plugin`);
  for (const id of Object.values(HUB)) assert.ok(fs.existsSync(path.join(bundled, id, 'twindesk-plugin.json')), id);

  // ---- what it adds: in the window's address on or off, its themes only while on ----
  write(path.join(tmp, 'w'), { id: 'adds', name: 'Adds', main: 'main.js', settings: [{ key: 'loud', type: 'bool', label: 'Loud' }], contributes: { pages: [{ id: 'main', title: 'Mine' }], cards: [{ id: 'k', page: 'clipboard' }], general: [{ id: 'g' }] } },
    `exports.activate = (ctx) => {
      ctx.ui.page('main', () => [{ title: 'T', rows: [{ setting: 'loud' }, { label: 'x', button: { op: 'go', label: 'Go' } }] }]);
      ctx.ui.card('k', () => { throw new Error('no'); });
      ctx.handle('go', (a) => ({ got: a }));
      ctx.handle('odd', () => () => {});
    };`);
  write(path.join(tmp, 'w'), { id: 'nights', name: 'Nights', contributes: { themes: [night] } });
  const used = [], ui = [], looks = [], pages = [];
  const w = host('w', { useTheme: (s) => used.push(s) });
  w.onUi = (id) => ui.push(id);
  w.onLooks = (l) => looks.push(l.map((x) => x.id));
  w.onPages = (p, plug) => pages.push(plug);
  w.start();
  const plug = JSON.parse(w.plugQuery());
  assert.deepStrictEqual(plug.map((p) => [p.id, p.pages.length, p.cards.length, p.general.length]), [['adds', 1, 1, 1]], 'off, and in the address: hidden there');
  assert.deepStrictEqual([w.looks(), w.query().skins], [[], undefined], 'a theme is there only while it is on');
  assert.deepStrictEqual(await w.fromWindow({ do: 'state', id: 'adds' }), { on: false });
  assert.deepStrictEqual((await w.fromWindow({ do: 'surface', id: 'adds', kind: 'page', what: 'main' })).cards, []);
  assert.strictEqual((await w.fromWindow({ do: 'call', id: 'adds', op: 'go' })).ok, false, 'off: nothing to call');
  assert.strictEqual((await w.act({ do: 'theme', theme: 'nights/night' })).ok, false, 'off: not a theme to use');

  assert.ok((await w.act({ do: 'set', id: 'adds', on: true })).ok);
  assert.ok((await w.act({ do: 'set', id: 'nights', on: true })).ok, 'a theme alone has no code to run');
  await tick();
  assert.deepStrictEqual(pages, [], 'switching needs no reload');
  assert.ok(ui.includes('adds'));
  assert.deepStrictEqual(looks, [['nights/night']], 'the window hears once');
  assert.ok(JSON.parse(w.query().skins).length === 1);
  assert.ok((await w.act({ do: 'theme', theme: 'nights/night' })).ok);
  assert.strictEqual((await w.act({ do: 'theme', theme: 'nights/other' })).ok, false);
  assert.deepStrictEqual(used, ['nights/night']);

  const s = await w.fromWindow({ do: 'surface', id: 'adds', kind: 'page', what: 'main' });
  assert.deepStrictEqual([s.on, s.running, s.cards[0].rows[0].label, s.cards[0].rows[0].switch], [true, true, 'Loud', { op: '@set', args: { key: 'loud' }, value: false }]);
  assert.ok((await w.fromWindow({ do: 'call', id: 'adds', op: '@set', args: { key: 'loud', value: true } })).ok);
  assert.strictEqual(w.cfg.settings.adds.loud, true);
  assert.strictEqual((await w.fromWindow({ do: 'surface', id: 'adds', kind: 'card', what: 'k' })).running, true, 'a card that throws stops nothing');
  assert.deepStrictEqual(await w.fromWindow({ do: 'call', id: 'adds', op: 'go', args: { a: 1 } }), { ok: true, value: { got: { a: 1 } } });
  assert.deepStrictEqual(await w.fromWindow({ do: 'call', id: 'adds', op: 'odd' }), { ok: true }, 'what a window can’t take is left out');
  for (const a of [null, {}, { do: 'state' }, { do: 'state', id: 'nobody' }, { do: 'remove', id: 'adds' }, { do: 'state', id: { toString: () => 'adds' } }]) assert.strictEqual(await w.fromWindow(a), null, JSON.stringify(a));

  await w.act({ do: 'set', id: 'nights', on: false });
  await tick();
  assert.deepStrictEqual(looks[looks.length - 1], [], 'off: TwinDesk’s own look again');
  await w.act({ do: 'set', id: 'adds', on: false });
  assert.deepStrictEqual(JSON.parse(w.plugQuery()).length, 1);
  assert.deepStrictEqual(pages, []);
  w.stopAll();

  // ---- which computers' own copy gets through: all, until the person here changes one ----
  const CODE = `exports.activate = (ctx) => {
    const gone = [];
    ctx.handle('ask', ({ to, op }) => ctx.peer.ask(to, op || 'use', {}));
    ctx.peer.on('use', (d, from) => 'used by ' + from);
    ctx.peer.on('slow', () => new Promise((r) => { globalThis.tdAnswer = r; }));
    ctx.peer.onRevoke((dev) => gone.push(dev));
    ctx.handle('gone', () => gone);
    ctx.handle('may', ({ dev }) => ctx.peer.allowed(dev));
  };`;
  const make = async (n) => { write(path.join(tmp, n), { id: 'demo', name: 'Demo', main: 'main.js', needs: ['peer'] }, CODE); const h = host(n); h.start(); h.attach({ hub: hubOf(n) }); await h.act({ do: 'set', id: 'demo', on: true }); for (const x of mesh.keys()) if (x !== n) { for (const fn of mesh.get(x).up) fn(n); for (const fn of mesh.get(n).up) fn(x); } return h; };
  const here = await make('here'), r1 = await make('r1'), r2 = await make('r2');
  await tick(40);
  const saved = () => here.cfg.access.demo || {};
  const view = () => here.view().list.find((p) => p.id === 'demo').access;
  const use = async (h, op) => { const r = await h.call('demo', 'ask', { to: 'here', op }); return r.ok ? r.value : r.error; };
  const gone = async () => (await here.call('demo', 'gone')).value;
  const allow = async (device, how) => (await here.act({ do: 'allow', id: 'demo', device, how })).ok;
  assert.deepStrictEqual(view().map((d) => [d.id, d.name, d.how, d.away]), [['r1', 'R1', 'always', false], ['r2', 'R2', 'always', false]]);
  assert.deepStrictEqual([await use(r1), await use(r2), saved()], ['used by r1', 'used by r2', {}], 'all at first, and nothing kept');
  for (const [dev, how] of [['nobody', 'no'], ['r1', 'forever'], ['__proto__', 'no'], [undefined, 'hour']]) assert.strictEqual(await allow(dev, how), false, `${dev} ${how}`);
  assert.strictEqual((await here.act({ do: 'allow', id: 'nobody', device: 'r1', how: 'no' })).ok, false);

  // Not allowed: that one only, also while it was being answered, and the plugin hears it.
  const slowly = use(r1, 'slow');
  await tick();
  assert.ok(await allow('r1', 'no'));
  globalThis.tdAnswer('a picture');
  assert.strictEqual(await slowly, 'not allowed');
  assert.deepStrictEqual([await use(r1), await use(r2)], ['not allowed', 'used by r2']);
  assert.deepStrictEqual([await gone(), saved()], [['r1'], { r1: { how: 'no', until: 0, name: 'R1' } }]);
  assert.deepStrictEqual([(await here.call('demo', 'may', { dev: 'r1' })).value, (await here.call('demo', 'may', { dev: 'r2' })).value], [false, true]);
  assert.strictEqual((await here.call('demo', 'ask', { to: 'r1' })).value, 'used by here', 'this one may still use it there');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'here', 'plugins-host.json'), 'utf8')).access, { demo: saved() }, 'kept');

  // An hour: over by itself, and never longer because the clock was set back.
  assert.ok(await allow('r1', 'hour'));
  assert.ok(Math.abs(saved().r1.until - Date.now() - HOUR) < 2000);
  assert.strictEqual(await use(r1), 'used by r1');
  await here.act({ do: 'set', id: 'demo', on: false });
  here.cfg.access.demo = { r1: { how: 'hour', until: Date.now() + 250, name: 'R1' }, r2: { how: 'hour', until: Date.now() + 9e6, name: 'R2' } };
  await here.act({ do: 'set', id: 'demo', on: true });
  await tick(40);
  assert.deepStrictEqual([await use(r1), await use(r2)], ['used by r1', 'not allowed']);
  await tick(400);
  assert.deepStrictEqual([await gone(), await use(r1)], [['r1'], 'not allowed'], 'the plugin hears the hour end');

  // Away: still in the list, to change back.
  const kept = mesh.get('r1');
  mesh.delete('r1');
  assert.deepStrictEqual(view().map((d) => [d.name, d.how, d.away]), [['R2', 'no', false], ['R1', 'no', true]]);
  assert.ok((await allow('r2', 'always')) && (await allow('r1', 'always')));
  assert.deepStrictEqual([await use(r2), saved()], ['used by r2', {}]);
  mesh.set('r1', kept);
  await here.act({ do: 'set', id: 'demo', on: false });
  assert.strictEqual(await allow('r2', 'no'), false, 'off: nothing to change');
  assert.ok(!view(), 'and no list');
  for (const h of [here, r1, r2]) h.stopAll();

  // On when TwinDesk starts: what it asks the network for is there at once, before attach().
  {
    write(path.join(tmp, 'early'), { id: 'early', name: 'Early', main: 'main.js', needs: ['events'] }, 'exports.activate = (ctx) => { ctx.events.go(); };');
    fs.writeFileSync(path.join(tmp, 'early', 'plugins-host.json'), JSON.stringify({ on: { early: true }, enabled: { early: true } }));
    const nets = [];
    const e = host('early', { v2: (cap, h) => ({ go: () => nets.push(h.net()) }) });
    const o = { hub: hubOf('early') };
    e.start(o); e.attach(o);
    assert.ok(e.running('early') && nets[0] && nets[0] === e.net, 'one network, the same after');
    e.stopAll();
    mesh.delete('early');
  }

  // One that comes with TwinDesk has its own switches: no list of computers.
  const b = new PluginHost({ system: 'win', version: '3.4.1', bundledDir: path.join(tmp, 'here', 'plugins'), userDir: path.join(tmp, 'none'), dataDir: path.join(tmp, 'b'), log() {}, services: { notify() {} } });
  b.start(); b.attach({ hub: hubOf('b') });
  await b.act({ do: 'set', id: 'demo', on: true });
  assert.ok(!b.view().list.find((p) => p.id === 'demo').access);
  b.stopAll();
  assert.ok(M.CAPS.peer);
  console.log('plugin-adds: ok');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => { fs.rmSync(tmp, { recursive: true, force: true }); setTimeout(() => process.exit(), 50).unref(); });
