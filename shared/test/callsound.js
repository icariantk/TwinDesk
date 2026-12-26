// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A call's sound over TwinDesk's connection (shared/plugins/calls/callsound.js) with a stand-in for the phone's helper:
// the key first, sound both ways, mute, stop, a phone that says no; which way the Calls plugin (./sound.js there) picks (Calls › Call
// sound through); and the shell line that marks or deletes a text conversation (shared/plugins/messages/smsmanage.js),
// and Messages' action for it.
'use strict';

const assert = require('assert');
const net = require('net');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const { CallSound, WHY } = require('../plugins/calls/callsound.js');
const Hooks = require('../app-hooks.js');
const Sound = require('../plugins/calls/sound.js');
const Messages = require('../plugins/messages/main.js');
const Sms = require('../plugins/messages/smsmanage.js');

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 200; i++) { if (f()) return; await tick(10); } assert.fail(`waited for ${what}`); };

// The helper: a TCP port in place of its abstract socket; script says how it goes.
function phone(script = {}) {
  const st = { runs: [], heard: [], unforwarded: 0, pushed: 0, sockets: [] };
  const adb = {
    available: true, server: null,
    push: async () => { st.pushed++; return { code: 0, out: '', err: '' }; },
    forward: async () => st.port,
    unforward: async () => { st.unforwarded++; },
  };
  const s = new CallSound({ adb, serial: () => (script.away ? null : 'serial'), log: () => {}, askMic: script.askMic,
    makeWindow: (cb) => { const w = { sent: [], closed: false, ready: Promise.resolve(), send: (m) => w.sent.push(m), close: () => { w.closed = true; } }; st.win = w; st.cb = cb; return w; } });
  s._spawn = (serial, args) => {
    const p = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() { p.emit('exit', 1); } });
    st.runs.push(args);
    st.proc = p;
    if (args === 'chats') { setImmediate(() => p.stdout.write('CHAT com.discord Discord\nCHAT bad;rm x\nDONE\n')); return p; }
    if (script.no) { setImmediate(() => { p.stdout.write(`ERR ${script.no} because\n`); p.emit('exit', 1); }); return p; }
    p.stdin.once('data', (k) => {
      const key = Buffer.from(String(k).trim(), 'hex');
      const srv = net.createServer((c) => {
        st.sockets.push(c);
        c.on('error', () => {});
        let first = Buffer.alloc(0);
        c.on('data', (d) => {
          if (first.length < 32) { first = Buffer.concat([first, d]); if (first.length < 32) return; assert(first.subarray(0, 32).equals(key), 'the key comes first'); p.stdout.write('OK redirected\n'); return; }
          st.heard.push(d);
        });
      }).listen(0, '127.0.0.1', () => { st.port = srv.address().port; p.stdout.write('LISTEN\n'); });
      p.stdin.on('end', () => { srv.close(); for (const c of st.sockets) c.destroy(); p.emit('exit', 0); });
    });
    return p;
  };
  return { s, st };
}

async function sound() {
  const { s, st } = phone();
  assert.strictEqual(await s.start('com.whatsapp'), true);
  assert.deepStrictEqual(s.view, { state: 'on', app: 'com.whatsapp', error: '' });
  assert.match(st.runs[0], /^app twindesk_call_[0-9a-f]{12} com\.whatsapp$/);
  assert.strictEqual(await s.start('com.whatsapp'), true);
  assert.strictEqual(st.runs.length, 1, 'here already: not started again');
  st.cb.sound(Buffer.alloc(640, 7));
  await until(() => st.heard.length, 'the microphone on the phone');
  assert.strictEqual(st.heard[0].length, 640);
  st.sockets[0].write(Buffer.alloc(640, 9));
  await until(() => st.win.sent.some((m) => m.pcm), 'the call here');
  s.mute(true);
  assert(st.win.sent.some((m) => m.mute === true));
  const { win } = st;
  s.stop();
  assert.strictEqual(s.view.state, 'off');
  assert(win.closed && st.unforwarded === 1 && !s.run, 'nothing is left');

  // The phone line, and the other side hanging up.
  await s.start('');
  assert.match(st.runs[1], /^call twindesk_call_[0-9a-f]{12}$/);
  assert.strictEqual(st.pushed, 1, 'the helper is copied once');
  st.proc.stdout.write('END closed\n');
  await until(() => s.view.state === 'off', 'the end');
  assert.strictEqual(await s.start('x; reboot'), false, 'only a package name goes to the shell');
  assert.deepStrictEqual(await s.chats(), [{ pkg: 'com.discord', name: 'Discord' }]);

  for (const [script, why] of [[{ no: 'phone' }, WHY.phone], [{ no: 'old' }, WHY.old], [{ away: true }, WHY.adb], [{ askMic: async () => false }, WHY.micOff]]) {
    const p = phone(script);
    assert.strictEqual(await p.s.start(''), false);
    assert.deepStrictEqual(p.s.view, { state: 'failed', app: '', error: why });
    assert(!p.s.run && (!p.st.win || p.st.win.closed));
  }
  // Stopped while it starts: nothing comes later.
  const slow = phone({ askMic: () => tick(50).then(() => true) });
  const going = slow.s.start('');
  slow.s.stop();
  assert.strictEqual(await going, false);
  assert.strictEqual(slow.s.view.state, 'off');
  assert.strictEqual(slow.st.runs.length, 0);
}

