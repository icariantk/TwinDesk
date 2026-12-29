// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins on a computer (docs/plugins.md): finds them, runs the ones switched on, gives each one the
// capabilities it asked for (shared/plugin-model.js), carries their messages to the same plugin on the
// other devices, and answers the Plugins page and the Local API. The same on all six apps: one session
// (link) or Multi-device (hub).
//
//   Where they are: <app>/shared/plugins/<id>/ (bundled, may be on by default) and
//   <userData>/plugins/<id>/ (installed by the person, off until switched on). Each folder has a
//   twindesk-plugin.json and its main .js, which exports activate(ctx) (and may export deactivate()).
//   What's on and each plugin's settings: <userData>/plugins-host.json {on: {id: bool}, settings: {id: {…}}, …}.
//   It was plugins.json, which upstream's TwinDesk (3.4.0 on) writes its own way: read once, left as it is.
//   The store's plugins (shared/plugin-shop.js) are the person's too; store: {plugins: {id: version}, serial}.
//
//   const host = new PluginHost({ system, version, bundledDir, userDir, dataDir, services, push })
//   host.attach({ hub } | { link })        the devices (any time; plugins see none before)
//   host.start()                           scan, and run what's on
//   state.plugins = host.view()            with every push
//   ipc 'plugin' (a) → host.act(a)         {do: set | setting | call | reload | install | installFile | remove |
//                                           folder | grant | grantFor | stopUse | store | storePage | storeInstall}
//   Local API: host.apiList(), host.api(id, op, body), host.tool(id, op, device, args) (agents, MCP)
//
// Answers may carry bytes (ctx.bin(data, buffer, mime): a screenshot), and so may questions
// (ctx.peer.ask(to, op, data, ms, bytes): the handler gets them as its third argument), sent in pieces as
// Debug's are (shared/meshdebug.js): at most 16 MB, the next piece only while the socket has room, not
// through Bluetooth beyond 64 KB. Bigger ones go as files (ctx.peer.sendFile, shared/plugin-peer-files.js), to the
// devices that say they take them (plugin.hi fl). A plugin's tools marked remote, and what it offers with ctx.remote.on() (the
// capability remote, the same as in upstream's engine), run here for another device only if the person here
// allowed that device (the plugin's page: Other devices), for an hour or until switched off; Stop takes every
// grant back and tells the plugin (ctx.onRevoke, ctx.remote.onRevoke).
//   Window query: plugins = host.pageQuery() (the pages are registered at load, as every page)
//   In an Electron app: start({system, push, hub | link, deps()}, () => window) does all of it.
//
// Upstream's plugins (3.4.0): ctx.actions, events, phone, control, confirm, shortcuts, window, phoneWindow and
// crossing come from services.v2(cap, h) (shared/plugin-services.js, loaded with the first plugin that asks for one),
// with deps() (what the app has) read at each use. What a plugin adds to the window (manifest contributes): its pages,
// cards and General entries are in the window's query (host.query()), on or off, and drawn by shared/ui-plugin-adds.js
// from host.surface(id, kind, what); its themes are shared/look.js's skins while it's on (host.looks()).
//   host.allow(id, device, 'always' | 'hour' | 'no')   whether the same plugin there gets through to this one (ctx.peer):
//     every computer does until the person here says otherwise (only what they changed is kept, cfg.access)
//   host.argv(list)   `twindesk --plugin=<id>/<name>` (ctx.shortcuts.command, Linux): true: it was one, and it ran
//
// Features that came with TwinDesk and moved into a plugin (docs/plugins-proposal.md, 2.1) keep what
// they had: their own messages (manifest `messages`: the prefixes they own, ctx.wire, so older TwinDesks
// still understand them), and their settings from settings.json (the plugin's exported migrate(old,
// {dataDir}), run once, the first time it runs, when plugins-host.json has none for it). A plugin may put
// buttons on a device's row in Overview (ctx.devices.actions): host.view().devices, and the apps' own
// callers reach them with host.deviceRun(device, op) and host.deviceIds(op) (Multi-device's manager wakes
// a computer through the Power plugin's wake).
//
// Plugins run in TwinDesk's own process: what a plugin didn't ask for isn't in its ctx, but a plugin
// can still require() anything. So the ones the person adds are off until switched on, and the
// Plugins page says what each one asked for. (A sandboxed process for them is the next step.)
'use strict';

const fs = require('fs');
const path = require('path');
const M = require('./plugin-model.js');
const FileTypes = require('./plugin-filetypes.js');
const Seal = require('./seal.js');
const DeckExt = require('./deck-ext.js');
const Hooks = require('./app-hooks.js');
const Quiet = require('./quiet.js');
const { pairStatus } = require('./plugin-pairs.js');
const { Shortcuts } = require('./plugin-shortcuts.js');

const FILE = 'plugins-host.json';
const OLD_FILE = 'plugins.json'; // ours until 3.4.0, upstream's from then on
const SKILLS_ZIP = 'twindesk-plugin-skills.zip'; // Plugins › Download skills for plugins
const MANIFEST = 'twindesk-plugin.json';
const ASK_MS = 10000; // peer.ask(): no answer by then = refused
const ASK_MAX_MS = 130000; // a question (a tool) may wait this long at most
const MIN_EVERY_MS = 250;
const PIECE = 128 * 1024; // bytes of an answer's binary part in one message
const HIGH_WATER = 512 * 1024; // queued on a socket: the next piece waits
const BLE_BIN_MAX = 64 * 1024; // through Bluetooth, binary answers at most this big
const { PluginAsks } = require('./plugin-asks.js');
const { PeerFiles } = require('./plugin-peer-files.js');
const HOUR_MS = 3600e3;
const USE_MS = 30000; // a device that used a remote tool this recently is using the plugin here now
const NOTE_MS = 5 * 60e3; // a device that starts using a plugin after this long: a notification here
const BIN = Symbol('bin'); // ctx.bin()'s answers
// The capabilities services.v2() builds, and their names in ctx.
const V2 = { actions: 'actions', events: 'events', phone: 'phone', control: 'control', confirm: 'confirm', shortcuts: 'shortcuts', window: 'window', phonewindow: 'phoneWindow', crossing: 'crossing', flick: 'flick', computer: 'computer', screen: 'screen' };
const HOST = '$plugins'; // the host's own messages (no plugin's id starts with $): a plugin sent through the mesh
const SHARE_FILES = 300; // files of a plugin sent through the mesh, at most (and M.MAX_BIN bytes)

// The session or the mesh, the way Drop sees them: who's connected, send to one, hear a type, and
// devices coming and going.
function transportOf(o) {
  if (o.hub) {
    const hub = o.hub;
    return {
      mesh: true,
      ids: () => (hub.bus.connectedIds ? hub.bus.connectedIds() : []),
      send: (id, m) => hub.bus.send(id, m),
      on: (type, fn) => hub.bus.on(type, (m, from) => fn(m, from)),
      onUp: (fn) => hub.bus.onPeer('welcome', (id) => fn(id)),
      onDown: (fn) => hub.bus.onPeer('closed', (id) => fn(id)),
      info: (id) => {
        const d = (hub.peers ? hub.peers() || [] : []).find((x) => x.id === id);
        return d ? { name: d.name || '', os: d.os || '' } : { name: '', os: '' };
      },
      queued: (id) => { const x = hub.sessions && hub.sessions.get(id); return x ? x.bufferedAmount || 0 : 0; },
      ble: (id) => { const x = hub.sessions && hub.sessions.get(id); return !!x && x.transport === 'ble'; },
      // Every device the mesh knows: connected, reached through another one, or not there now.
      known: () => (hub.peers ? hub.peers({ indirect: true }) || [] : []).map((d) => ({ id: d.id, name: d.name || '', os: d.os || '', online: !!d.connected || d.state === 'via' })),
    };
  }
  const link = o.link;
  const cur = () => { const c = link.current; return c && c.deviceId ? c : null; };
  let last = (cur() || {}).deviceId || ''; // the device of the session that's up (link.current is gone by 'closed')
  const ups = [], downs = [];
  link.on('welcome', () => { const c = cur(); if (!c) return; last = c.deviceId; for (const fn of ups) fn(last); });
  link.on('closed', () => { const id = last; last = ''; if (id) for (const fn of downs) fn(id); });
  return {
    ids: () => (cur() ? [cur().deviceId] : []),
    send: (id, m) => { const c = cur(); if (!c || c.deviceId !== id) return false; return link.send(m) !== false; },
    on: (type, fn) => link.on(type, (m) => { const c = cur(); if (c) fn(m, c.deviceId); }),
    onUp: (fn) => ups.push(fn),
    onDown: (fn) => downs.push(fn),
    info: (id) => { const c = cur(); return c && c.deviceId === id ? { name: c.name || '', os: c.os || '' } : { name: '', os: '' }; },
    queued: () => link.bufferedAmount || 0,
    ble: () => { const c = cur(); return !!c && (c.transport === 'ble' || String(c.address || '').startsWith('ble:')); },
    known: () => { const c = cur(); return c ? [{ id: c.deviceId, name: c.name || '', os: c.os || '', online: true }] : []; },
  };
}

