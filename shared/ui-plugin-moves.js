// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin turned on or off (the Plugins page, its page's switch, another device): the sidebar shows where it
// happened. A page it brings slides in and glows; a page it takes away folds up and fades; a page it adds to
// or takes from (Camera for Camera sharing, Phone, Audio and General for Phone media) glows, green on and grey
// off. The sidebar scrolls to the first one. Its pages: TdPlugin(id).places([...]) (shared/plugin-ui.js), and its
// own page in the sidebar ('plugin-<id>', shared/ui-plugins.js). With less motion asked for, only the glow.
// Every window (Mac, PC and Linux, both modes): it reads the sidebar's buttons (.nav-item, aria-controls
// "page-<id>"), whoever drew them, on the frame after the state that changed it.
'use strict';

(function () {
  const api = window.macshare;
  if (!api || !api.onState) return;
  let was = null; // plugin id → running, at the last state
  let seen = new Map(); // page id → in the sidebar, at the last frame
  const items = () => [...document.querySelectorAll('.nav-item[aria-controls^="page-"]')];
  const pageOf = (b) => b.getAttribute('aria-controls').slice(5);
  const button = (id) => items().find((b) => pageOf(b) === id) || null;
  const shown = (b) => !!b && !b.closest('[hidden]') && b.getClientRects().length > 0;
  const look = () => { seen = new Map(items().map((b) => [pageOf(b), shown(b)])); };
  const places = (id) => [...new Set([...((window.TdPlugin && window.TdPlugin.places && window.TdPlugin.places[id]) || []), 'plugin-' + id])];

  const play = (el, cls) => {
    el.classList.remove('td-move-in', 'td-move-on', 'td-move-off');
    void el.offsetWidth; // the same one again: from the start
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 2400);
  };
  // Gone from the sidebar: a copy where it was folds up and fades, then goes.
  const ghost = (li) => {
    const g = li.cloneNode(true);
    g.hidden = false;
    g.classList.add('td-move-out');
    g.setAttribute('aria-hidden', 'true');
    for (const x of [g, ...g.querySelectorAll('*')]) { x.removeAttribute('id'); x.removeAttribute('aria-controls'); x.removeAttribute('role'); x.tabIndex = -1; }
    li.before(g);
    const done = () => g.remove();
    g.addEventListener('animationend', done);
    setTimeout(done, 2000);
    return g;
  };

  function moved(changes) {
    let first = null;
    for (const { id, on } of changes) {
      for (const page of places(id)) {
        const b = button(page);
        if (!b || !b.parentElement) continue;
        const li = b.parentElement;
        const before = !!seen.get(page);
        const after = shown(b);
        let el = null;
        if (!before && after) { play(li, 'td-move-in'); el = li; }
        else if (before && !after) el = ghost(li);
        else if (after) { play(li, on ? 'td-move-on' : 'td-move-off'); el = li; }
        if (el && !first) first = el;
      }
    }
    if (first && first.scrollIntoView) first.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  api.onState((s) => {
    const list = (s && s.plugins && s.plugins.list) || [];
    const now = new Map(list.map((p) => [p.id, !!p.running]));
    const changes = was ? [...now].filter(([id, on]) => was.has(id) && was.get(id) !== on).map(([id, on]) => ({ id, on })) : [];
    was = now;
    // After the window has drawn this state (its own listener, before or after this one).
    requestAnimationFrame(() => {
      if (changes.length) moved(changes);
      look();
    });
  });
  window.addEventListener('load', () => requestAnimationFrame(look));
})();
