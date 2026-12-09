// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Power plugin (shared/plugins/power) and what it stands on: the power service (shared/plugin-power.js),
// a plugin's own messages (manifest messages, ctx.wire) and settings taken from settings.json (migrate).
// Keep the display awake (#240) and Lock together (#322), as General had them.
// Run with: node shared/test/plugin-power.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');
const { powerService, escapePath, SAME_MS } = require('../plugin-power.js');
const { QUIET_MS } = require('../plugins/power/main.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-power-'));
const BUNDLED = path.join(tmp, 'bundled');
fs.mkdirSync(BUNDLED);
fs.cpSync(path.join(__dirname, '..', 'plugins', 'power'), path.join(BUNDLED, 'power'), { recursive: true });
const tick = () => new Promise((r) => setTimeout(r, 5));
const quiet = () => {};

// ---- the power service ----

function serviceTest() {
  const calls = [];
  let n = 0;
  const pm = new EventEmitter();
  const el = { powerSaveBlocker: { start: (k) => (calls.push(['start', k]), ++n), stop: (id) => calls.push(['stop', id]) }, powerMonitor: pm };
  let t = 1e6;
  const pw = powerService({ platform: 'mac', electron: el, log: quiet, now: () => t, lockNow: () => 'locked' });

  // Held while any holder wants it.
  pw.awake('a', true); pw.awake('b', true); pw.awake('a', false);
  assert.strictEqual(pw.awakeOn, true);
  pw.awake('b', false);
  assert.deepStrictEqual(calls, [['start', 'prevent-display-sleep'], ['stop', 1]]);

  // One lock told twice: once; nothing watched before the first onLock().
  assert.strictEqual(pm.listenerCount('lock-screen'), 0);
  const heard = [];
  const off = pw.onLock((how) => heard.push(how));
  pm.emit('lock-screen'); pm.emit('lock-screen');
  t += SAME_MS + 1;
  pm.emit('lock-screen');
  assert.deepStrictEqual(heard, ['system', 'system']);
  off();
  t += SAME_MS + 1;
  pm.emit('lock-screen');
  assert.strictEqual(heard.length, 2, 'off: not told');

  // Linux: logind's LockedHint for this session.
  assert.strictEqual(escapePath('2'), '_32');
  assert.strictEqual(escapePath('c1'), 'c1');
  assert.strictEqual(escapePath('12'), '_312');
  const out = new EventEmitter();
  let args = null;
  let killed = false;
  const lx = powerService({ platform: 'linux', electron: { powerMonitor: new EventEmitter() }, log: quiet, env: { XDG_SESSION_ID: '2' }, now: () => (t += 10000),
    spawn: (cmd, a) => { args = [cmd, ...a]; const p = new EventEmitter(); p.stdout = out; p.kill = () => { killed = true; }; return p; } });
  const locks = [];
  lx.onLock((how) => locks.push(how));
  assert.deepStrictEqual(args, ['gdbus', 'monitor', '--system', '--dest', 'org.freedesktop.login1', '--object-path', '/org/freedesktop/login1/session/_32']);
  out.emit('data', "/org/freedesktop/login1/session/_32: org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session', {'LockedHint': <false>}, @as [])\n");
  assert.deepStrictEqual(locks, [], 'unlocked: nothing');
  out.emit('data', "/org/freedesktop/login1/session/_32: org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session', {'LockedHint': <tr");
  out.emit('data', "ue>}, @as [])\n");
  assert.deepStrictEqual(locks, ['logind'], 'locked, even across two reads');
  lx.stop();
  assert.ok(killed);
  return pw.lock().then((r) => assert.strictEqual(r, 'locked'));
}

// ---- the manifest ----

