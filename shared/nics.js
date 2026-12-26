// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// os.networkInterfaces(), asked at most once a second. Windows takes milliseconds for it, and it's needed for every
// discovery and multicast DNS message that comes in: on a busy network the main process did little else.
//   nics() → as os.networkInterfaces() gives it; not to be changed
'use strict';

const os = require('os');

const KEEP_MS = 1000;
let last = null;
let at = 0;
let by = null; // the function that answered: a test puts its own in

module.exports = function nics() {
  const now = performance.now();
  if (!last || now - at >= KEEP_MS || by !== os.networkInterfaces) {
    by = os.networkInterfaces;
    last = os.networkInterfaces();
    at = now;
  }
  return last;
};
