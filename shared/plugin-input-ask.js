// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ctx.input for the plugins added to TwinDesk (docs/plugins.md): the pointer and the keyboard of shared/plugin-input.js, each
// call only once the person at this computer allows it (h.guard, shared/plugin-asks.js). Bundled plugins get that file's as it is.
//
// Never on TwinDesk itself: with a yes for one click, a plugin could press Always allow in its own question, or change its
// permission on the Plugins page. So nothing is sent while a question is open or one of TwinDesk's windows has the focus,
// nor to a point where one of them is. Looked at again before each event, as is whether it's still allowed.
//
//   can() → {pointer, keys, type, why}, allowed() → 'ask' | 'hour' | 'always' | 'no', onAllowed(fn(how))
//   move(x, y, {why}), click(x, y, {button, count, why}), drag(x0, y0, x1, y1, {button, why}), wheel(dx, dy, {why}),
//   keys('Ctrl+S', {why}), type(text, {why}) → promises. Nothing stays held down once one ends, however it ends.
'use strict';

const HANDS_OFF_MS = 10e3; // after a yes: the click on it was the person's own input, and TwinDesk may be in front still
const MAX_WAITING = 8;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const inside = (p, r) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;
const point = (...v) => { if (!v.every(Number.isFinite)) throw new Error('x and y: desktop points'); };

// TwinDesk's own windows, as electron has them. windows(): shared/plugin-windows.js, or null while there is none.
function ownWindows(el, windows) {
  // On Wayland an app isn't told where its windows are, unless it runs through XWayland.
  const blind = () => process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY) && el.app.commandLine.getSwitchValue('ozone-platform') !== 'x11';
  return {
    asking: () => { const w = windows(); return !!w && w.asks.length > 0; },
    focused: () => !!el.BrowserWindow.getFocusedWindow(),
    cursor: () => el.screen.getCursorScreenPoint(),
    // null: some are there, and where isn't known. One that never takes the focus (the pointer's edges, a notice) can't be used.
    places: () => {
      const w = windows();
      const list = el.BrowserWindow.getAllWindows().filter((x) => !x.isDestroyed() && x.isVisible() && !x.isMinimized() && x.isFocusable() && !(w && w.all.has(x.webContents.id)));
      return list.length && blind() ? null : list.map((x) => x.getBounds());
    },
  };
}

class PluginInput {
  // input: helperInput()'s; own: ownWindows()'s. handsOff: for the tests.
  constructor({ input, own, handsOff = HANDS_OFF_MS }) {
    this.input = input;
    this.own = own;
    this.handsOff = handsOff;
    this.last = Promise.resolve();
    this.waiting = 0;
  }

  // Throws when the next event would reach TwinDesk. at: where the pointer goes, or is; null for the keyboard.
  _clear(at) {
    if (this.own.asking()) throw new Error('A question of TwinDesk’s is open: not now');
    if (this.own.focused()) throw new Error('TwinDesk’s own window is in front: plugins can’t use it');
    if (!at) return;
    const places = this.own.places();
    if (!places) throw new Error('A window of TwinDesk’s is open, and Wayland doesn’t say where: close it first');
    if (places.some((r) => inside(at, r))) throw new Error('TwinDesk’s own window is there: plugins can’t use it');
  }

  // One action at a time, whoever asks.
  _next(fn) {
    if (this.waiting >= MAX_WAITING) return Promise.reject(new Error('Too many actions at once'));
    this.waiting += 1;
    const p = this.last.then(fn);
    this.last = p.catch(() => {}).then(() => { this.waiting -= 1; });
    return p;
  }

  // After a yes: until the person's hands are off and TwinDesk isn't in front, for a moment, as no window has the focus
  // between the question's end and the window before it.
  async _settled(pass) {
    const end = Date.now() + this.handsOff;
    for (let calm = 0; calm < 3 && Date.now() < end;) {
      await wait(100);
      pass.check();
      calm = this.input.hands() || this.own.asking() || this.own.focused() ? 0 : calm + 1;
    }
  }

  async _do(h, why, need, act) {
    const can = this.input.can();
    if (need && !can[need]) throw new Error(need === 'type' ? 'typing text isn’t there on this computer (Wayland): press keys instead' : 'moving the pointer isn’t there on this computer yet');
    const not = this.input.whyNot();
    if (not) throw new Error(not); // not worth a question
    const pass = await h.guard('input', { why });
    return this._next(async () => {
      if (pass.asked) await this._settled(pass);
      const g = this.input.guarded((at) => { pass.check(); this._clear(at); }, () => this.own.cursor());
      try { await act(g); } finally { g.letGo(); }
      pass.used();
    });
  }

  api(h) {
    const o = (v) => (v && typeof v === 'object' ? v : {});
    return {
      can: () => { const c = this.input.can(); return { pointer: c.pointer, keys: c.keys, type: c.type, why: c.why }; },
      allowed: () => h.allowed('input'),
      onAllowed: (fn) => h.onAllowed('input', fn),
      move: async (x, y, a) => { point(x, y); return this._do(h, o(a).why, 'pointer', (g) => g.move(x, y)); },
      click: async (x, y, a) => { point(x, y); const { button, count, why } = o(a); return this._do(h, why, 'pointer', (g) => g.click(x, y, { button, count })); },
      drag: async (x0, y0, x1, y1, a) => { point(x0, y0, x1, y1); const { button, why } = o(a); return this._do(h, why, 'pointer', (g) => g.drag(x0, y0, x1, y1, { button })); },
      wheel: async (dx, dy, a) => { const n = (v) => Math.max(-100, Math.min(100, Number(v) || 0)); return this._do(h, o(a).why, '', (g) => g.wheel(n(dx), n(dy))); },
      keys: async (v, a) => {
        if (!this.input.codesOf(v)) throw new Error(`keys: ${JSON.stringify(v)} (key codes like ControlLeft, KeyS, or names like Ctrl+S)`);
        return this._do(h, o(a).why, '', (g) => g.keys(v));
      },
      type: async (text, a) => {
        if (typeof text !== 'string' || !text || text.length > 20000) throw new Error('text: 1 to 20000 characters');
        return this._do(h, o(a).why, 'type', (g) => g.type(text));
      },
    };
  }
}

module.exports = { PluginInput, ownWindows };
