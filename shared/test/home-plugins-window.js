// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Home, Explore and the device kept while away (shared/ui-home.js, ui-explore.js, ui-focus.js) with the plugins and
// the device bar, in the real window, both modes:
//   - nothing connected: Plugins and a plugin's own page stay in the sidebar, pages that need a device don't;
//   - Home lists the devices though their tiles are in the device bar; what a plugin that's off does isn't offered;
//   - Explore says a feature's plugin is off; its preview has no page of a plugin that's off;
//   - a device away comes first in the device bar, and the others nearby stay chips.
// Run: <electron> shared/test/home-plugins-window.js   (TWINDESK_PLATFORM=windows for the PC's; TWINDESK_SHOTS=dir: pictures)
'use strict';
if (!process.versions.electron) {
  console.log('home-plugins-window: run with Electron to check the actual pages');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');
const ROOT = path.resolve(__dirname, '../..');
const PLATFORM = process.env.TWINDESK_PLATFORM === 'windows' ? 'windows' : 'linux';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-home-plugins-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
setTimeout(() => { console.error('home-plugins-window: timed out'); app.exit(1); }, 55000);

async function testMode(mode) {
  const dir = path.join(ROOT, mode);
  const mesh = mode.endsWith('mesh');
  // The bundled plugins as the window sees them, on or off as told here; none is started.
  const host = new PluginHost({ system: PLATFORM === 'windows' ? 'win' : 'linux', version: '3.3.5', bundledDir: path.join(ROOT, 'shared', 'plugins'), userDir: path.join(temp, 'plugins'), dataDir: path.join(temp, mode.replace('/', '-')), services: {}, push() {}, log() {} });
  if (host.scan) host.scan();
  const off = new Set();
  const plugins = () => {
    const v = host.view();
    const list = v.list.map((p) => ({ ...p, enabled: !off.has(p.id), running: !off.has(p.id) }));
    const state = {};
    for (const id of ['clipboard', 'audio', 'notifications']) if (!off.has(id)) state[id] = {};
    return { ...v, list, state };
  };
  const model = require(path.join(dir, 'settings.js'));
  const settings = model.normalize({ ui: { tab: 'home', language: 'en' }, setup: { done: true } });
  let extra = {};
  const buildState = () => ({
    ...settings, device: { id: 'local', name: 'nitro' }, name: 'nitro', peer: null, link: { state: 'idle' }, paired: null, guests: [], found: [], addresses: ['192.0.2.10'],
    discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' }, clipboard: { ...settings.clipboard, history: [] }, camera: { on: false }, vcam: {},
    pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false }, vdd: { checked: true, installed: true } }, pcApps: {}, apps: { list: [] },
    terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, received: '/tmp', smb: {}, incoming: [], drag: {}, clip: {} },
    notifs: { ...settings.notifs, history: [], apps: [] }, setup: { missing: [], show: false }, net: { ...settings.net, radio: 'on' }, hub: { ...settings.hub, connected: false },
    web: { cfg: { ...settings.web }, devices: [] }, about: { app: { name: 'TwinDesk', version: '3.3.5' }, pc: {} }, updates: {}, mesh: {}, peers: [], mesh_: mesh,
    phone: { nearby: [{ id: 'px', name: 'Pixel', os: 'android' }, { id: 'tb', name: 'Tablet', os: 'android' }], assets: 0, settings: settings.phone },
    ui: settings.ui, plugins: plugins(), ...extra,
  });
  const win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: { preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
  win.webContents.on('console-message', ({ message }) => { if (/Uncaught|card .*:/.test(message)) errors.push(`${mode}: ${message}`); });
  const push = async () => { win.webContents.send('state', buildState()); await delay(150); };
  ipcMain.handle('plugin', () => ({ ok: true }));
  require(path.join(dir, 'ipc.js'))({
    settings, buildState, save() {}, push() {}, onLanguage() {}, phone: { assetsView: () => ({ wallpaper: '', apps: [] }) },
    link: { peerOs: 'linux' }, peerApps: { refresh() {} }, apps: { refresh() {} }, plugins: () => host,
    hub: Object.assign(() => ({ act() {} }), { bus: { onPeer() {}, on() {} } }), phoneHub: () => ({ act() {} }),
  });
  for (const c of ['wallpaper', 'qrPair', 'soundSpeakers']) { ipcMain.removeHandler(c); ipcMain.handle(c, () => null); }
  const js = (code) => win.webContents.executeJavaScript(`(() => { try { return (${code.replace(/^((?:[^;]*;\s*)+)true$/, (m, x) => `(() => { ${x} return true; })()`)}); } catch (e) { return { threw: String(e.stack) }; } })()`)
    .then((v) => { if (v && v.threw) throw new Error(`${code.slice(0, 80)}: ${v.threw}`); return v; });
  const nav = () => js('[...document.querySelectorAll(":is(#nav, #nav-pins) .nav-item[aria-controls]")].filter((b) => !b.closest("[hidden]")).map((b) => b.getAttribute("aria-controls").slice(5))');
  const shot = async (name) => { if (process.env.TWINDESK_SHOTS) { await delay(700); fs.writeFileSync(path.join(process.env.TWINDESK_SHOTS, `${mode.replace('/', '-')}-${name}.png`), (await win.webContents.capturePage()).toPNG()); } };
  const go = async (id) => { win.webContents.send('go', id); await delay(150); };
  try {
    const q = { query: { language: 'en', plugins: JSON.stringify(JSON.parse(host.pageQuery())) } };
    await win.loadFile(path.join(dir, 'app.html'), q);
    // As after a first start: no setup, no tour over the pages.
    await js('localStorage.clear(); localStorage.setItem("td.tour", JSON.stringify({ tour: true, news: "3.3.5" })); true');
    await win.loadFile(path.join(dir, 'app.html'), q);
    for (let i = 0; i < 100 && !(await js('!!UI.state')); i++) await delay(30);
    await push();
    await js('document.querySelectorAll(".tw, .tw-pill, .tour").forEach((x) => x.remove()); true');

    // Nothing connected.
    let n = await nav();
    for (const id of ['home', 'connection', 'explore', 'plugins', 'files']) assert.ok(n.includes(id), `${mode}: ${id} with nothing connected (${n.join(' ')})`);
    const own = (await js('UI.tabs.map((d) => d.id)')).filter((id) => id.startsWith('plugin-'));
    assert.ok(own.length, 'a plugin with its own page');
    for (const id of own) assert.ok(n.includes(id), `${mode}: ${id} (a plugin's own page) with nothing connected (${n.join(' ')})`);
    assert.ok(!n.includes('terminal') && !n.includes('clipboard'), `${mode}: no page that needs a device (${n.join(' ')})`);
    await go('home');
    const homeText = () => js('document.getElementById("page-home").innerText');
    let h = await homeText();
    assert.ok(/Pixel/.test(h) && /Tablet/.test(h), `${mode}: Home lists the devices of the device bar`);
    assert.strictEqual(await js('!!document.querySelector("#devbar #phones .phone-tile")'), true, `${mode}: their tiles are in the bar`);
    assert.ok(/Share by QR code/.test(h) && /File Shelf/.test(h), `${mode}: Share without connecting`);
    await shot('home');

    // Files off: its two ways to share go; TwinDesk Web off too: the card.
    off.add('files'); await push();
    h = await homeText();
    assert.ok(!/Share by QR code|File Shelf/.test(h) && /Share without connecting/i.test(h), `${mode}: Files off: no QR code or File Shelf on Home`);
    off.add('web'); await push();
    assert.ok(!/Share without connecting/i.test(await homeText()), `${mode}: TwinDesk Web off too: no card`);
    n = await nav();
    assert.ok(!n.includes('files') && !n.includes('web') && n.includes('plugins'), `${mode}: their pages go, Plugins stays`);
    off.clear(); await push();

    // Explore: a feature whose plugin is off says so; the preview hasn't its page.
    await go('explore');
    const exp = () => js('document.getElementById("page-explore").innerText');
    assert.ok(!/turn it on in Plugins/.test(await exp()), `${mode}: Calls on`);
    off.add('calls'); await push();
    await js('UI.explore("computer"); UI.explore("android"); true'); await delay(100);
    assert.match(await exp(), /turn it on in Plugins/, `${mode}: Calls off: said`);
    await shot('explore');
    await js('UI.previewKind("android"); true'); await delay(200); await push();
    n = await nav();
    assert.ok(n.includes('notifications') && !n.includes('calls') && n.includes('plugins'), `${mode}: the preview without Calls (${n.join(' ')})`);
    await js('UI.previewKind(null); true'); off.clear(); await push();

    // An iPhone nearby whose screen also comes through a USB cable of the mesh: a click connects, its small button shows the screen.
    if (mesh) {
      const did = [];
      for (const c of ['connectPhone', 'iosScreen']) { ipcMain.removeHandler(c); ipcMain.handle(c, (e, id) => { did.push(`${c} ${id}`); }); }
      const phone = { nearby: [{ id: 'ip', name: 'iPhone', os: 'ios' }], assets: 0, settings: settings.phone };
      extra = { phone }; await push();
      assert.strictEqual(await js('!!document.querySelector(".tile-screen")'), false, `${mode}: no cable: no screen button`);
      extra = { phone, iosScreens: [{ id: 'ip', name: 'iPhone' }] }; await push();
      const box = await js('(() => { const x = document.querySelector("#phones .tile-screen"), r = x && x.getBoundingClientRect(), b = x && x.parentNode.getBoundingClientRect(), n = x && x.parentNode.querySelector(".phone-text").getBoundingClientRect(); return x && { w: r.width, h: r.height, icon: !!x.querySelector("svg"), label: x.getAttribute("aria-label"), inside: r.right <= b.right && r.left >= n.right }; })()');
      assert.deepStrictEqual(box, { w: 24, h: 24, icon: true, label: 'Show Phone Screen', inside: true }, `${mode}: the cable plugged in: the button comes, beside the name`);
      await shot('cable');
      await js('document.querySelector("#phones .phone-tile").click(); true'); await delay(50);
      assert.deepStrictEqual(did, ['connectPhone ip'], `${mode}: a click connects`);
      await js('document.querySelector("#phones .tile-screen").click(); true'); await delay(50);
      assert.deepStrictEqual(did.splice(0), ['connectPhone ip', 'iosScreen ip'], `${mode}: the button: only the screen`);
      await js('document.querySelector("#phones .phone-tile").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); true'); await delay(50);
      assert.deepStrictEqual(did, ['iosScreen ip'], `${mode}: a right-click: its screen`);
      extra = {}; await push();
    }

    // Away: the last device, not here now, first in the bar; the others stay.
    await js('localStorage.setItem("td.focus.last", JSON.stringify({ id: "s9", name: "Galaxy", kind: "android", os: "android", at: Date.now() - 7200000 })); true');
    await push(); await go('home');
    const bar = await js('[...document.querySelectorAll("#devbar .devbar-strip .phone-tile")].filter((b) => b.getClientRects().length).map((b) => b.querySelector(".phone-name").textContent)');
    assert.deepStrictEqual(bar, ['Galaxy', 'Pixel', 'Tablet'], `${mode}: the bar`);
    h = await homeText();
    assert.ok(/2 hours ago/.test(h) && /Clipboard history/.test(h), `${mode}: its card on Home`);
    n = await nav();
    assert.ok(n.includes('clipboard') && !n.includes('explore') && n.includes('plugins'), `${mode}: its pages (${n.join(' ')})`);
    await shot('away');
    off.add('clipboard'); await push();
    assert.ok(!/Clipboard history/.test(await homeText()), `${mode}: Clipboard off: no link to it`);
    off.clear();
    console.log(`home-plugins-window ${mode}: ok`);
  } finally {
    win.destroy();
    ipcMain.removeAllListeners();
    for (const c of ['plugin', ...(ipcMain._invokeHandlers ? ipcMain._invokeHandlers.keys() : [])]) ipcMain.removeHandler(c);
  }
}

app.whenReady().then(async () => {
  try {
    for (const m of [PLATFORM, `${PLATFORM}/mesh`]) await testMode(m);
    assert.deepStrictEqual(errors, [], 'no page throws');
    app.exit(0);
  } catch (e) {
    console.error(e); if (errors.length) console.error(errors.slice(0, 8));
    app.exit(1);
  }
});
