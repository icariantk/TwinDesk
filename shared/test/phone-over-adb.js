// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The apps' own part of a call's sound over TwinDesk's connection and of a conversation deleted on the phone: which
// phone is reached over adb (service 'phoneLink' overAdb, for the Calls and Messages plugins), as each of the six
// mains says it, with stand-ins: nothing before the phone's bridge is there or ready; in Multi-device only while the
// bridge's phone is the one the hub has. Run with: node shared/test/phone-over-adb.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

for (const main of ['linux', 'windows', 'mac'].flatMap((x) => [x, `${x}/mesh`])) {
  const src = fs.readFileSync(path.resolve(__dirname, '../..', main, 'main.js'), 'utf8');
  const line = src.split('\n').filter((l) => /^\s*overAdb: /.test(l));
  assert.strictEqual(line.length, 1, `${main}: said once`);
  const mesh = main.endsWith('mesh'), mac = main.startsWith('mac');
  const adb = {};
  let hub = { deviceId: 'a' };
  // Only what the service may use: a name main.js has nowhere in reach fails here, not when a phone connects.
  const box = { Promise, systemPreferences: { getMediaAccessStatus: () => 'granted' }, hubLinkOf: () => ({ current: hub }) };
  if (mac) box.svc = null; else box.phone = null;
  const over = () => vm.runInNewContext(`({ ${line[0].trim()} })`, box).overAdb();
  assert.strictEqual(over().serial(), null, `${main}: nothing yet`);
  const bridge = { adb, state: 'off', serial: 'S1', server: { current: { deviceId: 'a' } } };
  if (mac) box.svc = { phone: { bridge } }; else box.phone = { bridge };
  assert.strictEqual(over().adb, adb, main);
  assert.strictEqual(over().serial(), null, `${main}: not ready`);
  bridge.state = 'ready';
  assert.strictEqual(over().serial(), 'S1', main);
  assert.strictEqual(typeof over().askMic, mac ? 'function' : 'undefined', `${main}: the Mac asks for its microphone`);
  if (!mesh) continue;
  assert.ok(/\nfunction hubLinkOf\(/.test(src), main);
  hub = { deviceId: 'b' };
  assert.strictEqual(over().serial(), null, `${main}: another phone has the hub`);
  hub = null;
  assert.strictEqual(over().serial(), null, `${main}: none has it`);
  hub = { deviceId: 'a' };
  bridge.server.current = null;
  assert.strictEqual(over().serial(), null, `${main}: the bridge's phone went`);
}
console.log('phone-over-adb: ok');
