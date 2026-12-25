// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The plugin store on the Plugins page, in the real window (shared/ui-plugins.js, shared/plugin-shop.js), one-to-one
// and Multi-device: nothing asked before Browse, what a plugin asks for said before Install, then it runs with its
// page (one made for upstream's window, without our helper) in the sidebar; an update; removed again.
// Run: <electron> shared/test/plugin-shop-window.js   (TWINDESK_PLATFORM=windows: the PC's; TWINDESK_SHOTS=dir: pictures)
'use strict';
if (!process.versions.electron) {
  console.log('plugin-shop-window: run with Electron to check the actual page');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');
const { Shop } = require('../plugin-shop.js');
const Frame = require('../plugin-frame.js');
const Z = require('../zipstore.js');
const ROOT = path.resolve(__dirname, '../..');
const PLATFORM = process.env.TWINDESK_PLATFORM === 'windows' ? 'windows' : 'linux';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-shop-window-'));
Frame.register();
app.setPath('userData', path.join(temp, 'profile'));
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.error('plugin-shop-window: timed out'); app.exit(1); }, 55000);

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const KEY = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
function store(version, needs) {
  const dir = fs.mkdtempSync(path.join(temp, 'src-'));
  fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify({ id: 'cat', name: 'Cat', version, needs, page: { title: 'Cat', html: 'page.html' } }));
  fs.writeFileSync(path.join(dir, 'main.js'), 'exports.activate = (ctx) => { let n = 0; ctx.state(() => ({ n })); ctx.handle("add", () => { n += 1; ctx.refresh(); return n; }); };');
  fs.writeFileSync(path.join(dir, 'page.html'), '<!doctype html><html><head></head><body><b id="n"></b><script>TwinDesk.onState((s) => { document.getElementById("n").textContent = "n=" + s.n; if (!s.n) TwinDesk.call("add"); });</script></body></html>');
  const zip = Z.zip(Z.folder(dir, ''));
  const entry = (id, v, x) => ({ id, name: id === 'cat' ? 'Cat' : 'Newer', description: `<b>${id}</b>`, author: 'me', license: 'GPL-3.0', homepage: 'https://example.test/', versions: [{ version: v, needs, notes: 'More', files: [{ os: 'any', arch: 'any', url: 'https://store.test/z', sha256: crypto.createHash('sha256').update(zip).digest('hex'), size: zip.length }], ...x }] });
  const index = JSON.stringify({ format: 1, serial: 1, plugins: [entry('cat', version), entry('newer', '1.0.0', { twindesk: '>=9.0.0' })] });
  const files = { 'index.json': index, 'index.json.sig': crypto.sign(null, Buffer.from(index), privateKey).toString('base64'), z: zip };
  const fetch = async (u) => { fetch.asked += 1; return { ok: true, status: 200, body: [Buffer.from(files[u.split('/').pop()])] }; };
  fetch.asked = 0;
  return fetch;
}

