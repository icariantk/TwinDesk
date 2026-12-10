// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's listeners on what the app hands it (a link, the mesh's hub and its bus), which can't take one back:
// once the plugin stops, none of them is called. Features written for the app (Terminal's engines, CamShare) listen
// with link.on and never let go; a plugin hands them gated copies instead, and closes the gate in ctx.onStop.
//   const g = gate()
//   g.link(link)   the link, its on/once gated (everything else as it is)
//   g.hub(hub)     the hub: its on/once gated, and its bus's on/onPeer
//   g.wrap(fn)     one listener, gated
//   g.stop()       closed: no listener of these is called again;  g.alive
'use strict';

function gate() {
  let alive = true;
  const wrap = (fn) => (typeof fn === 'function' ? (...a) => (alive ? fn(...a) : undefined) : fn);
  // o's methods named in names take a gated listener (their second argument); nested: {prop: names} the same for o[prop].
  const proxy = (o, names, nested = {}) => (o && typeof o === 'object' ? new Proxy(o, {
    get(t, k) {
      if (Object.prototype.hasOwnProperty.call(nested, k)) return proxy(t[k], nested[k]);
      const v = t[k];
      if (typeof v !== 'function') return v;
      if (names.includes(k)) return (ev, fn, ...rest) => v.call(t, ev, wrap(fn), ...rest);
      return v.bind(t);
    },
  }) : o);
  return {
    get alive() { return alive; },
    stop() { alive = false; },
    wrap,
    link: (l) => proxy(l, ['on', 'once']),
    hub: (h) => proxy(h, ['on', 'once'], { bus: ['on', 'onPeer'] }),
  };
}

module.exports = { gate };