function manifestTest() {
  const raw = JSON.parse(fs.readFileSync(path.join(BUNDLED, 'power', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  assert.deepStrictEqual(r.m.messages, ['lock']);
  assert.ok(r.m.needs.includes('messages') && r.m.needs.includes('power'));
  assert.strictEqual(r.m.default, true, 'on by default, as General had it');
  assert.ok(M.fit(r.m, 'linux', '3.3.4').ok);
  // Added by hand: not allowed to speak TwinDesk's own messages, or to lock.
  const mine = M.manifest(raw, { bundled: false }).m;
  assert.strictEqual(M.fit(mine, 'linux', '3.3.4').ok, false);
  for (const bad of [['plugin'], ['Lock'], ['a'], [3]]) assert.strictEqual(M.manifest({ ...raw, messages: bad }).ok, false, JSON.stringify(bad));
}

// ---- two computers and a phone on a fake mesh ----

function fakeMesh() {
  const nodes = new Map();
  const node = (id, osName) => {
    const n = { id, os: osName, handlers: new Map(), peer: new Map(), connected: new Set(), seen: [] };
    nodes.set(id, n);
    n.hub = {
      bus: {
        on: (t, fn) => { if (!n.handlers.has(t)) n.handlers.set(t, []); n.handlers.get(t).push(fn); },
        onPeer: (e, fn) => { if (!n.peer.has(e)) n.peer.set(e, []); n.peer.get(e).push(fn); },
        send: (to, m) => {
          if (!n.connected.has(to)) return false;
          const json = JSON.stringify(m);
          setImmediate(() => { const dst = nodes.get(to); dst.seen.push(JSON.parse(json)); for (const fn of dst.handlers.get(m.t) || []) fn(JSON.parse(json), id); });
          return true;
        },
        connectedIds: () => [...n.connected],
      },
      peers: () => [...n.connected].map((x) => ({ id: x, name: x.toUpperCase(), os: nodes.get(x).os, connected: true })),
    };
    return n;
  };
  const connect = (a, b) => {
    a.connected.add(b.id); b.connected.add(a.id);
    for (const fn of a.peer.get('welcome') || []) fn(b.id);
    for (const fn of b.peer.get('welcome') || []) fn(a.id);
  };
  const cut = (a, b) => {
    a.connected.delete(b.id); b.connected.delete(a.id);
    for (const fn of a.peer.get('closed') || []) fn(b.id);
    for (const fn of b.peer.get('closed') || []) fn(a.id);
  };
  return { node, connect, cut };
}

// A fake power service: whether it's held, its lock listeners, and the locks it was asked for.
function fakePower() {
  const holders = new Set();
  const fns = new Set();
  const f = {
    locks: 0,
    get held() { return holders.size > 0; },
    awake: (who, on) => { if (on) holders.add(who); else holders.delete(who); },
    onLock: (fn) => { fns.add(fn); return () => fns.delete(fn); },
    lock: async () => { f.locks += 1; },
    fire: (how = 'system') => { for (const fn of fns) fn(how); },
  };
  return f;
}

function host(name, legacy) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  const power = fakePower();
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: BUNDLED, dataDir: dir, services: { power, legacy: () => legacy }, push: () => {}, log: quiet });
  h.power = power;
  return h;
}