async function testMode(mode) {
  const dir = path.join(ROOT, mode);
  const data = path.join(temp, mode.replace('/', '-'));
  fs.mkdirSync(data, { recursive: true });
  const opened = [];
  let push = () => {};
  const host = new PluginHost({ system: PLATFORM === 'windows' ? 'win' : 'linux', version: '3.4.1', bundledDir: '', userDir: path.join(data, 'plugins'), dataDir: data, services: { open: (u) => opened.push(u) }, push: () => push(), log() {} });
  const fetch = store('1.0.0', ['notify']);
  host.shop = new Shop(host, { fetch, store: { key: KEY, base: 'https://store.test/' } });
  host.start();
  const settings = require(path.join(dir, 'settings.js')).normalize({ ui: { tab: 'plugins', language: 'en' }, setup: { done: true } });
  const state = () => ({
    ...settings, device: { id: 'local', name: 'nitro' }, name: 'nitro', peer: null, link: { state: 'idle' }, paired: null, guests: [], found: [], addresses: ['192.0.2.10'], discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' },
    clipboard: { ...settings.clipboard, history: [] }, camera: {}, vcam: {}, pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: {}, vdd: {} }, pcApps: {}, apps: { list: [] }, terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, smb: {}, incoming: [], drag: {}, clip: {} },
    notifs: { ...settings.notifs, history: [], apps: [] }, setup: { missing: [], show: false }, net: { ...settings.net }, web: { cfg: { ...settings.web }, devices: [] }, about: { app: { name: 'TwinDesk', version: '3.4.1' }, pc: {} }, updates: {}, mesh: {}, peers: [], phone: { nearby: [], assets: 0, settings: settings.phone }, hub: { ...settings.hub }, ui: settings.ui, plugins: host.view(),
  });
  const win = new BrowserWindow({ show: false, width: 1100, height: 900, webPreferences: { preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', ({ message }) => { if (/Uncaught|render .*:|build .*:/.test(message)) errors.push(message); });
  push = () => { if (!win.isDestroyed()) win.webContents.send('state', state()); };
  host.onPages = (pages) => { const u = new URL(win.webContents.getURL()); u.searchParams.set('plugins', pages); win.loadURL(u.toString()); }; // as start() does
  ipcMain.removeHandler('plugin');
  ipcMain.handle('plugin', (_e, a) => host.act(a));
  Frame.current = host;
  require(path.join(dir, 'ipc.js'))({ settings, buildState: state, save() {}, push, sound: { setSpeakers() {}, apply() {} }, onLanguage() {}, phone: { assetsView: () => ({ wallpaper: '', apps: [] }) }, link: {}, peerApps: { refresh() {} }, apps: { refresh() {} }, plugins: () => host,
    hub: Object.assign(() => ({ act() {} }), { bus: { onPeer() {}, on() {} } }), phoneHub: () => ({ act() {} }) });
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = async (what, code) => { for (let i = 0; i < 200; i++) { if (await js(code).catch(() => false)) return; await delay(40); } assert.fail(`${mode}: ${what}`); };
  const shot = async (name) => { if (process.env.TWINDESK_SHOTS) { await delay(300); fs.writeFileSync(path.join(process.env.TWINDESK_SHOTS, `shop-${mode.replace('/', '-')}-${name}.png`), (await win.webContents.capturePage()).toPNG()); } };
  const page = `document.querySelector('#page-plugins')`;
  const btn = (text) => `[...${page}.querySelectorAll('button')].find((b) => b.offsetHeight && b.textContent === ${JSON.stringify(text)})`;
  const press = async (text) => { await until(`a button ${text}`, `!!${btn(text)}`); await js(`${btn(text)}.click()`); };

  await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en' } });
  await until('the window', `!!window.UI && !!UI.state`);
  await js(`localStorage.setItem('td.tour', JSON.stringify({ tour: true, news: '3.4.0' })); document.querySelectorAll('.tw, .tw-pill, .tour').forEach((x) => x.remove()); 1`);
  await js(`UI.go('plugins'); window.said = []; window.answer = false; window.confirm = (m) => { said.push(m); return answer; }; 1`);
  await until('the store’s card', `!!${btn('Browse')}`);
  assert.strictEqual(fetch.asked, 0, 'nothing asked before Browse');
  await press('Browse');
  await until('its list', `${page}.textContent.includes('<b>cat</b>')`); // text, never HTML
  assert.ok(await js(`${page}.textContent.includes('Requires TwinDesk 9.0.0 or later')`));
  await js(`${btn('Details')}.click()`);
  await delay(100);
  assert.deepStrictEqual(opened, ['https://example.test/']);
  await shot('list');
  await press('Install');
  await delay(200);
  assert.ok((await js('said[0]')).includes('Show notifications') && !host.plugins.has('cat'), 'told what it asks for; no: nothing installed');
  await js('answer = true; 1');
  await press('Install');
  await delay(300);
  await until('its tab, once the window loaded again', `!!document.querySelector('#nav [aria-controls="page-plugin-cat"]') && !!UI.state && (UI.state.plugins.list[0] || {}).running`);
  await js(`UI.go('plugin-cat'); 1`);
  let text = '';
  for (let i = 0; i < 100 && text !== 'n=1'; i++) { await delay(50); const f = win.webContents.mainFrame.frames.find((x) => x.url.startsWith('tdplugin://cat/')); text = f ? await f.executeJavaScript('document.body ? document.body.innerText.trim() : ""').catch(() => '') : ''; }
  assert.strictEqual(text, 'n=1', 'its page talks to it, without loading the helper itself');
  await shot('page');

  host.shop.fetch = store('1.1.0', ['notify', 'clipboard', 'peer', 'remote']);
  await js(`UI.go('plugins'); window.said = []; window.confirm = (m) => { said.push(m); return true; }; 1`);
  await host.shop.check();
  await press('Update');
  for (let i = 0; i < 100 && host.plugins.get('cat').m.version !== '1.1.0'; i++) await delay(40);
  assert.strictEqual(host.plugins.get('cat').m.version, '1.1.0');
  assert.ok((await js('said[0]')).includes('Read and change what you copy'), 'what it asks for on top');
  await until('updated', `!${btn('Update')}`);
  await shot('updated');
  // It offers something to other devices now (ctx.remote), without any tool: its Other devices, where one is allowed.
  assert.ok((await js('said[0]')).includes('Be used from your other computers'));
  host.attach({ hub: { bus: { on() {}, onPeer() {}, send: () => true, connectedIds: () => ['mac1'] }, peers: () => [{ id: 'mac1', name: 'Studio Mac', os: 'mac', connected: true }] } });
  push();
  await js(`UI.go('plugin-cat'); 1`);
  const own = `document.querySelector('#page-plugin-cat')`;
  await until('Other devices', `!!${own} && ${own}.textContent.includes('Which of your computers may use Cat on this one') && ${own}.textContent.includes('Studio Mac')`);
  const allow = `${own}.querySelector('[role="switch"][aria-label="Studio Mac"], input[aria-label="Studio Mac"]')`;
  await until('its switch', `!!${allow}`);
  await js(`${allow}.click(); 1`);
  for (let i = 0; i < 100 && !(host.cfg.grants.cat || {}).mac1; i++) await delay(40);
  assert.ok(host.cfg.grants.cat.mac1 > Date.now() + 3500e3, 'for an hour');
  await until('until when', `${own}.textContent.includes('Allowed until')`);
  await shot('devices');
  // A device that keeps asking (or using it), and the plugin's other cards changing, leave its switches and Stop in place.
  const kept = `${own}.contains(window.kept) && window.kept.isConnected`;
  const cat = host.plugins.get('cat');
  host._used(cat, 'mac1', 'one');
  host.push();
  await until('Stop', `${own}.textContent.includes('Last: one') && [...${own}.querySelectorAll('button')].some((x) => x.textContent === 'Stop')`);
  await js(`window.kept = [...${own}.querySelectorAll('button')].find((x) => x.textContent === 'Stop'); 1`);
  host._used(cat, 'mac1', 'two');
  host.push();
  await until('the last use', `${own}.textContent.includes('Last: two')`);
  assert.ok(await js(kept), 'Stop is the same button');
  cat.live.page = () => [{ title: 'More', rows: [{ label: 'another card' }] }];
  host.push();
  await until('its new card', `${own}.textContent.includes('another card')`);
  assert.ok(await js(kept), 'and with another card changed');
  await js(`window.kept.click(); 1`);
  for (let i = 0; i < 100 && host.cfg.grants.cat; i++) await delay(40);
  assert.ok(!host.cfg.grants.cat, 'Stop: every permission taken back');
  host._refused(cat, 'mac1', 'one');
  await until('who was refused', `${own}.textContent.includes('Studio Mac asked to use it here')`);
  await js(`window.kept = ${allow}; window.redrawn = 0; new MutationObserver((l) => { redrawn += l.length; }).observe(kept.closest('.card'), { childList: true }); 1`);
  for (let i = 0; i < 5; i++) { host._refused(cat, 'mac1', 'one'); await delay(60); }
  assert.ok(await js(`${kept} && !window.redrawn`), 'refused again: the same switch');
  await js(`UI.go('plugins'); 1`);
  await press('Remove');
  for (let i = 0; i < 100 && host.plugins.has('cat'); i++) await delay(40);
  assert.ok(!host.plugins.has('cat'));
  assert.deepStrictEqual(errors, [], mode);
  host.stopAll();
  win.destroy();
  for (const c of ipcMain._invokeHandlers ? [...ipcMain._invokeHandlers.keys()] : []) ipcMain.removeHandler(c);
  ipcMain.removeAllListeners();
}

app.whenReady().then(async () => {
  try {
    Frame.handle({ get plugins() { return Frame.current ? Frame.current.plugins : new Map(); } });
    for (const mode of [PLATFORM, `${PLATFORM}/mesh`]) { await testMode(mode); console.log(`plugin-shop-window: ${mode}: ok`); }
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(0);
  } catch (e) { console.error(e); app.exit(1); }
});
