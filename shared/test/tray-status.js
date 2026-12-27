// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows' tray icon (windows/tray-status.js): the green dot while something is connected, also while the plugins whose
// state it reads aren't there (it's asked as TwinDesk starts, before them). Run with: node shared/test/tray-status.js
'use strict';

const assert = require('assert');
const { hasConnection, trayIconFile } = require('../../windows/tray-status.js');

const idle = { link: { state: 'idle' } };
for (const s of [{}, idle, { ...idle, web: undefined, mesh: {} }, { ...idle, web: {} }, { ...idle, web: { devices: [] }, mesh: { connectedIds: [] }, phone: {} }, { ...idle, web: { devices: [{ online: false }] } }]) assert.strictEqual(hasConnection(s), false, JSON.stringify(s));
for (const s of [{ link: { state: 'connected' } }, { ...idle, phone: { connected: { id: 'p' } } }, { ...idle, mesh: { connectedIds: ['a'] } }, { ...idle, web: { devices: [{ online: false }, { online: true }] } }]) assert.strictEqual(hasConnection(s), true, JSON.stringify(s));
assert.deepStrictEqual([['', false, false], ['plain', false, true], ['plain', true, false]].map((a) => trayIconFile(...a)), ['tray.ico', 'tray-white-connected.ico', 'tray-black.ico']);
console.log('tray-status: ok');
