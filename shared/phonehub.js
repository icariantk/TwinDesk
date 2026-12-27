// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Phone hub (Hub.kt on the phone), for the Mac, PC and Linux apps alike: what's left once its pieces became
// plugins. It keeps the four switches (settings.hub: calls, messages, media, files; and Calls' callAudio and
// callPause), the phone's permissions for each (hub.state), Allow (hub.ask), and tells the phone which are on
// (hub.policy) as a session starts and whenever one changes. Required by main.js only once a phone connects or
// one of them is switched on, so a computer that never uses them never loads this.
//
// server: the phone-facing session (mac/peer.js, or phone-link.js): on('client'|'closed'), on('t:<type>'),
// sendToClient(), current.
// Each switch's feature is a plugin, which hub.policy asks (shared/app-hooks.js), so the phone offers it only
// while that plugin runs:
//   Calls (call.*, contacts, the call window)            shared/plugins/calls          phoneCalls
//   the calls' sound over Bluetooth                      shared/plugins/calls (sound)  callSound (bt)
//   Messages (sms.*)                                     shared/plugins/messages       phoneMessages
//   Photos (media.*: the viewer's Copy, Share and Open)  shared/plugins/photos         phonePhotos
//   Photo backup                                         shared/plugins/photo-backup   hubBackup (backup)
//   Phone Files (fs.*, Upload)                           shared/plugins/phone-files    phoneFiles
//   Back up contacts (contacts.dump)                     shared/plugins/calls          (its own switch on the phone)
// The phone windows' trays (shared/phonetray.js, the app's) ask the phone for photos and files too: taps, each
// fn(m) → true when the answer was that tray's. Photos and Phone Files ask first (the phoneTapped hook, given while
// a tray is open), so their pages don't get it.
// Internet over USB and the phone's internet here are the Phone internet plugin's; shared folders with the phone,
// the Phone folders plugin's. They hear the switches as the app's 'settings' event for 'hub'.
//
// Dragging out of Photos and Phone Files, and playing a video, are shared/phoneout.js's, loaded with the first (each
// only while its plugin runs).
// Events: 'drag' (what the window's native drag takes: webContents.startDrag); 'data' (how a drag or a video goes, for
// the window: UI.hubOn); 'change' (view); 'unasked' (a Save's exception goes: a new session, Stop, the phone's Forget). A main
// emits 'asked' on it for a plugin's Save (phoneLink.asked), which shared/asked-send.js and the file receivers hear.
'use strict';

const { EventEmitter } = require('events');
const P = require('./protocol.js');
const Hooks = require('./app-hooks.js');

const T = P.T;
const WHAT = ['calls', 'messages', 'media', 'files'];
const RUNS = { calls: 'phoneCalls', messages: 'phoneMessages', media: 'phonePhotos', files: 'phoneFiles' }; // the plugin's hook: it runs
// What a tray hears, and the switch it's under.
const TAPPED = { [T.MEDIA_LIST]: 'media', [T.MEDIA_THUMB]: 'media', [T.MEDIA_BACKUP]: 'media', [T.FS_LIST]: 'files', [T.FS_DONE]: 'files' };
const isPhone = (ctx) => !!ctx && P.isPhoneOs(ctx.os); // an iPhone answers Photos and Files; Calls and Messages it says it can't
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const picture = (v, max) => (typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= max ? v : '');

// The open trays, and the phoneTapped hook while there is one.
class Taps extends Set {
  constructor(hub) {
    super();
    this.hub = hub;
    this.off = null;
  }

  add(fn) {
    super.add(fn);
    if (!this.off) this.off = Hooks.provide('phoneTapped', this.hub, (m) => this.hub.tapped(m));
    return this;
  }

  delete(fn) {
    const had = super.delete(fn);
    if (!this.size && this.off) { this.off(); this.off = null; }
    return had;
  }
}

