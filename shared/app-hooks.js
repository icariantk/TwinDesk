// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Named places where TwinDesk's own code asks a plugin (docs/plugins.md, ctx.hooks): the app calls
// call(name, ...args) where it used to call a feature directly, and gets undefined while no plugin
// provides it. One provider per name. Like shared/deck-ext.js, one registry for the process, so the app's
// code and the plugin host meet without the mains wiring them.
//   airplayTarget() → this computer's AirPlay name, the receiver switched on first (the AirPlay plugin;
//                     shared/nativescreen.js: an iPhone's Show screen mirrors there instead)
'use strict';

const hooks = new Map(); // name -> {owner, fn}

module.exports = {
  // → a function that takes it back
  provide(name, owner, fn) {
    const had = hooks.get(name);
    if (had && had.owner !== owner) throw new Error(`${name} is ${had.owner}’s`);
    hooks.set(name, { owner, fn });
    return () => { if (hooks.get(name) && hooks.get(name).owner === owner) hooks.delete(name); };
  },
  has: (name) => hooks.has(name),
  call(name, ...args) {
    const h = hooks.get(name);
    return h ? h.fn(...args) : undefined;
  },
  _reset: () => hooks.clear(),
};
