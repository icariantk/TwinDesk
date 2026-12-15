// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Debug's status snapshot, its kvm part (shared/debug-start.js): the Mac's KVM has `view` as a getter, Windows' and
// Linux's as a method; both give the view, and neither is the error "k.view is not a function".
// Run with: node shared/test/debug-kvm-view.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startDebug } = require('../debug-start.js');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-kvmview-'));
  const hub = { bus: { on() {}, onPeer() {}, send: () => true, connectedIds: () => [] }, sessions: new Map(), peers: () => [] };
  const view = { where: 'home', paused: false };
  const run = async (kvm) => {
    const d = startDebug({ app: { getPath: () => tmp, getVersion: () => '3.3.5' }, hub, device: { id: 'd', name: 'D' }, settings: {}, save() {}, kvm: () => kvm });
    try { return (await d.local.status()).kvm; } finally { d.asks.stop(); }
  };
  const quiet = console.log;
  console.log = () => {};
  try {
    const mac = await run({ mode: 'home', get view() { return view; } });
    assert.ok(!mac.error, mac.error);
    assert.deepStrictEqual(mac.view, view, 'Mac: the getter');
    const pc = await run({ mode: 'home', view: () => view });
    assert.deepStrictEqual(pc.view, view, 'Windows, Linux: the method');
    assert.strictEqual((await run({ mode: 'home' })).view, null, 'none: null');
    assert.strictEqual(await run(null), null, 'no KVM');
  } finally { console.log = quiet; fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log('debug-kvm-view: ok');
})().catch((e) => { console.error(e); process.exit(1); });
