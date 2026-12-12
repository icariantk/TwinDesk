// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The switch of a feature engine the app keeps but a plugin turns on and off (Notifications: each system's
// notifs.js; Clipboard: clip.js / clipboard.js). The mains make the engine off (engine.switchedOff = true; not
// `off`, which is EventEmitter's off()) and serve the switch to its plugin (Hooks '<name>' {on(v)}). Off, the
// engine takes and gives nothing and says so to the other devices (its policy); its settings stay as they were.
// setOff(off) → whether it changed; the engine's applySettings() runs then, so its policy and watching follow.
'use strict';

function withOffSwitch(Cls) {
  Cls.prototype.setOff = function setOff(off) {
    off = !!off;
    if (off === !!this.switchedOff) return false;
    this.switchedOff = off;
    this.applySettings();
    return true;
  };
  return Cls;
}

module.exports = { withOffSwitch };