class PhoneHub extends EventEmitter {
  constructor({ server, getSettings, save }) {
    super();
    Object.assign(this, { server, getSettings, save });
    this.state = null; // hub.state: the phone's permissions (null: no phone, or one too old to know these)
    this.taps = new Taps(this); // the phone windows' trays
    this.out = null; // items dragged off the pages, videos played (shared/phoneout.js)
    this.backupOpts = { receiver: () => this.receiver() }; // as shared/phoneout.js asks for it
    this.told = new WeakMap(); // an answer → whether a tray took it (it's asked by its page's plugin and by this)

    server.on('client', (ctx) => isPhone(ctx) && this.started());
    server.on('closed', (ctx) => isPhone(ctx) && this.stopped());
    const on = (t, fn) => server.on(`t:${t}`, (m, ctx) => isPhone(ctx) && fn(m));
    on(T.HUB_STATE, (m) => {
      const perm = (x) => (x && ['ok', 'partial', 'ask', 'none'].includes(x.perm) ? x.perm : 'ask');
      const missing = (x) => (x && Array.isArray(x.missing) ? x.missing.filter((s) => typeof s === 'string').slice(0, 8) : []);
      const bt = m.bt && typeof m.bt === 'object' ? m.bt : {};
      this.state = {
        calls: {
          perm: perm(m.calls), missing: missing(m.calls),
          // The SIMs a call can go out on (two or more), and whether Hold and the keypad can work (CallCompanion.kt).
          sims: m.calls && Array.isArray(m.calls.sims) ? m.calls.sims.filter((x) => x && typeof x.id === 'string').slice(0, 4).map((x) => ({ id: str(x.id, 200), label: str(x.label, 40) })) : [],
          companion: !!(m.calls && m.calls.companion),
        },
        messages: {
          perm: perm(m.messages), missing: missing(m.messages),
          sims: m.messages && Array.isArray(m.messages.sims) ? m.messages.sims.filter((x) => x && Number.isInteger(x.id)).slice(0, 4).map((x) => ({ id: x.id, label: str(x.label, 40) })) : [], // texts' SIMs (two or more)
          mms: !!(m.messages && m.messages.mms), // sends pictures and group texts
        },
        media: { perm: perm(m.media), remove: !!(m.media && m.media.remove), backup: !!(m.media && m.media.backup) }, // remove: takes media.delete; backup: media.index, media.has, media.backup
        files: { perm: perm(m.files), one: !!(m.files && m.files.one), folders: !!(m.files && m.files.folders) }, // one: fs.save takes a batch (one file, quietly); folders: or one folder
        bt: {
          allowed: bt.allowed !== false, radio: bt.radio !== false, name: str(bt.name, 100), bonded: bt.bonded === true ? true : bt.bonded === false ? false : null,
          le: !!bt.le, bonding: !!bt.bonding, forget: !!bt.forget, // le: paired over Bluetooth LE only (no calls' sound through it)
        },
        opens: !!m.opens,
        contacts: m.contacts && typeof m.contacts === 'object' ? { on: !!m.contacts.on, perm: perm(m.contacts) } : null, // Back up contacts, allowed there (null: an app from before it)
      };
      this._askMissing(); // only now do we know which enabled features still say 'ask'
      this.emit('change');
    });
    // Switched on or off on the phone: this computer keeps the setting.
    on(T.HUB_SET, (m) => {
      if (!WHAT.includes(m.what)) return;
      this.settings[m.what] = !!m.on;
      this.save();
      Hooks.emit('settings', 'hub'); // the plugins follow their switch
      this.emit('change');
    });
    // Forget on the phone: it forgot this computer (the Calls plugin's sound forgets it too); a Save's exception goes.
    on(T.HUB_BT, (m) => m.unpair && this.emit('unasked'));
    // The trays hear their answers with or without the page's plugin (a tray's photo comes as Photo backup's do).
    for (const t of Object.keys(TAPPED)) on(t, (m) => this.tapped(m));
  }

  get settings() {
    return this.getSettings().hub;
  }

  // Whether a feature's plugin runs (a tray's section goes while it doesn't).
  runs(what) {
    return !!Hooks.call(RUNS[what]);
  }

  // The file receiver, which a tray's files come through.
  receiver() {
    const app = Hooks.service('phoneLink');
    return (app && app.receiver && app.receiver()) || null;
  }

  // An answer of the phone's: true when a tray had asked for it. Every open tray hears it, once.
  tapped(m) {
    if (!this.taps.size || !m || !TAPPED[m.t] || !this.settings[TAPPED[m.t]]) return false;
    if (this.told.has(m)) return this.told.get(m);
    const clean = 'data' in m ? { ...m, data: picture(m.data, 12e6) } : m; // pictures only
    let own = false;
    for (const fn of this.taps) own = fn(clean) || own;
    this.told.set(m, own);
    return own;
  }

  get phone() {
    const c = this.server.current;
    return isPhone(c) ? c : null;
  }

  // A phone's session started (or this was loaded while one is connected).
  started() {
    this.emit('unasked'); // a new connection does not keep the previous Save
    if (this.out) this.out.reset();
    this.state = null;
    this.asked = new Set(); // a new session may ask again (see _askMissing)
    this.policy();
    this.emit('change');
  }

