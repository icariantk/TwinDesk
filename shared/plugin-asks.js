// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The capabilities the person allows first (CAPS' ask in shared/plugin-model.js; docs/plugins.md, Asking first), for the
// plugins added to TwinDesk: nothing of one happens before a yes at this computer. Made by shared/plugin-host.js.
//   new PluginAsks({all() → {plugin id: {capability: {how, until}}}, save(), ask() → the question or null, push(), log})
//     ask(id, name, cap, {why, all, signal}) → 'once' | 'hour' | 'always' | 'deny' (shared/plugin-windows.js allow)
//   For a running plugin p (its p.live):
//   api(p)               {guard(cap, {why, all}), allowed(cap), onAllowed(cap, fn)}, for what gives the capability. guard resolves
//                        to {asked, check(), used()} or throws 'not allowed'; check() throws once it was taken back.
//   set(p, cap, how)     the person's choice on the Plugins page: 'ask' | 'hour' | 'always' | 'no'
//   view(p)              [{cap, how, until, used}], or null when it asks for none
//   start(p), stop(p)    its hours; its questions
'use strict';

const M = require('./plugin-model.js');

const HOUR_MS = 3600e3;
const QUIET_MS = 30e3; // after a no, before it may ask again
const HOWS = ['ask', 'hour', 'always', 'no'];

class PluginAsks {
  constructor(o) { Object.assign(this, o); }

  // Bundled plugins have their own switches and questions.
  caps(p) { return p.m.bundled ? [] : p.fit.granted.filter((c) => M.CAPS[c].ask); }

  _of(live, cap) {
    live.guards ||= new Map();
    let g = live.guards.get(cap);
    if (!g) live.guards.set(cap, g = { fns: new Set(), asking: null, abort: null, quiet: 0, used: 0, timer: null });
    return g;
  }

  // An hour that is over, or would end later than in an hour (the clock was changed), is 'ask' again.
  how(id, cap) {
    const mine = this.all()[id];
    if (!mine || !Object.hasOwn(mine, cap)) return 'ask';
    const { how, until } = mine[cap], now = Date.now();
    return how === 'hour' && !(until > now && until <= now + HOUR_MS) ? 'ask' : how;
  }

  api(p) {
    const { live } = p;
    return {
      guard: (cap, q) => this._guard(p, live, cap, q || {}),
      allowed: (cap) => this.how(p.m.id, cap),
      onAllowed: (cap, fn) => {
        if (typeof fn !== 'function') return () => {};
        const g = this._of(live, cap);
        g.fns.add(fn);
        return () => g.fns.delete(fn);
      },
    };
  }

  async _guard(p, live, cap, { why, all } = {}) {
    const { id, name } = p.m;
    const g = this._of(live, cap);
    const no = () => { throw new Error('not allowed'); };
    const on = () => p.live === live;
    const standing = () => ['always', 'hour'].includes(this.how(id, cap));
    const pass = (asked, once) => ({
      asked,
      check: () => { if (!on() || !(standing() || (once && this.how(id, cap) === 'ask'))) no(); },
      used: () => { g.used = Date.now(); if (on()) this.push(); },
    });
    if (!on() || !this.caps(p).includes(cap) || this.how(id, cap) === 'no') no();
    if (standing()) return pass(false, false);
    if (g.asking) { // one question at a time: a yes to it for longer is for this one too
      await g.asking;
      if (!on() || !standing()) no();
      return pass(true, false);
    }
    const ask = this.ask();
    if (!ask || Date.now() < g.quiet) no();
    g.abort = new AbortController();
    g.asking = Promise.resolve().then(() => ask(id, name, cap, { why: typeof why === 'string' ? why : '', all: all === true, signal: g.abort.signal })).catch((e) => { this.log(`[plugins] ${id}: the question: ${(e && e.message) || e}`); return 'deny'; }).then((how) => {
      g.asking = g.abort = null;
      if (!on() || this.how(id, cap) !== 'ask') return ''; // stopped, or answered on the Plugins page meanwhile
      this.log(`[plugins] ${id}: ${cap} ${{ once: 'allowed once', hour: 'allowed for an hour', always: 'allowed' }[how] || 'not allowed'}`);
      if (how === 'hour' || how === 'always') this._keep(p, cap, how);
      else if (how !== 'once') g.quiet = Date.now() + QUIET_MS;
      return how;
    });
    const how = await g.asking;
    if (!on() || !(standing() || how === 'once')) no();
    return pass(true, how === 'once');
  }

  _keep(p, cap, how) {
    const all = this.all(), { id } = p.m;
    const mine = { ...all[id] };
    if (how === 'ask') delete mine[cap]; else mine[cap] = { how, until: how === 'hour' ? Date.now() + HOUR_MS : 0 };
    if (Object.keys(mine).length) all[id] = mine; else delete all[id];
    this.save();
    const g = this._of(p.live, cap);
    g.quiet = 0;
    this._ends(p, cap);
    this._tell(p, g, how);
    this.push();
  }

  _tell(p, g, how) { for (const fn of [...g.fns]) { try { fn(how); } catch (e) { this.log(`[plugins] ${p.m.id}: ${(e && e.stack) || e}`); } } }

  // A question that is open goes with the choice.
  set(p, cap, how) {
    if (!p.live || !this.caps(p).includes(cap) || !HOWS.includes(how)) return false;
    this.log(`[plugins] ${p.m.id}: ${cap} ${{ ask: 'asks each time', hour: 'allowed for an hour', always: 'allowed', no: 'not allowed' }[how]}`);
    this._keep(p, cap, how);
    const g = this._of(p.live, cap);
    if (g.abort && how !== 'ask') g.abort.abort();
    return true;
  }

  // The plugin hears its hour end.
  _ends(p, cap) {
    const { live } = p, { id } = p.m, g = this._of(live, cap);
    clearTimeout(g.timer);
    g.timer = null;
    if (this.how(id, cap) !== 'hour') return;
    g.timer = setTimeout(() => {
      if (p.live !== live) return;
      if (this.how(id, cap) === 'hour') { this._ends(p, cap); return; }
      this._tell(p, g, 'ask');
      this.push();
    }, Math.max(50, this.all()[id][cap].until - Date.now() + 5));
    if (g.timer.unref) g.timer.unref();
  }

  start(p) { for (const cap of this.caps(p)) this._ends(p, cap); }

  // live: the plugin's, gone from p by now.
  stop(live) { for (const g of (live.guards || new Map()).values()) { clearTimeout(g.timer); g.fns.clear(); if (g.abort) g.abort.abort(); } }

  view(p) {
    const caps = p.live ? this.caps(p) : [];
    if (!caps.length) return null;
    return caps.map((cap) => { const how = this.how(p.m.id, cap); return { cap, how, until: how === 'hour' ? this.all()[p.m.id][cap].until : 0, used: this._of(p.live, cap).used }; });
  }

  // What's in the settings file, checked. What can't be read asks again.
  static clean(v) {
    const out = {};
    for (const [id, mine] of Object.entries(v && typeof v === 'object' ? v : {})) {
      if (!M.ID.test(id) || !mine || typeof mine !== 'object') continue;
      const keep = {};
      for (const [cap, a] of Object.entries(mine)) {
        if (!Object.hasOwn(M.CAPS, cap) || !M.CAPS[cap].ask || !a || !['hour', 'always', 'no'].includes(a.how)) continue;
        keep[cap] = { how: a.how, until: a.how === 'hour' && Number.isFinite(a.until) ? a.until : 0 };
      }
      if (Object.keys(keep).length) out[id] = keep;
    }
    return out;
  }
}

module.exports = { PluginAsks };
