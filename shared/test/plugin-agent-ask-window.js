// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Agent's question window (shared/plugins/agent/askwin.js) in Electron: everything drawn as text, its buttons off at
// first, then a real click on each answers. TWINDESK_SHOT: a folder for pictures.
// Run: linux/node_modules/electron/dist/electron shared/test/plugin-agent-ask-window.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const electron = require('electron');
const askwin = require('../plugins/agent/askwin.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LONG = 'Allow for this task lets it click, type, press keys and open apps there until this task is over, without asking again: also send or delete something.';

async function one(button, how, once, dark) {
  electron.nativeTheme.themeSource = dark ? 'dark' : 'light';
  let got = null;
  const close = askwin.show(electron, { title: 'use the mouse, keyboard and apps on MacBook', tool: 'computer-use_type_text', task: 'Answer Ana’s message and tidy the desktop', note: LONG,
    text: `text: <img src=x onerror="document.title='bad'">\n${'line\n'.repeat(once ? 1 : 60)}`, more: once ? 0 : 7, once, until: Date.now() + 120000 }, (h) => { got = h; });
  const win = electron.BrowserWindow.getAllWindows()[0];
  const js = (c) => win.webContents.executeJavaScript(c);
  for (let i = 0; i < 100 && !(await js('!!document.getElementById("title").textContent')); i++) await wait(30);
  assert.strictEqual(await js('document.getElementById("once").disabled'), true, 'off at first');
  const click = async () => {
    const r = await js(`(() => { const r = document.getElementById('${button}').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, ...r, button: 'left', clickCount: 1 });
  };
  await click(); await wait(100);
  assert.strictEqual(got, null, 'a click at once answers nothing');
  await wait(1000);
  await js('document.getElementById("once").click()'); await wait(100);
  assert.strictEqual(got, null, 'nor does a click made by a script');
  assert.strictEqual(await js('document.images.length + document.title'), '0TwinDesk Agent', 'text, not HTML');
  assert.strictEqual(await js('document.getElementById("task-yes").hidden'), !once);
  assert.ok(await js('[...document.querySelectorAll("button:not([hidden])")].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }) && document.documentElement.scrollHeight <= innerHeight'), 'it all fits');
  assert.ok(win.isVisible() && !win.isFocused(), 'shown, without the keyboard');
  if (process.env.TWINDESK_SHOT) fs.writeFileSync(path.join(process.env.TWINDESK_SHOT, `ask-${how}.png`), (await win.webContents.capturePage()).toPNG());
  await click(); await wait(150);
  assert.strictEqual(got, how);
  close(); close();
  assert.ok(win.isDestroyed());
}

electron.app.on('window-all-closed', () => {});
electron.app.whenReady().then(async () => {
  await one('once', 'once', false, false);
  await one('task-yes', 'task', true, true);
  await one('no', 'no', true, false);
  await one('stop', 'stop', true, true);
  console.log('plugin-agent-ask-window: ok');
  electron.app.exit(0);
}).catch((e) => { console.error(e); electron.app.exit(1); });