  stopped() {
    this.emit('unasked'); // Stop: the Save's files may no longer arrive on this session
    if (this.out) this.out.reset();
    this.state = null;
    this.asked = new Set(); // a new session may ask again (see _askMissing)
    this.emit('change');
  }

  // Which the phone offers: each switch, and only while its plugin runs.
  policy() {
    const s = this.settings;
    this.server.sendToClient({
      t: T.HUB_POLICY,
      calls: !!(s.calls && Hooks.call(RUNS.calls)), messages: !!(s.messages && Hooks.call(RUNS.messages)),
      media: !!(s.media && Hooks.call(RUNS.media)), files: !!(s.files && Hooks.call(RUNS.files)),
      backup: !!(s.media && Hooks.call('hubBackup')), bt: !!(s.calls && Hooks.call('callSound')), // bt: be this computer's hands-free (the Calls plugin's sound, where it can)
    });
    this._askMissing();
    this.emit('policy'); // a plugin turned on or off, or a switch: the trays look again
  }

  // A feature switched on here (or already on when the phone connects) whose permission was
  // never granted used to stay silently off on the phone: the policy arrived, nothing asked.
  // Ask once per feature per session, only after hub.state says perm === 'ask', so already-
  // granted, unavailable ('none'), partial and older phones (no hub.state) are never prompted.
  // Only for a feature whose plugin runs; turned on later, its policy goes again and asks then.
  _askMissing() {
    if (!this.state) return;
    if (!this.asked) this.asked = new Set();
    for (const what of WHAT) {
      if (!this.settings[what] || !Hooks.call(RUNS[what]) || this.asked.has(what)) continue;
      if (!this.state[what] || this.state[what].perm !== 'ask') continue;
      this.asked.add(what);
      this.server.sendToClient({ t: T.HUB_ASK, what });
    }
  }

  // ---- from the window ----

  // {do: 'set', what, on} | {do: 'opt', callAudio?, callVia?, callPause?} | {do: 'ask', what}
  // | {do: 'out', a: 'drag'|'up'|'play'|'open'|'stop', …}: an item dragged out, a video played (shared/phoneout.js)
  act(r) {
    if (!r || typeof r !== 'object') return;
    const s = this.settings;
    switch (r.do) {
      case 'set':
        if (!WHAT.includes(r.what)) return;
        s[r.what] = !!r.on;
        this.save();
        if (this.phone) this.policy();
        Hooks.emit('settings', 'hub'); // the plugins follow their switch
        return this.emit('change');
      case 'opt':
        if (typeof r.callAudio === 'boolean') s.callAudio = r.callAudio; // Calls › Talk and listen here (the Calls plugin's sound)
        if (['auto', 'bt', 'link'].includes(r.callVia)) s.callVia = r.callVia; // Calls › Call sound through (the same)
        if (typeof r.callPause === 'boolean') s.callPause = r.callPause; // Calls › Pause what plays here (the Calls plugin, shared/plugins/calls/callpause.js)
        if (typeof r.callRing === 'boolean') s.callRing = r.callRing; // Calls › Ring this computer (the Calls plugin's window)
        this.save();
        if (this.phone) this.policy();
        Hooks.emit('settings', 'hub');
        return this.emit('change');
      case 'ask':
        if (WHAT.includes(r.what) || r.what === 'bt') this.server.sendToClient({ t: T.HUB_ASK, what: r.what });
        return;
      case 'out':
        if (['drag', 'play', 'open'].includes(r.a) && !this.runs(r.what === 'files' ? 'files' : 'media')) return; // its plugin is off
        if (!this.out) {
          if (!['drag', 'play', 'open'].includes(r.a) || !this.phone) return;
          this.out = require('./phoneout.js').create(this);
        }
        return this.out.act(r);
      default:
    }
  }

  get view() {
    const s = this.settings;
    return {
      calls: !!s.calls, messages: !!s.messages, media: !!s.media, files: !!s.files, callAudio: !!s.callAudio, callRing: s.callRing !== false, callPause: !!s.callPause, callVia: s.callVia || 'auto',
      connected: !!this.phone, name: this.phone ? this.phone.name : '',
      supported: !!this.state, // the phone app answered (an older one doesn't know these)
      perm: this.state,
    };
  }
}

// A path on the phone, relative to its shared storage: no '..', no empty or odd segments (shared/phoneout.js).
PhoneHub.phonePath = (v) => {
  if (typeof v !== 'string' || v.length > 1000) return null;
  const parts = v.split('/').filter((p) => p !== '' && p !== '.');
  return parts.some((p) => p === '..' || /[\u0000-\u001f]/.test(p)) ? null : parts.join('/');
};

module.exports = { PhoneHub };
