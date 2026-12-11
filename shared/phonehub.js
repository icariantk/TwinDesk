// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls, Messages, Photos and Files from a phone, for the Mac, PC and Linux apps alike (Hub.kt on
// the phone). Required by main.js only once a phone connects or one of them is switched on, so a
// computer that never uses them never loads this. While each is off nothing of it runs here or on
// the phone; the phone only hears which are on (hub.policy) as a session starts.
//
// server: the phone-facing session (mac/peer.js, or phone-link.js): on('client'|'closed'),
// on('t:<type>'), sendToClient(), current. The calls (call.*, contacts, the call window) are the Calls plugin's
// (shared/plugins/calls): hub.policy asks it (phoneCalls) whether the phone sends them. The calls' sound over
// Bluetooth is the Call sound plugin's (shared/plugins/call-sound): hub.policy asks it (callSound), and it hears
// Calls' switches (the app's 'settings' event for 'hub'). Calls' switches and permissions stay here.
// send(paths, batch): files to the phone (the file sender's sendBatch); choose(): files picked here.
// Internet over USB and the phone's internet here are the Phone internet plugin's (shared/plugins/phone-internet);
// shared folders with the phone, the Phone folders plugin's (shared/plugins/phone-folders).
//
// Photos (media.*: the phone's photos and videos, the viewer's Copy, Share and Open) are the Photos plugin's
// (shared/plugins/photos): hub.policy asks it (phonePhotos) whether the phone offers them. Photo backup is the Photo backup plugin's (shared/plugins/photo-backup): hub.policy asks it (the hubBackup hook)
// whether the phone should watch its library. The texts (sms.*) are the Messages plugin's (shared/plugins/messages):
// hub.policy asks it (phoneMessages) whether the phone sends them; Messages' switch and permissions stay here.
//
// Events: 'change' (view), 'data' (a reply for the window: forwarded as is).
'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');
const P = require('./protocol.js');
const Hooks = require('./app-hooks.js');

const T = P.T;
const WHAT = ['calls', 'messages', 'media', 'files'];
const isPhone = (ctx) => !!ctx && P.isPhoneOs(ctx.os); // an iPhone answers Photos and Files; Calls and Messages it says it can't
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const picture = (v, max) => (typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= max ? v : '');

