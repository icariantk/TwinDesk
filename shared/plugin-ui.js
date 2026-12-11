// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A bundled plugin's window scripts and styles (its manifest's ui, docs/plugins.md), loaded right after
// shared/ui-plugins.js, only for a plugin that's on (the window's query, host.pageQuery(): each one's on). A plugin
// that's off isn't in the window's memory either: turned on (the Plugins page, its page, another device), the window
// loads again with it, and its tabs slide in then (shared/ui-plugin-moves.js); turned off, the window loads again
// without it once its tabs have shown where it went (RELOAD_OFF_MS). The page stays where it was (settings.ui.tab).
//   <script src="../shared/plugin-ui.js"></script>
// document.write keeps the order, as shared/modload.js does: they run before the window starts, so
// they can register pages and fill the app's slots (UI.airplayPlaying …). Only from shared/plugins/:
// a plugin added by hand never has window code (its page is data, shared/ui-plugins.js).
// TdPlugin(id) → {state(s): its part of the window's state (ctx.state), call(op, args): its ctx.handle(op),
//   running(s): whether it runs now, places(ids): the sidebar's pages it adds to or takes from (its own page
//   too), which light up when it's turned on or off (shared/ui-plugin-moves.js), on(type, fn): fn(m) for each
//   message of that type its main sends the window (ctx.toWindow)}.
// TdPlugin.places: id → [page ids], filled by places() (a core page can say it for a plugin too).
'use strict';

(function () {
  const RELOAD_OFF_MS = 2600; // turned off: its tabs fold away first (shared/ui-plugin-moves.css)
  const REPLAY = 'td.plugins.turnedOn'; // the plugins just turned on, for shared/ui-plugin-moves.js after the load
  const withUi = new Set(); // plugins with window scripts, on or off
  const loaded = new Set(); // the ones loaded in this window
  const me = document.currentScript;
  const base = me && me.src ? me.src.replace(/plugin-ui\.js(\?.*)?$/, 'plugins/') : '';
  const places = {};
  const heard = new Map(); // "id type" → [fn]
  let listening = false;
  const listen = () => {
    const api = (window.UI && UI.api) || window.macshare;
    if (listening || !api || !api.onPlugin) return;
    listening = true;
    api.onPlugin((x) => {
      if (!x || !x.m) return;
      for (const fn of heard.get(x.id + ' ' + x.m.t) || []) {
        try { fn(x.m); } catch (e) { console.error(`plugin ${x.id} ${x.m.t}:`, e); }
      }
    });
  };
  window.TdPlugin = (id) => ({
    state: (s) => (s && s.plugins && s.plugins.state && s.plugins.state[id]) || null,
    call: (op, args) => (window.UI && UI.api && UI.api.plugin ? UI.api.plugin({ do: 'call', id, op, args }) : Promise.resolve(null)),
    running: (s) => !!((s && s.plugins && s.plugins.list) || []).some((p) => p.id === id && p.running),
    places: (ids) => { places[id] = [...new Set([...(places[id] || []), ...ids.filter((x) => typeof x === 'string')])]; },
    on: (type, fn) => {
      const k = id + ' ' + type;
      if (!heard.has(k)) heard.set(k, []);
      heard.get(k).push(fn);
      listen();
    },
  });
  window.TdPlugin.places = places;
  let pages = [];
  try { pages = JSON.parse(new URLSearchParams(location.search).get('plugins') || '[]'); } catch (_) { pages = []; }
  if (!base || !Array.isArray(pages)) return;
  for (const pg of pages.slice(0, 30)) {
    if (!pg || !/^[a-z][a-z0-9-]{1,39}$/.test(pg.id || '') || !Array.isArray(pg.ui)) continue;
    withUi.add(pg.id);
    if (pg.on === false) continue; // off: none of it loads
    loaded.add(pg.id);
    for (const f of pg.ui.slice(0, 10)) {
      if (typeof f !== 'string' || !/^[\w-]+(\/[\w-]+)*\.(js|css)$/.test(f)) continue;
      const url = base + pg.id + '/' + f;
      if (f.endsWith('.css')) document.write(`<link rel="stylesheet" href="${url}">`);
      else document.write(`<script src="${url}"></` + 'script>');
    }
  }
  window.TdPlugin.loaded = loaded;

  // Turned on or off since this window loaded: it loads again with the plugins that are on now. On: at once (the
  // tabs it brings slide in after, as shared/ui-plugin-moves.js reads REPLAY); off: once its tabs have folded away.
  const api = window.macshare;
  if (!api || !api.onState || !window.location) return;
  let timer = null;
  let want = '';
  const reload = (on) => {
    timer = null;
    const next = pages.map((pg) => (pg && withUi.has(pg.id) ? { ...pg, on: on.has(pg.id) } : pg));
    try {
      const q = new URLSearchParams(location.search);
      q.set('plugins', JSON.stringify(next));
      location.replace(location.pathname + '?' + q.toString() + (location.hash || ''));
    } catch (_) { /* no window to load again: the next one loads them */ }
  };
  api.onState((st) => {
    const list = st && st.plugins && Array.isArray(st.plugins.list) ? st.plugins.list : null;
    if (!list) return;
    const on = new Set(list.filter((p) => p && withUi.has(p.id) && p.on).map((p) => p.id));
    const added = [...on].filter((id) => !loaded.has(id));
    const removed = [...loaded].filter((id) => !on.has(id));
    const key = [...on].sort().join(',');
    if (!added.length && !removed.length) { clearTimeout(timer); timer = null; want = ''; return; } // as loaded (turned back)
    if (key === want) return; // already going to
    want = key;
    clearTimeout(timer);
    if (added.length) {
      try { sessionStorage.setItem(REPLAY, JSON.stringify({ at: Date.now(), ids: added })); } catch (_) { /* no replay: it shows anyway */ }
      timer = setTimeout(() => reload(on), 0);
    } else timer = setTimeout(() => reload(on), RELOAD_OFF_MS);
  });
})();
