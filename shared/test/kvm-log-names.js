// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The KVM's log line when the mode changes (windows/ and linux/mesh/kvm.js, _setMode): its message has the names in
// ("Ryzen9 stopped answering"), not the window's placeholders ("{Name} stopped answering"); the message the window
// gets keeps them, to be filled in its own language.
// Run with: node shared/test/kvm-log-names.js
'use strict';

const assert = require('assert');

for (const sys of ['windows', 'linux']) {
  const Kvm = require(`../../${sys}/mesh/kvm.js`);
  const sessions = new Map([['r9', { displayName: () => 'Ryzen9' }]]);
  const k = Object.create(Kvm.prototype);
  Object.assign(k, { hub: { sessions, device: { id: 'amx', name: 'AMX' } }, partner: 'r9' });
  assert.strictEqual(k._logNames('{Name} stopped answering'), 'Ryzen9 stopped answering', sys);
  assert.strictEqual(k._logNames('{Name} is driving {me}'), 'Ryzen9 is driving AMX', sys);
  assert.strictEqual(k._logNames("{name} doesn't accept input from {me}"), "Ryzen9 doesn't accept input from AMX", sys);
  assert.strictEqual(k._logNames('Disconnected'), 'Disconnected', `${sys}: nothing to fill`);
  k.partner = 'gone';
  assert.strictEqual(k._logNames('{Name} disconnected'), 'gone disconnected', `${sys}: no session: its id`);
  k.partner = null;
  k.hub = { sessions: new Map() };
  assert.strictEqual(k._logNames('{Name} refused {me}'), 'the other computer refused this computer', `${sys}: nothing known`);

  // _setMode logs the filled copy and keeps the placeholder for the window.
  const lines = [];
  const log = console.log;
  console.log = (l) => lines.push(String(l));
  const m = Object.create(Kvm.prototype);
  const noop = () => {};
  Object.assign(m, {
    mode: 'driven', partner: 'r9', hub: { sessions, device: { name: 'AMX' } },
    lanes: { drive: { idle: noop }, active: noop }, helper: { send: noop }, lockKey: { reset: noop }, keys: { reset: noop, refresh: noop },
    moves: { drop: noop }, silent: { start: noop, stop: noop }, presetInput: { reset: noop }, caps: { release: noop, handOver: noop }, _markBusy: noop, _clearAccept: noop, _changed: noop, onChange: noop, locked: false,
  });
  try { m._setMode('home', '{Name} stopped answering'); } catch (_) { /* later steps need more of the app: the log line comes first */ } finally { console.log = log; }
  assert.ok(lines.some((l) => l === '[kvm] driven -> home (partner r9): Ryzen9 stopped answering'), `${sys}: ${lines.join(' | ')}`);
  assert.strictEqual(m.message, '{Name} stopped answering', `${sys}: the window's message keeps its placeholder`);
}
console.log('kvm-log-names: ok');
