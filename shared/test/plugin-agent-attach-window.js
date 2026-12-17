// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files for a chat message (the Agent's chat: TdPlugins.page chat attach) in a real TwinDesk window (Linux's; the
// same renderer code everywhere): the + button asks the plugin to open the picker; a paste and a drop send the
// file's bytes (base64, never a path); the waiting files show above the box with ×; Send goes with files and no
// text; a sent message shows its files. Saves a picture of it to $TD_SHOT when set.
// Run: linux/node_modules/electron/dist/electron shared/test/plugin-agent-attach-window.js
'use strict';
if (!process.versions.electron) {
  console.log('plugin-agent-attach-window: run with Electron to check the real window');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');

const ROOT = path.resolve(__dirname, '../..');
const dir = path.join(ROOT, 'linux');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-attach-window-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.error('plugin-agent-attach-window: timed out'); app.exit(1); }, 60000);

const mk = (id, main, extra = {}) => {
  const d = path.join(temp, 'plugins', id);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'twindesk-plugin.json'), JSON.stringify({ id, name: id, version: '1.0.0', engines: { api: 1 }, platforms: ['linux'], main: 'main.js', needs: [], page: { title: id }, ...extra }));
  fs.writeFileSync(path.join(d, 'main.js'), main);
};
mk('chatty', `exports.activate = (ctx) => {
  const calls = [];
  const files = [];
  const messages = [];
  let n = 0;
  ctx.handle('calls', async () => calls);
  ctx.handle('attach', async (a) => {
    calls.push({ op: 'attach', ...a });
    if (a.remove) files.splice(files.findIndex((f) => f.id === a.remove), 1);
    else if (a.pick) files.push({ id: 'p' + (++n), name: 'picked.md', kind: 'text', size: 2048 });
    else if (a.name === 'bad.zip') throw new Error('bad.zip isn’t text, a picture or a PDF');
    else files.push({ id: 'd' + (++n), name: a.name, kind: /png$/.test(a.name) ? 'image' : 'text', size: Buffer.from(a.data, 'base64').length });
    ctx.refresh();
    return { files };
  });
  ctx.handle('run', async (a) => {
    calls.push({ op: 'run', ...a });
    messages.push({ from: 'you', at: Date.now(), text: a.prompt || '', files: files.map(({ name, kind }) => ({ name, kind })) });
    messages.push({ from: 'agent', at: Date.now() + 1, text: 'Got **' + files.length + '** files.' });
    files.splice(0);
    ctx.refresh();
    return { started: true };
  });
  ctx.page(() => [{ chat: { messages, send: { op: 'run', arg: 'prompt', placeholder: 'Say something' },
    attach: { op: 'attach', files, hint: 'Text, pictures and PDFs' } } }]);
};`);