async function pluginTest() {
  const net = fakeMesh();
  const a = net.node('a', 'linux'), b = net.node('b', 'win'), phone = net.node('p', 'android'), old = net.node('o', 'mac');
  // A had Always and Lock together on in General; B had the defaults with Lock together on.
  const A = host('a', { app: { keepAwake: true, keepAwakeAlways: true, lockTogether: true } });
  const B = host('b', { app: { keepAwake: true, lockTogether: true } });
  A.start(); A.attach({ hub: a.hub });
  B.start(); B.attach({ hub: b.hub });
  await tick();
  const view = (h) => h.view().list.find((p) => p.id === 'power');
  assert.ok(view(A).running, view(A).error || view(A).why);
  assert.strictEqual(view(A).bundled, true);
  assert.deepStrictEqual(view(A).values, { awake: 'always', lockTogether: true }, 'settings taken from settings.json');
  assert.deepStrictEqual(view(B).values, { awake: 'connected', lockTogether: true });
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'a', 'plugins.json'), 'utf8'));
  assert.deepStrictEqual(saved.settings.power, { awake: 'always', lockTogether: true });

  // Keep the display awake: Always holds it with nothing connected; While connected, only with a computer.
  assert.strictEqual(A.power.held, true);
  assert.strictEqual(B.power.held, false);
  net.connect(b, phone);
  assert.strictEqual(B.power.held, false, 'a phone isn’t a computer');
  net.connect(a, b);
  assert.strictEqual(B.power.held, true);

  // Lock together: A locks, B hears lock.now (the same message as before) and locks.
  A.power.fire();
  await tick();
  assert.strictEqual(B.power.locks, 1);
  assert.deepStrictEqual(phone.seen.filter((m) => m.t === 'lock.now'), [], 'not to phones');
  // B's own lock event that follows is that lock: not passed back.
  B.power.fire();
  await tick();
  assert.strictEqual(A.power.locks, 0, 'no loop');

  // A TwinDesk without plugins gets the plain message too.
  net.connect(a, old);
  A.power.fire('later');
  await tick();
  assert.deepStrictEqual(old.seen.filter((m) => m.t === 'lock.now'), [{ t: 'lock.now' }]);
  assert.strictEqual(B.power.locks, 2, 'and B, as before');
  // And its lock.now locks A.
  old.hub.bus.send('a', { t: 'lock.now' });
  await tick();
  assert.strictEqual(A.power.locks, 1);
  // A phone's lock.now doesn't.
  phone.hub.bus.send('b', { t: 'lock.now' });
  await tick();
  assert.strictEqual(B.power.locks, 2, 'not from a phone');

  // Off here: told, but doesn't lock.
  B.act({ do: 'setting', id: 'power', key: 'lockTogether', value: false });
  old.connected.add('b'); b.connected.add('o');
  old.hub.bus.send('b', { t: 'lock.now' });
  await tick();
  assert.strictEqual(B.power.locks, 2);

  // While connected: let go when the computer goes; Off: never.
  net.cut(a, b);
  assert.strictEqual(B.power.held, true, 'still connected to the old Mac');
  b.connected.delete('o'); old.connected.delete('b');
  for (const fn of b.peer.get('closed') || []) fn('o');
  assert.strictEqual(B.power.held, false);
  A.act({ do: 'setting', id: 'power', key: 'awake', value: 'off' });
  assert.strictEqual(A.power.held, false);
  A.act({ do: 'setting', id: 'power', key: 'awake', value: 'always' });
  assert.strictEqual(A.power.held, true);

  // Switched off: the display is let go and locks aren't heard.
  A.act({ do: 'set', id: 'power', on: false });
  assert.strictEqual(A.power.held, false);
  A.power.fire();
  await tick();
  assert.deepStrictEqual(old.seen.filter((m) => m.t === 'lock.now').length, 1);

  // Migrated once: settings.json isn't read again.
  const A2 = host('a', { app: { keepAwake: false, lockTogether: false } });
  A2.start();
  assert.deepStrictEqual(A2.view().list.find((p) => p.id === 'power').values, { awake: 'always', lockTogether: true });
  A2.stopAll();
  A.stopAll(); B.stopAll();
}

async function wireTest() {
  // A plugin may only send and hear its own prefixes.
  const dir = path.join(tmp, 'wire');
  const pdir = path.join(dir, 'bundled', 'ww');
  fs.mkdirSync(pdir, { recursive: true });
  fs.writeFileSync(path.join(pdir, 'twindesk-plugin.json'), JSON.stringify({ id: 'ww', name: 'W', version: '1.0.0', default: true, messages: ['lock'] }));
  let err = [];
  fs.writeFileSync(path.join(pdir, 'main.js'), `exports.activate = (ctx) => { for (const t of ['clip.set', 'lockx.now', 'plugin.hi']) { try { ctx.wire.on(t, () => {}); } catch (e) { globalThis.__wireErr.push(t); } } try { ctx.wire.send('*', { t: 'clip.set' }); } catch (e) { globalThis.__wireErr.push('send'); } };`);
  globalThis.__wireErr = err;
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(dir, 'bundled'), dataDir: dir, services: {}, push: () => {}, log: quiet });
  h.start();
  assert.deepStrictEqual(err, ['clip.set', 'lockx.now', 'plugin.hi', 'send']);
  // Two plugins can't own the same prefix.
  const qdir = path.join(dir, 'bundled', 'xx');
  fs.mkdirSync(qdir);
  fs.writeFileSync(path.join(qdir, 'twindesk-plugin.json'), JSON.stringify({ id: 'xx', name: 'X', version: '1.0.0', default: true, messages: ['lock'] }));
  fs.writeFileSync(path.join(qdir, 'main.js'), 'exports.activate = () => {};');
  h.scan();
  const x = h.view().list.find((p) => p.id === 'xx');
  assert.strictEqual(x.ok, false);
  assert.match(x.why, /lock\.\* messages are W’s/);
  h.stopAll();
}

(async () => {
  await serviceTest();
  manifestTest();
  await pluginTest();
  await wireTest();
  assert.ok(QUIET_MS > SAME_MS);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-power: ok');
})().catch((e) => { console.error(e); process.exit(1); });
