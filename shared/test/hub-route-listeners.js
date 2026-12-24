// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A route (shared/hub-route.js) carries one 'closed' listener per feature, more than Node's 10: no leak warning for
// them, but still one when they really pile up.
// Run with: node shared/test/hub-route-listeners.js
'use strict';
const assert = require('assert');
const { Route } = require('../hub-route.js');

const seen = [];
process.on('warning', (w) => seen.push(w.name));
const listen = (n) => { const r = new Route({ sessions: { get: () => null } }, () => null); for (let i = 0; i < n; i++) r.on('closed', () => {}); };
listen(20);
setImmediate(() => {
  assert.deepStrictEqual(seen, [], 'the features’ own listeners');
  listen(41);
  setImmediate(() => {
    assert.deepStrictEqual(seen, ['MaxListenersExceededWarning'], 'a real pile-up still warns');
    console.log('hub-route-listeners: ok');
  });
});
