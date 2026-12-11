// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin turned on or off (the Plugins page, its page's switch, another device): the sidebar shows where it
// happened. A page it brings slides in and glows; a page it takes away folds up and fades; a page it adds to
// or takes from (Camera for Camera sharing, Phone, Audio and General for Phone media) glows, green on and grey
// off. The sidebar scrolls to the first one. Its pages: TdPlugin(id).places([...]) (shared/plugin-ui.js), its
// manifest's places (plugins without a window script: the Deck's), and its own page in the sidebar ('plugin-<id>',
// shared/ui-plugins.js). One that isn't in the sidebar now (Photos while a computer is picked, the Deck without
// tiles): a copy of its tab shows where it would be, glows, and folds away, and a note says what changed and on
// which pages. None of them anywhere: Plugins glows, with the note. With less motion asked for, only the glow.
// Every window (Mac, PC and Linux, both modes): it reads the sidebar's buttons (.nav-item, aria-controls
// "page-<id>"), whoever drew them, on the frame after the state that changed it.
'use strict';

(function () {
  const api = window.macshare;
  if (!api || !api.onState) return;
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));
  let was = null; // plugin id → running, at the last state
  let info = new Map(); // plugin id → {name, places} (its manifest's)
  let seen = new Map(); // page id → in the sidebar, at the last frame
  const items = () => [...document.querySelectorAll('.nav-item[aria-controls^="page-"]')];
  const pageOf = (b) => b.getAttribute('aria-controls').slice(5);
  const button = (id) => items().find((b) => pageOf(b) === id) || null;
  const shown = (b) => !!b && !b.closest('[hidden]') && b.getClientRects().length > 0;
  const look = () => { seen = new Map(items().map((b) => [pageOf(b), shown(b)])); };
  const places = (id) => [...new Set([...((window.TdPlugin && window.TdPlugin.places && window.TdPlugin.places[id]) || []), ...((info.get(id) || {}).places || []), 'plugin-' + id])];
  const label = (b) => { const l = b && b.querySelector && b.querySelector('.label'); return String(((l || b) && (l || b).textContent) || '').replace(/\s+/g, ' ').trim(); }; // its name, not its New pill

  const play = (el, cls) => {
    el.classList.remove('td-move-in', 'td-move-on', 'td-move-off');
    void el.offsetWidth; // the same one again: from the start
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 2400);
  };
  // Gone from the sidebar: a copy where it was folds up and fades, then goes.
  const ghost = (li, at = li) => {
    const g = li.cloneNode(true);
    g.hidden = false;
    g.classList.add('td-move-out');
    g.setAttribute('aria-hidden', 'true');
    for (const x of [g, ...g.querySelectorAll('*')]) { x.removeAttribute('id'); x.removeAttribute('aria-controls'); x.removeAttribute('role'); x.tabIndex = -1; }
    at.before(g);
    const done = () => g.remove();
    g.addEventListener('animationend', (e) => { if (/^td-move-(fold|peek)$/.test(e.animationName)) done(); }); // not its glow's end
    setTimeout(done, 3200);
    return g;
  };

  // Not in the sidebar now: a copy of its tab, where it would be (before its outermost hidden group), glows
  // and folds away. Hidden some other way (by a style): no copy.
  const peek = (b, on) => {
    let top = b.closest('[hidden]');
    for (let up = top && top.parentElement; up && up.closest && up.closest('[hidden]'); up = top.parentElement) top = up.closest('[hidden]');
    if (!top || !top.before) return null;
    const g = ghost(b.parentElement, top);
    g.classList.remove('td-move-out');
    g.classList.add('td-move-peek', on ? 'td-move-peek-on' : 'td-move-peek-off');
    if (g.getClientRects && !g.getClientRects().length) { g.remove(); return null; }
    return g;
  };

  // Nothing of it in the sidebar now: a note by the sidebar, for a few seconds.
  let noteEl = null;
  const note = (text, on) => {
    if (!document.body) return;
    if (noteEl) noteEl.remove();
    const n = document.createElement('div');
    n.className = 'td-move-note ' + (on ? 'td-move-note-on' : 'td-move-note-off');
    n.setAttribute('role', 'status');
    n.textContent = text;
    document.body.append(n);
    noteEl = n;
    setTimeout(() => { if (noteEl === n) noteEl = null; n.remove(); }, 5000);
  };

  function moved(changes) {
    let first = null;
    for (const { id, on } of changes) {
      let here = false; // something of it in the sidebar lit up
      let peeked = false; // a copy of a tab not in the sidebar shown
      const elsewhere = []; // its pages not in the sidebar now: their names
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
        else if (label(b)) { elsewhere.push(label(b)); el = peek(b, on); peeked = peeked || !!el; }
        if (el && (before || after)) here = true;
        if (el && !first) first = el;
      }
      if (here) continue;
      // None of it here now: a copy of its tab (above), or Plugins glows (where it's switched); the note says where.
      const pb = button('plugins');
      if (!peeked && pb && pb.parentElement && shown(pb)) { play(pb.parentElement, on ? 'td-move-on' : 'td-move-off'); if (!first) first = pb.parentElement; }
      const name = (info.get(id) || {}).name || id;
      const pages = [...new Set(elsewhere)].join(', ');
      note(pages ? tr(on ? '{name} turned on: {pages}' : '{name} turned off: {pages}', { name, pages }) : tr(on ? '{name} turned on' : '{name} turned off', { name }), on);
    }
    if (first && first.scrollIntoView) first.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  api.onState((s) => {
    const list = (s && s.plugins && s.plugins.list) || [];
    const now = new Map(list.map((p) => [p.id, !!p.running]));
    info = new Map(list.map((p) => [p.id, { name: p.name, places: Array.isArray(p.places) ? p.places : [] }]));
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
