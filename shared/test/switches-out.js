// The plugins that were only a switch, back as modules (shared/switches-out.js): nobody's choice is lost.
//   node shared/test/switches-out.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Mods = require('../modules.js');
const Out = require('../switches-out.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-out-'));
const file = path.join(dir, 'plugins-host.json');
const root = path.join(__dirname, '..', '..');
const put = (cfg) => fs.writeFileSync(file, JSON.stringify(cfg));
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const pc = (modules) => ({ modules, remote: { allow: true, pad: true }, pcApps: { allow: true, moveWindows: true, moveKey: 'ControlRight' }, macApps: { on: false },
  pairSync: { a: { apps: { out: true, in: true }, remote: { in: true }, files: { out: true, in: true } }, b: {} } });
let saved = 0;
const save = () => { saved += 1; };
const quiet = (fn) => { const l = console.log; const said = []; console.log = (x) => said.push(x); try { fn(); } finally { console.log = l; } return said; };

try {
  // Nothing said, or no file: all on, nothing written.
  let s = pc({ off: [], was: [] });
  assert.deepStrictEqual(Out.take(s, file, save), []);
  put({ on: { ping: false }, enabled: {}, settings: { ping: { x: 1 } } });
  const before = fs.readFileSync(file, 'utf8');
  assert.deepStrictEqual(Out.take(s, file, save), []);
  assert.deepStrictEqual([s, saved, fs.readFileSync(file, 'utf8')], [pc({ off: [], was: [] }), 0, before]);
  assert.deepStrictEqual(Out.states(), { debug: ['1.0.0', 'on'], remote: ['1.0.0', 'on'], apps: ['1.0.0', 'on'] });

  // Off as a plugin: off as a module, its switches off for every pair too, and remembered for when it's on again.
  put({ on: { apps: false, remote: true, ping: true, files: false }, enabled: { apps: true, remote: false, debug: true, files: true }, settings: { ping: { x: 1 } }, secrets: { a: 'b' } });
  assert.deepStrictEqual(Out.take(s, file, save), ['remote', 'apps'], 'by on or by enabled');
  assert.deepStrictEqual(s.modules, { off: ['remote', 'apps'], was: ['remote', 'apps'] });
  assert.deepStrictEqual([s.remote, s.pcApps, s.macApps], [{ allow: false, pad: true }, { allow: false, moveWindows: false, moveKey: 'ControlRight' }, { on: false }]);
  assert.deepStrictEqual(s.pairSync.a, { apps: { out: false, in: false }, remote: { in: false }, files: { out: true, in: true } });
  assert.strictEqual(saved, 1);
  assert.deepStrictEqual(read(), { on: { ping: true, files: false }, enabled: { files: true }, settings: { ping: { x: 1 } }, secrets: { a: 'b' } }, 'only theirs is gone');
  assert.deepStrictEqual(Out.states(), { debug: ['1.0.0', 'on'], remote: ['1.0.0', 'off'], apps: ['1.0.0', 'off'] });

  // Once: turned on again in General › Modules, it stays on.
  s.modules = Mods.set(s.modules, 'apps', true);
  assert.deepStrictEqual(Out.take(s, file, save), []);
  assert.deepStrictEqual([s.modules.off, saved], [['remote'], 1]);

  // Off as a module long ago, then on as a plugin: the later one counts.
  s = pc({ off: ['remote', 'cursor'], was: ['remote'] });
  put({ on: { remote: true }, enabled: { remote: true } });
  assert.deepStrictEqual(Out.take(s, file, save), []);
  assert.deepStrictEqual([s.modules, s.remote.allow, saved], [{ off: ['cursor'], was: [] }, true, 2]);

  // The Mac's settings; ones that aren't there aren't made up.
  s = { modules: { off: [], was: [] }, apps: { offer: true, moveWindows: true }, papps: { on: false }, remote: {} };
  put({ on: { apps: false, remote: false } });
  Out.take(s, file, save);
  assert.deepStrictEqual([s.apps, s.papps, s.remote, s.pcApps], [{ offer: false, moveWindows: false }, { on: false }, {}, undefined]);

  // A damaged file: said, and nothing touched.
  fs.writeFileSync(file, '{"on": {');
  s = pc({ off: ['debug'], was: [] });
  assert.strictEqual(quiet(() => assert.deepStrictEqual(Out.take(s, file, save), [])).length, 1);
  assert.deepStrictEqual([s.modules.off, fs.readFileSync(file, 'utf8'), Out.states().debug[1]], [['debug'], '{"on": {', 'off']);

  // Modules again, no plugins, and each main takes them before it reads what's off.
  for (const id of Out.OUT) {
    assert.ok(Mods.LIST.some((m) => m.id === id) && !Mods.MOVED.includes(id), id);
    assert.ok(!fs.existsSync(path.join(root, 'shared', 'plugins', id)), id);
    assert.ok(!Mods.scriptOn([id], `ui-${id}.js`) && Mods.scriptOn([], `ui-${id}.js`), id);
  }
  for (const f of ['linux/main.js', 'linux/mesh/main.js', 'windows/main.js', 'windows/mesh/main.js', 'mac/main.js', 'mac/mesh/main.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    const at = src.indexOf('switches-out.js');
    assert.ok(at > 0 && at < src.search(/^ {2}modulesAtStart = /m) && at < src.search(/plugin-host\.js'\)\.start\(/), f);
    assert.ok(!/remotePlugin|appsPlugin|appsSettings|Hooks\.serve\('(remote|apps)'/.test(src), f);
  }
  console.log('switches-out: ok');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
