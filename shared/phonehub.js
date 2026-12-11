// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls, Messages, Photos and Files from a phone, for the Mac, PC and Linux apps alike (Hub.kt on
// the phone). Required by main.js only once a phone connects or one of them is switched on, so a
// computer that never uses them never loads this. While each is off nothing of it runs here or on
// the phone; the phone only hears which are on (hub.policy) as a session starts.
//
// server: the phone-facing session (mac/peer.js, or phone-link.js): on('client'|'closed'),
// on('t:<type>'), sendToClient(), current. The calls' sound over Bluetooth is the Call sound plugin's
// (shared/plugins/call-sound): hub.policy asks it (callSound), Mute asks it first (callMute), and it hears each call
// ('phoneCall') and Calls' switches (the app's 'settings' event for 'hub').
// send(paths, batch): files to the phone (the file sender's sendBatch); choose(): files picked here.
// Internet over USB and the phone's internet here are the Phone internet plugin's (shared/plugins/phone-internet);
// shared folders with the phone, the Phone folders plugin's (shared/plugins/phone-folders).
// shareSheet(paths, title): the system's Share for files here (the Mac's share menu, Windows' Share
// through the helper); none on Linux. Photos' Copy and Share use the picture the viewer shows.
//
// Photo backup is the Photo backup plugin's (shared/plugins/photo-backup): hub.policy asks it (the hubBackup hook)
// whether the phone should watch its library.
//
// Events: 'change' (view), 'data' (a reply for the window: forwarded as is), 'call' (call, before).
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
  [T.CALL_DO]: 'calls', [T.CALL_LOG]: 'calls', [T.CONTACTS]: 'calls',
  [T.SMS_THREADS]: 'messages', [T.SMS_THREAD]: 'messages', [T.SMS_PART]: 'messages', [T.SMS_SEND]: 'messages',
  [T.MEDIA_LIST]: 'media', [T.MEDIA_THUMB]: 'media', [T.MEDIA_VIEW]: 'media', [T.MEDIA_SAVE]: 'media', [T.MEDIA_DELETE]: 'media', [T.MEDIA_ALBUMS]: 'media',
  [T.FS_LIST]: 'files', [T.FS_DO]: 'files', [T.FS_SAVE]: 'files',
};
// The phone's answers, passed to the window.
const ANSWERS = {
  [T.CALL_DONE]: 'calls', [T.CALL_LOG]: 'calls', [T.CONTACTS]: 'calls',
  [T.SMS_THREADS]: 'messages', [T.SMS_THREAD]: 'messages', [T.SMS_PART]: 'messages', [T.SMS_SENT]: 'messages', [T.SMS_NEW]: 'messages',
  [T.MEDIA_LIST]: 'media', [T.MEDIA_THUMB]: 'media', [T.MEDIA_VIEW]: 'media', [T.MEDIA_DELETE]: 'media', [T.MEDIA_ALBUMS]: 'media',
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
// A phone's picture (media.view: a JPEG data: URL) as an Electron image, else null.
function photoImage(data) {
  if (!picture(data, 40e6)) return null;
  try {
    const img = require('electron').nativeImage.createFromDataURL(data);
    return img.isEmpty() ? null : img;
  } catch (_) { return null; }
}

class PhoneHub extends EventEmitter {
  constructor({ server, getSettings, save, send, choose, shareSheet }) {
    super();
    Object.assign(this, { server, getSettings, save, sendFiles: send || null, choose: choose || null, shareSheet: shareSheet || null });
    this.state = null; // hub.state: the phone's permissions (null: no phone, or one too old to know these)
    this.call = null; // {state: 'ringing'|'offhook', number, name, photo, dir, since}
    this.ended = null; // the call that just ended {..., missed, at}
    this.unread = 0; // texts that came in since the Messages page was last looked at
    this.muted = false;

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
    on(T.CALL_STATE, (m) => this.onCall(m));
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
    this.call = null;
    this.unread = 0;
    this.policy();
    this.emit('change');
  }

  stopped() {
    this.emit('unasked'); // Stop: the Save's files may no longer arrive on this session
    const had = this.call;
    this.state = null;
    this.call = null;
    if (had) { this.emit('call', null, had); Hooks.emit('phoneCall', null, had); }
    this.emit('change');
  }

  policy() {
    const s = this.settings;
    this.server.sendToClient({ t: T.HUB_POLICY, calls: !!s.calls, messages: !!s.messages, media: !!s.media, files: !!s.files, backup: !!(s.media && Hooks.call('hubBackup')), bt: !!(s.calls && Hooks.call('callSound')) }); // bt: be this computer's hands-free (the Call sound plugin, where it can)
  }

  // ---- from the window ----

  // {do: 'set', what, on} | {do: 'opt', callAudio?, callPause?} | {do: 'ask', what} | {do: 'seen'}
  // | {do: 'send', msg} | {do: 'call', a, number?, on?}
  // | {do: 'upload', path, paths? (none: chosen here first)}
  // | {do: 'copyImage', data} | {do: 'shareImage', data, name}: Photos' viewer, its picture (a data: URL)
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
        if (typeof r.callPause === 'boolean') s.callPause = r.callPause; // Calls › Pause what plays here (shared/callpause.js)
        this.save();
        if (this.phone) this.policy();
        Hooks.emit('settings', 'hub');
        return this.emit('change');
      case 'ask':
        if (WHAT.includes(r.what) || r.what === 'bt') this.server.sendToClient({ t: T.HUB_ASK, what: r.what });
        return;
      case 'upload':
        return this.upload(r.path, r.paths);
      case 'seen':
        if (!this.unread) return;
        this.unread = 0;
        return this.emit('change');
      case 'send':
        return this.ask(r.msg);
      case 'call':
        return this.callAct(String(r.a || ''), r);
      case 'copyImage':
        return this.copyImage(r.data);
      case 'shareImage':
        return this.shareImage(r.data, r.name);
      case 'openImage':
        return this.openImage(r.data, r.name, r.with === true);
      default:
    }
  }

  // Photos: the picture on this computer's clipboard.
  copyImage(data) {
    const img = photoImage(data);
    if (!img) return false;
    // Electron 44 has no clipboard.writeImage (#414): clipimage.js writes a ClipboardItem there.
    const { writeClipImage } = require('./clipimage.js');
    writeClipImage(require('electron').clipboard, img, img.toPNG()).catch((e) => console.warn('[hub] copy picture:', e.message));
    return true;
  }

  // Photos: the picture as a file (the temp folder's TwinDesk Photos, emptied of older ones), then
  // the system's Share for it.
  shareImage(data, name) {
    if (!this.shareSheet || !photoImage(data)) return false;
    const file = this.tempPhoto(data, name);
    if (!file) return false;
    this.shareSheet([file], require('path').basename(file, '.jpg'));
    return true;
  }

  // Photos: the picture opened in this computer's own app for pictures (Photos, Preview, an image
  // viewer); withPicker: Windows' "Open with" list.
  openImage(data, name, withPicker) {
    if (!photoImage(data)) return false;
    const file = this.tempPhoto(data, name);
    if (!file) return false;
    if (withPicker && process.platform === 'win32') {
      require('child_process').execFile('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', file], { windowsHide: true }, () => {});
      return true;
    }
    require('electron').shell.openPath(file).then((err) => err && console.warn('[hub] open:', err), () => {});
    return true;
  }

  // The picture as a file in the temp folder's TwinDesk Photos (emptied of ones over an hour old).
  tempPhoto(data, name) {
    const fs = require('fs');
    const path = require('path');
    const dir = path.join(require('os').tmpdir(), 'TwinDesk Photos');
    try {
      fs.mkdirSync(dir, { recursive: true });
      for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        try { if (Date.now() - fs.statSync(p).mtimeMs > 3600000) fs.rmSync(p, { force: true }); } catch (_) { /* in use */ }
      }
      const base = (fileName(name) || 'Photo').replace(/\.[^.]*$/, '').replace(/[\\:*?"<>|]/g, '_').slice(0, 120) || 'Photo';
      const file = path.join(dir, base + '.jpg');
      fs.writeFileSync(file, Buffer.from(String(data).slice(String(data).indexOf(',') + 1), 'base64'));
      return file;
    } catch (e) {
      console.warn('[hub] photo file:', e.message);
      return '';
    }
  }

  // What a page asks the phone for: only the fields each takes, only while that one is on.
  ask(m) {
    if (!m || typeof m !== 'object' || !ASKS[m.t] || !this.settings[ASKS[m.t]] || !this.phone) return;
    const n = (v, max, d) => Math.max(1, Math.min(max, Number.isInteger(v) ? v : d));
    const ids = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^[a-z]?\d{1,18}$/.test(x)).slice(0, 300) : []);
    const out = { t: m.t };
    switch (m.t) {
      case T.CALL_DO: return this.callAct(str(m.a, 20), m);
      case T.CALL_LOG: out.n = n(m.n, 300, 100); break;
      case T.CONTACTS: out.q = str(m.q, 80); break;
      case T.SMS_THREADS: out.n = n(m.n, 300, 60); break;
      case T.SMS_THREAD: Object.assign(out, { id: str(m.id, 20), before: Number(m.before) || 0, n: n(m.n, 200, 50) }); break;
      case T.SMS_PART: out.id = str(m.id, 40); break;
      case T.SMS_SEND: {
        Object.assign(out, { to: str(m.to, 60), body: str(m.body, 5000), ref: str(m.ref, 60), ...(Number.isInteger(m.sim) && m.sim >= 0 ? { sim: m.sim } : {}) });
        // An MMS (phones that say messages.mms): a picture, and/or everyone in a group.
        const addrs = Array.isArray(m.addrs) ? m.addrs.map((a) => str(a, 60).trim()).filter(Boolean).slice(0, 20) : [];
        if (addrs.length > 1) out.addrs = addrs;
        const image = picture(m.image, 6000000);
        if (image) out.image = image;
        break;
      }
      case T.MEDIA_LIST: Object.assign(out, { kind: ['all', 'photos', 'videos', 'screenshots'].includes(m.kind) ? m.kind : 'all', before: str(m.before, 40), n: n(m.n, 500, 120), ...(/^[A-Za-z0-9/_:.\-]{1,80}$/.test(m.album || '') ? { album: m.album } : {}) }); break; // album: one album's (media.albums: Android's bucket number, the iPhone's album identifier)
      case T.MEDIA_ALBUMS: break;
      case T.MEDIA_THUMB: out.ids = ids(m.ids); break;
      case T.MEDIA_VIEW: out.id = str(m.id, 40); break;
      case T.MEDIA_SAVE: out.ids = ids(m.ids); break;
      case T.MEDIA_DELETE:
        if (!(this.state && this.state.media.remove)) return; // an older phone app
        out.ids = ids(m.ids);
        if (!out.ids.length) return;
        break;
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
    // Photos › Save, Files › Save: the files come back as an ordinary Send (file.offer, drop 'send'),
    // taken even with Take files from {name} off, since they were asked for here (#239: stuck at 0%).
    // The session goes with it. Mac allows that connection's one Send (shared/asked-send.js).
    // Windows and Linux keep their own short window and ignore the session.
    if (out.t === T.MEDIA_SAVE || out.t === T.FS_SAVE) this.emit('asked', this.phone);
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

  // Answer, Decline, End, Call, Mute (the popup, the Calls page). Over Bluetooth the microphone
  // muted is this computer's; otherwise the phone's.
  callAct(a, m = {}) {
    if (!this.settings.calls || !this.phone) return;
    if (a === 'mute') {
      this.muted = !!m.on;
      if (!Hooks.call('callMute', this.muted)) this.server.sendToClient({ t: T.CALL_DO, a: 'mute', on: this.muted });
      return this.emit('change');
    }
    if (a === 'dial') {
      const number = str(m.number, 60).replace(/[^\d+*#,;]/g, '');
      const sim = str(m.sim, 200);
      if (number) this.server.sendToClient({ t: T.CALL_DO, a, number, ...(sim ? { sim } : {}) });
      return;
    }
    if (a === 'answer' || a === 'end' || a === 'silence') this.server.sendToClient({ t: T.CALL_DO, a });
    if (a === 'hold') this.server.sendToClient({ t: T.CALL_DO, a, on: !!m.on });
    if (a === 'dtmf' && /^[0-9*#]$/.test(String(m.key))) this.server.sendToClient({ t: T.CALL_DO, a, key: String(m.key) });
  }

  // ---- from the phone ----

  onCall(m) {
    if (!this.settings.calls) return;
    const was = this.call;
    const st = m.state === 'ringing' || m.state === 'offhook' ? m.state : 'idle';
    if (st === 'idle') {
      this.call = null;
      this.muted = false;
      if (was) this.ended = { ...was, missed: was.state === 'ringing' && was.dir === 'in', at: Date.now() };
    } else {
      const same = was && was.state === st;
      this.call = {
        state: st,
        number: str(m.number, 40) || (was ? was.number : ''),
        name: str(m.name, 100) || (was ? was.name : ''),
        photo: picture(m.photo, 60000) || (was ? was.photo : ''),
        dir: m.dir === 'out' ? 'out' : 'in',
        since: same ? was.since : Date.now(), // this computer's clock: the timer counts from here
        held: !!m.held,
        silenced: !!m.silenced,
        can: Array.isArray(m.can) ? m.can.filter((x) => ['hold', 'dtmf', 'silence'].includes(x)) : [], // an older phone app: none
        app: str(m.app, 60), // a call in an app (WhatsApp, Instagram…): its name; '' for the phone line
      };
    }
    this.emit('call', this.call, was);
    Hooks.emit('phoneCall', this.call, was); // the Call sound plugin: the sound here as a call starts, the microphone back as it ends
    this.emit('change');
  }

  onAnswer(m) {
    if (!this.settings[ANSWERS[m.t]]) return;
    if ('data' in m) m = { ...m, data: picture(m.data, 12e6) }; // pictures only (thumbnails, previews, MMS)
    if (m.t === T.SMS_NEW && m.msg && !m.msg.out) {
      this.unread++;
      this.emit('change');
    }
    this.emit('data', m);
  }

  get view() {
    const s = this.settings;
    return {
      calls: !!s.calls, messages: !!s.messages, media: !!s.media, files: !!s.files, callAudio: !!s.callAudio, callPause: !!s.callPause,
      connected: !!this.phone, name: this.phone ? this.phone.name : '',
      supported: !!this.state, // the phone app answered (an older one doesn't know these)
      perm: this.state, call: this.call, ended: this.ended, unread: this.unread, muted: this.muted,
      shareSheet: !!this.shareSheet, // Photos' Share (none on Linux)
    };
  }
}

module.exports = { PhoneHub };