// What the pages may ask the phone for, and which switch it needs.
const ASKS = {
  [T.FS_LIST]: 'files', [T.FS_DO]: 'files', [T.FS_SAVE]: 'files',
};
// The phone's answers, passed to the window.
const ANSWERS = {
  [T.FS_LIST]: 'files', [T.FS_DONE]: 'files',
};
// A path on the phone, relative to its shared storage: no '..', no empty or odd segments.
const phonePath = (v) => {
  if (typeof v !== 'string' || v.length > 1000) return null;
  const parts = v.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.some((p) => p === '..' || /[\u0000-\u001f]/.test(p))) return null;
  return parts.join('/');
};
const fileName = (v) => (typeof v === 'string' && v.trim() && v.length <= 255 && !/[/\u0000-\u001f]/.test(v) && v.trim() !== '.' && v.trim() !== '..' ? v.trim() : '');
class PhoneHub extends EventEmitter {
  constructor({ server, getSettings, save, send, choose }) {
    super();
    Object.assign(this, { server, getSettings, save, sendFiles: send || null, choose: choose || null });
    this.state = null; // hub.state: the phone's permissions (null: no phone, or one too old to know these)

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
        files: { perm: perm(m.files) },
        bt: {
          allowed: bt.allowed !== false, radio: bt.radio !== false, name: str(bt.name, 100), bonded: bt.bonded === true ? true : bt.bonded === false ? false : null,
          le: !!bt.le, bonding: !!bt.bonding, forget: !!bt.forget, // le: paired over Bluetooth LE only (no calls' sound through it)
        },
        opens: !!m.opens,
      };
      this.emit('change');
    });
    // Switched on or off on the phone: this computer keeps the setting.
    on(T.HUB_SET, (m) => {
      if (!WHAT.includes(m.what)) return;
      this.settings[m.what] = !!m.on;
      this.save();
      Hooks.emit('settings', 'hub'); // Call sound follows Calls
      this.emit('change');
    });
    // Forget on the phone: it forgot this computer (the Call sound plugin forgets it too); a Save's exception goes.
    on(T.HUB_BT, (m) => m.unpair && this.emit('unasked'));
    for (const t of Object.keys(ANSWERS)) on(t, (m) => this.onAnswer(m));
  }

  get settings() {
    return this.getSettings().hub;
  }

  get phone() {
    const c = this.server.current;
    return isPhone(c) ? c : null;
  }

  // A phone's session started (or this was loaded while one is connected).
  started() {
    this.emit('unasked'); // a new connection does not keep the previous Save
    this.state = null;
    this.policy();
    this.emit('change');
  }

  stopped() {
    this.emit('unasked'); // Stop: the Save's files may no longer arrive on this session
    this.state = null;
    this.emit('change');
  }

  policy() {
    const s = this.settings;
    this.server.sendToClient({ t: T.HUB_POLICY, calls: !!(s.calls && Hooks.call('phoneCalls')), messages: !!(s.messages && Hooks.call('phoneMessages')), media: !!(s.media && Hooks.call('phonePhotos')), files: !!s.files, backup: !!(s.media && Hooks.call('hubBackup')), bt: !!(s.calls && Hooks.call('callSound')) }); // bt: be this computer's hands-free (the Call sound plugin, where it can)
  }

  // ---- from the window ----

  // {do: 'set', what, on} | {do: 'opt', callAudio?, callPause?} | {do: 'ask', what}
  // | {do: 'send', msg}
  // | {do: 'upload', path, paths? (none: chosen here first)}
  act(r) {
    if (!r || typeof r !== 'object') return;
    const s = this.settings;
    switch (r.do) {
      case 'set':
        if (!WHAT.includes(r.what)) return;
        s[r.what] = !!r.on;
        this.save();
        if (this.phone) this.policy();
        Hooks.emit('settings', 'hub'); // Call sound follows Calls
        return this.emit('change');
      case 'opt':
        if (typeof r.callAudio === 'boolean') s.callAudio = r.callAudio; // Calls › Talk and listen here (the Call sound plugin)
        if (typeof r.callPause === 'boolean') s.callPause = r.callPause; // Calls › Pause what plays here (the Calls plugin, shared/plugins/calls/callpause.js)
        this.save();
        if (this.phone) this.policy();
        Hooks.emit('settings', 'hub');
        return this.emit('change');
      case 'ask':
        if (WHAT.includes(r.what) || r.what === 'bt') this.server.sendToClient({ t: T.HUB_ASK, what: r.what });
        return;
      case 'upload':
        return this.upload(r.path, r.paths);
      case 'send':
        return this.ask(r.msg);
      default:
    }
  }

  // What a page asks the phone for: only the fields each takes, only while that one is on.
  ask(m) {
    if (!m || typeof m !== 'object' || !ASKS[m.t] || !this.settings[ASKS[m.t]] || !this.phone) return;
    const out = { t: m.t };
    switch (m.t) {
      case T.FS_LIST: {
        const p = phonePath(m.path);
        if (p == null) return;
        Object.assign(out, { path: p, hidden: !!m.hidden });
        break;
      }
      case T.FS_DO: {
        const p = phonePath(m.path);
        const a = ['mkdir', 'rename', 'delete'].includes(m.a) ? m.a : '';
        if (p == null || !a) return;
        Object.assign(out, { a, path: p, ref: str(m.ref, 60) });
        if (a !== 'delete' && !(out.name = fileName(m.name))) return;
        if (a === 'delete') {
          out.paths = (Array.isArray(m.paths) ? m.paths : []).map(phonePath).filter((x) => x).slice(0, 500);
          if (!out.paths.length) return;
        }
        break;
      }
      case T.FS_SAVE:
        out.paths = (Array.isArray(m.paths) ? m.paths : []).map(phonePath).filter((x) => x).slice(0, 500);
        if (!out.paths.length) return;
        break;
      default: return;
    }
    // Files › Save (Photos › Save is the Photos plugin's, through the main's asked()): the files come back as an ordinary Send (file.offer, drop 'send'),
    // taken even with Take files from {name} off, since they were asked for here (#239: stuck at 0%).
    // The session goes with it. Mac allows that connection's one Send (shared/asked-send.js).
    // Windows and Linux keep their own short window and ignore the session.
    if (out.t === T.FS_SAVE) this.emit('asked', this.phone);
    this.server.sendToClient(out);
  }

  // Files from here into a folder on the phone: it's told where this batch goes, then the batch
  // goes as Send does (a direct Wi-Fi link through Bluetooth, as for any files).
  async upload(dir, paths) {
    const p = phonePath(dir);
    if (p == null || !this.settings.files || !this.phone || !this.sendFiles) return;
    if (!Array.isArray(paths)) paths = this.choose ? await this.choose() : [];
    paths = (paths || []).filter((x) => typeof x === 'string' && x).slice(0, 1000);
    if (!paths.length || !this.phone) return;
    const batch = crypto.randomUUID();
    this.server.sendToClient({ t: T.FS_EXPECT, batch, path: p });
    if (!this.sendFiles(paths, batch)) this.emit('data', { t: T.FS_DONE, ok: false, error: 'Nothing to send', path: p });
  }

  // ---- from the phone ----

  onAnswer(m) {
    if (!this.settings[ANSWERS[m.t]]) return;
    if ('data' in m) m = { ...m, data: picture(m.data, 12e6) }; // pictures only (thumbnails, previews)
    this.emit('data', m);
  }

  get view() {
    const s = this.settings;
    return {
      calls: !!s.calls, messages: !!s.messages, media: !!s.media, files: !!s.files, callAudio: !!s.callAudio, callPause: !!s.callPause,
      connected: !!this.phone, name: this.phone ? this.phone.name : '',
      supported: !!this.state, // the phone app answered (an older one doesn't know these)
      perm: this.state,
    };
  }
}

module.exports = { PhoneHub };
