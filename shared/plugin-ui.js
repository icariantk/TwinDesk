// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A bundled plugin's window scripts and styles (its manifest's ui, docs/plugins.md), loaded right after
// shared/ui-plugins.js while the plugin is enabled (the window's query, host.pageQuery()):
//   <script src="../shared/plugin-ui.js"></script>
// document.write keeps the order, as shared/modload.js does: they run before the window starts, so
// they can register pages and fill the app's slots (UI.airplayPlaying …). Only from shared/plugins/:
// a plugin added by hand never has window code (its page is data, shared/ui-plugins.js).
// TdPlugin(id) → {state(s): its part of the window's state (ctx.state), call(op, args): its ctx.handle(op)}.
'use strict';

(function () {
  const me = document.currentScript;
  const base = me && me.src ? me.src.replace(/plugin-ui\.js(\?.*)?$/, 'plugins/') : '';
  window.TdPlugin = (id) => ({
    state: (s) => (s && s.plugins && s.plugins.state && s.plugins.state[id]) || null,
    call: (op, args) => (window.UI && UI.api && UI.api.plugin ? UI.api.plugin({ do: 'call', id, op, args }) : Promise.resolve(null)),
  });
  let pages = [];
  try { pages = JSON.parse(new URLSearchParams(location.search).get('plugins') || '[]'); } catch (_) { pages = []; }
  if (!base || !Array.isArray(pages)) return;
  for (const pg of pages.slice(0, 30)) {
    if (!pg || !/^[a-z][a-z0-9-]{1,39}$/.test(pg.id || '') || !Array.isArray(pg.ui)) continue;
    for (const f of pg.ui.slice(0, 10)) {
      if (typeof f !== 'string' || !/^[\w-]+(\/[\w-]+)*\.(js|css)$/.test(f)) continue;
      const url = base + pg.id + '/' + f;
      if (f.endsWith('.css')) document.write(`<link rel="stylesheet" href="${url}">`);
      else document.write(`<script src="${url}"></` + 'script>');
    }
  }
})();