// A plugin's ctx, as far as these two use it.
function context(settings) {
  const c = { handlers: {}, stops: [], toWindow: [], page: null, refreshed: 0 };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: () => ({ get: () => settings, save() {}, onChange: (fn) => c.stops.push(Hooks.on('settings', (x) => x === 'hub' && fn())) }),
    hooks: { provide: (n, fn) => c.stops.push(Hooks.provide(n, 'Test', fn)) },
    refresh: () => { c.refreshed += 1; }, log() {}, toWindow: (m) => c.toWindow.push(m),
    state: (fn) => { c.page = fn; }, handle: (op, fn) => { c.handlers[op] = fn; }, onStop: (fn) => c.stops.unshift(fn),
  };
  c.stop = () => { for (const fn of c.stops.splice(0)) fn(); };
  return c;
}

const serve = (over, make = null) => {
  Hooks._reset();
  const link = Object.assign(new EventEmitter(), { current: { os: 'android', deviceId: 'p', name: 'Phone' }, sent: [], sendToClient: (m) => link.sent.push(m) });
  Hooks.serve('phoneLink', { link: () => link, policy() {}, callSound: () => ({ make }), overAdb: () => over });
  return link;
};

function calls(via, { bt = false, adb = true, here = true } = {}) {
  const settings = { calls: true, messages: true, callAudio: true, callVia: via };
  const took = [], btTook = [], timers = [];
  let one = null;
  class Fake extends EventEmitter {
    constructor() { super(); one = this; this.view = { state: 'off', app: '', error: '' }; }
    start(app) { took.push(app); this.view = { state: 'on', app, error: '' }; }
    stop() { took.push('stop'); this.view = { state: 'off', app: '', error: '' }; }
    mute(on) { took.push(`mute ${on}`); }
    async chats() { return [{ pkg: 'com.discord', name: 'Discord' }]; }
  }
  const make = bt ? () => Object.assign(new EventEmitter(), { view: { state: 'ready', here: false, canMove: true }, transfer: (x) => btTook.push(x), start() {}, stop() {}, idle() {}, mute() {} }) : null;
  const link = serve(here ? { adb: { available: true }, serial: () => (adb ? 's' : null) } : null, make);
  const c = context(settings);
  const s = Sound.start(c.ctx, Hooks.service('phoneLink'), { CallSound: Fake, setTimeout: (fn) => timers.push(fn) });
  const call = (now, was) => { Hooks.emit('phoneCall', now, was); for (const fn of timers.splice(0)) fn(); };
  return { s, c, link, settings, took, btTook, call, get one() { return one; }, set: (o) => { Object.assign(settings, o); Hooks.emit('settings', 'hub'); } };
}

