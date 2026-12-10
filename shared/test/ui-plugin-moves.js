// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ui-plugin-moves.js with a stand-in sidebar: a plugin turned off folds its own page away (a copy fades
// where it was) and greys the pages it took from; turned on, its page slides in and the pages it adds to glow
// green; the sidebar scrolls to the first; nothing moves for the first state, or for a state that changes no
// plugin. Run with: node shared/test/ui-plugin-moves.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'ui-plugin-moves.js'), 'utf8');

function classList() {
  const set = new Set();
  return { add: (...c) => c.forEach((x) => set.add(x)), remove: (...c) => c.forEach((x) => set.delete(x)), contains: (c) => set.has(c), get list() { return [...set]; } };
}

// A sidebar: one li per page, each with its button (.nav-item, aria-controls page-<id>).
function sidebar(ids) {
  const lis = [];
  const scrolled = [];
  const make = (id) => {
    const attrs = id ? { 'aria-controls': 'page-' + id } : {};
    const li = { hidden: false, classList: classList(), offsetWidth: 1, children: [], ghost: false };
    const b = {
      parentElement: li, attrs,
      getAttribute: (k) => attrs[k],
      removeAttribute: (k) => { delete attrs[k]; },
      closest: () => (li.hidden ? li : null),
      getClientRects: () => (li.hidden ? [] : [{}]),
    };
    li.button = b;
    li.children = [b];
    li.setAttribute = () => {};
    li.removeAttribute = () => {};
    li.querySelectorAll = () => li.children;
    li.addEventListener = () => {};
    li.scrollIntoView = () => scrolled.push(li);
    li.remove = () => { const i = lis.indexOf(li); if (i >= 0) lis.splice(i, 1); };
    li.before = (g) => { lis.splice(lis.indexOf(li), 0, g); };
    li.cloneNode = () => { const g = make(id); g.ghost = true; return g; };
    return li;
  };
  for (const id of ids) lis.push(make(id));
  const doc = {
    querySelectorAll: (sel) => (sel.startsWith('.nav-item') ? lis.map((l) => l.button).filter((b) => b.attrs['aria-controls']) : []),
  };
  return { lis, doc, scrolled, li: (id) => lis.find((l) => !l.ghost && l.button.attrs['aria-controls'] === 'page-' + id) };
}

function setup(ids) {
  const bar = sidebar(ids);
  let listener = null;
  const frames = [];
  const ctx = {
    document: bar.doc,
    window: null,
    requestAnimationFrame: (fn) => frames.push(fn),
    setTimeout: () => 0,
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
  };
  ctx.window = ctx;
  ctx.macshare = { onState: (fn) => { listener = fn; } };
  ctx.TdPlugin = { places: { phonemedia: ['phone', 'audio'], pads: ['controller'] } };
  vm.runInNewContext(SRC, ctx);
  // A state: the window draws it (its own listener), then the frame.
  const push = (running, draw) => {
    listener({ plugins: { list: Object.entries(running).map(([id, on]) => ({ id, running: on })) } });
    if (draw) draw(bar);
    while (frames.length) frames.shift()();
  };
  return { bar, push };
}

{
  const { bar, push } = setup(['overview', 'phone', 'audio', 'controller', 'plugin-power']);
  // First state: nothing moves.
  push({ phonemedia: true, pads: true, power: true });
  assert.ok(bar.lis.every((l) => !l.classList.list.length && !l.ghost));

  // Controller sharing off: its page goes (the window hides it); a copy folds where it was.
  push({ phonemedia: true, pads: false, power: true }, (b) => { b.li('controller').hidden = true; });
  const ghost = bar.lis.find((l) => l.ghost);
  assert.ok(ghost && ghost.classList.contains('td-move-out'), 'a copy folds away');
  assert.strictEqual(bar.lis.indexOf(ghost) + 1, bar.lis.indexOf(bar.li('controller')), 'where it was');
  assert.strictEqual(ghost.button.attrs['aria-controls'], undefined, 'the copy isn’t a page’s button');
  assert.deepStrictEqual(bar.scrolled, [ghost]);
  ghost.remove();

  // Phone media off: the pages it took from stay, greyed.
  push({ phonemedia: false, pads: false, power: true });
  assert.ok(bar.li('phone').classList.contains('td-move-off') && bar.li('audio').classList.contains('td-move-off'));
  assert.ok(!bar.li('overview').classList.list.length, 'not one of its places');

  // Back on: Controller slides in; Phone and Audio glow green.
  push({ phonemedia: true, pads: true, power: true }, (b) => { b.li('controller').hidden = false; });
  assert.ok(bar.li('controller').classList.contains('td-move-in'));
  assert.ok(bar.li('phone').classList.contains('td-move-on'));
  assert.strictEqual(bar.lis.filter((l) => l.ghost).length, 0);

  // Its own page ('plugin-<id>'), without places.
  push({ phonemedia: true, pads: true, power: false }, (b) => { b.li('plugin-power').hidden = true; });
  assert.ok(bar.lis.some((l) => l.ghost), 'Power’s page folds away');

  // A state that changes no plugin: nothing new.
  const before = bar.lis.map((l) => l.classList.list.join());
  push({ phonemedia: true, pads: true, power: false });
  assert.deepStrictEqual(bar.lis.map((l) => l.classList.list.join()), before);
}

console.log('ui-plugin-moves: ok');
