// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Modules (Settings › General › Modules): every sidebar page but General, About, Connection and the
// Overview is a module that can be switched off. A module that's off isn't loaded at all: its page
// scripts aren't fetched (shared/modload.js), its pages aren't registered (UI.tab), its tray items
// are gone (shared/traymenu.js), and before it went off its page's own switch was turned off, so
// its main-process side (already loaded only while switched on) never starts. Off and on apply
// after a restart: the window's scripts are fixed at load.
//   settings.modules: { off: [ids], was: [ids that were switched on when they went off], gone?: [ids of `off`
//   uninstalled in upstream's Plugins window: kept as they are] }
//   The window gets the ids that are off at start in its URL: ?off=terminal,camera (offQuery).
// CommonJS in main and tests, a plain <script> in renderers (window.TdModules).
'use strict';

(function (root) {
  // id, the sidebar pages it holds (every app's ids: the Mac's share/receive are the PC's and
  // Linux's pc-mac/mac-pc), and the page scripts that only it needs (any of `of` on loads one).
  const LIST = [
    { id: 'home', label: 'Home', pages: ['home'] }, // off: TwinDesk opens to Connection (shared/ui-home.js)
    { id: 'explore', label: 'Explore', pages: ['explore'] }, // off: no Explore page, card or preview (shared/ui-explore.js)
    { id: 'apps', label: 'Apps', pages: ['apps'] },
    { id: 'cursor', label: 'Cursor', pages: ['cursor'] },
    { id: 'keyboard', label: 'Keyboard', pages: ['keyboard'] },
    { id: 'remote', label: 'Remote', pages: ['remote', 'gamepad'] },
    // Parts of the Files page, without a page of their own (part: whose). Their ids aren't the store's Flick plugin's ('flick').
    { id: 'edgeflick', label: 'Flick (file drags)', pages: [], part: 'files' }, // off: no Flick tab, nothing drawn, files flicked here are refused (shared/flick-land.js)
    { id: 'fileshelf', label: 'File Shelf', pages: [], part: 'files' }, // off: no tab, no window, no tray item, the pointer isn't watched
    { id: 'debug', label: 'Debug', pages: ['debug'] }, // off: no Debug page (remote debugging of this device stays as set)
    { id: 'multi', label: 'Multi-device', pages: ['multi'] },
  ];
  // Always there: not modules.
  const FIXED = ['general', 'about', 'connection', 'overview', 'android-overview', 'ios-overview', 'ancs-home', 'phone', 'setup'];
  // Page scripts (basenames) that only modules use: loaded when any of the modules is on.
  const SCRIPTS = {
    'kvm-geom.js': ['cursor'], 'kvm-map-ui.js': ['cursor'], 'cursor-portals.js': ['cursor'], 'ui-cursor-portals.js': ['cursor'], 'ui-cursor.js': ['cursor'], 'mesh-intro.js': ['cursor', 'multi'],
    'ui-keyboard.js': ['keyboard'], 'key-presets.js': ['keyboard'], 'ui-key-presets.js': ['keyboard'],
    'ui-multi.js': ['multi'], 'ui-flick.js': ['edgeflick'], 'ui-shelf.js': ['fileshelf'],
    'ui-remote.js': ['remote'], 'ui-apps.js': ['apps'], 'ui-debug.js': ['debug'],
  };
  const IDS = LIST.map((m) => m.id);
  // Modules that became plugins (Plugins): kept in settings.modules as they were, so each plugin's migrate sees
  // it was off and stays off (shared/plugin-host.js); never listed here again.
  const MOVED = ['drop', 'rezume', 'iossign', 'terminal', 'messages', 'calls', 'media', 'pfiles', 'mount', 'activity', 'deck', 'papps', 'web', 'notifications', 'clipboard', 'audio', 'camera', 'files', 'airplay', 'mirror', 'phoneunlock', 'share', 'receive', 'fullkvm'];
  const byPage = {};
  for (const m of LIST) for (const p of m.pages) byPage[p] = m.id;

  const ids = (v) => [...new Set((Array.isArray(v) ? v : []).filter((x) => IDS.includes(x) || MOVED.includes(x)))];
  // settings.modules from a file or the UI, always well-formed.
  const normalize = (v) => {
    const off = ids(v && v.off);
    const gone = ids(v && v.gone).filter((id) => off.includes(id));
    return { off, was: ids(v && v.was), ...(gone.length ? { gone } : {}) };
  };
  const isOn = (cfg, id) => !normalize(cfg).off.includes(id);
  // The module a page belongs to, or null (fixed, or not a module page).
  const ofPage = (page) => byPage[page] || null;
  const pageOff = (off, page) => { const m = ofPage(page); return !!m && off.includes(m); };
  // Should a page script be loaded? Not one of the module scripts: always.
  const scriptOn = (off, src) => {
    const base = String(src).split('/').pop();
    const of = SCRIPTS[base];
    return !of || of.some((m) => !off.includes(m));
  };
  // The window's query: the modules off at start ('' when none).
  const offQuery = (cfg) => normalize(cfg).off.join(',');
  // A switch changed: on → leaves `off`; off → joins it, remembering whether its page was on (its
  // page switches it back on at the first start with the module on: restore, then restored).
  // gone: off, and uninstalled (off already: what its page was stays remembered).
  function set(cfg, id, on, wasOn, gone) {
    const c = normalize(cfg);
    if (!IDS.includes(id)) return c;
    const others = (c.gone || []).filter((x) => x !== id);
    delete c.gone;
    if (!on && gone) others.push(id);
    if (others.length) c.gone = others;
    if (on) c.off = c.off.filter((x) => x !== id);
    else if (!c.off.includes(id) || wasOn) {
      c.off = [...new Set([...c.off, id])];
      c.was = wasOn ? [...new Set([...c.was, id])] : c.was.filter((x) => x !== id);
    }
    return c;
  }
  // Modules on at start whose page was switched on when they went off.
  const restore = (cfg, offAtStart) => { const c = normalize(cfg); return c.was.filter((id) => !c.off.includes(id) && !offAtStart.includes(id)); };
  const restored = (cfg, id) => { const c = normalize(cfg); c.was = c.was.filter((x) => x !== id); return c; };

  // state.modules for General › Modules: what's saved, what this run started with, and whether a
  // restart is needed to apply the switches.
  function view(cfg, atStart) {
    const c = normalize(cfg);
    const a = ids(atStart);
    return { off: c.off, atStart: a, restart: c.off.length !== a.length || c.off.some((x) => !a.includes(x)), restore: restore(c, a), ...(c.gone ? { gone: c.gone } : {}) };
  }

  const api = { view, LIST, FIXED, IDS, MOVED, SCRIPTS, normalize, isOn, ofPage, pageOff, scriptOn, offQuery, set, restore, restored };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TdModules = api;
})(typeof window !== 'undefined' ? window : globalThis);

// In a window: the modules off at start (?off=…), and pages of those never registered.
if (typeof window !== 'undefined' && window.TdModules) {
  (function () {
    const q = new URLSearchParams(location.search).get('off') || '';
    // In Multi-device (a …/mesh/ window) its own page is always there: it's the way back out.
    TdModules.keep = /\/mesh\/[^/]+\.html$/.test(location.pathname) ? ['multi'] : [];
    TdModules.off = TdModules.normalize({ off: q.split(',') }).off.filter((id) => !TdModules.keep.includes(id));
    TdModules.skipped = []; // modules whose pages or scripts this window has but didn't load
    if (typeof UI === 'undefined' || !UI.tab) return;
    const register = UI.tab;
    UI.tab = function (def) {
      if (def && TdModules.pageOff(TdModules.off, def.id)) { TdModules.skipped.push(TdModules.ofPage(def.id)); return undefined; }
      return register.apply(UI, arguments);
    };
  })();
}
