// A lane's log says whose it is (shared/inputlane.js).  node shared/test/lane-names.js
'use strict';

const assert = require('assert');
const { InputLane } = require('../inputlane.js');

(async () => {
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
  console.log('lane-names: ok');
})().catch((e) => { console.error(e); process.exit(1); });
