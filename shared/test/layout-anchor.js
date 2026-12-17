// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A device's monitors stay where they are on the mesh's map when one of its displays comes or goes
// (shared/layout-world.js anchor/pin): the mesh of 2026-12-16, where Ryzen9's virtual display (an extended
// screen shown on the AMX, above its right monitor) pushed its real monitors down a screen, so nitro, beside
// its left monitor, lost the way through and was settled on top of it (the pointer went down from nitro into
// the left monitor's top). Old stored worlds (no origin) work as before; a person's edit stores the origins
// (Mac, Windows and Linux layout-sync). Run with: node shared/test/layout-anchor.js
'use strict';

const assert = require('assert');
const path = require('path');
const W = require('../layout-world.js');
const L = require('../layout.js');

const NITRO = 'b87c-nitro', RYZ = '6289-ryzen9', AMX = '48a3-amx', MAC = '788f-mac'; // in the real ids' order (settle goes by id)
const ids = [AMX, MAC, NITRO, RYZ];
const three = [
  { id: 'P27', x: 0, y: 0, w: 1920, h: 1080 },
  { id: 'L', x: -1920, y: 0, w: 1920, h: 1080 },
  { id: 'R', x: 1920, y: 0, w: 1920, h: 1080 },
];
const vdd = { id: 'VDD', x: 1920, y: -1080, w: 1920, h: 1080 };
const base = {
  [NITRO]: [{ id: '66', x: 0, y: 0, w: 1080, h: 1920 }],
  [RYZ]: three,
  [AMX]: [{ id: 'A', x: 0, y: 0, w: 1920, h: 1080 }],
  [MAC]: [{ id: '1', x: 0, y: 0, w: 1470, h: 956 }],
};
const withVdd = { ...base, [RYZ]: [...three, vdd] };
// As stored on 2026-12-16 (placed before the virtual display, no origins).
const stored = { [AMX]: { x: 4920, y: 1080 }, [RYZ]: { x: 1080, y: 3240 }, [MAC]: { x: 5370, y: 4320 }, [NITRO]: { x: 0, y: 2160 } };
const opts = { skip: true, whole: new Set([AMX, NITRO]) };
const live = (world, displays) => W.settle(W.complete(W.anchor(world, displays), {}, displays, ids), displays, ids);
const mon = (world, displays, dev, id) => W.placed(world, displays, [dev]).find((m) => m.id === id);
const right = (world, displays) => W.stretches(world, displays, ids, NITRO, () => true, () => false, opts).right.map((s) => `${s.dev}:${s.display}`);

// 1. The bug as it was: no origins, the virtual display moves Ryzen9's monitors and nitro ends up on top.
{
  const w0 = live(stored, base);
  assert.deepStrictEqual(right(w0, base), [`${RYZ}:L`], 'without the virtual display: nitro’s right edge leads to the left monitor');
  const w1 = live(stored, withVdd);
  assert.deepStrictEqual(right(w1, withVdd), [], 'old stored world: the way through is gone (the bug)');
  const n = mon(w1, withVdd, NITRO, '66'), l = mon(w1, withVdd, RYZ, 'L');
  assert.strictEqual(n.y + n.h, l.y, 'and nitro was settled on top of the left monitor');
}

