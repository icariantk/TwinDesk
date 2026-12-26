// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An added plugin's mouse and keyboard (shared/plugin-input-ask.js) and the person's yes before them (shared/plugin-asks.js),
// on a real host with a made-up helper, made-up windows and a made-up answer: no event without a yes, and none on TwinDesk
// itself. Run with: node shared/test/plugin-input-ask.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');
const { PluginAsks } = require('../plugin-asks.js');
const { helperInput } = require('../plugin-input.js');
const { PluginInput, ownWindows } = require('../plugin-input-ask.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugin-input-'));
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const HOUR = 3600e3;

(async () => {
  // ---- the manifest ----
  const raw = { id: 'hand', name: 'Hand', version: '1.0.0', main: 'main.js', needs: ['input'] };
  for (const s of M.PLATFORMS) assert.ok(M.fit(M.manifest(raw).m, s, '3.4.2').ok, `an added plugin may ask for it on ${s}`);
  assert.strictEqual(M.fit(M.manifest({ ...raw, needs: ['windows'] }).m, 'win', '3.4.2').ok, false, 'the windows are still not for added ones');

  // ---- the host ----
  const sent = [];
  let up = true, busy = '', driven = false, idle = 5, answer = null;
  const asked = [];
  const helper = { send: (c, a) => { sent.push(a.ev ? [a.ev.t, a.ev.code || a.ev.b] : [c, a.text || a.x]); } };
  const input = helperInput({ helper: () => (up ? helper : null), busy: () => busy, driven: () => driven, idle: () => idle, platform: 'win32', log: () => {} });
  const own = { open: false, front: false, rects: [], at: { x: 5, y: 5 }, asking: () => own.open, focused: () => own.front, places: () => own.rects, cursor: () => own.at };
  const service = new PluginInput({ input: input.forAdded(), own, handsOff: 900 });
  const allow = (id, name, cap, q) => { asked.push([id, name, cap, q.why]); own.open = true; return new Promise((r) => { answer = r; q.signal.addEventListener('abort', () => r('deny')); }).finally(() => { own.open = false; }); };
  const make = (dir, id, needs) => {
    const d = path.join(tmp, dir, id);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'twindesk-plugin.json'), JSON.stringify({ ...raw, id, needs }));
    fs.writeFileSync(path.join(d, 'main.js'), `exports.activate = (ctx) => { const heard = []; ctx.handle('has', () => !!ctx.input); if (!ctx.input) return;
      if (ctx.input.onAllowed) ctx.input.onAllowed((h) => heard.push(h));
      ctx.handle('do', ({ what, args }) => ctx.input[what](...args)); ctx.handle('heard', () => heard.splice(0)); ctx.handle('same', () => typeof ctx.input.releaseAll); };`);
  };
  make('user', 'hand', ['input']);
  make('user', 'none', ['notify']);
  make('bundled', 'own', ['input']);
  const start = () => {
    const h = new PluginHost({ system: 'win', version: '3.4.2', bundledDir: path.join(tmp, 'bundled'), userDir: path.join(tmp, 'user'), dataDir: tmp, log: () => {}, services: { input, allow, askedInput: (x) => service.api(x) } });
    h.start();
    return h;
  };
  let host = start();
  for (const id of ['hand', 'none', 'own']) await host.act({ do: 'set', id, on: true });
  const op = async (name, args, id = 'hand') => { const r = await host.call(id, name, args); return r.ok ? r.value : r.error; };
  const act = (what, ...args) => op('do', { what, args });
  // Asks, and the person answers `how`.
  const say = async (how, what, ...args) => { answer = null; const p = act(what, ...args); await tick(); if (answer) answer(how); return p; };
  const set = (cap, how, id = 'hand') => host.act({ do: 'may', id, cap, how }).then((r) => r.ok);
  const may = () => host.cfg.may.hand;
  const seen = () => host.view().list.find((p) => p.id === 'hand').may;
  const events = () => sent.splice(0);

  assert.strictEqual(await op('has', {}, 'none'), false, 'one that didn’t ask for it has none');
  assert.strictEqual(await op('same', {}, 'own'), 'function', 'one that comes with TwinDesk has the service itself');
  assert.strictEqual(await op('same'), 'undefined', 'an added one never does');
  assert.deepStrictEqual([await set('input', 'always', 'own'), await set('input', 'always', 'none')], [false, false]);

  // Once: that call alone.
  assert.strictEqual(await say('once', 'keys', 'Ctrl+S', { why: 'To save' }), undefined);
  assert.deepStrictEqual(asked, [['hand', 'Hand', 'input', 'To save']]);
  assert.deepStrictEqual(events(), [['k.kd', 'ControlLeft'], ['k.kd', 'KeyS'], ['k.ku', 'KeyS'], ['k.ku', 'ControlLeft']]);
  assert.deepStrictEqual([may(), await act('allowed'), seen()[0].how], [undefined, 'ask', 'ask'], 'nothing kept');
  assert.ok(seen()[0].used > 0, 'its page says when');

  // No: nothing sent, and no other question for a while.
  assert.strictEqual(await say('deny', 'click', 100, 100), 'not allowed');
  assert.strictEqual(await say('once', 'click', 100, 100), 'not allowed');
  assert.deepStrictEqual([events(), asked.length], [[], 2]);
  await set('input', 'ask'); // the person says it may ask
  assert.strictEqual(await say('hello', 'wheel', 0, 1), 'not allowed', 'an answer that isn’t one is a no');
  await set('input', 'ask');

  // What can't be done isn't worth a question.
  const n = asked.length;
  for (const [what, ...args] of [['click', 'a', 1], ['move', NaN, 1], ['drag', 1, 1, 1], ['keys', 'Ctrl+Banana'], ['type', ''], ['type', 5], ['type', 'x'.repeat(20001)]]) assert.match(await act(what, ...args), /desktop points|keys:|text:/, what);
  busy = 'Sharing is in use'; assert.strictEqual(await act('wheel', 0, 1), busy); busy = '';
  up = false; assert.match(await act('wheel', 0, 1), /helper/); up = true;
  assert.deepStrictEqual([asked.length, events()], [n, []]);

  // For an hour: no more questions, kept over a restart, and it hears the end.
  await op('heard');
  await say('hour', 'click', 100, 100, { button: 'right', count: 2 });
  assert.deepStrictEqual(events(), [['moveTo', 100], ['k.md', 1], ['k.mu', 1], ['k.md', 1], ['k.mu', 1]]);
  assert.ok(Math.abs(may().input.until - Date.now() - HOUR) < 2000);
  await act('type', 'hi\n');
  assert.deepStrictEqual([events(), asked.length, await op('heard')], [[['type', 'h'], ['type', 'i'], ['k.kd', 'Enter'], ['k.ku', 'Enter']], n + 1, ['hour']]);
  host.stopAll();
  host = start();
  assert.strictEqual(await act('allowed'), 'hour');
  host.stopAll();
  host.cfg.may.hand.input.until = Date.now() + 200;
  host._save();
  host = start();
  await tick(400);
  assert.deepStrictEqual([await act('allowed'), await op('heard')], ['ask', ['ask']]);
  host.cfg.may.hand = { input: { how: 'hour', until: Date.now() + 9 * HOUR } };
  assert.strictEqual(await act('allowed'), 'ask', 'an hour too far ahead: the clock was changed');

  // ---- never on TwinDesk itself ----
  await set('input', 'always');
  own.rects = [{ x: 200, y: 200, width: 100, height: 100 }];
  assert.match(await act('click', 250, 250), /TwinDesk’s own window is there/);
  assert.match(await act('drag', 10, 10, 250, 250), /TwinDesk’s own window is there/);
  const e = events();
  assert.deepStrictEqual([e.filter((x) => x[0] === 'k.md').length, e.filter((x) => x[0] === 'k.mu').length], [1, 1], 'stopped at its edge, the button let go');
  own.at = { x: 210, y: 210 };
  assert.match(await act('wheel', 0, 1), /own window is there/, 'where the pointer already is');
  await act('keys', 'A');
  assert.strictEqual(events().length, 2, 'the keyboard goes to the window in front');
  own.at = { x: 5, y: 5 };
  own.front = true;
  for (const a of [['keys', 'Enter'], ['type', 'x'], ['click', 5, 5]]) assert.match(await act(...a), /in front/, a[0]);
  own.front = false;
  own.open = true;
  for (const a of [['keys', 'Enter'], ['click', 5, 5]]) assert.match(await act(...a), /question/, a[0]);
  own.open = false;
  own.rects = null;
  assert.match(await act('click', 5, 5), /Wayland/);
  own.rects = [];
  assert.deepStrictEqual(events(), []);
  // A window that opens between the move and the press.
  const p = act('click', 50, 50);
  await tick(10);
  own.rects = [{ x: 0, y: 0, width: 100, height: 100 }];
  assert.match(await p, /own window is there/);
  assert.deepStrictEqual(events(), [['moveTo', 50]]);
  own.rects = [];

  // ---- taken back halfway ----
  const typing = act('type', 'x'.repeat(200));
  await tick(60);
  assert.ok(await set('input', 'no'));
  assert.strictEqual(await typing, 'not allowed');
  assert.ok(events().length < 50, 'it stopped there');
  assert.deepStrictEqual([await act('keys', 'A'), events(), asked.length], ['not allowed', [], n + 1], 'no: not even asked');
  await set('input', 'always');
  const drag = act('drag', 0, 0, 90, 90);
  await tick(120);
  await host.act({ do: 'set', id: 'hand', on: false });
  await drag;
  assert.deepStrictEqual(events().pop(), ['k.mu', 0], 'turned off: the button isn’t left down');
  assert.strictEqual(await set('input', 'no'), false, 'off: nothing to change');
  await host.act({ do: 'set', id: 'hand', on: true });
  for (const [cap, how] of [['input', 'forever'], ['screen', 'always'], ['notify', 'always'], ['__proto__', 'always']]) assert.strictEqual(await set(cap, how), false, `${cap} ${how}`);

  // Answered on the Plugins page, or turned off, while the question is open.
  await set('input', 'ask');
  let open = act('keys', 'A');
  await tick();
  await set('input', 'always');
  assert.strictEqual(await open, undefined);
  await set('input', 'ask');
  events();
  open = act('keys', 'A');
  await tick();
  await host.act({ do: 'set', id: 'hand', on: false });
  await open;
  assert.deepStrictEqual([events(), own.open], [[], false]);
  await host.act({ do: 'set', id: 'hand', on: true });

  // Two at once: one question; a yes for once is for the first.
  const q = asked.length;
  answer = null;
  const two = [act('keys', 'A'), act('keys', 'B')];
  await tick(); answer('once');
  assert.deepStrictEqual([await two[0], await two[1], asked.length], [undefined, 'not allowed', q + 1]);

  // The click on the yes was the person's: it waits until their hands are off, and not for ever.
  await tick(1600);
  events();
  idle = 0;
  open = say('once', 'keys', 'A');
  await tick(150);
  assert.deepStrictEqual(events(), []);
  idle = 1;
  await open;
  assert.strictEqual(events().length, 2);
  await tick(1600);
  idle = 0;
  assert.match(await say('once', 'keys', 'A'), /Someone is using/);
  idle = 5;

  // Asked from TwinDesk's own window, which has the focus again after the yes: time to go to the app it's for.
  events();
  own.front = true;
  open = say('once', 'keys', 'A');
  await tick(150);
  assert.deepStrictEqual(events(), []);
  own.front = false;
  await open;
  assert.strictEqual(events().length, 2);
  // For a moment no window has the focus, before TwinDesk's has it again.
  open = say('once', 'keys', 'A');
  await tick(150);
  own.front = true;
  await tick(300);
  assert.deepStrictEqual(events(), []);
  own.front = false;
  await open;
  assert.strictEqual(events().length, 2);
  own.front = true;
  assert.match(await say('once', 'keys', 'A'), /in front/);
  own.front = false;
  events();

  // Used from another computer's mouse and keyboard: asked, and it works; the ones that come with TwinDesk still wait.
  busy = 'Sharing is in use';
  driven = true;
  await set('input', 'ask');
  assert.strictEqual((await act('can')).why, '');
  assert.strictEqual(await say('once', 'keys', 'A'), undefined);
  assert.strictEqual(events().length, 2);
  await assert.rejects(input.keys('A'), /Sharing is in use/);
  assert.strictEqual(input.can().why, busy);
  // This computer drives another: refused, unasked; and halfway, when it starts to.
  driven = false;
  const before = asked.length;
  assert.strictEqual(await act('keys', 'A'), busy);
  assert.deepStrictEqual([asked.length, events()], [before, []]);
  driven = true;
  await set('input', 'always');
  const long = act('type', 'x'.repeat(100));
  await tick(60);
  driven = false;
  assert.strictEqual(await long, busy);
  assert.ok(events().length < 50);
  busy = '';

  // One at a time, and not piled up.
  await set('input', 'always');
  events();
  const many = await Promise.all(Array.from({ length: 12 }, () => act('keys', 'A')));
  assert.deepStrictEqual([many.filter((r) => r === undefined).length, many.filter((r) => r === 'Too many actions at once').length], [8, 4]);
  assert.ok(events().every((x, i) => x[0] === (i % 2 ? 'k.ku' : 'k.kd')));

  // Removed: a plugin with the same id later starts without it.
  await host.act({ do: 'remove', id: 'hand' });
  assert.strictEqual(host.cfg.may.hand, undefined);
  host.stopAll();

  // ---- what's kept ----
  assert.deepStrictEqual(PluginAsks.clean({ a1: { input: { how: 'always' }, windows: { how: 'always' }, nope: { how: 'always' } }, b1: { input: { how: 'yes' } }, c1: { input: { how: 'hour', until: 'x' } }, 'Bad id': { input: { how: 'always' } } }), { a1: { input: { how: 'always', until: 0 } }, c1: { input: { how: 'hour', until: 0 } } });
  assert.deepStrictEqual(PluginAsks.clean(null), {});

  // ---- TwinDesk's windows ----
  const win = (o) => ({ isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, isFocusable: () => true, getBounds: () => ({ x: 1, y: 2, width: 3, height: 4 }), webContents: { id: 1 }, ...o });
  let list = [];
  const el = { app: { commandLine: { getSwitchValue: () => 'x11' } }, screen: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => list } };
  const W = ownWindows(el, () => ({ asks: [], all: new Map([[7, {}]]) }));
  list = [win({ isVisible: () => false }), win({ isMinimized: () => true }), win({ isFocusable: () => false }), win({ isDestroyed: () => true }), win({ webContents: { id: 7 } })];
  assert.deepStrictEqual(W.places(), [], 'hidden ones, edges and the plugins’ own don’t count');
  list = [win({})];
  assert.deepStrictEqual(W.places(), [{ x: 1, y: 2, width: 3, height: 4 }]);
  assert.strictEqual(W.asking(), false);
  assert.strictEqual(ownWindows(el, () => null).asking(), false);
  console.log('plugin-input-ask: ok');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