app.whenReady().then(async () => {
  try {
    let win = null;
    const push = () => { if (win && !win.isDestroyed()) win.webContents.send('state', buildState()); };
    const host = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(ROOT, 'shared', 'plugins'), userDir: path.join(temp, 'plugins'), dataDir: temp, services: { pick: async () => [] }, push: () => push(), log: () => {} });
    host.start();
    assert.ok((await host.act({ do: 'set', id: 'chatty', on: true })).ok);
    ipcMain.handle('plugin', (_e, a) => host.act(a));

    const model = require(path.join(dir, 'settings.js'));
    const settings = model.normalize({ ui: { tab: 'general' }, setup: { done: true } });
    const base = {
      ...settings, device: { id: 'local', name: 'nitro' }, peer: null, link: { state: 'idle' }, paired: null, guests: [], found: [], addresses: ['192.0.2.10'],
      discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' }, clipboard: { ...settings.clipboard, history: [] }, camera: { on: false }, vcam: {},
      pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false } }, pcApps: {}, apps: { list: [] },
      terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, received: '/tmp', smb: {}, incoming: [], drag: {}, clip: {} },
      notifs: { ...settings.notifs, history: [], apps: [] }, phone: { nearby: [], assets: 0, settings: settings.phone }, setup: { missing: [], show: false },
      net: { ...settings.net, radio: 'on' }, hub: { ...settings.hub, connected: false }, about: { app: { name: 'TwinDesk', version: '3.3.4' }, pc: {} }, updates: {}, mesh: {}, peers: [],
    };
    const buildState = () => ({ ...base, ui: settings.ui, plugins: host.view() });
    require(path.join(dir, 'ipc.js'))({
      settings, buildState, save() {}, push, onLanguage() {}, phone: { assetsView: () => ({ wallpaper: '', apps: [] }) },
      link: { peerOs: 'linux' }, peerApps: { refresh() {} }, apps: { refresh() {} }, hub: () => ({ act() {} }), phoneHub: () => ({ act() {} }), plugins: () => host,
    });
    win = new BrowserWindow({ show: false, width: 1100, height: 900, webPreferences: { preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
    await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en', plugins: host.pageQuery() } });
    for (let i = 0; i < 100 && !(await win.webContents.executeJavaScript('!!UI.state')); i++) await delay(30);
    push();
    const js = (code) => win.webContents.executeJavaScript(code);
    const PAGE = "document.querySelector('#page-plugin-chatty')";
    win.webContents.send('go', 'plugin-chatty');
    for (let i = 0; i < 100 && !(await js(`!!(${PAGE}) && !!(${PAGE}).querySelector('.pchat-attach')`)); i++) await delay(50);
    const calls = async () => (await host.act({ do: 'call', id: 'chatty', op: 'calls', args: {} })).value;
    const waitFor = async (fn, what) => { for (let i = 0; i < 60; i++) { push(); if (await fn()) return; await delay(50); } throw new Error('timed out: ' + what); };
    const chips = () => js(`[...(${PAGE}).querySelectorAll('.pchat-files .pchat-file')].map((c) => c.querySelector('.pchat-file-name').textContent + '|' + c.querySelector('.pchat-file-size').textContent)`);

    // The + button: shown, named, asks for the picker.
    assert.deepStrictEqual(await js(`(() => { const b = (${PAGE}).querySelector('.pchat-attach'); return [b.hidden, b.getAttribute('aria-label'), b.title]; })()`), [false, 'Attach files', 'Text, pictures and PDFs']);
    assert.strictEqual(await js(`(${PAGE}).querySelector('.pchat-files').hidden`), true, 'nothing waiting: no list');
    await js(`(${PAGE}).querySelector('.pchat-attach').click(); true`);
    await waitFor(async () => (await chips()).length === 1, 'picked file shown');
    assert.deepStrictEqual((await calls())[0], { op: 'attach', pick: true });
    assert.deepStrictEqual(await chips(), ['picked.md|2 KB']);

    // A paste: the file's bytes in base64, under its name.
    await js(`(() => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], 'shot.png', { type: 'image/png' }));
      const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      (${PAGE}).querySelector('.pchat-input').dispatchEvent(e);
      return e.defaultPrevented;
    })()`);
    await waitFor(async () => (await chips()).length === 2, 'pasted file shown');
    const pasted = (await calls())[1];
    assert.deepStrictEqual(pasted, { op: 'attach', name: 'shot.png', data: Buffer.from([137, 80, 78, 71, 1, 2, 3]).toString('base64') });
    assert.ok(!('path' in pasted), 'never a path');

    // A drop on the card: the same; one the plugin refuses says why under the box.
    await js(`(() => {
      const card = (${PAGE}).querySelector('.pchat');
      const dt = new DataTransfer();
      dt.items.add(new File(['hello'], 'note.txt', { type: 'text/plain' }));
      dt.items.add(new File(['PK'], 'bad.zip', { type: 'application/zip' }));
      card.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      window.__dropLit = card.classList.contains('pchat-drop');
      card.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      return true;
    })()`);
    await waitFor(async () => (await chips()).length === 3 && (await js(`!(${PAGE}).querySelector('.pchat-why').hidden`)), 'dropped file shown, refusal said');
    assert.strictEqual(await js('window.__dropLit'), true, 'the card shows where to drop');
    assert.strictEqual(await js(`(${PAGE}).querySelector('.pchat').classList.contains('pchat-drop')`), false, 'and stops once dropped');
    assert.match(await js(`(${PAGE}).querySelector('.pchat-why').textContent`), /bad\.zip isn’t text/);
    assert.deepStrictEqual((await chips()).map((x) => x.split('|')[0]), ['picked.md', 'shot.png', 'note.txt']);

    // × takes one away.
    assert.strictEqual(await js(`(${PAGE}).querySelectorAll('.pchat-file-x')[0].getAttribute('aria-label')`), 'Remove picked.md');
    await js(`(${PAGE}).querySelectorAll('.pchat-file-x')[0].click(); true`);
    await waitFor(async () => (await chips()).length === 2, 'one removed');
    if (process.env.TD_SHOT) { await delay(200); fs.writeFileSync(process.env.TD_SHOT.replace(/\.png$/, '-waiting.png'), (await win.webContents.capturePage()).toPNG()); }

    // Send with files and no text: it goes; the message shows its files; none wait any more.
    await js(`(${PAGE}).querySelector('.pchat-compose .btn.primary').click(); true`);
    await waitFor(async () => (await js(`(${PAGE}).querySelectorAll('.pchat-msg.you .pchat-file').length`)) === 2, 'sent message shows its files');
    const run = (await calls()).filter((c) => c.op === 'run')[0];
    assert.deepStrictEqual(run, { op: 'run', prompt: '' });
    assert.deepStrictEqual(await js(`[...(${PAGE}).querySelectorAll('.pchat-msg.you .pchat-file-name')].map((x) => x.textContent)`), ['shot.png', 'note.txt']);
    assert.strictEqual(await js(`(${PAGE}).querySelector('.pchat-files').hidden`), true);
    assert.strictEqual(await js(`(${PAGE}).querySelector('.pchat-why').hidden`), true, 'the earlier refusal goes once a message is sent');
    if (process.env.TD_SHOT) { await delay(200); fs.writeFileSync(process.env.TD_SHOT, (await win.webContents.capturePage()).toPNG()); }
    console.log('plugin-agent-attach-window: ok');
    app.exit(0);
  } catch (e) {
    console.error(e);
    app.exit(1);
  }
});
