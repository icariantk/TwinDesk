// The adapter list is asked for once a second at most, however many messages come in (shared/nics.js), and a lane's
// log says whose it is (shared/inputlane.js).  node shared/test/nics.js
'use strict';

const assert = require('assert');
const os = require('os');
const nics = require('../nics.js');
const { InputLane } = require('../inputlane.js');

(async () => {
  const real = os.networkInterfaces;
  const now = performance.now;
  try {
    let asked = 0, t = 5000, list = { eth0: [{ family: 'IPv4', address: '192.0.2.1', netmask: '255.255.255.0', internal: false }] };
    os.networkInterfaces = () => { asked++; return list; };
    performance.now = () => t;
    for (let i = 0; i < 500; i++) nics();
    assert.strictEqual(asked, 1, 'a burst asks once');
    const { ipv4s } = require('../web/mdnshost.js');
    assert.deepStrictEqual(ipv4s().map((i) => i.address), ['192.0.2.1']);
    assert.strictEqual(asked, 1, 'multicast DNS uses it too');
    list = {};
    t += 999; assert.ok(nics().eth0);
    t += 1; assert.deepStrictEqual([nics(), asked], [{}, 2], 'a change is seen a second later');
    os.networkInterfaces = () => ({ wlan0: [] });
    assert.ok(nics().wlan0, 'another source is never mixed up with it');
  } finally { os.networkInterfaces = real; performance.now = now; }

  const said = [], log = console.log;
  const l = new InputLane();
  try {
    console.log = (x) => said.push(x);
    l.peer = { address: '192.0.2.7', port: 1 };
    l._setUp(true); l.rttMs = null; l._setUp(false);
    let name = 'Studio PC';
    l.who = () => name;
    l._setUp(true); name = ''; l._setUp(false); l.peer = null; l._setUp(true);
  } finally { console.log = log; l.close(); }
  assert.deepStrictEqual(said, ['[lane] 192.0.2.7: up', '[lane] 192.0.2.7: down', '[lane] Studio PC: up', '[lane] 192.0.2.7: down', '[lane] up']);
  console.log('nics: ok');
})().catch((e) => { console.error(e); process.exit(1); });
