// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Where TwinDesk's own code and plugins meet, both ways (docs/plugins.md). Like shared/deck-ext.js, one
// registry for the process, so the mains don't wire each plugin.
// Hooks (ctx.hooks): the app calls call(name, ...args) where it used to call a feature directly, and gets
// undefined while no plugin provides it. One provider per name.
//   airplayTarget() → this computer's AirPlay name, the receiver switched on first (the AirPlay plugin;
//                     shared/nativescreen.js: an iPhone's Show screen mirrors there instead)
// Services (ctx.app): what only an app's main has, which a plugin asks for by name; the main serves it
// once, as it would have handed it to the feature.
//   iphones   {link (the iPhone's session: on, send, current), near {list(), invite(id)} (Bluetooth),
//             usbSerials() (on a cable)}: TwinDesk iPhone (shared/plugins/iossign)
'use strict';

const hooks = new Map(); // name -> {owner, fn}
const services = new Map(); // name -> what the app serves
const waiting = new Map(); // name -> [resolve]: plugins start before the main has served everything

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
  serve(name, value) {
    services.set(name, value);
    for (const fn of waiting.get(name) || []) fn(value);
    waiting.delete(name);
  },
  service: (name) => services.get(name) || null,
  // → a Promise of it, once the main has served it.
  ready: (name) => (services.has(name) ? Promise.resolve(services.get(name)) : new Promise((r) => { if (!waiting.has(name)) waiting.set(name, []); waiting.get(name).push(r); })),
  _reset: () => { hooks.clear(); services.clear(); waiting.clear(); },
};