async function route() {
  const via = (...a) => calls(...a).s.link().via;
  assert.strictEqual(via('auto'), true, 'Automatic without Bluetooth: the connection');
  assert.strictEqual(via('auto', { bt: true }), false, 'Automatic with Bluetooth: Bluetooth');
  assert.strictEqual(via('link', { bt: true }), true);
  assert.strictEqual(via('bt'), false);
  assert.strictEqual(via('auto', { adb: false }), false);
  assert.strictEqual(calls('auto', { here: false }).s.link(), null, 'no way to a phone on this computer');
  assert.strictEqual(calls('link', { bt: true }).s.state().audio, null, 'TwinDesk’s connection picked: no hands-free');
  assert.strictEqual(Hooks.call('callSound'), false, '… and the phone isn’t told to be one');

  const off = { state: 'offhook', pkg: 'com.whatsapp' };
  const a = calls('auto');
  a.call(off, { state: 'ringing' });
  assert.deepStrictEqual(a.took, [], 'answered on the phone: a person holds it');
  a.s.act({ a: 'here' });
  assert.deepStrictEqual(a.took, ['mute false', 'com.whatsapp']);
  assert.strictEqual(Hooks.call('callMute', true), true);
  assert.strictEqual(a.took.pop(), 'mute true', 'the microphone here');
  a.s.act({ a: 'phone' });
  assert.strictEqual(a.took.pop(), 'stop');
  assert.strictEqual(Hooks.call('callMute', true), false, 'on the phone again: the phone mutes');
  a.call(null, off);
  a.s.fromHere();
  a.took.length = 0;
  a.call(off, { state: 'ringing' });
  assert.deepStrictEqual(a.took, ['mute false', 'com.whatsapp'], 'answered here: it comes by itself');
  a.call(null, off);
  assert.strictEqual(a.took.pop(), 'stop', 'the call ended');

  const b = calls('auto', { bt: true });
  Hooks.emit('phoneCall', { state: 'offhook', pkg: '' }, { state: 'ringing' });
  b.s.act({ a: 'here' });
  assert.deepStrictEqual([b.took, b.btTook], [[], [true]], 'Bluetooth keeps the call when it can');

  // Voice chats: looked for by a click, one brought here; a call has the sound first.
  const c = calls('auto');
  await c.s.chat({ a: 'find' });
  assert.deepStrictEqual(c.s.link().chats, { busy: false, items: [{ pkg: 'com.discord', name: 'Discord' }], error: '' });
  await c.s.chat({ a: 'here', pkg: 'com.discord' });
  assert.deepStrictEqual(c.took, ['mute false', 'com.discord']);
  for (const bad of [null, {}, { a: 'reboot' }, { a: 'here' }]) await c.s.chat(bad);
  assert.strictEqual(c.took.length, 2, 'what isn’t one of them does nothing');
  c.set({ callVia: 'bt' });
  assert.strictEqual(c.took.pop(), 'stop');
  const d = calls('auto');
  d.call(off, null);
  await d.s.chat({ a: 'here', pkg: 'com.discord' });
  assert.deepStrictEqual(d.took, []);

  // Another phone, or Calls turned off: nothing stays.
  const e = calls('auto');
  await e.s.chat({ a: 'here', pkg: 'com.discord' });
  e.link.emit('closed', e.link.current);
  assert.deepStrictEqual([e.took.pop(), e.s.link().chats], ['stop', null]);
  await e.s.chat({ a: 'here', pkg: 'com.discord' });
  const { one } = e;
  e.c.stop();
  assert.deepStrictEqual([e.took.pop(), one.listenerCount('change')], ['stop', 0]);
  await e.s.chat({ a: 'here', pkg: 'com.discord' });
  assert.strictEqual(e.took.pop(), 'com.discord', 'off: not started again');
}

// Messages: its action for it, over the phone's wireless debugging or cable only.
async function managed() {
  const settings = { messages: true };
  const adb = { available: true };
  let serial = 's';
  const link = serve({ adb, serial: () => serial });
  const c = context(settings);
  const did = [];
  await Messages.activate(c.ctx, { manage: async (...a) => { did.push(a); return a[1] ? { ok: true } : { ok: false, error: 'no way' }; } });
  assert.strictEqual(c.page().manage, true);
  assert.strictEqual(await c.handlers.text({ a: 'delete', id: '42' }), true);
  assert.deepStrictEqual([did.pop(), c.toWindow.pop()], [[adb, 's', 'delete', '42'], { t: 'sms.managed', a: 'delete', id: '42', ok: true }]);
  for (const bad of [null, {}, { a: 'drop', id: '42' }, { a: 'read' }]) assert.strictEqual(await c.handlers.text(bad), false);
  assert.strictEqual(did.length, 0);
  serial = null;
  assert.strictEqual(c.page().manage, false);
  assert.strictEqual(await c.handlers.text({ a: 'read', id: '42' }), false);
  assert.strictEqual(c.toWindow.pop().error, 'no way', 'the page says why');
  serial = 's';
  settings.messages = false;
  did.length = 0;
  assert.strictEqual(await c.handlers.text({ a: 'read', id: '42' }), false, 'Messages off');
  settings.messages = true;
  link.current = null;
  assert.strictEqual(await c.handlers.text({ a: 'read', id: '42' }), false, 'no phone');
  assert.strictEqual(did.length, 0);
}

async function texts() {
  for (const bad of ['', '1 or 1=1', '1"; reboot', null]) assert.strictEqual(Sms.command('delete', bad), null);
  assert.strictEqual(Sms.command('drop', '5'), null);
  for (const a of ['read', 'unread', 'delete']) {
    const l = Sms.command(a, '42');
    assert(l.includes('thread_id=42') && l.indexOf('WRITE_SMS allow') > 0, a);
    assert(l.lastIndexOf('WRITE_SMS ${was:-default}') > l.lastIndexOf('content '), 'the right is put back after');
  }
  const run = (r) => Sms.manage({ shell: async () => r }, 's', 'delete', '42');
  assert.deepStrictEqual(await run({ code: 0, out: '', err: '' }), { ok: true });
  assert.strictEqual((await run({ code: 0, out: 'Error while accessing provider:sms', err: '' })).ok, false);
  assert.strictEqual((await Sms.manage(null, null, 'read', '42')).ok, false);
}

(async () => { await route(); await managed(); await texts(); await sound(); console.log('callsound: sound both ways, stopping, refusals, which way it goes, and texts on the phone passed'); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); });
