// Installing a plugin (shared/plugin-host.js install, _received): the files are written without holding up the main
// process, the new version is started once, two at a time go one after the other, and what fails leaves the old one.
//   node shared/test/plugin-install.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-inst-'));
const D = (...a) => path.join(tmp, ...a);
global.tdRuns = [];
const files = (id, version, extra = {}) => ({
  'twindesk-plugin.json': JSON.stringify({ id, name: id, version, description: 'x', author: 'x', license: 'GPL-3.0', engines: { api: 1, twindesk: '>=3.0.0' }, platforms: ['mac', 'win', 'linux'], main: 'main.js', needs: [], wants: [] }),
  'main.js': `exports.activate = (ctx) => { global.tdRuns.push('${id} ${version}'); ctx.onStop(() => global.tdRuns.push('stop ${id} ${version}')); };`, 'lib/a.txt': 'a', ...extra,
});
const folder = (name, f) => { for (const [n, t] of Object.entries(f)) { fs.mkdirSync(path.dirname(D(name, n)), { recursive: true }); fs.writeFileSync(D(name, n), t); } return D(name); };
const packed = (id, f, on = true) => { const l = Object.entries(f).map(([file, t]) => [file, Buffer.from(t)]); return [{ id, on, files: l.map(([file, b]) => ({ file, size: b.length })) }, 'peer', Buffer.concat(l.map((x) => x[1]))]; };
const runs = () => global.tdRuns.splice(0);

(async () => {
  const h = new PluginHost({ system: 'linux', version: '3.5.1', userDir: D('plugins'), dataDir: D('data'), log: () => {} });
  h.start();
  h.cfg.installs.one = { peer: 0 };

  // Sent by another computer: installed, switched on, started once.
  let r = await h._received(...packed('one', files('one', '1.0.0')));
  assert.deepStrictEqual([r.running, runs()], [true, ['one 1.0.0']]);
  r = await h._received(...packed('one', files('one', '1.1.0')));
  assert.deepStrictEqual([r.version, r.running, runs()], ['1.1.0', true, ['stop one 1.0.0', 'one 1.1.0']], 'an update: the old one stopped, the new one started, once');
  r = await h._received(...packed('one', files('one', '1.1.0', { 'lib/a.txt': 'b' })));
  assert.deepStrictEqual([r.running, runs(), fs.readFileSync(D('plugins/one/lib/a.txt'), 'utf8')], [true, ['stop one 1.1.0', 'one 1.1.0'], 'b'], 'the same version again: its new files');
  assert.deepStrictEqual([fs.readdirSync(D('plugins')), fs.readdirSync(D('data/plugin-incoming'))], [['one'], []], 'nothing left behind');

  // While 300 files are written, other work goes on, and the old one runs until it's swapped.
  const many = {}; for (let i = 0; i < 290; i++) many[`f/${i}.txt`] = 'x'.repeat(20000);
  let turns = 0, going = true, ran = 0; (async () => { while (going) { await new Promise((x) => setImmediate(x)); turns++; if (h.plugins.get('one').live) ran++; } })();
  await h._received(...packed('one', files('one', '1.2.0', many))); going = false;
  assert.ok(turns > 100 && ran > 100, `other work between the files (${turns} turns, ${ran} with it running)`);
  assert.deepStrictEqual(runs(), ['stop one 1.1.0', 'one 1.2.0']);

  // Every file is opened in the background first: none on the main process when it's swapped in.
  const F = require('../plugin-filetypes.js'), open = fs.openSync; let opened = 0;
  fs.openSync = function (f, ...a) { if (/plugins.*one/.test(String(f))) opened++; return open.call(this, f, ...a); };
  try { await h.install(folder('s0', files('one', '1.2.5', { 'tool.ps1': 'Write-Output hi', 'run.js': "require('child_process')" }))); } finally { fs.openSync = open; }
  assert.deepStrictEqual([opened, h.plugins.get('one').files], [0, F.scan(D('plugins/one'))], 'and it says the same as before');
  assert.deepStrictEqual(h.plugins.get('one').files.programs, [{ file: 'tool.ps1', lang: 'PowerShell' }]);
  const kept = h.plugins.get('one').files; h.scan(); assert.strictEqual(h.plugins.get('one').files, kept, 'not looked at again');
  h.scan({ fresh: 'one' }); assert.notStrictEqual(h.plugins.get('one').files, kept, 'loaded afresh: looked at again');
  runs();

  // Two at once: one after the other, the last one stays.
  const [x, y] = await Promise.all([h.install(folder('s1', files('one', '1.3.0'))), h.install(folder('s2', files('one', '1.4.0')))]);
  assert.deepStrictEqual([x.version, y.version, h.plugins.get('one').m.version, runs().at(-1)], ['1.3.0', '1.4.0', '1.4.0', 'one 1.4.0']);
  assert.ok(fs.existsSync(D('s1/main.js')), 'a folder the person picked stays where it is');

  // What can't be installed leaves the one there running, and doesn't stop the next one.
  assert.strictEqual((await h.install(D('nowhere'))).ok, false);
  const cp = fs.promises.cp; fs.promises.cp = async () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); };
  try { r = await h.install(folder('s3', files('one', '1.5.0'))); } finally { fs.promises.cp = cp; }
  assert.deepStrictEqual([r.ok, r.code, h.plugins.get('one').m.version, !!h.plugins.get('one').live], [false, 'ENOSPC', '1.4.0', true]);
  h.cfg.installs.two = { peer: 0 };
  assert.strictEqual((await h._received(...packed('two', files('two', '1.0.0'), false))).running, false, 'not switched on when not asked');
  await assert.rejects(h._received(...packed('three', files('three', '1.0.0'))), /not allowed/);

  // Permissions asks for the plugins with every state: never for their pages.
  let pages = 0; h.plugins.get('one').live.page = () => { pages++; return []; };
  const dbg = require('../debug-start.js').startDebug({ app: { getPath: () => tmp, getVersion: () => '3.5.1' }, hub: { bus: { on() {}, onPeer() {}, send: () => true, connectedIds: () => [] }, sessions: new Map(), peers: () => [{ id: 'peer', name: 'Studio' }] }, device: { id: 'me', name: 'Me' }, settings: {}, save() {}, plugins: () => h });
  try { assert.deepStrictEqual([dbg.view().permissions.map((q) => [q.what, q.pluginName, q.name]), pages], [[['plugin.install', 'one', 'Studio'], ['plugin.install', 'two', 'Studio']], 0]); } finally { dbg.asks.stop(); }

  // TwinDesk closes meanwhile: nothing is started.
  runs(); const last = h.install(folder('s4', files('one', '1.6.0'))); h.stopAll(); r = await last;
  assert.deepStrictEqual([r.ok, runs()], [false, ['stop one 1.4.0']]);
  assert.strictEqual(JSON.parse(fs.readFileSync(D('plugins/one/twindesk-plugin.json'), 'utf8')).version, '1.4.0');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-install: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