// 2. With origins (pinned when it was arranged): the virtual display comes and goes, nothing else moves.
{
  const pinned = W.pin(stored, base);
  assert.deepStrictEqual(pinned[RYZ], { x: 1080, y: 3240, ox: -1920, oy: 0 });
  const w0 = live(pinned, base), w1 = live(pinned, withVdd);
  for (const [dev, id] of [[RYZ, 'L'], [RYZ, 'P27'], [RYZ, 'R'], [NITRO, '66'], [MAC, '1']]) {
    const a = mon(w0, base, dev, id), b = mon(w1, withVdd, dev, id);
    assert.deepStrictEqual([b.x, b.y], [a.x, a.y], `${dev} ${id} stays put`);
  }
  const v = mon(w1, withVdd, RYZ, 'VDD'), r = mon(w1, withVdd, RYZ, 'R');
  assert.deepStrictEqual([v.x, v.y + v.h], [r.x, r.y], 'the virtual display above the right monitor');
  // The AMX was stored a screen above Ryzen9: on the virtual display when it's there, docked onto Ryzen9 when not.
  const amx1 = mon(w1, withVdd, AMX, 'A'), amx0 = mon(w0, base, AMX, 'A');
  assert.strictEqual(amx1.y + amx1.h, v.y, 'the AMX on the virtual display');
  assert.strictEqual(amx0.y + amx0.h, r.y, 'without it, the AMX on Ryzen9');
  assert.deepStrictEqual(right(w1, withVdd), [`${RYZ}:L`], 'nitro’s right edge still leads to the left monitor');
  // The same place on the left monitor, with or without it (offsets are along Ryzen9's bounding box, which grew).
  const at = (world, displays, off) => {
    const c = W.cross(world, displays, ids, NITRO, 'right', off, () => true, () => false, opts);
    const s = W.spanOf(world, displays, RYZ, 'left');
    return Math.round(s.start + c.offset * s.len);
  };
  for (const off of [0.6, 0.8, 0.99]) assert.strictEqual(at(w1, withVdd, off), at(w0, base, off), `crossing at ${off}: the same point on the left monitor`);
  // And back: the virtual display goes again, a world pinned with it in place still puts everything back.
  const w2 = live(W.pin(w1, withVdd), base);
  assert.deepStrictEqual(mon(w2, base, RYZ, 'L'), mon(w0, base, RYZ, 'L'));
}

// 3. A device without displays of its own (not arrived yet): as stored, and pinned without an origin.
{
  const noRyz = { ...base };
  delete noRyz[RYZ];
  assert.deepStrictEqual(W.anchor({ [RYZ]: { x: 5, y: 6, ox: -1920, oy: 0 } }, noRyz), { [RYZ]: { x: 5, y: 6 } });
  assert.deepStrictEqual(W.pin({ [RYZ]: { x: 5, y: 6 } }, noRyz), { [RYZ]: { x: 5, y: 6 } });
  // Untrusted origins dropped; both or neither.
  assert.deepStrictEqual(W.normalize({ a: { x: 1, y: 2, ox: 'x', oy: 3 }, b: { x: 1, y: 2, ox: 3 }, c: { x: 1, y: 2, ox: -4.4, oy: 5 } }),
    { a: { x: 1, y: 2 }, b: { x: 1, y: 2 }, c: { x: 1, y: 2, ox: -4, oy: 5 } });
  // The layout keeps them (arrange, and a grid edit after).
  const l = L.arrange({ rev: 1, by: 'x', cells: { [NITRO]: { x: 0, y: 0 }, [RYZ]: { x: 1, y: 0 } } }, W.pin(stored, base), NITRO).layout;
  assert.deepStrictEqual(L.normalize(l).world[RYZ], { x: 1080, y: 3240, ox: -1920, oy: 0 });
}

// 4. A person's edit stores the origins, on the Mac, Windows and Linux (layout-sync move).
for (const os of ['mac', 'windows', 'linux']) {
  const LayoutSync = require(path.join(__dirname, '..', '..', os, 'mesh', 'layout-sync.js'));
  const ls = Object.create(LayoutSync.prototype);
  let committed = null;
  const layout = L.normalize({ rev: 5, by: RYZ, cells: { [NITRO]: { x: -1, y: 0 }, [RYZ]: { x: 0, y: 0 }, [AMX]: { x: 0, y: -1 }, [MAC]: { x: 1, y: 0 } }, world: stored });
  Object.assign(ls, {
    selfId: NITRO, layout,
    view: () => L.normalize(layout),
    allDisplays: () => withVdd,
    _isKnown: () => true, _isPhone: () => false, _known: () => ids,
    _commit: (l) => { committed = l; },
  });
  assert.ok(ls.move(NITRO, 0, 3600, 60), `${os}: moved`);
  assert.ok(committed && committed.world, `${os}: committed`);
  for (const id of ids) assert.ok(Number.isFinite(committed.world[id].ox) && Number.isFinite(committed.world[id].oy), `${os}: ${id} has its origin`);
  assert.deepStrictEqual([committed.world[RYZ].ox, committed.world[RYZ].oy], [-1920, -1080], `${os}: Ryzen9’s as it is now`);
  // Then the virtual display goes: Ryzen9's real monitors don't move.
  const after = live(committed.world, base), before = live(committed.world, withVdd);
  assert.deepStrictEqual(mon(after, base, RYZ, 'L'), mon(before, withVdd, RYZ, 'L'), `${os}: the left monitor stays`);
}

console.log('layout-anchor: ok');
