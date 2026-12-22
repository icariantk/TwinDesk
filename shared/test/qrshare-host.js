// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share by QR code goes with the Files plugin (shared/qrshare-host.js, setQrShare), Electron stood in for.
//   positive  on: the window's channel is there, a right-click's files open the window shared; ones picked just before
//             the plugin started wait for it; on again after off works
//   negative  off: what's shared ends, the window closes, the channel goes; files picked while off aren't opened much
//             later; off twice, or before ever on, does nothing
//   wiring    every main turns it on and off with Files, and no main installs it on its own
// Run with: node shared/test/qrshare-host.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const Module = require('module');

const handlers = new Map();
const windows = [];
class BrowserWindow {
  constructor() {
    this.dead = false; this.sent = [];
    this.webContents = { send: (_c, v) => this.sent.push(v), setWindowOpenHandler() {}, on() {} };
    windows.push(this);
  }
  isDestroyed() { return this.dead; } isMinimized() { return false; } destroy() { this.dead = true; }
  show() {} focus() {} setMenuBarVisibility() {} loadFile() {} once() {} on() {}
}
const electron = {
  BrowserWindow, dialog: {}, shell: {},
  ipcMain: {
    handle(c, fn) { if (handlers.has(c)) throw new Error(`second handler for '${c}'`); handlers.set(c, fn); },
    removeHandler(c) { handlers.delete(c); },
  },
};
const load = Module._load;
Module._load = function (id, ...a) { return id === 'electron' ? electron : load.call(this, id, ...a); };

const { setQrShare, queue } = require('../qrshare-host.js');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-qrshare-host-'));
const file = path.join(dir, 'a.txt');
fs.writeFileSync(file, 'hello');
const opts = { win: () => null, saveDir: () => dir, addresses: () => ['127.0.0.1'], name: () => 'My PC' };
const get = (url) => new Promise((resolve) => http.get(url, (r) => { r.resume(); resolve(r.statusCode); }).on('error', (e) => resolve(e.code)));
const live = () => windows.filter((w) => !w.dead);

(async () => {
  setQrShare(false); // before ever on
  assert.strictEqual(handlers.size, 0);

  queue([file]); // picked while TwinDesk starts
  await delay(500);
  assert.strictEqual(windows.length, 0, 'nothing opens before Files runs');
  const qr = setQrShare(true, opts);
  assert.ok(handlers.has('qrShare'), 'on: the window can ask');
  for (let i = 0; i < 40 && !(live().length && live()[0].sent.length); i++) await delay(25);
  assert.strictEqual(live().length, 1, 'what waited opens, in one window');
  const v = await handlers.get('qrShare')(null, { op: 'view' });
  const url = JSON.stringify(v).match(/https?:\/\/127\.0\.0\.1:\d+[^"\\]*/);
  assert.ok(url, `shared at an address (${JSON.stringify(v).slice(0, 200)})`);
  assert.strictEqual(await get(url[0]), 200, 'and a device opens it');
  assert.ok(qr);

  setQrShare(false);
  assert.strictEqual(handlers.size, 0, 'off: no channel');
  assert.strictEqual(live().length, 0, 'off: its window closes');
  assert.notStrictEqual(await get(url[0]), 200, 'off: what was shared ends');
  setQrShare(false);

  queue([file]); // picked while off, and Files turned on a minute later
  await delay(500);
  const now = Date.now;
  Date.now = () => now() + 60000;
  try { setQrShare(true, opts); await delay(100); } finally { Date.now = now; }
  assert.strictEqual(live().length, 0, 'an old pick isn’t opened');
  assert.ok(handlers.has('qrShare'), 'on again');
  setQrShare(true, opts); // no second handler
  assert.strictEqual(handlers.size, 1);
  setQrShare(false);

  for (const m of ['mac', 'windows', 'linux']) for (const f of [`${m}/main.js`, `${m}/mesh/main.js`]) {
    const s = fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
    const at = s.indexOf("Hooks.serve('files'");
    assert.ok(at > 0 && s.slice(at, at + 2500).includes('.setQrShare(on, {'), `${f}: with the Files plugin`);
    assert.ok(!s.includes('installQrShare('), `${f}: only with it`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('qrshare-host: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