const inside = (dir, p) => { const r = path.relative(dir, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
// A plugin turned off leaves nothing of its code in memory: its files out of require's cache, and out of
// the modules that required them (their children), so they can go. Turned on again: loaded afresh.
// (What a main serves it, as callaudio.js or the controller driver, is the app's: loaded only when asked.)
function unload(dir) {
  let real = dir; // Node names a module by its real path: the settings folder may be behind a link
  try { real = fs.realpathSync(dir); } catch { /* removed already */ }
  const mine = Object.keys(require.cache).filter((f) => inside(dir, f) || inside(real, f));
  const gone = new Set(mine.map((f) => require.cache[f]));
  for (const f of mine) delete require.cache[f];
  for (const m of Object.values(require.cache)) if (m && m.children) m.children = m.children.filter((c) => !gone.has(c));
  for (const m of gone) if (m && m.parent && m.parent.children) m.parent.children = m.parent.children.filter((c) => !gone.has(c));
}

// Node keeps, for good, the module that first required a file (its first parent), and nothing can clear it: an app
// file a plugin was the first to require (plugin-gate.js, protocol.js, …) would hold that plugin in memory after it
// stopped. So an app file a plugin's file requires, not loaded yet, is loaded here first, with the host as its parent.
const pluginDirs = new Set();
function homeAppFiles(dir) {
  if (pluginDirs.has(dir)) return;
  pluginDirs.add(dir);
  if (pluginDirs.size > 1) return; // hooked already
  const Module = require('module');
  const load = Module._load;
  Module._load = function (request, parent, ...rest) {
    if (parent && parent.filename && typeof request === 'string' && (request.startsWith('.') || path.isAbsolute(request))) {
      let home = null;
      for (const d of pluginDirs) if (inside(d, parent.filename)) home = d;
      if (home) {
        let file = null;
        try { file = Module._resolveFilename(request, parent); } catch { /* the plugin's own require says why */ }
        if (file && !inside(home, file) && !require.cache[file]) load.call(this, file, module, false);
      }
    }
    return load.call(this, request, parent, ...rest);
  };
}
const errText = (e) => String((e && e.message) || e || 'failed').slice(0, 300);

class PluginHost {
  // system: an id of TdPlugins.SYSTEMS ('mac' | 'win' | 'linux'); version: the app's; services:
  // {notify(title, body), open(target), pick() → [paths], pickFolder() → path, clipboard: {read(), write(text)},
  // power (shared/plugin-power.js), network (plugin-network.js), shell (plugin-shell.js), name() → this
  // computer's name, legacy() → the app's settings; screen, input, windows, ui as electronServices};
  // push(): the window's state changed.
  constructor({ system, version = '', bundledDir = '', userDir = '', dataDir = '', services = {}, push = () => {}, log = console.log }) {
    this.system = system;
    this.version = version;
    this.bundledDir = bundledDir;
    this.userDir = userDir;
    this.dataDir = dataDir;
    this.services = services;
    this.push = push;
    this.log = log;
    this.plugins = new Map(); // id -> {m, dir, source, fit, error, live}
    this.peers = new Map(); // device id -> {plugin id: version}, from its plugin.hi
    this.peerStates = new Map(); // device id -> {plugin id: {v, state}}: every plugin there (plugin.hi ps; none from an older app)
    this.net = null;
    this.soon = null; // the same, before attach(): the plugins start first, and upstream's capabilities listen on it at once
    this.mesh = false;
    this.asks = new Map(); // q -> {resolve, reject, timer, to, plugin, and an answer's pieces so far}
    this.seq = 0;
    this.queues = new Map(); // device id -> the last paced send to it
    this.uses = new Map(); // plugin id -> {from, op, at}: the last remote tool run here
    this.denied = new Map(); // plugin id -> {from, op, at}: the last one refused (not allowed)
    this.incoming = new Map(); // "from|plugin|q" -> a question with bytes, its pieces so far
    this.takers = new Set(); // devices whose TwinDesk takes files for plugins (plugin.hi fl)
    this.files = new PeerFiles({
      send: (dev, m) => !!this.net && this.net.send(dev, m) !== false,
      can: (dev, id) => this.takers.has(dev) && !!(this.peers.get(dev) || {})[id],
      may: (id, dev) => this._mayUse(id, dev),
      takes: (id, op) => { const p = this.plugins.get(id); return p && p.live && p.live.files ? p.live.files.get(op) || null : undefined; },
      refused: (id, dev) => this._noted(id, dev),
      ble: (dev) => !!this.net && this.net.ble(dev),
      dir: () => this.dataDir,
      fits: (d) => this._fits(d),
    });
    this.wired = new Set(); // message types ctx.wire listens to on the devices' connection
    this.trails = new Map(); // plugin id -> its last log lines (ctx.plugins: why one being made failed)
    // The running ones, as shared/plugin-windows.js looks for them.
    this.live = { get: (id) => { const p = this.plugins.get(id); return p && p.live ? { m: p.m, dir: p.dir, stream: p.live.stream } : undefined; } };
    this.phones = null; // plugins' pages on phones (shared/plugin-phone.js, upstream's), once a plugin has one
    this.onUi = null; // (id): something a plugin shows in the window changed (ctx.ui, on, off)
    this.onLooks = null; // the themes of the plugins that are on changed
    this.shop = null; // the plugin store (shared/plugin-shop.js), from start()
    this.cfg = this._load();
    // What an added plugin has to be allowed first (its mouse and keyboard): the person's answers are cfg.may.
    this.may = new PluginAsks({ all: () => this.cfg.may, save: () => this._save(), ask: () => this.services.allow || null, push: () => this.push(), log: (...a) => this.log(...a) });
    // Shortcuts (shared/plugin-shortcuts.js): the running plugins' manifest shortcuts and the app's own, one list.
    this.shortcuts = new Shortcuts({
      gs: services.globalShortcut || null,
      chosen: () => this.cfg.shortcuts,
      save: (map) => { this.cfg.shortcuts = map; this._save(); },
      push: () => this.push(),
      log: this.log,
      ...(services.t ? { t: services.t } : {}),
      say: (title, text) => { if (this.services.notify) this.services.notify(title, text); },
    });
    this.web = null; // TwinDesk Web's devices (shared/web/pluginnet.js): for the phones' pages only
  }

  // ---- the devices ----

  attach(o) {
    if (this.net) return;
    this.net = this.soon || transportOf(o);
    this.mesh = !!o.hub;
    this.net.on(M.T.HI, (m, from) => this._hi(m, from));
    this.net.on(M.T.MSG, (m, from) => this._msg(m, from));
    this.net.on(M.T.PHONE, (m, from) => { if (this.phones) this.phones.message(m, from); });
    this.net.onUp((id) => { this._sayHi(id); if (this.phones) this.phones.tell(id); this._devicesChanged(id, true); });
    this.net.onDown((id) => {
      this._devicesChanged(id, false);
      this.peerStates.delete(id);
      this.takers.delete(id);
      this.files.gone(id);
      if (this.phones) this.phones.gone(id);
      if (!this.peers.delete(id)) return;
      this._peersChanged();
    });
    for (const type of this.wired) this._listen(type);
    for (const id of this.net.ids()) this._sayHi(id);
    // Devices already connected (a main that starts its links before the plugins, as the Mac's Multi-device
    // one does): the plugins hear of them now, not at the next one that comes or goes.
    for (const id of this.net.ids()) this._devicesChanged(id, true);
    if (this.phones) this.phones.tell();
  }

  // TwinDesk Web's devices, for plugins' pages on phones.
  attachWeb(web) {
    this.web = web;
    web.message = (m, from) => { if (this.phones) this.phones.message(m, from); };
    web.up = (id) => { if (this.phones) this.phones.tell(id); this.push(); };
    web.down = (id) => { if (this.phones) this.phones.gone(id); this.push(); };
    web.file = (id, dev, name) => (this.phones ? this.phones.file(id, dev, name) : null);
    if (this.phones) this.phones.tell();
  }

  // Everyone a phone page may be on: the session's or the mesh's devices, and the web ones.
  _everyone() {
    const { net, web } = this;
    if (!web || !net) return net || web;
    const of = (id) => (web.ids().includes(id) ? web : net);
    return { ids: () => [...net.ids(), ...web.ids()], info: (id) => of(id).info(id), ble: (id) => of(id).ble(id), send: (id, m) => of(id).send(id, m) };
  }

  // The plugins on with 'peer' or remote tools, as the other devices are told.
  _mine() {
    const out = {};
    for (const [id, p] of this.plugins) if (p.live && (p.fit.granted.includes('peer') || p.m.tools.some((t) => t.remote))) out[id] = p.m.version;
    return out;
  }

  // Every plugin here, on or not, as the other devices are told (plugin.hi ps): {id: [version, state]}, state as
  // shared/plugin-pairs.js reads it. An older app ignores it (it reads pl only).
  _states() {
    const out = require('./switches-out.js').states(); // no plugins any more, for a TwinDesk that still has them
    for (const [id, p] of this.plugins) out[id] = [p.m.version, this._stateOf(p)];
    return out;
  }

  // The tray's pages whose plugin is off (shared/traydevice.js's modules).
  modulesOff() {
    return Object.entries({ calls: 'calls', messages: 'messages', notifications: 'notifications', media: 'photos', pfiles: 'phone-files', mirror: 'phone-screen' })
      .filter(([, id]) => !this.running(id)).map(([m]) => m);
  }

  // Whether the plugin runs now (the app's own features that belong to one ask: the Local API, links).
  running(id) {
    const p = this.plugins.get(id);
    return !!(p && p.live);
  }

  _stateOf(p) {
    return p.live ? 'on' : !p.fit.ok ? 'unfit' : this.wanted(p) ? 'error' : 'off';
  }

  _sayHi(to) {
    if (!this.net) return;
    const msg = { t: M.T.HI, v: M.API, pl: this._mine(), ps: this._states(), fl: 1 };
    for (const id of to ? [to] : this.net.ids()) this.net.send(id, msg);
  }

  _hi(m, from) {
    if (!m || typeof m.pl !== 'object' || !m.pl || typeof from !== 'string') return;
    const pl = {};
    for (const [id, v] of Object.entries(m.pl).slice(0, 200)) if (M.ID.test(id) && typeof v === 'string') pl[id] = v.slice(0, 40);
    this.peers.set(from, pl);
    if (m.fl === 1) this.takers.add(from); else this.takers.delete(from);
    if (m.ps && typeof m.ps === 'object') {
      const ps = {};
      for (const [id, x] of Object.entries(m.ps).slice(0, 200)) {
        if (M.ID.test(id) && Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string') ps[id] = { v: x[0].slice(0, 40), state: x[1].slice(0, 10) };
      }
      this.peerStates.set(from, ps);
    } else this.peerStates.delete(from); // an older TwinDesk: no states
    this._peersChanged();
    // A phone says it at each new session, also when it went from Wi-Fi to the cable, which is no new device here: it
    // forgot what this computer has. (Computers aren't answered: they would answer each other for ever.)
    if (this.net && ['android', 'ios'].includes(this.net.info(from).os)) this._sayHi(from);
  }

  // ---- devices and plugins: what works with which (shared/plugin-pairs.js) ----

  // A device as the plugins and the pair status see it: {id, name, os, online, app: 'plugins' | 'older' | 'phone' |
  // 'unknown', plugins: {id: {v, state}}} (app 'unknown': it hasn't said hello yet), or null when it isn't known.
  peer(id) {
    if (!this.net || typeof id !== 'string') return null;
    const online = this.net.ids().includes(id);
    const known = (this.net.known ? this.net.known() : []).find((d) => d.id === id) || null;
    const info = online ? this.net.info(id) : known;
    if (!info) return null;
    const phone = info.os === 'android' || info.os === 'ios';
    const app = phone ? 'phone' : this.peerStates.has(id) ? 'plugins' : this.peers.has(id) ? 'older' : 'unknown';
    return { id, name: info.name || '', os: info.os || '', online, app, plugins: this.peerStates.get(id) || {} };
  }

  // Plugin `pluginId` here with device `id`: {mode, here, there, ok, fix} (shared/plugin-pairs.js), or null.
  pair(pluginId, id) {
    const p = this.plugins.get(pluginId);
    const d = this.peer(id);
    if (!p || !d) return null;
    return pairStatus({ id: p.m.id, pair: p.m.pair, here: this._stateOf(p), peer: { online: d.online, phone: d.app === 'phone', older: d.app === 'older' || d.app === 'unknown', plugins: d.plugins } });
  }

  // Every known device and every plugin here that needs one (pair not 'none'), for the device bar, plugin pages and
  // Debug's plugins (device_plugins): {devices: [{id, name, os, online, app, plugins: {id: status}}]}.
  pairsView() {
    const ids = new Set([...(this.net ? this.net.ids() : []), ...((this.net && this.net.known ? this.net.known() : []).map((d) => d.id))]);
    const devices = [];
    for (const id of ids) {
      const d = this.peer(id);
      if (!d) continue;
      const plugins = {};
      const kind = d.os === 'android' || d.os === 'ios' ? 'phones' : 'computers';
      for (const p of this.plugins.values()) {
        const pr = p.m.pair;
        if (p.fit.ok && pr && pr.mode !== 'none' && (pr.devices === 'all' || pr.devices === kind)) plugins[p.m.id] = this.pair(p.m.id, id); // only the ones for its kind, that can run here
      }
      devices.push({ id: d.id, name: d.name, os: d.os, online: d.online, app: d.app, plugins });
    }
    return { devices };
  }

  // A device connected or went, whatever its TwinDesk (ctx.wire.onChange).
  _devicesChanged(id, up) {
    for (const p of this.plugins.values()) {
      if (!p.live) continue;
      for (const fn of p.live.onDevices) this._safe(p, fn);
      if (id) for (const fn of up ? p.live.onUp : p.live.onDown) this._safe(p, fn, id);
    }
  }

  // One of today's messages (ctx.wire): to the plugin that owns its prefix, while it's on.
  _listen(type) {
    if (this.net) this.net.on(type, (m, from) => {
      for (const p of this.plugins.values()) {
        const fn = p.live && p.live.wire.get(type);
        if (fn) this._safe(p, fn, m, from);
      }
    });
  }

  _peersChanged() {
    for (const p of this.plugins.values()) if (p.live) for (const fn of p.live.onPeers) this._safe(p, fn);
    this.push();
  }

  _msg(m, from) {
    if (!m || typeof m.p !== 'string' || typeof from !== 'string') return;
    if (typeof m.f === 'string') return void this.files.message(m, from);
    if (m.r !== undefined) return void this._answered(m, from);
    if (m.x && m.q !== undefined) return void this._piece(m, from); // a question with bytes, in pieces
    this._dispatch(m, from, null);
  }

  // A piece of a question with bytes; the last one dispatches it with them.
  _piece(m, from) {
    const key = `${from}|${m.p}|${m.q}`;
    const fail = (e) => { this.incoming.delete(key); this._send(from, { t: M.T.MSG, p: m.p, r: m.q, e }); };
    let q = this.incoming.get(key);
    if (m.part === 0) {
      if (q) clearTimeout(q.timer);
      q = { head: { p: m.p, q: m.q, op: m.op, tool: m.tool, d: m.d }, bufs: [], size: 0, part: 0 };
      q.timer = setTimeout(() => this.incoming.delete(key), 60000); // the rest never came
      this.incoming.set(key, q);
    }
    if (!q || m.part !== q.part) return void fail('pieces out of order');
    const b = Buffer.from(typeof m.b === 'string' ? m.b : '', 'base64');
    q.size += b.length;
    if (q.size > M.MAX_BIN) return void fail('question too large');
    q.bufs.push(b);
    q.part += 1;
    if (m.more) return;
    clearTimeout(q.timer);
    this.incoming.delete(key);
    this._dispatch(q.head, from, Buffer.concat(q.bufs));
  }

  _dispatch(m, from, bin) {
    if (m.p === HOST && m.op === 'install' && m.q !== undefined) { // a plugin sent by another device (ctx.plugins.share)
      this._received(m.d, from, bin).then((d) => this._answer(from, HOST, m.q, d), (e) => this._send(from, { t: M.T.MSG, p: HOST, r: m.q, e: errText(e) }));
      return;
    }
    const p = this.plugins.get(m.p);
    const ask = m.q !== undefined;
    const fail = (e) => (ask ? this._send(from, { t: M.T.MSG, p: m.p, r: m.q, e }) : null);
    if (!p || !p.live) return void fail('not on there');
    let fn;
    let what;
    let may = null; // ctx.remote.on(): still allowed? asked again before (and while) the answer goes
    if (m.tool !== undefined) { // another device's agent, through its Local API: only if the person here allowed it
      what = String(m.tool).slice(0, 64);
      const t = M.OP.test(what) && p.m.tools.find((x) => x.op === what && x.remote);
      if (!t) return void fail(`no tool ${what} there`);
      if (!this._granted(p, from)) { this._refused(p, from, what); return void fail('not allowed'); }
      fn = p.live.handlers.get(what);
      if (fn) this._used(p, from, what);
    } else {
      if (!p.fit.granted.includes('peer') || !M.OP.test(m.op || '')) return void fail('not on there');
      what = m.op;
      fn = p.live.remoteOps.get(what); // before peerOps: one that is for allowed devices stays so
      if (fn) {
        if (!this._granted(p, from)) { this._refused(p, from, what); return void fail('not allowed'); }
        const { live } = p;
        may = () => p.live === live && this._granted(p, from);
        this._used(p, from, what);
      } else {
        fn = p.live.peerOps.get(what);
        if (fn) {
          if (!this._mayUse(p.m.id, from)) {
            this._noted(m.p, from);
            return void fail('not allowed');
          }
          const { live } = p;
          may = () => p.live === live && this._mayUse(p.m.id, from);
        }
      }
    }
    if (!fn) return void fail(`no ${what} there`);
    const arg = m.tool !== undefined ? (m.d && typeof m.d === 'object' && !Array.isArray(m.d) ? m.d : {}) : m.d;
    Promise.resolve().then(() => fn(arg, from, bin || undefined)).then(
      (d) => (ask ? this._answer(from, m.p, m.q, d, may) : null),
      (e) => fail(errText(e)),
    );
  }

  // A device that isn't allowed asked: in the log, once.
  _noted(id, from) {
    const { live } = this.plugins.get(id) || {};
    if (!live || live.refused.has(from)) return;
    live.refused.add(from);
    this.log(`[plugins] ${id}: ${this._nameOf(from)} isn’t allowed to use it here`);
  }

  // To one device, in order, each message only once its socket has room (big answers don't hold up
  // the session's pings).
  _send(id, msg) {
    const prev = this.queues.get(id) || Promise.resolve();
    const next = prev.then(async () => {
      for (let i = 0; i < 600 && this.net && this.net.queued(id) > HIGH_WATER; i++) await new Promise((r) => setTimeout(r, 50));
      if (this.net) this.net.send(id, msg);
    }).catch(() => {});
    this.queues.set(id, next);
    next.then(() => { if (this.queues.get(id) === next) this.queues.delete(id); });
    return next;
  }

  // The answer to question q: JSON, or with ctx.bin() its bytes in pieces.
  // may(): whether that device may still have it, for one that only allowed devices get.
  async _answer(to, pid, q, value, may = null) {
    const head = { t: M.T.MSG, p: pid, r: q };
    if (may && !may()) return this._send(to, { ...head, e: 'not allowed' }); // taken back meanwhile
    if (!(value && value[BIN])) return this._send(to, this._fits(value) ? { ...head, d: value === undefined ? null : value } : { ...head, e: 'answer too large' });
    const bin = value.bin;
    if (bin.length > M.MAX_BIN || !this._fits(value.data)) return this._send(to, { ...head, e: 'answer too large' });
    if (this.net.ble(to) && bin.length > BLE_BIN_MAX) return this._send(to, { ...head, e: 'bluetooth' });
    const key = `plugin:${pid}:${q}`;
    Quiet.hold(key, true); // the link stays awake while the pieces go
    try {
      for (let at = 0, part = 0; part === 0 || at < bin.length; at += PIECE, part++) {
        const end = Math.min(bin.length, at + PIECE);
        if (part && may && !may()) return await this._send(to, { ...head, e: 'not allowed' });
        await this._send(to, { ...head, x: 1, part, more: end < bin.length, ...(part === 0 ? { d: value.data === undefined ? null : value.data, m: value.mime } : {}), b: bin.subarray(at, end).toString('base64') });
      }
    } finally {
      Quiet.hold(key, false);
    }
  }

  // An answer (or a piece of one) to our question.
  _answered(m, from) {
    const a = this.asks.get(m.r);
    if (!a || a.to !== from || a.plugin !== m.p) return;
    const end = (fn, v) => { this.asks.delete(m.r); clearTimeout(a.timer); fn(v); };
    if (m.e) return end(a.reject, new Error(String(m.e).slice(0, 300)));
    if (!m.x) return end(a.resolve, m.d);
    if (m.part !== (a.part || 0)) return end(a.reject, new Error('pieces out of order'));
    if (m.part === 0) { a.data = m.d; a.mime = typeof m.m === 'string' ? m.m.slice(0, 100) : ''; a.bufs = []; a.size = 0; }
    const b = Buffer.from(typeof m.b === 'string' ? m.b : '', 'base64');
    a.size += b.length;
    if (a.size > M.MAX_BIN) return end(a.reject, new Error('answer too large'));
    a.bufs.push(b);
    a.part = m.part + 1;
    if (!m.more) end(a.resolve, { [BIN]: true, data: a.data, bin: Buffer.concat(a.bufs), mime: a.mime });
  }

  // A question to plugin pid on device `to` (fields: {op, d} or {tool, d}).
  _ask(to, pid, fields, ms, bin = null) {
    return new Promise((resolve, reject) => {
      if (!this.net) return reject(new Error('not connected'));
      if (bin && bin.length > M.MAX_BIN) return reject(new Error('question too large'));
      if (bin && this.net.ble(to) && bin.length > BLE_BIN_MAX) return reject(new Error('bluetooth'));
      const q = ++this.seq;
      const msg = { t: M.T.MSG, p: pid, ...fields, q };
      const timer = setTimeout(() => { this.asks.delete(q); reject(new Error('no answer')); }, Math.min(ASK_MAX_MS, Math.max(500, Number(ms) || ASK_MS)));
      this.asks.set(q, { resolve, reject, timer, to, plugin: pid });
      if (!bin) {
        if (!this.net.send(to, msg)) { clearTimeout(timer); this.asks.delete(q); reject(new Error('not connected')); }
        return;
      }
      // With bytes: in pieces, paced as answers are; the link stays awake meanwhile.
      const key = `plugin-ask:${pid}:${q}`;
      Quiet.hold(key, true);
      (async () => {
        for (let at = 0, part = 0; part === 0 || at < bin.length; at += PIECE, part++) {
          const end = Math.min(bin.length, at + PIECE);
          await this._send(to, { ...(part === 0 ? msg : { t: M.T.MSG, p: pid, q }), x: 1, part, more: end < bin.length, b: bin.subarray(at, end).toString('base64') });
        }
      })().finally(() => Quiet.hold(key, false));
    });
  }

  _fits(d) {
    try { return JSON.stringify(d === undefined ? null : d).length <= M.MAX_MSG; } catch (_) { return false; }
  }

  // ---- finding them ----

  // Files of a plugin already looked at aren't opened again: only a new one's, another version's, and those said
  // to have changed (fresh: a plugin's id; looked: by _install, before it was put in its place).
  scan({ fresh = '', looked = null } = {}) {
    const seen = new Set();
    for (const [dir, source] of [[this.bundledDir, 'bundled'], [this.userDir, 'user']]) {
      if (!dir) continue;
      let names = [];
      try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name).sort(); } catch (_) { continue; }
      for (const name of names) {
        const pdir = path.join(dir, name);
        let raw;
        try { raw = JSON.parse(fs.readFileSync(path.join(pdir, MANIFEST), 'utf8')); } catch (e) {
          if (fs.existsSync(path.join(pdir, MANIFEST))) this.log(`[plugins] ${name}: ${MANIFEST}: ${errText(e)}`);
          continue;
        }
        const r = M.manifest(raw, { bundled: source === 'bundled' });
        if (!r.ok) { this.log(`[plugins] ${name}: ${r.why}`); continue; }
        if (seen.has(r.m.id)) { this.log(`[plugins] ${name}: ${r.m.id} is already there (bundled ones come first)`); continue; }
        seen.add(r.m.id);
        const had = this.plugins.get(r.m.id);
        if (had && had.live && (had.dir !== pdir || had.m.version !== r.m.version)) this._stop(had); // replaced
        let fit = M.fit(r.m, this.system, this.version);
        const owner = r.m.messages.map((x) => [x, [...this.plugins.values()].find((o) => o.m.id !== r.m.id && o.m.messages.includes(x))]).find(([, o]) => o);
        if (owner) fit = { ok: false, why: `${owner[0]}.* messages are ${owner[1].m.name}’s`, missing: [], granted: [] };
        // The person's own: the programs it carries, shown with what it asks for (shared/plugin-filetypes.js).
        const same = had && had.files && had.dir === pdir && had.m.version === r.m.version && fresh !== r.m.id;
        const files = source !== 'user' ? null : looked && looked.id === r.m.id ? looked.files : same ? had.files : FileTypes.scan(pdir);
        this.plugins.set(r.m.id, { m: r.m, dir: pdir, source, fit, files, error: '', live: had && had.dir === pdir && had.m.version === r.m.version ? had.live : null });
      }
    }
    for (const [id, p] of this.plugins) if (!seen.has(id)) { this._stop(p); this.plugins.delete(id); }
    this._pagesChanged();
  }

  // The window's sidebar has a tab per plugin page, made when it loads (pageQuery): a plugin with a page
  // installed, received through the mesh or removed since needs the window loaded again (onPages).
  _pagesChanged() {
    const pages = this.pageQuery();
    const plug = this.plugQuery();
    const now = `${pages}\n${plug}`;
    if (this.pagesWere !== undefined && now !== this.pagesWere && this.onPages) {
      try { this.onPages(pages, plug); } catch (e) { this.log(`[plugins] the window’s pages: ${errText(e)}`); }
    }
    this.pagesWere = now;
    this._ui();
  }

  // Something plugin id shows in the window changed; its themes are looked at once it's done (an update stops a
  // plugin and runs it again: the window's look stays).
  _ui(id) {
    if (id && this.onUi) try { this.onUi(id); } catch (e) { this.log(`[plugins] ${id}: ${errText(e)}`); }
    if (this.looksSoon || !this.onLooks || this.quitting) return;
    this.looksSoon = setImmediate(() => {
      this.looksSoon = null;
      const now = JSON.stringify(this.looks());
      if (this.quitting || now === this.looksWere) return;
      this.looksWere = now;
      try { this.onLooks(this.looks()); } catch (e) { this.log(`[plugins] themes: ${errText(e)}`); }
    });
  }

  // The themes of the plugins that are on (contributes.themes): colours only, '<plugin>/<theme>'.
  looks() {
    return [...this.plugins.values()].filter((p) => p.fit.ok && p.m.contributes && p.m.contributes.themes && this.wanted(p))
      .flatMap((p) => p.m.contributes.themes.map((x) => ({ ...x, id: `${p.m.id}/${x.id}` })));
  }

  // The pages, cards and General entries of every plugin that fits here, on or off (a tab hides while its plugin is
  // off, so switching one needs no reload), for the window's query (shared/ui-plugin-adds.js).
  plugQuery() {
    const out = [];
    for (const p of this.plugins.values()) {
      const c = p.fit.ok && p.m.contributes;
      if (c && (c.pages.length || c.cards.length || c.general.length)) out.push({ id: p.m.id, name: p.m.name, pages: c.pages, cards: c.cards, general: c.general });
    }
    return out.length ? JSON.stringify(out) : '';
  }

  // What the window's address carries besides pageQuery(): {} with no such plugin.
  query() {
    const plug = this.plugQuery();
    const skins = this.looks();
    if (!plug && !skins.length) return {};
    const ui = ((this.services.legacy && this.services.legacy()) || {}).ui || {};
    return { ...(plug ? { plug } : {}), ...(skins.length ? { skins: JSON.stringify(skins), themeAccent: require('./look.js').themeAccent(ui.themeAccent) } : {}) };
  }

  argv(list) {
    const m = /^--plugin=([a-z][a-z0-9-]{1,39}\/[a-z][a-z0-9-]{0,19})$/.exec((list || []).find((x) => typeof x === 'string' && x.startsWith('--plugin=')) || '');
    if (m && this.services.command) this.services.command(m[1]);
    return !!m;
  }

  // Two switches: enabled (the Plugins page: its page in the sidebar) and on (its page's switch: it runs).
  // It runs only while both are. Before enabled was kept, a plugin switched on counts as enabled.
  onWanted(p) {
    const v = this.cfg.on[p.m.id];
    return typeof v === 'boolean' ? v : p.m.default;
  }

  enabled(p) {
    const v = this.cfg.enabled[p.m.id];
    return typeof v === 'boolean' ? v : this.onWanted(p);
  }

  wanted(p) {
    return this.enabled(p) && this.onWanted(p);
  }

  // o: what attach() gets later, if it's known already.
  start(o, looked) {
    if (o && !this.net) this.soon = transportOf(o);
    this.scan({ looked });
    for (const p of this.plugins.values()) if (!p.live && p.fit.ok && this.wanted(p)) this._run(p);
    this._sayHi();
    this._syncShortcuts();
  }

  // The running plugins' shortcuts, for the list (a key runs its op with {device, by: 'shortcut'}; what goes
  // wrong is said in a notification, as nothing else is in front to say it).
  _syncShortcuts() {
    const list = [];
    for (const p of this.plugins.values()) {
      if (!p.live) continue;
      for (const sc of p.m.shortcuts) {
        list.push({
          key: `${p.m.id}/${sc.op}`, label: sc.label, source: p.m.id, sourceName: p.m.name, keys: sc.keys, device: sc.device, trusted: !!p.m.bundled,
          run: (device) => this._call(p, sc.op, { device, by: 'shortcut' }).then((r) => {
            const why = !r.ok ? r.error : r.value && r.value.ok === false ? r.value.why || r.value.error : '';
            if (why && this.services.notify) this.services.notify(p.m.name, this._tr(p, String(why)));
          }),
        });
      }
    }
    this.shortcuts.plugins(list);
  }

  _tr(p, text) {
    return p.m.bundled && this.services.t ? this.services.t(text) : text;
  }

  stopAll() {
    this.quitting = true; // the look stays as it is
    for (const p of this.plugins.values()) this._stop(p);
  }

  // ---- running one ----

  _run(p) {
    const file = path.resolve(p.dir, p.m.main);
    if (p.m.main && !inside(p.dir, file)) { p.error = 'main is outside the plugin'; return false; }
    p.error = '';
    p.live = { since: Date.now(), stops: [], timers: new Set(), handlers: new Map(), peerOps: new Map(), remoteOps: new Map(), onRemoteRevoke: [], ends: null, onPeers: [], onSettings: [], onRevoke: [], onDevices: [], onUp: [], onDown: [], wire: new Map(), page: null, actions: null, state: null, tray: null, ui: new Map(), onState: new Set(), onPeerRevoke: [], refused: new Set(), accessEnds: null };
    try {
      if (!p.m.main) { // themes and nothing else: no code
        p.live.started = Promise.resolve();
        this.log(`[plugins] ${p.m.id} ${p.m.version} on`);
        this._ui(p.m.id);
        return true;
      }
      homeAppFiles(p.dir);
      const mod = require(file);
      if (!mod || typeof mod.activate !== 'function') throw new Error(`${p.m.main} doesn’t export activate(ctx)`);
      if (this._migrate(p, mod) === false) { p.live = null; this.push(); return false; } // it was off as a module: stays off
      if (typeof mod.deactivate === 'function') p.live.stops.push(() => mod.deactivate());
      const live = p.live;
      live.started = Promise.resolve(mod.activate(this._ctx(p))).then((ret) => {
        if (ret && typeof ret.dispose === 'function') {
          if (p.live === live) live.stops.push(() => ret.dispose());
          else this._safe(p, () => ret.dispose()); // stopped before it finished starting
        }
        // Started: its state now (one that waited for the app has none at the push that said it runs, and its
        // tabs may show only with it: the sidebar's animation waits for this one, shared/ui-plugin-moves.js).
        if (p.live === live) { this._ui(p.m.id); this.push(); }
      }, (e) => { if (p.live === live) this._fail(p, e); }); // else it's off, or on again: not the new one's failure
      this.log(`[plugins] ${p.m.id} ${p.m.version} on (${p.fit.granted.join(', ') || 'no capabilities'})`);
      this._trail(p.m.id, `on, ${p.m.version}`);
      if (p.m.shortcuts.length) this._syncShortcuts();
      this._ends(p);
      this._accessEnds(p);
      this.may.start(p);
      if (p.m.phone) this.phones.tell();
      this._ui(p.m.id);
      return true;
    } catch (e) {
      this._fail(p, e);
      return false;
    }
  }

  // A feature that moved into a plugin: its settings from settings.json, once.
  _migrate(p, mod) {
    const id = p.m.id;
    if (!p.m.bundled || typeof mod.migrate !== 'function' || this.cfg.settings[id] || !this.services.legacy) return;
    const old = this.services.legacy();
    if (!old) return;
    const dataDir = () => { const d = path.join(this.dataDir, 'plugin-data', id); fs.mkdirSync(d, { recursive: true }); return d; };
    const got = mod.migrate(old, { dataDir, appDir: this.dataDir, unseal: Seal.unseal }) || {};
    this.cfg.settings[id] = this._sealed(p, M.settings(p.m, got));
    // A module switched off in General › Modules ($enabled: false): the plugin stays off, as the feature was.
    const off = got.$enabled === false;
    if (off) this.cfg.enabled[id] = false;
    this._save();
    this.log(`[plugins] ${id}: settings taken from TwinDesk’s own${off ? ' (it was off: it stays off)' : ''}`);
    return !off;
  }

  _fail(p, e) {
    this.log(`[plugins] ${p.m.id}: ${(e && e.stack) || e}`);
    this._trail(p.m.id, `failed: ${(e && e.stack) || e}`);
    this._stop(p);
    p.error = errText(e);
    this.push();
  }

  _stop(p) {
    const live = p.live;
    if (!live) return;
    p.live = null;
    live.off = true;
    this.files.stopped(p.m.id);
    if (this.phones) this.phones.stopped(p.m.id);
    clearTimeout(live.ends);
    clearTimeout(live.accessEnds);
    this.may.stop(live);
    for (const t of live.timers) { clearTimeout(t); clearInterval(t); }
    for (const fn of live.stops.reverse()) { try { fn(); } catch (e) { this.log(`[plugins] ${p.m.id} stop: ${errText(e)}`); } }
    for (const [q, a] of this.asks) if (a.plugin === p.m.id) { this.asks.delete(q); clearTimeout(a.timer); a.reject(new Error('plugin stopped')); }
    if (p.m.shortcuts.length) this._syncShortcuts(); // its keys let go (the actions hold the plugin's functions)
    if (this.services.stopped) this._safe(p, this.services.stopped, p.m.id); // its windows
    unload(p.dir);
    this._ui(p.m.id);
  }

  _safe(p, fn, ...args) {
    try {
      const r = fn(...args);
      if (r && typeof r.then === 'function' && typeof r.catch === 'function') r.catch((e) => this.log(`[plugins] ${p.m.id}: ${errText(e)}`)); // its caller still gets it
      return r;
    } catch (e) { this.log(`[plugins] ${p.m.id}: ${(e && e.stack) || e}`); this._trail(p.m.id, `threw: ${(e && e.stack) || e}`); return undefined; }
  }

  _trail(id, line) {
    const t = this.trails.get(id) || [];
    t.push(`${new Date().toISOString().slice(11, 19)} ${String(line).slice(0, 2000)}`);
    if (t.length > 40) t.shift();
    this.trails.set(id, t);
  }

  // What a plugin gets: always its id, settings, page and timers; the rest only for what it asked for.
  _ctx(p) {
    const id = p.m.id;
    const live = p.live;
    const can = (c) => p.fit.granted.includes(c);
    // Turned off while it was still starting (an async activate): what it asks for after that isn't kept.
    const gone = () => p.live !== live;
    const timer = (set, clear) => (ms, fn) => {
      if (gone()) return () => {};
      const t = set(() => { if (set === setTimeout) live.timers.delete(t); this._safe(p, fn); }, Math.max(set === setInterval ? MIN_EVERY_MS : 0, Number(ms) || 0));
      live.timers.add(t);
      return () => { clear(t); live.timers.delete(t); };
    };
    const refresh = () => {
      if (live.state) for (const fn of live.onState) this._safe(p, fn, this.stateOf(id)); // its own windows
      this._ui(id);
      this.push();
    };
    // What it draws in TwinDesk's window (contributes): only the places its manifest names.
    const own = p.m.contributes || {};
    const ui = (kind, list) => (what, fn) => {
      if (gone()) return;
      if (typeof fn !== 'function' || !(own[list] || []).some((x) => x.id === what)) return void this.log(`[plugins] ${id}: contributes has no ${kind} "${what}"`);
      live.ui.set(`${kind}:${what}`, fn);
      this._ui(id);
    };
    const ctx = {
      id,
      version: p.m.version,
      system: {
        os: this.system, arch: process.arch, mesh: this.mesh, version: this.version, api: M.API,
        name: () => { try { return (this.services.name && this.services.name()) || ''; } catch (_) { return ''; } },
        id: () => { try { return (this.services.id && this.services.id()) || ''; } catch (_) { return ''; } }, // this device's id
        language: () => { try { return (this.services.language && this.services.language()) || 'en'; } catch (_) { return 'en'; } }, // the app's
      },
      dir: p.dir,
      can,
      deviceName: (dev) => (dev ? this._nameOf(dev) : ''), // a device's name, for a handler's `from`
      log: (...a) => { this.log(`[plugin ${id}]`, ...a); this._trail(id, a.map((x) => (typeof x === 'string' ? x : (x && x.stack) || JSON.stringify(x))).join(' ')); },
      // In the app's language: a bundled plugin's words are in shared/lang; another's are filled as written.
      t: (text, vars) => (p.m.bundled && this.services.t ? this.services.t(text, vars) : String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m))),
      dataDir: () => { // a page may ask at every state: made again only now and then
        const d = path.join(this.dataDir, 'plugin-data', id);
        if (!live.dirAt || performance.now() - live.dirAt > 5000) { fs.mkdirSync(d, { recursive: true }); live.dirAt = performance.now(); }
        return d;
      },
      settings: () => this._values(p),
      save: (partial) => this._setSettings(p, partial),
      onSettings: (fn) => live.onSettings.push(fn),
      // A password, a token, a session it got itself: sealed by the system's keychain (shared/seal.js), in no
      // view, setting or state. get(key) → text ('' when none), set(key, text) ('' forgets it).
      secret: {
        get: (key) => Seal.unseal((this.cfg.secrets[id] || {})[String(key)] || ''),
        set: (key, text) => {
          const mine = this.cfg.secrets[id] || (this.cfg.secrets[id] = {});
          if (text) mine[String(key).slice(0, 100)] = Seal.seal(String(text)); else delete mine[String(key)];
          if (!Object.keys(mine).length) delete this.cfg.secrets[id];
          this._save();
        },
      },
      handle: (op, fn) => { if (M.OP.test(op) && typeof fn === 'function') live.handlers.set(op, fn); },
      page: (fn) => { if (typeof fn === 'function') live.page = fn; },
      ui: { page: ui('page', 'pages'), card: ui('card', 'cards'), general: ui('general', 'general'), refresh },
      // Its part of the window's state (state.plugins.state[id]), read again with every push: what its
      // window scripts (manifest ui) draw.
      state: (fn) => { if (typeof fn === 'function') live.state = fn; },
      // Bytes for its own pages, as they ask for them: td-stream://<id>/<what> (shared/plugin-stream.js).
      stream: (fn) => { if (typeof fn === 'function') live.stream = fn; },
      refresh,
      every: timer(setInterval, clearInterval),
      after: timer(setTimeout, clearTimeout),
      onStop: (fn) => { if (typeof fn !== 'function') return; if (gone()) this._safe(p, fn); else live.stops.push(fn); },
      // An answer with bytes (a tool's or peer.on()'s): {data, bin, mime} at the other end, an image in MCP.
      bin: (data, buf, mime = 'application/octet-stream') => {
        if (!Buffer.isBuffer(buf)) throw new Error('ctx.bin: a Buffer');
        return { [BIN]: true, data, bin: buf, mime: String(mime).slice(0, 100) };
      },
      // The person here pressed Stop (or a grant was taken back): let go of whatever a device was doing.
      onRevoke: (fn) => { if (typeof fn === 'function') live.onRevoke.push(fn); },
    };
    if (can('peer')) ctx.peer = this._peerApi(p);
    if (can('remote')) {
      ctx.remote = {
        // Like peer.on(), for the devices the person here allowed: the others get 'not allowed'.
        on: (op, fn) => { if (M.OP.test(op) && typeof fn === 'function') live.remoteOps.set(op, fn); },
        allowed: (dev) => typeof dev === 'string' && this._granted(p, dev),
        // A device isn't allowed any more (taken back, Stop, or its hour is over): let go of what it was doing.
        onRevoke: (fn) => { if (typeof fn === 'function') live.onRemoteRevoke.push(fn); },
      };
    }
    if (can('notify') && this.services.notify) {
      // onClick(): the notification was clicked, while the plugin still runs.
      ctx.notify = (title, body, onClick) => this.services.notify(String(title || p.m.name).slice(0, 100), String(body || '').slice(0, 300),
        ...(typeof onClick === 'function' ? [() => { if (p.live === live) this._safe(p, onClick); }] : []));
    }
    // TwinDesk's window on this plugin's own page (from its notification).
    const first = p.m.page ? `plugin-${id}` : own.pages && own.pages.length ? M.tabId(id, own.pages[0].id) : '';
    if (first && (can('notify') || can('page')) && this.services.openPage) ctx.openPage = () => { if (p.live === live) this.services.openPage(first); };
    if (can('open') && this.services.open) {
      // Web pages and files; a bundled plugin's own schemes (manifest schemes: spotify) too.
      ctx.open = (target) => {
        target = String(target || '');
        const scheme = (/^([a-z][a-z0-9+.-]*):/i.exec(target) || [])[1];
        if (scheme && p.m.schemes.includes(scheme.toLowerCase()) && this.services.openLink) return this.services.openLink(target);
        return this.services.open(target);
      };
    }
    if (can('files') && this.services.pick) ctx.pickFiles = (o) => this.services.pick({ folders: !!o && o.folders === true });
    if (can('files') && this.services.received) ctx.receivedFolder = () => this.services.received(); // where received files go
    if (can('screen') && p.m.bundled && this.services.screen) { // an added one's: services.v2, once it's allowed
      const sc = this.services.screen;
      ctx.screen = {
        displays: () => sc.displays(), capture: (o) => sc.capture(o || {}),
        ocrAvailable: () => (sc.ocr ? sc.ocr.available() : 'not on this computer'), // text on a picture (shared/plugin-ocr.js)
        ocr: (png, o) => (sc.ocr ? sc.ocr.read(png, o || {}) : Promise.reject(new Error('reading text isn’t there on this computer'))),
        ocrWhy: () => (sc.ocr && sc.ocr.paddleWhy ? { paddle: sc.ocr.paddleWhy(), system: sc.ocr.systemWhy() } : { paddle: 'not on this computer', system: 'not on this computer' }),
        ocrInfo: () => (sc.ocr && sc.ocr.info ? sc.ocr.info() : Promise.resolve({ paddle: false, gpu: false, gpu_name: '', device: '' })),
        idleSeconds: () => (sc.idle ? sc.idle() : 0), // nobody's touched this computer for: lending its CPU only then
      };
      if (this.services.image) ctx.image = this.services.image;
    }
    if (can('input') && this.services.input) {
      if (p.m.bundled) ctx.input = this.services.input;
      else if (this.services.askedInput) ctx.input = this.services.askedInput(this.may.api(p));
    }
    if (can('windows') && this.services.windows) ctx.windows = this.services.windows;
    if (can('accessibility') && this.services.ui) Object.assign(ctx.ui, this.services.ui); // tree, at, act … beside the places it draws
    if (can('clipboard') && this.services.clipboard) ctx.clipboard = { read: () => this.services.clipboard.read(), write: (text) => this.services.clipboard.write(String(text || '').slice(0, 1e6)) };
    if (can('power') && this.services.power) {
      const pw = this.services.power;
      live.stops.push(() => pw.awake(id, false));
      ctx.power = {
        awake: (on) => pw.awake(id, !!on),
        onLock: (fn) => { if (typeof fn === 'function') live.stops.push(pw.onLock((how) => this._safe(p, fn, how))); },
        lock: () => pw.lock(),
      };
    }
    if (can('messages')) ctx.wire = this._wireApi(p);
    if (can('deck')) {
      const owner = p.m.name;
      const keep = (off) => { live.stops.push(off); };
      ctx.deck = {
        // Tiles of this action kind run here: run(action) → Promise; after: ms before the Deck's state again.
        kind: (k, o) => keep(DeckExt.kind(String(k), owner, { run: (a) => Promise.resolve().then(() => o.run(a)), after: Number(o.after) || 0 })),
        // A key of deck.state: want({widgets, uses(kind), req}) → bool, get(same) → value (only while wanted).
        state: (key, o) => keep(DeckExt.state(String(key), owner, { want: o.want, get: o.get })),
        // A widget's tap: run(action) → Promise.
        widget: (what, o) => keep(DeckExt.widget(String(what), owner, { run: (a) => Promise.resolve().then(() => o.run(a)) })),
        // Caps it adds (what the Deck's editor and the device offer): fn() → {key: bool}.
        caps: (fn) => keep(DeckExt.caps(owner, () => this._safe(p, fn))),
        // Its state changed: the devices get the Deck's state again now.
        refresh: () => DeckExt.refresh(),
      };
    }
    if (can('electron')) ctx.electron = this.services.electron || null; // a bundled plugin's own windows
    // To its own window scripts (manifest ui, bundled only): m, a message, heard by TdPlugin(id).on(m.t, fn)
    // (shared/plugin-ui.js); for what a page asked for and the answers that stream in (the phone's texts).
    if (p.m.bundled && p.m.ui.length) ctx.toWindow = (m) => { if (p.live === live && m && typeof m === 'object' && this.services.toWindow) this._safe(p, this.services.toWindow, id, m); };
    if (can('hooks')) {
      // A named place in TwinDesk's own code (shared/app-hooks.js) answered by this plugin.
      ctx.hooks = { provide: (name, fn) => { if (typeof fn === 'function') live.stops.push(Hooks.provide(String(name), p.m.name, (...a) => this._safe(p, fn, ...a))); } };
    }
    // Items of TwinDesk's own tray (the menu bar's on the Mac): fn() → [{label, click}], read again each time
    // the menu is made.
    if (can('plugins')) ctx.plugins = this._pluginsApi();
    if (can('tray')) ctx.tray = { items: (fn) => { if (typeof fn === 'function') live.tray = fn; } };
    // A section of the app's own settings (settings.json), kept where it is (pairs sync it): get() the live
    // section; set(partial) through the app's own checks, saved and pushed (→ whether it changed);
    // onChange(fn) when something else changed it (a pair's sync, a pair switch).
    if (can('settings')) {
      ctx.appSettings = (section) => ({
        get: () => { const s = this.services.legacy && this.services.legacy(); return (s && s[section]) || {}; },
        set: (partial) => !!(this.services.settingsChange && this.services.settingsChange(section, partial)),
        save: () => { if (this.services.settingsChange) this.services.settingsChange(section, null); }, // changed in place: saved as it is
        onChange: (fn) => { if (typeof fn === 'function') live.stops.push(Hooks.on('settings', (sec) => sec === section && this._safe(p, fn))); },
      });
    }
    // Multi-device's two-way switches, one per pair of devices (shared/consent.js): get(id, feature, dir)
    // that pair's switch (out: this computer's feature there; in: that device's here), onChange(fn(id | null)).
    // One-to-one there's one pair: its switches are the app's settings (ctx.appSettings), and ctx.pairs is null.
    if (can('pairs')) {
      const pairs = this.services.pairs || null;
      ctx.pairs = pairs ? {
        get: (id, feature, dir) => !!pairs.get(String(id), String(feature), dir === 'in' ? 'in' : 'out'),
        onChange: (fn) => { if (typeof fn === 'function') live.stops.push(pairs.on((id) => this._safe(p, fn, id))); },
      } : null;
    }
    // What only the app's main has (shared/app-hooks.js services: iphones …), asked for by name.
    if (can('app')) ctx.app = { service: (name) => Hooks.service(String(name)), ready: (name) => Hooks.ready(String(name)) };
    if (can('helper') && this.services.helper) {
      const ops = new Set(p.m.helper);
      ctx.helper = {
        // One of the native helper's ops this plugin's manifest lists (helper): → its answer.
        request: (op, args = {}, ms = 15000) => {
          if (!ops.has(op)) return Promise.reject(new Error(`helper: ${op} isn’t in ${p.m.id}’s manifest`));
          const h = this.services.helper();
          return h ? h.request(op, args, ms) : Promise.reject(new Error('TwinDesk’s helper isn’t running'));
        },
      };
    }
    if (can('devices')) {
      ctx.devices = {
        // Every connected device, whatever its TwinDesk: [{id, name, os}]
        list: () => (this.net ? this.net.ids() : []).map((dev) => ({ id: dev, ...this.net.info(dev) })),
        onChange: (fn) => { if (typeof fn === 'function') live.onDevices.push(fn); }, // one came or went
        onUp: (fn) => { if (typeof fn === 'function') live.onUp.push(fn); }, // fn(id): one connected
        onDown: (fn) => { if (typeof fn === 'function') live.onDown.push(fn); }, // fn(id): one went
        // Every device known here, connected or not ([{id, name, os, online}]): the mesh's, or the session's.
        known: () => (this.net && this.net.known ? this.net.known() : []),
        // Buttons on devices' rows in Overview: fn() → {deviceId: [{op, label, args, when, busy, hint, vars}]}
        // (TdPlugins.actions), read again with every state push; a button calls ctx.handle(op, args).
        actions: (fn) => { if (typeof fn === 'function') live.actions = fn; },
        // A device as the plugins see it ({id, name, os, online, app, plugins: {id: {v, state}}}), and whether this
        // plugin works with it ({mode, here, there, ok, fix}: shared/plugin-pairs.js).
        peer: (dev) => this.peer(dev),
        pair: (dev) => this.pair(p.m.id, dev),
        // Try reaching paired devices again now, not at the next retry (one just woke up).
        retry: () => { try { if (this.services.retry) this.services.retry(); } catch (_) { /* nothing to retry */ } },
      };
    }
    if (can('network') && this.services.network) ctx.network = this.services.network;
    if (can('shell') && this.services.shell) {
      const sh = this.services.shell;
      ctx.shell = {
        run: (file, args, o) => sh.run(file, args, o),
        admin: (script, o) => sh.admin(script, o),
        // Only a .ps1 of its own folder.
        ps: (file, params, o) => {
          const f = path.resolve(p.dir, String(file || ''));
          if (!inside(p.dir, f) || !/\.ps1$/i.test(f)) return Promise.reject(new Error('ps: a .ps1 file inside the plugin'));
          return sh.ps(f, params, o);
        },
      };
    }
    const page = { m: p.m, dir: p.dir, p }; // this run of it, for shared/plugin-phone.js
    if (p.m.phone) ctx.phonePage = this._phones().api(id, page);
    if (this.services.v2) {
      const h = {
        id, m: p.m, dir: p.dir, net: () => this.net || this.soon, alive: () => p.live === live, call: (op, args) => this.call(id, op, args),
        // Its scene for flicked files, for the phones as well; one with a page of its own for them says what they draw.
        drawn: (s) => { if (!p.m.phone && (s || this.phones)) this._phones().drawn(id, page, s); },
        safe: (fn, ...args) => (p.live === live ? this._safe(p, fn, ...args) : undefined),
        onStop: (fn) => { if (p.live === live) live.stops.push(fn); else fn(); },
        ...this.may.api(p), // guard, allowed, onAllowed: what the person allows first
      };
      for (const [cap, name] of Object.entries(V2)) {
        if (!can(cap) || (cap === 'screen' && p.m.bundled)) continue; // ours has its own, above
        try { const x = this.services.v2(cap, h); if (x) ctx[name] = x; } catch (e) { this.log(`[plugins] ${id}: ${cap}: ${(e && e.stack) || e}`); }
      }
    }
    return ctx;
  }

  // Every plugin's buttons on devices (Overview): {deviceId: [{plugin, bundled, op, label, …}]}.
  _actions() {
    const out = {};
    for (const p of this.plugins.values()) {
      if (!p.live || !p.live.actions) continue;
      let acts = {};
      try { acts = M.actions(p.live.actions()); } catch (e) { this.log(`[plugins] ${p.m.id} actions: ${errText(e)}`); }
      for (const [dev, list] of Object.entries(acts)) (out[dev] ||= []).push(...list.map((a) => ({ plugin: p.m.id, bundled: p.m.bundled, ...a })));
    }
    return out;
  }

  // The tray's items from the plugins (ctx.tray), in the order the plugins are listed; one plugin's with its id.
  trayItems(id) {
    const out = [];
    for (const p of this.plugins.values()) {
      if (!p.live || !p.live.tray || (id && p.m.id !== id)) continue;
      const items = this._safe(p, p.live.tray);
      if (Array.isArray(items)) for (const it of items.slice(0, 10)) if (it && typeof it.label === 'string' && typeof it.click === 'function') out.push({ label: it.label.slice(0, 120), click: () => this._safe(p, it.click) });
    }
    return out;
  }

  // The app's own callers (Multi-device's manager): run a device's action by its op. → whether there was one
  deviceRun(dev, op, online = false) {
    const a = (this._actions()[dev] || []).find((x) => x.op === op && (x.when === 'any' || x.when === (online ? 'online' : 'offline')));
    if (!a || a.busy) return false;
    Promise.resolve(this.act({ do: 'call', id: a.plugin, op: a.op, args: a.args })).catch(() => {});
    return true;
  }

  // The devices that have an action of this op (whether it shows now or not).
  deviceIds(op) {
    return Object.entries(this._actions()).filter(([, list]) => list.some((a) => a.op === op)).map(([dev]) => dev);
  }

  // Today's messages of the prefixes it owns, to and from every connected device of any TwinDesk.
  _wireApi(p) {
    const live = p.live;
    const own = (type) => typeof type === 'string' && p.m.messages.some((x) => type.startsWith(x + '.'));
    return {
      on: (type, fn) => {
        if (!own(type) || typeof fn !== 'function') throw new Error(`wire: ${type} isn’t one of ${p.m.messages.join(', ')}`);
        live.wire.set(type, fn);
        if (!this.wired.has(type)) { this.wired.add(type); this._listen(type); }
      },
      // to: a device id, or '*' (every connected device). msg: {t, …}. → how many it went to
      send: (to, msg) => {
        if (!msg || !own(msg.t)) throw new Error(`wire: ${msg && msg.t} isn’t one of ${p.m.messages.join(', ')}`);
        if (!this._fits(msg)) throw new Error('message too large');
        if (!this.net || p.live !== live) return 0;
        let n = 0;
        for (const dev of to === '*' ? this.net.ids() : [to]) if (this.net.send(dev, msg)) n += 1;
        return n;
      },
    };
  }

  _peerApi(p) {
    const id = p.m.id;
    const live = p.live;
    const has = (dev) => !!(this.peers.get(dev) || {})[id];
    const envelope = (op, d) => {
      if (!M.OP.test(op || '')) throw new Error(`op: ${op}`);
      if (!this._fits(d)) throw new Error('message too large');
      return { t: M.T.MSG, p: id, op, d: d === undefined ? null : d };
    };
    return {
      // Every connected device: whether it has this plugin on (has, version), and takes files for it.
      devices: () => (this.net ? this.net.ids() : []).map((dev) => ({ id: dev, ...this.net.info(dev), has: has(dev), files: has(dev) && this.takers.has(dev), version: (this.peers.get(dev) || {})[id] || '' })),
      // Files, of any size up to 4 GB (shared/plugin-peer-files.js).
      ...this.files.api(id, live),
      // to: a device's id, or '*' for every device with this plugin on. → how many it went to.
      send: (to, op, d) => {
        if (!this.net || p.live !== live) return 0;
        const msg = envelope(op, d);
        let n = 0;
        for (const dev of to === '*' ? this.net.ids().filter(has) : [to]) if (has(dev) && this.net.send(dev, msg)) n += 1;
        return n;
      },
      // A question to one device: its handler's return value (or its error); ctx.bin() answers come as
      // {data, bin, mime}.
      // bin: bytes to send with the question (a picture): the other side's handler gets them third.
      ask: (to, op, d, ms = ASK_MS, bin = null) => {
        if (!this.net || !has(to) || p.live !== live) return Promise.reject(new Error('not on there'));
        if (bin !== null && !Buffer.isBuffer(bin)) return Promise.reject(new Error('peer.ask: bytes as a Buffer'));
        let msg;
        try { msg = envelope(op, d); } catch (e) { return Promise.reject(e); }
        return this._ask(to, id, { op: msg.op, d: msg.d }, ms, bin);
      },
      on: (op, fn) => { if (M.OP.test(op) && typeof fn === 'function') live.peerOps.set(op, fn); },
      onChange: (fn) => { if (typeof fn === 'function') live.onPeers.push(fn); },
      // Whether that computer may use it here, and when that ends: let go of what it was doing.
      allowed: (dev) => this._mayUse(id, dev),
      onRevoke: (fn) => { if (typeof fn === 'function') live.onPeerRevoke.push(fn); },
    };
  }

  // ---- which computers' own copy gets through to a plugin here (ctx.peer) ----

  _peerful(p) { return p.fit.granted.includes('peer'); }
  _talks(p) { return this._peerful(p) || !!p.m.phone; } // or with its page on a phone

  // Its page on a phone (ctx.phonePage).
  _phones() {
    if (!this.phones) {
      const { PluginPhone } = require('./plugin-phone.js');
      this.phones = new PluginPhone({ net: () => this._everyone(), log: (...a) => this.log(...a), may: (id, dev) => this._mayUse(id, dev), refused: (l, dev) => this._noted(l.m.id, dev), fits: (m) => this._fits(m), safe: (l, fn, ...a) => this._safe(l.p, fn, ...a) });
    }
    return this.phones;
  }

  _access(id) { return this.cfg.access[id] || {}; }

  // An hour that would end later than in an hour (the clock was set back) is over.
  _mayUse(id, dev) {
    if (typeof dev !== 'string') return false;
    const all = this._access(id);
    if (!Object.hasOwn(all, dev)) return true;
    const { how, until } = all[dev];
    const now = Date.now();
    return how === 'hour' && until > now && until <= now + HOUR_MS;
  }

  allow(id, dev, how) {
    const p = this.plugins.get(id);
    if (!p || !p.live || !this._talks(p) || typeof dev !== 'string' || dev.length > 100 || !['always', 'hour', 'no'].includes(how)) return false;
    const all = { ...this._access(id) };
    const known = Object.hasOwn(all, dev);
    const here = this._everyone();
    if (!known && !(here && here.ids().includes(dev))) return false;
    const had = this._mayUse(id, dev);
    if (how === 'always') delete all[dev];
    else all[dev] = { how, until: how === 'hour' ? Date.now() + HOUR_MS : 0, name: String((here && here.info(dev).name) || (known && all[dev].name) || '').slice(0, 100) };
    if (Object.keys(all).length) this.cfg.access[id] = all; else delete this.cfg.access[id];
    this._save();
    this.log(`[plugins] ${id}: ${this._nameOf(dev)} ${{ always: 'allowed', hour: 'allowed for an hour', no: 'not allowed' }[how]}`);
    p.live.refused.delete(dev);
    if (had && how === 'no') this._peerRevoked(p, dev);
    if (this.phones) this.phones.tell();
    this._accessEnds(p);
    this.push();
    return true;
  }

  _peerRevoked(p, dev) { this.files.revoked(p.m.id, dev); if (this.phones) this.phones.revoked(p.m.id, dev); if (p.live) for (const fn of p.live.onPeerRevoke) this._safe(p, fn, dev); }

  // The next hour to end: the plugin hears it then, not at that computer's next question.
  _accessEnds(p) {
    const { live } = p;
    if (!live) return;
    const { id } = p.m;
    clearTimeout(live.accessEnds);
    const hours = Object.entries(this._access(id)).filter(([dev, a]) => a.how === 'hour' && this._mayUse(id, dev));
    if (!hours.length) return;
    live.accessEnds = setTimeout(() => {
      if (p.live !== live) return;
      const over = hours.map(([dev]) => dev).filter((dev) => !this._mayUse(id, dev));
      for (const dev of over) this._peerRevoked(p, dev);
      this._accessEnds(p);
      if (over.length) this.push();
    }, Math.max(50, Math.min(...hours.map(([, a]) => a.until)) - Date.now() + 5));
    if (live.accessEnds.unref) live.accessEnds.unref();
  }

  // For its page: the computers connected now, and those with a choice of their own that aren't. A plugin that comes
  // with TwinDesk has its own switches, so only the person's.
  _accessView(p) {
    if (p.m.bundled || !p.live || !this._talks(p)) return null;
    const all = this._access(p.m.id);
    const net = this._everyone();
    const here = (net ? net.ids() : []).map((dev) => ({ dev, ...net.info(dev) })).filter((d) => (this._peerful(p) && (!d.os || M.PLATFORMS.includes(d.os))) || (p.m.phone && (d.os === 'android' || d.os === 'ios' || d.os === 'web')));
    const away = Object.keys(all).filter((dev) => !here.some((d) => d.dev === dev)).map((dev) => ({ dev, name: all[dev].name, away: true }));
    return [...here, ...away].map((d) => {
      const a = Object.hasOwn(all, d.dev) ? all[d.dev] : null;
      const how = !a ? 'always' : this._mayUse(p.m.id, d.dev) ? 'hour' : 'no';
      return { id: d.dev, name: d.name || d.dev, away: !!d.away, how, until: how === 'hour' ? a.until : 0 };
    });
  }

  _setSettings(p, partial) {
    if (!partial || typeof partial !== 'object') return false;
    const cur = this._open(p, this.cfg.settings[p.m.id]); // what's kept, in the clear (not the defaults)
    let changed = false;
    for (const d of p.m.settings) {
      if (!(d.key in partial)) continue;
      const v = M.value(d, partial[d.key]);
      if (cur[d.key] !== v) { cur[d.key] = v; changed = true; }
    }
    if (!changed) return false;
    this.cfg.settings[p.m.id] = this._sealed(p, cur);
    this._save();
    if (p.live) for (const fn of p.live.onSettings) this._safe(p, fn, this._values(p));
    this._ui(p.m.id);
    this.push();
    return true;
  }

  // One setting of a plugin that comes with TwinDesk, for what upstream has as the app's own (shared/plugin-pages.js).
  setting(id, key) { const p = this.plugins.get(id); return p && p.m.bundled ? this._values(p)[key] : undefined; }
  setSetting(id, key, value) { const p = this.plugins.get(id); return !!p && p.m.bundled && this._setSettings(p, { [key]: value }); }

  // A plugin's settings in the clear: its secret ones are kept sealed (shared/seal.js) in plugins-host.json.
  _values(p) {
    return M.settings(p.m, this._open(p, this.cfg.settings[p.m.id]));
  }

  _open(p, kept) {
    const out = { ...(kept || {}) };
    for (const d of p.m.settings) if (d.secret && typeof out[d.key] === 'string') out[d.key] = Seal.unseal(out[d.key]);
    return out;
  }

  _sealed(p, values) {
    const out = { ...values };
    for (const d of p.m.settings) if (d.secret && d.key in out) out[d.key] = out[d.key] ? Seal.seal(out[d.key]) : '';
    return out;
  }

  // ---- other devices using a plugin here: its remote tools, and what it offers with ctx.remote ----

  _offers(p) { return p.fit.granted.includes('remote') || p.m.tools.some((t) => t.remote); }

  // Whether the person here let device `from` use plugin p here (an expired grant goes).
  _granted(p, from) {
    this._expire(p);
    return Object.hasOwn(this.cfg.grants[p.m.id] || {}, from);
  }

  // The hours that are over go, and the plugin hears it. One that would end later than in an hour (the clock was
  // set back) is over too.
  _expire(p) {
    const g = this.cfg.grants[p.m.id] || {};
    const now = Date.now();
    const over = Object.keys(g).filter((dev) => g[dev] && (g[dev] <= now || g[dev] > now + HOUR_MS));
    if (!over.length) return;
    for (const dev of over) delete g[dev];
    this._save();
    this._revoked(p, over);
    this.push();
  }

  _revoked(p, devs) { if (p.live) for (const dev of devs) for (const fn of p.live.onRemoteRevoke) this._safe(p, fn, dev); }

  // The next hour to end: a plugin with ctx.remote hears it then, not at the device's next question.
  _ends(p) {
    const { live } = p;
    if (!live || !p.fit.granted.includes('remote')) return;
    clearTimeout(live.ends);
    this._expire(p);
    const next = Math.min(...Object.values(this.cfg.grants[p.m.id] || {}).filter((until) => until));
    if (!Number.isFinite(next)) return;
    live.ends = setTimeout(() => { if (p.live === live) this._ends(p); }, Math.max(50, next - Date.now() + 5));
    if (live.ends.unref) live.ends.unref();
  }

  _nameOf(id) {
    const n = this.net ? this.net.info(id).name : '';
    return n || String(id).slice(0, 8);
  }

  _used(p, from, op) {
    const was = this.uses.get(p.m.id);
    const now = Date.now();
    this.uses.set(p.m.id, { from, op, at: now });
    if (!was || was.from !== from || now - was.at > NOTE_MS) {
      this.log(`[plugins] ${p.m.id}: ${this._nameOf(from)} uses it here (${op})`);
      if (this.services.notify) this.services.notify(p.m.name, `${this._nameOf(from)} is using it on this computer`);
    }
    if (this.indicator) this.indicator.update();
    this.push();
  }

  // The plugins other devices are using here now: [{id, name, device, op, at}] (the indicator, Debug).
  inUse() {
    const now = Date.now();
    const out = [];
    for (const [id, u] of this.uses) {
      const p = this.plugins.get(id);
      if (p && p.live && now - u.at < USE_MS) out.push({ id, name: p.m.name, device: this._nameOf(u.from), op: u.op, at: u.at });
    }
    return out;
  }

  _refused(p, from, op) {
    const was = this.denied.get(p.m.id);
    this.denied.set(p.m.id, { from, op, at: Date.now() });
    if (!was || was.from !== from || Date.now() - was.at > NOTE_MS) this.log(`[plugins] ${p.m.id}: ${this._nameOf(from)} asked for ${op}, not allowed here`);
    this.push();
  }

  // Every grant of plugin p taken back, and the plugin told (it lets go of what a device was doing).
  stopUse(p) {
    const had = Object.keys(this.cfg.grants[p.m.id] || {});
    delete this.cfg.grants[p.m.id];
    this.uses.delete(p.m.id);
    this._save();
    if (p.live) for (const fn of p.live.onRevoke) this._safe(p, fn);
    this._revoked(p, had);
    if (p.m.bundled && p.fit.granted.includes('input') && this.services.input) this._safe(p, () => this.services.input.releaseAll()); // nothing left held down
    this.log(`[plugins] ${p.m.id}: stopped, every device's permission taken back`);
    if (this.indicator) this.indicator.update();
    this.push();
  }

  // A device: '' (this computer: 'self' or nothing), a connected device's id, or its name; null: none.
  _resolve(device) {
    const d = typeof device === 'string' ? device.trim() : '';
    if (!d || d === 'self') return '';
    const ids = this.net ? this.net.ids() : [];
    if (ids.includes(d)) return d;
    const low = d.toLowerCase();
    return ids.find((id) => (this.net.info(id).name || '').toLowerCase() === low) || null;
  }

  // ---- the page, the window, the Local API ----

  async _call(p, op, args) {
    const fn = p.live && p.live.handlers.get(op);
    if (!fn) return { ok: false, error: p.live ? `no ${op}` : 'off' };
    try { return { ok: true, value: await fn(args && typeof args === 'object' ? args : {}) }; } catch (e) { return { ok: false, error: errText(e) }; }
  }

  // A window's own call, or a capability's (h.call): '@set' {key, value} is one of its settings.
  async call(id, op, args) {
    const p = this.plugins.get(id);
    if (!p || !p.live) return { ok: false, error: 'off' };
    if (op === '@set') return { ok: this._setSettings(p, { [String(args && args.key)]: args && args.value }) };
    return this._call(p, op, args);
  }

  // For a window: what can't be sent there (a function, a window's object) is left out, never an error.
  async callFrom(id, op, args) {
    const r = await this.call(id, op, args);
    if (!r.ok) return r;
    const value = r.value && r.value[BIN] ? r.value.data : r.value;
    try { structuredClone(value); } catch (_) { return { ok: true }; }
    return { ok: true, value };
  }

  stateOf(id) {
    const p = this.plugins.get(id);
    return p && p.live && p.live.state ? this._safe(p, p.live.state) : null;
  }

  onState(id, fn) {
    const live = (this.plugins.get(id) || {}).live;
    if (!live) return () => {};
    live.onState.add(fn);
    return () => live.onState.delete(fn);
  }

  // One place of it in TwinDesk's window (ctx.ui): kind 'page' | 'card' | 'general'.
  surface(id, kind, what) {
    const p = this.plugins.get(id);
    if (!p) return { on: false, running: false, error: '', cards: [] };
    const fn = p.live && p.live.ui.get(`${kind}:${what}`);
    const x = fn ? this._safe(p, fn) : null;
    const cards = !fn ? [] : kind === 'page' ? M.page(x) : [M.one(x)];
    for (const c of cards) for (const r of [...c.rows, ...(c.list || [])]) if (r.setting) this._settingRow(p, r);
    return { on: this.wanted(p), running: !!p.live, error: p.error || '', cards };
  }

  // A row that is one of its settings, as the control that changes it (call '@set').
  _settingRow(p, r) {
    const d = p.m.settings.find((x) => x.key === r.setting);
    delete r.setting;
    if (!d) return;
    const x = { op: '@set', args: { key: d.key }, value: this._values(p)[d.key] };
    r.label ||= d.label;
    r.hint ||= d.hint || '';
    if (d.type === 'bool') r.switch = x;
    else if (d.type === 'choice') r.select = { ...x, options: d.options };
    else if (d.type === 'color') r.color = { ...x, options: d.options };
    else r.input = { ...x, value: d.secret ? '' : String(x.value), placeholder: d.secret && x.value ? '••••••' : '', max: d.max && d.type === 'text' ? d.max : 40, ...(d.secret ? { password: true } : {}) };
  }

  // What plugins draw in the window (shared/ui-plugin-adds.js, ipc 'plugins'): {do: surface | state | set | call | view}.
  async fromWindow(a) {
    const p = a && typeof a === 'object' && typeof a.id === 'string' ? this.plugins.get(a.id) : null;
    if (!p) return null;
    switch (a.do) {
      case 'state': return { on: this.wanted(p) };
      case 'set': return this.act({ do: 'set', id: p.m.id, on: a.on === true });
      case 'surface': return this.surface(p.m.id, String(a.kind), String(a.what));
      case 'call': return this.callFrom(p.m.id, String(a.op), a.args);
      case 'view': return { ok: !!this.services.view && this.services.view(p.m.id, String(a.what), a.rect && typeof a.rect === 'object' ? a.rect : null) };
      default: return null;
    }
  }

  async act(a) {
    if (!a || typeof a !== 'object') return null;
    const p = typeof a.id === 'string' ? this.plugins.get(a.id) : null;
    switch (a.do) {
      case 'enable': {
        // The Plugins page: a page shows in the sidebar, off until its own switch; one without a page
        // has no other switch, so it's switched on as well.
        if (!p || typeof a.on !== 'boolean') return { ok: false };
        this.cfg.enabled[p.m.id] = a.on;
        if (a.on && !p.m.page) this.cfg.on[p.m.id] = true;
        this._save();
        const run = this.wanted(p);
        if (run && !p.live && p.fit.ok) this._run(p);
        if (!run) { this._stop(p); p.error = ''; }
        this._sayHi();
        this.push();
        return { ok: !run || !!p.live, error: p.error || p.fit.why };
      }
      case 'set': {
        if (!p || typeof a.on !== 'boolean') return { ok: false };
        if (a.on) this.cfg.enabled[p.m.id] = true; // on (its page's switch, the tests, the API) is enabled too
        this.cfg.on[p.m.id] = a.on;
        this._save();
        if (a.on && !p.live && p.fit.ok) this._run(p);
        if (!a.on) { this._stop(p); p.error = ''; }
        this._sayHi();
        this.push();
        return { ok: !a.on || !!p.live, error: p.error || p.fit.why };
      }
      case 'setting':
        if (!p || typeof a.key !== 'string') return { ok: false };
        return { ok: this._setSettings(p, { [a.key]: a.value }) };
      case 'call':
        if (!p || !M.OP.test(a.op || '')) return { ok: false, error: 'no such plugin' };
        return this._call(p, a.op, a.args).then((r) => (r.ok && r.value && r.value[BIN] ? { ok: true, value: r.value.data } : r)); // the page has no use for the bytes
      case 'reload':
        this.start();
        this.push();
        return { ok: true };
      case 'folder':
        if (!this.userDir || !this.services.open) return { ok: false };
        fs.mkdirSync(this.userDir, { recursive: true });
        this.services.open(this.userDir);
        return { ok: true };
      case 'grant': { // the plugin's page, Other devices: device a.device may (a.on) use its tools here
        // a.until: an ask answered (shared/perm-asks.js): 0 Always, else until then; without it, as grantFor says.
        if (!p || typeof a.device !== 'string' || !a.device || a.device.length > 100) return { ok: false };
        const g = this.cfg.grants[p.m.id] || (this.cfg.grants[p.m.id] = {});
        if (a.on === true && Number.isFinite(a.until) && a.until >= 0) g[a.device] = a.until;
        else if (a.on === true) g[a.device] = this.cfg.grantFor[p.m.id] === 'always' ? 0 : Date.now() + HOUR_MS;
        else {
          const had = Object.hasOwn(g, a.device);
          delete g[a.device];
          if (p.live) for (const fn of p.live.onRevoke) this._safe(p, fn, a.device);
          if (had) this._revoked(p, [a.device]);
        }
        this._save();
        this._ends(p);
        this.push();
        return { ok: true };
      }
      case 'shortcut': // the Shortcuts list: {key, keys?: accelerator | '' (none) | null (the default), device?: id | ''}
        return this.shortcuts.set(a.key, { ...(a.keys !== undefined ? { keys: a.keys } : {}), ...(a.device !== undefined ? { device: a.device } : {}) });
      case 'allowInstall': { // a.device may (a.on) install and update plugin a.id here through the mesh until a.until (0: always)
        if (!M.ID.test(a.id || '') || typeof a.device !== 'string' || !a.device || a.device.length > 100) return { ok: false };
        const had = this.plugins.get(a.id);
        if (had && had.source === 'bundled') return { ok: false, error: `${a.id} comes with TwinDesk` };
        const g = this.cfg.installs[a.id] || (this.cfg.installs[a.id] = {});
        if (a.on === false) { delete g[a.device]; if (!Object.keys(g).length) delete this.cfg.installs[a.id]; }
        else g[a.device] = Number.isFinite(a.until) && a.until > 0 ? a.until : 0;
        this._save();
        this.push();
        return { ok: true };
      }
      case 'allow': return { ok: !!p && this.allow(p.m.id, a.device, a.how) }; // its Other computers: always | hour | no
      case 'may': return { ok: !!p && this.may.set(p, a.cap, a.how) }; // its Permissions: ask | hour | always | no
      case 'theme': // Use, on a theme
        if (!this.looks().some((x) => x.id === a.theme) || !this.services.useTheme) return { ok: false };
        await this.services.useTheme(a.theme);
        return { ok: true };
      case 'grantFor':
        if (!p || !['hour', 'always'].includes(a.value)) return { ok: false };
        this.cfg.grantFor[p.m.id] = a.value;
        this._save();
        this.push();
        return { ok: true };
      case 'stopUse':
        if (!p) return { ok: false };
        this.stopUse(p);
        return { ok: true };
      case 'install': return this.install(typeof a.path === 'string' ? a.path : this.services.pickFolder ? await this.services.pickFolder() : '');
      case 'installFile': { // a .tdplugin file (the store's format)
        const f = typeof a.path === 'string' ? a.path : this.services.pickPackage ? await this.services.pickPackage() : '';
        return f && this.shop ? this.shop.installFile(f) : { ok: false, error: '' };
      }
      case 'store': // the store's list, asked for now (Browse)
        if (!this.shop) return { ok: false };
        await this.shop.refresh();
        return { ok: !this.shop.error, error: this.shop.error };
      case 'storePage': { // its page on the web, as the signed list says (https only: plugin-store.js pick)
        const e = this.shop && (this.shop.list || []).find((x) => x.id === a.id);
        if (!e || !e.homepage || !this.services.open) return { ok: false };
        this.services.open(e.homepage);
        return { ok: true };
      }
      case 'storeInstall': // install or update; needs: what the person was told it asks for
        return this.shop && M.ID.test(a.id || '') ? this.shop.install(a.id, a.needs) : { ok: false, error: '' };
      case 'skills': return this.saveSkills(typeof a.path === 'string' ? a.path : this.services.saveFile ? await this.services.saveFile(SKILLS_ZIP, [{ name: 'Zip', extensions: ['zip'] }]) : '');
      case 'remove': return this.remove(p);
      default: return null;
    }
  }

  // Plugins › Download skills for plugins: Claude Code skills that teach how TwinDesk plugins are made and checked
  // (shared/plugin-skills: twindesk-plugin, twindesk-plugin-review) and the guide (PDF), as one zip at `to`.
  saveSkills(to) {
    const dir = path.join(__dirname, 'plugin-skills');
    if (!to || !fs.existsSync(dir)) return { ok: false, error: '' };
    try {
      const Z = require('./zipstore.js');
      fs.writeFileSync(to, Z.zip(Z.folder(dir, 'twindesk-plugin-skills')));
    } catch (e) { return { ok: false, error: errText(e) }; }
    this.log('[plugins] skills for plugins saved: ' + to);
    if (this.services.showFile) this.services.showFile(to);
    return { ok: true, path: to };
  }

  // A plugin's folder (one with twindesk-plugin.json) copied into the person's plugins, off. From the store
  // (shared/plugin-shop.js): remembered as its own, and on the first time (on). The copy is made beside the one
  // there and swapped in, so a copy that fails leaves the old one, still running. The files are written without
  // holding up the main process (the mouse and keyboard go through it), one plugin after another.
  // move: from is a copy of our own (unpacked by _received): taken as it is, not copied once more.
  install(from, o = {}) {
    const r = (this.installing || Promise.resolve()).then(() => this._install(from, o));
    this.installing = r.catch(() => {});
    return r;
  }

  async _install(from, { store = false, on = false, move = false } = {}) {
    if (!from || !this.userDir) return { ok: false, error: '' };
    let raw;
    try { raw = JSON.parse(fs.readFileSync(path.join(from, MANIFEST), 'utf8')); } catch (_) { return { ok: false, error: `No ${MANIFEST} in that folder` }; }
    const r = M.manifest(raw);
    if (!r.ok) return { ok: false, error: r.why };
    const { id } = r.m;
    let had = this.plugins.get(id);
    if (had && had.source === 'bundled') return { ok: false, error: `${id} comes with TwinDesk` };
    const to = path.join(this.userDir, id);
    if (path.resolve(from) === path.resolve(to)) return { ok: false, error: 'Already installed' };
    const fresh = path.join(this.userDir, `.new-${id}`); // names with a dot aren't looked at (scan)
    const old = path.join(this.userDir, `.old-${id}`);
    const gone = (d) => fs.promises.rm(d, { recursive: true, force: true }).catch(() => { /* next time */ });
    let moved = false;
    let files = null;
    try {
      await fs.promises.mkdir(this.userDir, { recursive: true });
      await gone(fresh);
      await gone(old);
      const taken = move && await fs.promises.rename(from, fresh).then(() => true, () => false);
      if (!taken) await fs.promises.cp(from, fresh, { recursive: true, filter: (src) => !/[\\/](node_modules[\\/]\.cache|\.git)([\\/]|$)/.test(src) });
      files = await FileTypes.scanQuiet(fresh); // each opened for the first time here: an antivirus looks at it then
      if (this.quitting) throw new Error('TwinDesk is closing');
      had = this.plugins.get(id); // as it is now
      if (had) this._stop(had);
      if (fs.existsSync(to)) { fs.renameSync(to, old); moved = true; }
      fs.renameSync(fresh, to);
    } catch (e) {
      if (moved && !fs.existsSync(to)) try { fs.renameSync(old, to); } catch (x) { this.log(`[plugins] ${id}: ${errText(x)}`); }
      await gone(fresh);
      if (!this.quitting) this.start(); // the one that was there runs again
      return { ok: false, error: errText(e), code: e.code || '' };
    }
    if (had && !!this.cfg.store.plugins[id] !== !!store) delete this.cfg.grants[id]; // the store's, then one added by hand (or back): asked for again
    if (store) this.cfg.store.plugins[id] = r.m.version; else delete this.cfg.store.plugins[id];
    if (on) { this.cfg.enabled[id] = true; this.cfg.on[id] = true; }
    this._save();
    this.start(undefined, { id, files }); // what's on stays on: an update of a plugin that was on runs its new version
    this.push();
    await gone(old); // it runs already
    return { ok: true, id, version: r.m.version };
  }

  // ctx.plugins ('plugins', first-party: the Agent making the person's own plugins with them). Only the
  // person's plugins (<userData>/plugins/<id>) are checked, loaded and switched; the bundled ones are listed
  // so their ids aren't taken.
  _pluginsApi() {
    const userDirOf = (id) => {
      if (!this.userDir || !M.ID.test(String(id || ''))) throw new Error(`a plugin id is 2–40 lowercase letters, digits and dashes, starting with a letter: ${id}`);
      return path.join(this.userDir, id);
    };
    const info = (p) => ({
      id: p.m.id, name: p.m.name, version: p.m.version, source: p.source, dir: p.dir, enabled: this.enabled(p), on: this.wanted(p), running: !!p.live,
      ok: p.fit.ok, why: p.fit.why, error: p.error, needs: p.m.needs, wants: p.m.wants, granted: p.fit.granted,
      page: p.m.page ? p.m.page.title : '', ops: p.live ? [...p.live.handlers.keys()] : [], tools: p.m.tools.map((t) => t.op),
      ...(p.files ? { programs: p.files.programs } : {}),
      log: (this.trails.get(p.m.id) || []).slice(),
    });
    // A plugin's folder as Install and the scan read it: the manifest, its id free, the system, every .js parsed.
    const check = (id) => {
      const dir = userDirOf(id);
      const problems = [];
      let raw;
      try { raw = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8')); } catch (e) {
        return { ok: false, dir, problems: [fs.existsSync(path.join(dir, MANIFEST)) ? `${MANIFEST}: ${errText(e)}` : `no ${MANIFEST} in ${dir}`] };
      }
      const r = M.manifest(raw);
      if (!r.ok) return { ok: false, dir, problems: [`${MANIFEST}: ${r.why}`] };
      if (r.m.id !== id) problems.push(`${MANIFEST} says id ${r.m.id}, but its folder is ${id}: they must be the same`);
      const had = this.plugins.get(r.m.id);
      if (had && had.source === 'bundled') problems.push(`${r.m.id} is the id of a plugin that comes with TwinDesk: pick another`);
      const fit = M.fit(r.m, this.system, this.version);
      if (!fit.ok) problems.push(`it can’t run here: ${fit.why}`);
      const main = path.resolve(dir, r.m.main);
      if (r.m.main && !inside(dir, main)) problems.push('main is outside the plugin');
      else if (r.m.main && !fs.existsSync(main)) problems.push(`no ${r.m.main} (its main) in the folder`);
      if (r.m.page && r.m.page.html && !fs.existsSync(path.join(dir, ...r.m.page.html.split('/')))) problems.push(`no ${r.m.page.html} (its page.html) in the folder`);
      for (const g of (r.m.contributes && r.m.contributes.pages) || []) if (g.html && !fs.existsSync(path.join(dir, ...g.html.split('/')))) problems.push(`no ${g.html} (the html of its page ${g.id}) in the folder`);
      const vm = require('vm');
      const walk = (d, depth) => {
        let ents = [];
        try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
        for (const e of ents) {
          const f = path.join(d, e.name);
          if (e.isDirectory()) { if (depth < 4 && !['node_modules', '.git', '.test-data'].includes(e.name)) walk(f, depth + 1); continue; }
          if (!/\.c?js$/.test(e.name)) continue;
          try { new vm.Script(`(function (exports, require, module, __filename, __dirname) {${fs.readFileSync(f, 'utf8')}\n})`, { filename: f }); } catch (err) {
            const at = String(err.stack || '').split('\n')[0];
            problems.push(`${path.relative(dir, f)}: ${err.message}${at && at !== err.message ? ` (${at})` : ''}`);
          }
        }
      };
      walk(dir, 0);
      // What it carries: programs it runs must be asked for (exec), and files kept in disguise are said.
      const files = FileTypes.scan(dir);
      if (FileTypes.runsPrograms(files) && !FileTypes.asksExec(r.m)) {
        problems.push(`it runs programs (${[...files.programs.map((x) => `${x.file}, ${x.lang}`), ...files.starts.map((x) => `${x} starts programs`)].join('; ')}) but doesn’t ask for it: add "exec" to needs in ${MANIFEST}`);
      }
      return { ok: !problems.length, dir, problems, notes: files.notes, programs: files.programs, id: r.m.id, name: r.m.name, version: r.m.version, granted: fit.granted, missing: fit.missing || [] };
    };
    return {
      dir: () => this.userDir,
      // The other computers whose TwinDesk runs plugins (they said so with plugin.hi), and what each has of id.
      devices: (id) => [...this.peers.entries()].map(([dev, pl]) => {
        const st = id ? (this.peerStates.get(dev) || {})[id] : null;
        return { id: dev, name: this._nameOf(dev), has: st ? st.v : id && pl[id] ? pl[id] : '', on: st ? st.state === 'on' : !!(id && pl[id]) };
      }),
      // One of the person's plugins to device (an id or name), installed there and switched on (on: false: off).
      share: (id, device, o) => this.share(id, device, o),
      list: () => [...this.plugins.values()].map((p) => ({ id: p.m.id, name: p.m.name, version: p.m.version, source: p.source, running: !!p.live })),
      get: (id) => { const p = this.plugins.get(id); return p ? info(p) : null; },
      check,
      // Loaded afresh: found again, stopped (its files out of require's cache), then on (enabled and switched
      // on) or left off. It waits for activate() a while, so an error there is in the answer.
      reload: async (id, on = true) => {
        const c = check(id);
        if (!c.ok) return { ok: false, problems: c.problems };
        this.scan({ fresh: id });
        const p = this.plugins.get(id);
        if (!p || p.source !== 'user') return { ok: false, problems: [`${id} wasn’t found in ${this.userDir}`] };
        this._stop(p);
        unload(p.dir);
        p.error = '';
        this._trail(id, on ? 'loading afresh' : 'switched off');
        this.cfg.on[id] = !!on;
        if (on) this.cfg.enabled[id] = true;
        this._save();
        if (on && p.fit.ok && this._run(p) && p.live && p.live.started) {
          await Promise.race([p.live.started.catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
        }
        this._sayHi();
        this.push();
        const now = this.plugins.get(id);
        return { ok: on ? !!(now && now.live) : true, plugin: now ? info(now) : null };
      },
    };
  }

  // Who may install which plugin here through the mesh (Debug › Permissions): [{plugin, id, until}], the ones still on.
  installsView() {
    const now = Date.now();
    const out = [];
    for (const [plugin, g] of Object.entries(this.cfg.installs)) for (const [id, until] of Object.entries(g)) if (!until || until > now) out.push({ plugin, id, until });
    return out;
  }

  // A plugin another device sent (its agent, ctx.plugins.share): installed here into the person's plugins, and
  // switched on if asked, only if the person here allowed that device to install it (an ask, plugin.install).
  // d: {id, files: [{file, size}], on}; bin: the files' bytes one after another.
  async _received(d, from, bin) {
    const id = d && typeof d.id === 'string' ? d.id : '';
    if (!M.ID.test(id)) throw new Error('not a plugin’s id');
    const until = (this.cfg.installs[id] || {})[from];
    if (until === undefined || (until && until <= Date.now())) {
      this._trail(id, `${this._nameOf(from)} sent it: not allowed to install it here`);
      throw new Error(`not allowed: the person on ${this.services.name ? this.services.name() || 'that computer' : 'that computer'} hasn’t let this computer install ${id} there (device_request what=plugin.install plugin=${id})`);
    }
    const had = this.plugins.get(id);
    if (had && had.source === 'bundled') throw new Error(`${id} comes with TwinDesk there`);
    const files = Array.isArray(d.files) ? d.files : [];
    if (!files.length || files.length > SHARE_FILES || !Buffer.isBuffer(bin)) throw new Error('no files');
    if (files.reduce((n, f) => n + (Number(f && f.size) || 0), 0) !== bin.length) throw new Error('the files don’t add up');
    // Unpacked outside the person's plugins: a folder there would be found by the scan Install runs (and taken
    // for the plugin, deleted right after).
    const tmp = path.join(this.dataDir, 'plugin-incoming', `${id}-${process.pid}-${Date.now()}`);
    try {
      let at = 0;
      for (const f of files) {
        const rel = String((f && f.file) || '');
        const to = path.join(tmp, ...rel.split('/'));
        if (!rel || rel.split('/').some((x) => !x || x === '.' || x === '..') || path.isAbsolute(rel) || !inside(tmp, to) || !Number.isInteger(f.size) || f.size < 0) throw new Error(`a file’s path: ${rel}`);
        await fs.promises.mkdir(path.dirname(to), { recursive: true });
        await fs.promises.writeFile(to, bin.subarray(at, at + f.size));
        at += f.size;
      }
      const wasOn = !!(had && had.live);
      const r = await this.install(tmp, { on: !!d.on, move: true }); // on: it runs, once
      if (!r.ok) throw new Error(r.error || 'it didn’t install');
      if (r.id !== id) throw new Error(`its manifest says ${r.id}`);
      let p = this.plugins.get(id);
      if (d.on && p) {
        if (p.live && p.live.started) await Promise.race([p.live.started.catch(() => {}), new Promise((res) => setTimeout(res, 5000))]);
        this._sayHi();
        this.push();
      }
      p = this.plugins.get(id);
      this._trail(id, `${r.version} from ${this._nameOf(from)}${p && p.live ? ', on' : ''}`);
      // Programs it didn't carry before: said here, so a later version can't add one unseen.
      const was = new Set((had && had.files ? had.files.programs : []).map((x) => x.file));
      const added = p && p.files ? p.files.programs.filter((x) => !was.has(x.file)) : [];
      if (added.length) {
        const list = added.map((x) => `${x.file} (${x.lang})`).join(', ');
        this._trail(id, `carries programs: ${list}`);
        if (this.services.notify) {
          const t = this.services.t || ((s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)));
          this.services.notify(p.m.name, t('{plugin} from {device} carries programs it runs: {list}', { plugin: p.m.name, device: this._nameOf(from), list }));
        }
      }
      this.log(`[plugins] ${id} ${r.version}: installed from ${this._nameOf(from)}${wasOn ? ' (was on)' : ''}${p && p.live ? ', running' : ''}`);
      return { id, version: r.version, installed: true, running: !!(p && p.live), ok: !!(p && p.fit.ok), why: p ? p.fit.why : '', error: p ? p.error : '' };
    } finally {
      await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => { /* next time */ });
    }
  }

  // One of the person's plugins to another device of the mesh (_received there).
  async share(id, device, { on = true } = {}) {
    const p = this.plugins.get(id);
    if (!p || p.source !== 'user') throw new Error(p ? `${p.m.name} comes with TwinDesk: every computer has it already` : `no plugin ${id} here`);
    const to = this._resolve(device);
    if (!to) throw new Error(to === '' ? 'that’s this computer' : `no connected device ${device}`);
    const files = [];
    const bufs = [];
    const walk = (dir, pre, depth) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (['.git', '.test-data'].includes(e.name)) continue;
        const f = path.join(dir, e.name);
        if (e.isDirectory()) { if (depth < 8) walk(f, `${pre}${e.name}/`, depth + 1); continue; }
        if (!e.isFile()) continue;
        if (files.length >= SHARE_FILES) throw new Error(`more than ${SHARE_FILES} files`);
        const b = fs.readFileSync(f);
        files.push({ file: pre + e.name, size: b.length });
        bufs.push(b);
      }
    };
    walk(p.dir, '', 0);
    const bin = Buffer.concat(bufs);
    if (bin.length > M.MAX_BIN) throw new Error(`${Math.round(bin.length / 1048576)} MB: at most ${M.MAX_BIN / 1048576} MB go through the mesh`);
    try {
      const r = await this._ask(to, HOST, { op: 'install', d: { id, files, on: !!on } }, ASK_MAX_MS, bin);
      return { device: this._nameOf(to), files: files.length, bytes: bin.length, ...(r && typeof r === 'object' ? r : {}) };
    } catch (e) {
      const why = errText(e);
      if (why === 'not on there') throw new Error(`${this._nameOf(to)} runs an older TwinDesk, without plugins sent through the mesh: update it first`);
      throw e;
    }
  }

  remove(p) {
    if (!p || p.source !== 'user' || !inside(this.userDir, p.dir)) return { ok: false };
    this._stop(p);
    try { fs.rmSync(p.dir, { recursive: true, force: true }); } catch (e) { return { ok: false, error: errText(e) }; }
    this.plugins.delete(p.m.id);
    delete this.cfg.on[p.m.id];
    delete this.cfg.enabled[p.m.id];
    delete this.cfg.settings[p.m.id];
    delete this.cfg.grants[p.m.id];
    delete this.cfg.access[p.m.id];
    delete this.cfg.may[p.m.id];
    delete this.cfg.grantFor[p.m.id];
    delete this.cfg.secrets[p.m.id];
    if (this.cfg.store.plugins[p.m.id]) {
      delete this.cfg.store.plugins[p.m.id];
      try { fs.rmSync(path.join(this.dataDir, 'plugin-data', p.m.id), { recursive: true, force: true }); } catch (e) { this.log(`[plugins] ${p.m.id}: ${errText(e)}`); }
    }
    this._save();
    this._pagesChanged();
    this._sayHi();
    this.push();
    return { ok: true };
  }

  // What Debug › Permissions needs of each, without their pages: it's asked for with every state.
  brief() {
    return [...this.plugins.values()].map((p) => ({ id: p.m.id, name: p.m.name, running: !!p.live, ...(this._offers(p) ? { grants: this._remoteView(p).grants } : {}) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  view() {
    const list = [];
    for (const p of this.plugins.values()) {
      const values = this._values(p);
      for (const d of p.m.settings) if (d.secret) values[d.key] = values[d.key] ? '••••••' : '';
      let cards = [];
      if (p.live && p.live.page) {
        try { cards = M.page(p.live.page()); } catch (e) { cards = M.page([{ note: { kind: 'bad', text: errText(e) } }]); }
      }
      list.push({
        id: p.m.id, name: p.m.name, version: p.m.version, description: p.m.description, author: p.m.author, license: p.m.license, homepage: p.m.homepage,
        source: p.source, bundled: p.m.bundled, ...(this.cfg.store.plugins[p.m.id] ? { store: true, update: this.shop ? this.shop.updateOf(p) : null } : {}), enabled: this.enabled(p), on: this.wanted(p), running: !!p.live, since: p.live ? p.live.since : 0, ok: p.fit.ok, why: p.fit.why, error: p.error,
        needs: p.m.needs, wants: p.m.wants, granted: p.fit.granted, page: p.m.page, places: p.m.places, pair: p.m.pair, settings: p.m.settings, values, cards,
        devices: [...this.peers.values()].filter((pl) => pl[p.m.id]).length,
        tools: p.m.tools.map((t) => ({ op: t.op, description: t.description, remote: t.remote })),
        ...(p.files ? { programs: p.files.programs, unasked: FileTypes.runsPrograms(p.files) && !FileTypes.asksExec(p.m) } : {}),
        ...(this._offers(p) ? this._remoteView(p) : {}),
        ...(this._accessView(p) ? { access: this._accessView(p) } : {}),
        ...(this.may.view(p) ? { may: this.may.view(p) } : {}),
        ...(p.m.contributes ? { adds: { pages: p.m.contributes.pages.map((x) => M.tabId(p.m.id, x.id)), themes: (p.m.contributes.themes || []).map((x) => ({ id: `${p.m.id}/${x.id}`, name: x.name })) } } : {}),
      });
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    const state = {};
    for (const p of this.plugins.values()) {
      if (!p.live || !p.live.state) continue;
      try { state[p.m.id] = p.live.state(); } catch (e) { this.log(`[plugins] ${p.m.id} state: ${errText(e)}`); }
    }
    // pairs: whether each plugin works with each device (pairsView), for the device bar's pages (shared/ui-pairbar.js).
    const known = this.net ? this.net.ids().map((id) => ({ id, name: this._nameOf(id), os: this.net.info(id).os || '' })) : [];
    return { system: this.system, mesh: this.mesh, api: M.API, folder: this.userDir, list, ...(this.shop ? { store: this.shop.view() } : {}), devices: this._actions(), state, pairs: this.net ? this.pairsView() : { devices: [] }, shortcuts: { list: this.shortcuts.view(known), devices: known } };
  }

  // Other devices and what this plugin offers them (remote tools, ctx.remote): who may, who uses them now, who was refused.
  _remoteView(p) {
    const g = this.cfg.grants[p.m.id] || {};
    const now = Date.now();
    const ids = [...new Set([...(this.net ? this.net.ids() : []), ...Object.keys(g)])];
    const at = (u) => (u ? { name: this._nameOf(u.from), op: u.op, at: u.at, now: now - u.at < USE_MS } : null);
    return {
      grantFor: this.cfg.grantFor[p.m.id] === 'always' ? 'always' : 'hour',
      grants: ids.map((id) => ({
        id, name: this._nameOf(id), os: this.net ? this.net.info(id).os : '', has: !!(this.peers.get(id) || {})[p.m.id],
        allowed: id in g && (!g[id] || g[id] > now), until: id in g ? g[id] : null,
      })),
      use: at(this.uses.get(p.m.id)),
      refused: at(this.denied.get(p.m.id)),
    };
  }

  // The plugin pages for the window's query: registered at load like every page (installed while the
  // window is open: they're there after a restart).
  pageQuery() {
    const pages = [...this.plugins.values()].filter((p) => p.m.page && p.fit.ok)
      .map((p) => ({ id: p.m.id, title: p.m.page.title, icon: p.m.page.icon, desc: p.m.page.desc, bundled: p.m.bundled, ...(p.m.page.html ? { html: true } : {}), ...(p.m.ui.length ? { ui: p.m.ui } : {}) }));
    // A bundled plugin's window scripts and styles (manifest ui), loaded by shared/plugin-ui.js on or off: what
    // they add shows only while the plugin runs (TdPlugin(id).running), so turning it on or off shows at once.
    for (const p of this.plugins.values()) if (!p.m.page && p.m.ui.length && p.fit.ok) pages.push({ id: p.m.id, page: false, ui: p.m.ui });
    return pages.length ? JSON.stringify(pages) : '';
  }

  apiList() {
    return [...this.plugins.values()].map((p) => ({
      id: p.m.id, version: p.m.version, on: !!p.live,
      ops: p.live && p.fit.granted.includes('localApi') ? [...p.live.handlers.keys()] : [],
      name: p.m.name,
      tools: p.live ? p.m.tools : [],
      devices: p.live && p.m.tools.some((t) => t.remote) ? (this.net ? this.net.ids() : []).filter((d) => (this.peers.get(d) || {})[p.m.id]).map((d) => this._nameOf(d)) : [],
    }));
  }

  // POST /v1/plugins/<id>/<op>: only for a plugin on with 'localApi'.
  api(id, op, body) {
    const p = this.plugins.get(id);
    if (!p || !p.live) return Promise.resolve({ code: 404, body: { error: 'no such plugin on' } });
    if (!p.fit.granted.includes('localApi')) return Promise.resolve({ code: 403, body: { error: 'this plugin doesn’t answer the Local API' } });
    if (!M.OP.test(op || '') || !p.live.handlers.has(op)) return Promise.resolve({ code: 404, body: { error: `no ${op}` } });
    return this._call(p, op, body).then((r) => (r.ok ? { code: 200, body: r.value && r.value[BIN] ? this._out(r.value) : r.value === undefined ? { ok: true } : r.value } : { code: 500, body: { error: r.error } }));
  }

  // A tool's answer for the Local API: {data}, or {data, bin (base64), mime} for ctx.bin().
  _out(v) {
    if (v && v[BIN]) return { data: v.data === undefined ? null : v.data, bin: v.bin.toString('base64'), mime: v.mime };
    return { data: v === undefined ? null : v };
  }

  // POST /v1/plugins/<id>/tools/<op> {device, args}: an agent's call (tools/twindesk-mcp), here or on a
  // device of the mesh that has the plugin on and allowed this computer.
  async tool(id, op, device, args) {
    const p = this.plugins.get(id);
    if (!p || !p.live) return { code: 404, body: { error: 'no such plugin on' } };
    const t = p.m.tools.find((x) => x.op === op);
    if (!t) return { code: 404, body: { error: `no tool ${op}` } };
    const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const to = this._resolve(device);
    if (to === null) return { code: 404, body: { error: `no connected device ${device}` } };
    if (to === '') {
      const r = await this._call(p, op, a);
      return r.ok ? { code: 200, body: this._out(r.value) } : { code: 500, body: { error: r.error } };
    }
    if (!t.remote) return { code: 400, body: { error: `${op} works only on this computer` } };
    if (!(this.peers.get(to) || {})[id]) return { code: 409, body: { error: `${p.m.name} isn’t on on ${this._nameOf(to)}` } };
    try {
      return { code: 200, body: this._out(await this._ask(to, id, { tool: op, d: a }, ASK_MAX_MS)) };
    } catch (e) {
      const why = errText(e);
      return { code: why === 'not allowed' ? 403 : 502, body: { error: why === 'not allowed' ? `${this._nameOf(to)} doesn’t let this computer use ${p.m.name} there (on that computer: ${p.m.name} › Other devices; or ask for it: device_request what=plugin.grant plugin=${p.m.id})` : why } };
    }
  }

  // ---- plugins-host.json ----

  _load() {
    const none = () => ({ on: {}, enabled: {}, settings: {}, grants: {}, grantFor: {}, shortcuts: {}, installs: {}, access: {}, may: {}, secrets: {}, store: { plugins: {}, serial: 0 } });
    if (!this.dataDir) return none();
    const file = path.join(this.dataDir, FILE);
    let text = null;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') this.log(`[plugins] ${FILE}: ${errText(e)}`); }
    if (text !== null) {
      try { return this._clean(JSON.parse(text)) || none(); } catch (e) {
        // Kept beside it, not written over by the next save.
        try { fs.renameSync(file, `${file}.damaged`); } catch (_) { /* stays */ }
        this.log(`[plugins] ${FILE} can’t be read (kept as ${FILE}.damaged): ${errText(e)}`);
        return none();
      }
    }
    return this._loadOld() || none();
  }

  // The first start with a file of our own: from plugins.json, ours (with what's on, grants, shortcuts) or the
  // one upstream's TwinDesk wrote ({installed: {id: {on, source, version}}, settings, secrets, allowed}). It stays as it was,
  // for the TwinDesk that wrote it, and a copy is kept: upstream's writes over ours.
  _loadOld() {
    const old = path.join(this.dataDir, OLD_FILE);
    let v;
    try { v = JSON.parse(fs.readFileSync(old, 'utf8')); } catch (_) { return null; }
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const theirs = v.installed && typeof v.installed === 'object' ? v.installed : null;
    if (theirs) {
      v = { ...v, on: { ...v.on }, enabled: { ...v.enabled }, grants: { ...v.grants }, store: { plugins: {}, serial: v.serial } };
      for (const [id, x] of Object.entries(theirs)) {
        if (!x || typeof x !== 'object') continue;
        const on = x.on === true && (x.source === 'store' || v.manual === true);
        if (!(id in v.on)) v.on[id] = on;
        if (!(id in v.enabled)) v.enabled[id] = on;
        if (x.source === 'store' && typeof x.version === 'string') v.store.plugins[id] = x.version;
        // Which devices may use it here (allowed: {id: {device: {until, name}}}).
        const devs = v.allowed && typeof v.allowed === 'object' && v.allowed[id];
        if (devs && typeof devs === 'object' && !(id in v.grants)) v.grants[id] = Object.fromEntries(Object.entries(devs).map(([dev, a]) => [dev, a && a.until]));
      }
    }
    const cfg = this._clean(v);
    try { fs.copyFileSync(old, path.join(this.dataDir, `${OLD_FILE}.before-3.4.1`), fs.constants.COPYFILE_EXCL); } catch (e) { if (e.code !== 'EEXIST') this.log(`[plugins] ${OLD_FILE}: ${errText(e)}`); }
    this._save(cfg);
    this.log(`[plugins] settings taken from ${OLD_FILE} into ${FILE}${theirs ? ' (it was upstream’s)' : ''}`);
    return cfg;
  }

  _clean(v) {
    {
      const on = {};
      for (const [k, b] of Object.entries((v && v.on) || {})) if (M.ID.test(k) && typeof b === 'boolean') on[k] = b;
      const enabled = {};
      for (const [k, b] of Object.entries((v && v.enabled) || {})) if (M.ID.test(k) && typeof b === 'boolean') enabled[k] = b;
      const settings = {};
      for (const [k, s] of Object.entries((v && v.settings) || {})) if (M.ID.test(k) && s && typeof s === 'object') settings[k] = s;
      const grants = {};
      for (const [k, g] of Object.entries((v && v.grants) || {})) {
        if (!M.ID.test(k) || !g || typeof g !== 'object') continue;
        grants[k] = {};
        for (const [d, until] of Object.entries(g).slice(0, 50)) if (d.length <= 100 && Number.isFinite(until)) grants[k][d] = until;
      }
      const grantFor = {};
      for (const [k, f] of Object.entries((v && v.grantFor) || {})) if (M.ID.test(k) && (f === 'hour' || f === 'always')) grantFor[k] = f;
      const shortcuts = {};
      for (const [k, c] of Object.entries((v && v.shortcuts) || {}).slice(0, 200)) {
        if (k.length > 110 || !c || typeof c !== 'object') continue;
        const o = {};
        if (typeof c.keys === 'string' && c.keys.length <= 60) o.keys = c.keys;
        if (typeof c.device === 'string' && c.device.length <= 100) o.device = c.device;
        if (Object.keys(o).length) shortcuts[k] = o;
      }
      // A device that may install (and update) a plugin here through the mesh: {plugin id: {device: until}}.
      const installs = {};
      for (const [k, g] of Object.entries((v && v.installs) || {})) {
        if (!M.ID.test(k) || !g || typeof g !== 'object') continue;
        installs[k] = {};
        for (const [d, until] of Object.entries(g).slice(0, 50)) if (d.length <= 100 && Number.isFinite(until)) installs[k][d] = until;
      }
      // The computers a plugin's own copy says something else than always for: {plugin id: {device: {how, until, name}}}.
      // One that can't be read stays not allowed: a damaged file never lets anyone in.
      const access = {};
      for (const [k, g] of Object.entries((v && v.access) || {})) {
        if (!M.ID.test(k) || !g || typeof g !== 'object') continue;
        const mine = Object.entries(g).filter(([d, a]) => d.length <= 100 && a && typeof a === 'object');
        if (mine.length) access[k] = Object.fromEntries(mine.map(([d, a]) => [d, { how: a.how === 'hour' && Number.isSafeInteger(a.until) ? 'hour' : 'no', until: Number.isSafeInteger(a.until) ? a.until : 0, name: String(a.name || '').slice(0, 100) }]));
      }
      const secrets = {};
      for (const [k, x] of Object.entries((v && v.secrets) || {})) {
        if (!M.ID.test(k) || !x || typeof x !== 'object') continue;
        const mine = Object.entries(x).filter(([, sealed]) => typeof sealed === 'string' && sealed);
        if (mine.length) secrets[k] = Object.fromEntries(mine);
      }
      const from = (v && v.store) || {};
      const store = { plugins: {}, serial: Number.isSafeInteger(from.serial) && from.serial > 0 ? from.serial : 0 };
      for (const [k, x] of Object.entries(from.plugins || {})) if (M.ID.test(k) && typeof x === 'string') store.plugins[k] = x.slice(0, 40);
      return { on, enabled, settings, grants, grantFor, shortcuts, installs, access, may: PluginAsks.clean(v && v.may), secrets, store };
    }
  }

  // Written beside it and swapped in: a crash halfway leaves the one there.
  _save(cfg = this.cfg) {
    if (!this.dataDir) return;
    const file = path.join(this.dataDir, FILE);
    try {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(`${file}.tmp`, file);
    } catch (e) { this.log('[plugins] ' + errText(e)); }
  }
}

// The Electron parts every app passes the same way. o: {helper() → the native helper, busy() → '' or why
// input isn't possible now (mouse and keyboard sharing in use)}.
function electronServices(getWin, o = {}) {
  const { dialog, shell, Notification, clipboard } = require('electron');
  const parent = () => { const w = getWin(); return w && !w.isDestroyed() ? w : undefined; };
  return {
    notify: (title, body, onClick) => { try { const n = new Notification({ title, body }); if (onClick) n.on('click', onClick); n.show(); } catch (_) { /* none */ } },
    openPage: (page) => { const w = parent(); if (w) { w.show(); w.focus(); w.webContents.send('go', page); } }, // ctx.openPage
    open: (target) => (/^https?:\/\//i.test(target) ? shell.openExternal(target) : path.isAbsolute(target) ? shell.openPath(target) : Promise.resolve('')),
    openLink: (target) => shell.openExternal(target), // a scheme the plugin's manifest names (ctx.open checks it)
    pick: async ({ folders = false } = {}) => { const r = await dialog.showOpenDialog(parent(), { properties: [...(folders ? ['openDirectory', 'createDirectory'] : ['openFile']), 'multiSelections'] }); return r.canceled ? [] : r.filePaths; },
    pickFolder: async () => { const r = await dialog.showOpenDialog(parent(), { properties: ['openDirectory'] }); return r.canceled ? '' : r.filePaths[0] || ''; },
    pickPackage: async () => { const r = await dialog.showOpenDialog(parent(), { properties: ['openFile'], filters: [{ name: 'TwinDesk plugin', extensions: ['tdplugin'] }] }); return r.canceled ? '' : r.filePaths[0] || ''; },
    saveFile: async (name, filters) => { // a place to save a file (Downloads by default)
      let dir = '';
      try { dir = require('electron').app.getPath('downloads'); } catch (_) { /* none */ }
      const r = await dialog.showSaveDialog(parent(), { defaultPath: dir ? path.join(dir, name) : name, filters });
      return r.canceled ? '' : r.filePath || '';
    },
    showFile: (f) => shell.showItemInFolder(f),
    // Linux: the clipboard TwinDesk's own sharing uses (wl-clipboard, or Klipper on KDE: linux/wlclip.js), as
    // Electron's from the background doesn't see other apps' copies on Wayland.
    clipboard: (() => {
      const c = process.platform === 'linux' ? require('../linux/wlclip.js').clipboard() : clipboard;
      return { read: async () => String((await c.readText()) || ''), write: (text) => c.writeText(text) };
    })(),
    globalShortcut: require('electron').globalShortcut, // Shortcuts (shared/plugin-shortcuts.js)
    screen: Object.assign(require('./plugin-shots.js').electronScreen(), {
      ocr: require('./plugin-ocr.js').ocrService({ helper: () => { try { return (o.helper && o.helper()) || null; } catch (_) { return null; } } }),
      idle: () => { try { return require('electron').powerMonitor.getSystemIdleTime(); } catch (_) { return 0; } },
    }),
    image: require('./plugin-shots.js').electronImage(),
    power: require('./plugin-power.js').powerService({ platform: o.system, helper: () => { try { return (o.helper && o.helper()) || null; } catch (_) { return null; } } }),
    network: require('./plugin-network.js').networkService({ address: o.address }),
    shell: require('./plugin-shell.js').shellService({ platform: o.system }),
    ...(o.legacy ? { legacy: o.legacy } : {}), // the app's settings, for a moved feature's migrate()
    ...(o.name ? { name: o.name } : {}), // this computer's name
    ...(o.id ? { id: o.id } : {}), // this computer's device id
    ...(o.language ? { language: o.language } : {}), // the app's language
    ...(o.settingsChange ? { settingsChange: o.settingsChange } : {}), // (section, partial | null) → the app's own apply (null: as it is), save, push
    ...(o.pairs ? { pairs: o.pairs } : {}), // Multi-device: {get(id, feature, dir), on(fn) → off}, the pairs' switches (shared/consent.js)
    ...(o.t ? { t: o.t } : {}), // the app's translations (ctx.t, bundled plugins)
    ...(o.retry ? { retry: o.retry } : {}), // reach paired devices again now (ctx.devices.retry)
    electron: require('electron'), // ctx.electron, for a bundled plugin's own windows
    toWindow: (id, m) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send('plugin-event', { id, m }); }, // ctx.toWindow
    ...(o.helper ? { helper: () => { try { return o.helper() || null; } catch (_) { return null; } } } : {}), // ctx.helper (ops the manifest lists)
    ...(o.helper ? (() => {
      const I = require('./plugin-input.js');
      const el = require('electron');
      const parts = { helper: () => { try { return o.helper() || null; } catch (_) { return null; } }, busy: () => { try { return (o.busy && o.busy()) || ''; } catch (_) { return ''; } }, driven: () => !!o.driven && o.driven(), idle: () => el.powerMonitor.getSystemIdleTime(), el, log: console.log };
      const input = I.helperInput(parts);
      // Linux reads controls with AT-SPI (linux/atspi-agent.py), not its helper; started at the first use.
      let atspi = null;
      const uiHelper = process.platform === 'linux' ? () => (atspi ||= require('./plugin-atspi.js').atspiAgent()) : parts.helper;
      return { input, windows: I.helperWindows({ ...parts, launch: I.launcher() }), ui: I.helperUi({ ...parts, helper: uiHelper, guard: () => input.guard() }) };
    })() : {}),
  };
}

// While another device uses a plugin here: an icon of its own in the tray (the menu bar on the Mac), with
// who is using what and Stop; gone USE_MS after the last use. The apps' own tray menus are untouched.
function electronIndicator(host, { open } = {}) {
  const { Tray, Menu, nativeImage } = require('electron');
  let tray = null;
  let timer = null;
  let key = '';
  // A filled orange ring with a white centre, drawn here (no file to ship): 32×32 at 2×.
  const icon = () => {
    const n = 32;
    const buf = Buffer.alloc(n * n * 4);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const d = Math.hypot(x - 15.5, y - 15.5);
        const i = (y * n + x) * 4;
        const a = Math.max(0, Math.min(1, 15.5 - d)); // the edge, smoothed
        const white = d < 6;
        buf[i] = white ? 255 : 0x10; buf[i + 1] = white ? 255 : 0x7a; buf[i + 2] = white ? 255 : 0xff; buf[i + 3] = Math.round(a * 255); // BGRA: orange
      }
    }
    return nativeImage.createFromBitmap(buf, { width: n, height: n, scaleFactor: 2 });
  };
  function update() {
    const live = host.inUse();
    if (!live.length) {
      if (tray) { tray.destroy(); tray = null; key = ''; }
      if (timer) { clearInterval(timer); timer = null; }
      return;
    }
    if (!tray) {
      tray = new Tray(icon());
      host.log('[plugins] indicator: on');
    }
    const tip = live.map((u) => `${u.device} is using ${u.name} on this computer`).join('\n');
    tray.setToolTip(tip);
    const k = JSON.stringify(live.map((u) => [u.id, u.device]));
    if (k !== key) { // a new menu only when it changes: some Linux trays redraw an open one
      key = k;
      tray.setContextMenu(Menu.buildFromTemplate([
        ...live.flatMap((u) => [
          { label: `${u.device} is using ${u.name} here`, enabled: false },
          { label: `Stop ${u.name}`, click: () => host.act({ do: 'stopUse', id: u.id }) },
          { type: 'separator' },
        ]),
        ...(open ? [{ label: 'Open TwinDesk…', click: () => open() }] : []),
      ]));
    }
    if (!timer) timer = setInterval(update, 2000);
  }
  return { update };
}

// Everything at once: the host, the window's 'plugin' call, stopping at quit. o: {system, push, hub | link,
// helper?(), busy?(), driven?() → another computer's mouse and keyboard are used here now, legacy?() → the app's settings, t?(text, vars) → in the app's language, name?() → this computer's name, address?() → the
// address TwinDesk gives out first, retry?() → reach paired devices again now, updates?() → may look for updates by itself}.
function start(o, getWin) {
  const { app, ipcMain } = require('electron');
  const host = new PluginHost({
    system: o.system,
    version: app.getVersion(),
    bundledDir: path.join(__dirname, 'plugins'),
    userDir: path.join(app.getPath('userData'), 'plugins'),
    dataDir: app.getPath('userData'),
    services: electronServices(getWin, o),
    push: o.push,
  });
  ipcMain.handle('plugin', (_e, a) => host.act(a));
  require('./plugin-frame.js').handle(host); // plugins' own pages (manifest page.html): tdplugin://<id>/…
  // A plugin page added or gone (installed, sent through the mesh, removed): the window loaded again with the
  // new list, the rest of its URL (language, look, modules) kept. Switching plugins on and off needs none.
  host.onPages = (pages, plug) => {
    const w = getWin();
    if (!w || w.isDestroyed()) return; // the next window is made with them
    const url = new URL(w.webContents.getURL());
    if ((url.searchParams.get('plugins') || '') === pages && (url.searchParams.get('plug') || '') === plug) return;
    url.searchParams.set('plugins', pages);
    if (plug) url.searchParams.set('plug', plug); else url.searchParams.delete('plug');
    host.log(`[plugins] the sidebar’s plugin pages changed: the window loads again`);
    w.loadURL(url.toString());
  };
  upstreamServices(host, o, getWin);
  host.indicator = electronIndicator(host, { open: () => { const w = getWin(); if (w && !w.isDestroyed()) { w.show(); w.focus(); } } });
  const { Shop } = require('./plugin-shop.js');
  // A dev checkout may try another store (tools/build.js of twindesk-plugins makes one); a built app never does.
  const env = process.env;
  const store = !app.isPackaged && env.TWINDESK_PLUGIN_STORE ? { base: env.TWINDESK_PLUGIN_STORE, minSerial: 0, ...(env.TWINDESK_PLUGIN_KEY ? { key: env.TWINDESK_PLUGIN_KEY } : {}) } : {};
  host.shop = new Shop(host, { fetch: (url, x) => require('electron').net.fetch(url, x), store, ...(o.updates ? { updates: o.updates } : {}) });
  host.shop.start();
  app.on('before-quit', () => { host.shop.stop(); host.stopAll(); host.services.end(); host.services.power.stop(); });
  app.on('will-quit', () => host.shortcuts.stop());
  host.start(o.hub || o.link ? o : null);
  host.looksWere = JSON.stringify(host.looks());
  require('./look.js').setSkins(host.looks()); // before the window is made
  if (o.hub || o.link) host.attach(o);
  require('./web/pluginnet.js').whenReady((n) => host.attachWeb(n)); // TwinDesk Web's devices, each time that plugin turns on
  return host;
}

// What upstream's capabilities work with (shared/plugin-services.js, plugin-windows.js), each made when a plugin first
// needs it, and what plugins draw in the window. o.deps(): what this app has now (each main's pluginDeps).
function upstreamServices(host, o, getWin) {
  const { ipcMain, app } = require('electron');
  const deps = () => (o.deps ? o.deps() || {} : {});
  const alive = () => { const w = getWin(); return w && !w.isDestroyed() ? w : null; };
  let services = null;
  let windows = null;
  let accent = '';
  const theWindows = () => (windows ||= new (require('./plugin-windows.js').PluginWindows)({ host: () => host, mainWin: getWin, language: () => (o.language ? o.language() : 'en'), accent: () => accent, log: host.log }));
  // ctx.control.plugins: the person's plugins and their switches. One they added by hand is theirs to switch on.
  const theirs = {
    list: () => [...host.plugins.values()].filter((p) => p.source === 'user').map((p) => ({ id: p.m.id, name: p.m.name, version: p.m.version, source: host.cfg.store.plugins[p.m.id] ? 'store' : 'manual', on: host.wanted(p), running: !!p.live })),
    set: (id, on) => {
      const p = host.plugins.get(id);
      if (!p || p.source !== 'user') return { ok: false, why: 'No such plugin' };
      if (host.wanted(p) === !!on) return { ok: true, restart: false };
      if (on && !host.cfg.store.plugins[id]) return { ok: false, why: 'Only you can switch this on, in TwinDesk' };
      setImmediate(() => host.act({ do: 'set', id, on: !!on })); // it may be the one that asked
      return { ok: true, restart: false };
    },
  };
  let input = null;
  Object.assign(host.services, {
    allow: (id, name, cap, q) => theWindows().allow(id, name, cap, q),
    askedInput: (h) => {
      const I = require('./plugin-input-ask.js');
      input ||= new I.PluginInput({ input: host.services.input.forAdded(), own: I.ownWindows(require('electron'), () => windows) });
      return input.api(h);
    },
    v2: (cap, h) => {
      services ||= new (require('./plugin-services.js').PluginServices)({ system: o.system, deps, net: () => host.net || host.soon, windows: theWindows, plugins: () => theirs, runs: (id) => host.running(id), ask: (id, op, args) => host.call(id, op, args), own: { get: (id, key) => host.setting(id, key), set: (id, key, v) => host.setSetting(id, key, v) }, log: host.log });
      return services.v2(cap, h);
    },
    stopped: (id) => { if (windows) windows.stop(id); },
    command: (k) => { if (services) services.runCommand(k); },
    end: () => { if (services) services.stop(); },
    view: (id, page, rect) => (rect || windows ? theWindows().view(id, page, rect) : false),
    received: () => { // General › Received files; the Mac's own name for it is files.folder
      const s = deps().settings || {};
      return (o.system === 'mac' && s.files && s.files.folder) || require('./received.js').receivedDir(s, app.getPath('downloads'));
    },
    useTheme: (style) => deps().actions.setLook({ style }),
  });
  host.onLooks = (list) => {
    require('./look.js').setSkins(list);
    try { deps().actions.setLook({}); } catch (_) { /* the window isn't there yet */ }
  };
  let timer = null;
  const changed = new Set();
  host.onUi = (id) => {
    changed.add(id);
    timer ||= setTimeout(() => {
      timer = null;
      const w = alive();
      if (w) w.webContents.send('plugins-ui', { restart: false, changed: [...changed] });
      changed.clear();
    }, 60);
  };
  ipcMain.handle('plugins', async (e, a) => {
    const w = alive();
    if (!w || e.sender !== w.webContents || !a) return null;
    if (/^#[0-9a-f]{6}$/i.test(a.accent || '')) accent = a.accent;
    try { return await host.fromWindow(a); } catch (x) { return { ok: false, error: errText(x) }; }
  });
}

module.exports = { PluginHost, transportOf, V2, electronServices, electronIndicator, start };
