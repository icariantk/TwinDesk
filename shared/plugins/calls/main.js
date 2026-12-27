// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls (docs/plugins-proposal.md, 2.1, Wave 4: the Phone hub's sixth piece): the phone's calls here (Hub.kt on the
// phone; call.*, contacts, which stay as they are). The call going on, Answer, Decline, End, Hold, Mute and the
// keypad, calling a name or a number, the history; the small window for a call (./callwin.js) and Calls › Pause what
// plays here (./callpause.js). shared/phonehub.js and each main ran it; its switches and the phone's permissions stay
// the hub's (settings.hub: calls, callPause, callAudio, callVia; hub.state), so the phone is told as before (hub.policy).
// What only the app has, served by each main (ctx.app 'phoneLink'):
//   link()     the phone's session as Calls and Messages have it
//   policy()   hub.policy again: the phone told whether to send its calls (the phoneCalls hook)
//   calls()    {open(tab) (the window, at a tab), corner ('top' | 'bottom': where the call window goes),
//              language() (the app's), media() (what plays here: shared/web/pcmedia.js, or null)}
//   quiet()    calls the phone's Do Not Disturb keeps silent are kept silent here too (Notifications' switch)
//   contacts() {file, documents, chooseFolder(), reveal(path)}: Back up contacts' settings and folder
//   overAdb()  {adb, serial(), askMic?()}: the phone over wireless debugging or the cable, for the sound without Bluetooth
//   hubState() what the phone said it can (contacts: {on, perm}), once the Phone hub is loaded
// An iPhone's calls over Bluetooth, with no app there (shared/ancscall.js, which each main makes), show in this plugin's
// window: the main calls the hook iphoneCall(h) (h: its view and act; null: over), and hears 'callsPlugin' as Calls turns on or
// off. The phone's own call goes first. Calls › Ring this computer (settings.hub.callRing): shared/callring.js.
// Hooks it provides: phoneCalls() (hub.policy's calls), phoneCallNow() (the call going on, or null: Multi-device keeps
// the phone it's on). Its event: 'phoneCall' (now, was) as a call starts, changes and ends (Call sound, Multi-device).
// Its sound (./sound.js, the Call sound plugin before): this computer as the phone's hands-free over Bluetooth, or the
// call's sound over TwinDesk's own connection (./callsound.js); its state in state.sound, its actions through 'sound' and 'chat'; it mutes here first (callMute), and the call window shows it
// (callSoundView/Do).
// A call the phone's Do Not Disturb keeps silent, while this computer follows it (settings.notifs.followDnd): no window
// and nothing paused for it. Answered, it's a call as any other.
// Back up contacts (./contacts-backup.js, ./vcard.js; contacts.dump): in Calls' settings, its state in state.contacts and
// its actions through 'contacts'. Its settings are contacts-backup.json, beside photo-backup.json. Light: loaded only
// once its settings are opened, or at a connection when once a day is on for a phone.
'use strict';

const fs = require('fs');
const path = require('path');
const P = require('../../protocol.js');
const Hooks = require('../../app-hooks.js');
const { gate } = require('../../plugin-gate.js');
const { CallPause } = require('./callpause.js');
const Sound = require('./sound.js');

const T = P.T;
const isPhone = (c) => !!c && P.isPhoneOs(c.os);
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const picture = (v, max) => (typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= max ? v : '');
const ANSWERS = [T.CALL_DONE, T.CALL_LOG, T.CONTACTS]; // the phone's answers, passed to the page
const ASKS = [T.CALL_DO, T.CALL_LOG, T.CONTACTS];

// A call as the phone said it, kept with what it said before (a call's number and name don't come every time).
function callOf(m, was) {
  const st = m.state === 'ringing' || m.state === 'offhook' ? m.state : 'idle';
  if (st === 'idle') return null;
  const same = was && was.state === st;
  return {
    state: st,
    number: str(m.number, 40) || (was ? was.number : ''),
    name: str(m.name, 100) || (was ? was.name : ''),
    photo: picture(m.photo, 60000) || (was ? was.photo : ''),
    dir: m.dir === 'out' ? 'out' : 'in',
    since: same ? was.since : Date.now(), // this computer's clock: the timer counts from here
    held: !!m.held,
    silenced: !!m.silenced,
    quiet: m.quiet === true, // the phone is in Do Not Disturb and doesn't let this call ring
    can: Array.isArray(m.can) ? m.can.filter((x) => ['hold', 'dtmf', 'silence'].includes(x)) : [], // an older phone app: none
    app: str(m.app, 60), // a call in an app (WhatsApp, Instagram…): its name; '' for the phone line
    pkg: str(m.pkg, 200), // … and its package
  };
}

// A module switched off in General › Modules: the plugin stays off. Its settings stay the app's.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('calls') ? { $enabled: false } : {});

exports.activate = async (ctx, o = {}) => {
  const app = await ctx.app.ready('phoneLink');
  const S = ctx.appSettings('hub');
  const g = gate();
  ctx.onStop(() => g.stop()); // closed even if starting fails part way (its listeners would keep the plugin in memory)
  const link = g.link(app.link());
  const svc = (app.calls && app.calls()) || {};
  const sound = Sound.start(ctx, app, o); // Calls › Sound: Talk and listen here
  let call = null; // {state: 'ringing'|'offhook', number, name, photo, dir, since, held, silenced, can, app}
  let ended = null; // the call that just ended {..., missed, at}
  let muted = false;
  let stopped = false;

  const on = () => !stopped && !!S.get().calls;
  const phone = () => { const c = link.current; return isPhone(c) ? c : null; };
  const send = (m) => link.sendToClient(m);
  const quiet = () => !!(call && call.quiet && call.state === 'ringing' && app.quiet && app.quiet());
  let iphone = null; // the iPhone's calls while one is going on or just ended (shared/ancscall.js)
  const theirs = () => !call && !!iphone && !!(iphone.call || iphone.ended);
  const iphoneView = () => {
    const v = iphone.view;
    return { call: v.call, ended: v.ended, muted: v.muted, audio: v.audio, link: null, phone: v.name, ring: !!(v.callRing && v.call && v.call.state === 'ringing'), ringOut: v.ringOut || '' };
  };
  const rings = () => S.get().callRing !== false && !!call && call.state === 'ringing' && !call.silenced && !call.quiet;
  const view = () => (theirs() ? iphoneView() : { call, ended, muted, ring: rings(), ringOut: '', audio: Hooks.call('callSoundView') || null, link: S.get().callAudio ? sound.link() : null, phone: phone() ? phone().name : '' });

  // Calls › Pause what plays here.
  const pause = new (o.CallPause || CallPause)({ media: () => (svc.media ? svc.media() : null), on: () => S.get().callPause === true && !quiet() });
  // The small window for a call, made with the first call (none without Electron's windows: the tests).
  let win = null;
  const popup = () => {
    if (!win && !(theirs() && iphone.call) && (!call || quiet())) return;
    if (!win) {
      const electron = o.electron || ctx.electron;
      if (!electron || !electron.BrowserWindow) return;
      win = (o.callWin || require('./callwin.js').callWin)({ electron, view, act: (r) => (theirs() ? iphone.act(r) : act(r)), open: (tab) => svc.open && svc.open(theirs() ? 'ancs:ios-calls' : tab), corner: svc.corner || 'top', language: () => (svc.language ? svc.language() : 'en'), quiet });
    }
    win.update();
  };

  const changed = (was) => {
    popup();
    pause.onCall(call);
    Hooks.emit('phoneCall', call, was); // Call sound: the sound here as a call starts, the microphone back as it ends
    ctx.refresh();
  };
  const onCall = (m) => {
    if (!on()) return;
    const was = call;
    call = callOf(m, was);
    if (!call) {
      muted = false;
      if (was) ended = { ...was, missed: was.state === 'ringing' && was.dir === 'in', at: Date.now() };
    }
    changed(was);
  };
  // The phone's session ended, or Calls switched off: no call any more.
  const drop = () => {
    const was = call;
    call = null;
    muted = false;
    if (was) changed(was);
  };

  // Answer, Decline, End, Call, Hold, the keypad, Mute (the call window, the page). Mute is Call sound's when the
  // sound is here (callMute), else the phone's.
  function callAct(a, m = {}) {
    if (!on() || !phone()) return false;
    if (a === 'mute') {
      muted = !!m.on;
      if (!Hooks.call('callMute', muted)) send({ t: T.CALL_DO, a: 'mute', on: muted });
      ctx.refresh();
      if (win) win.send();
      return true;
    }
    if (a === 'dial') {
      const number = str(m.number, 60).replace(/[^\d+*#,;]/g, '');
      const sim = str(m.sim, 200);
      if (!number) return false;
      sound.fromHere();
      send({ t: T.CALL_DO, a, number, ...(sim ? { sim } : {}) });
      return true;
    }
    if (a === 'answer') sound.fromHere();
    if (a === 'answer' || a === 'end' || a === 'silence') { send({ t: T.CALL_DO, a }); return true; }
    if (a === 'hold') { send({ t: T.CALL_DO, a, on: !!m.on }); return true; }
    if (a === 'dtmf' && /^[0-9*#]$/.test(String(m.key))) { send({ t: T.CALL_DO, a, key: String(m.key) }); return true; }
    return false;
  }
  // The call window's: {do: 'call', a, …} | {do: 'audio', a} (Call sound's).
  function act(r) {
    if (!r || typeof r !== 'object') return false;
    if (r.do === 'audio') return Hooks.call('callSoundDo', { a: r.a });
    if (r.do === 'call') return callAct(String(r.a || ''), r);
    return false;
  }

  // ---- Back up contacts ----
  const svcBook = (app.contacts && app.contacts()) || {};
  const { file } = svcBook; // none served: no backup
  let said = null; // the phone's hub.state, as this plugin heard it (null: ask the hub)
  let contacts = null;
  // What contacts-backup.js reads of the hub. Its listeners are its own, taken off by its stop(); no phone once stopped.
  const book = {
    server: app.link(),
    get phone() { return stopped ? null : phone(); },
    get state() { return said || (app.hubState && app.hubState()) || null; },
  };
  // Made now if `open` (its settings), or when once a day is on for a phone (one small file read, at a connection).
  const loadContacts = (open) => {
    if (contacts || stopped || !file) return contacts;
    if (!open) {
      let text = '';
      try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
      if (!/"auto":true/.test(text)) return null;
    }
    const { ContactsBackup } = require('./contacts-backup.js');
    contacts = new ContactsBackup(book, svcBook);
    contacts.on('change', () => { if (!stopped) ctx.refresh(); });
    return contacts;
  };
  link.on(`t:${T.HUB_STATE}`, (m, c) => {
    if (!isPhone(c)) return;
    const b = m.contacts && typeof m.contacts === 'object' ? m.contacts : null;
    said = { contacts: b && { on: !!b.on, perm: ['ok', 'partial', 'ask', 'none'].includes(b.perm) ? b.perm : 'ask' } };
    if (contacts) { contacts.kick(); ctx.refresh(); }
  });

  link.on('client', (c) => { if (isPhone(c)) { said = null; ended = null; loadContacts(false); drop(); ctx.refresh(); } });
  link.on('closed', (c) => { if (isPhone(c)) { said = null; if (contacts) contacts.stop(); drop(); } });
  link.on(`t:${T.CALL_STATE}`, (m, c) => isPhone(c) && onCall(m));
  for (const t of ANSWERS) {
    link.on(`t:${t}`, (m, c) => {
      if (!isPhone(c) || !on()) return;
      if ('data' in m) m = { ...m, data: picture(m.data, 12e6) };
      ctx.toWindow(m);
    });
  }
  S.onChange(() => { if (!S.get().calls) drop(); });
  // Its sound changed (./sound.js): the call window shows where the sound is.
  ctx.onStop(Hooks.on('callSound', () => { if (win) win.send(); }));

  ctx.hooks.provide('phoneCalls', () => !stopped); // hub.policy: the phone sends its calls only while this runs
  ctx.hooks.provide('iphoneCall', (h) => {
    if (stopped) return;
    const shown = theirs();
    iphone = h || null;
    if (iphone) popup();
    else if (win && shown) win.close(); // over without a word: iOS doesn't say how
  });
  ctx.hooks.provide('phoneCallNow', () => (stopped ? null : call));
  if (phone() && app.policy) app.policy(); // turned on with a phone there: it's told
  Hooks.emit('callsPlugin', true); // the iPhone's call line, while this runs
  if (phone() && loadContacts(false)) contacts.kick();

  ctx.onStop(() => {
    stopped = true;
    g.stop();
    if (contacts) contacts.stop(); // one under way ends, what was backed up before stays
    contacts = null;
    const was = call;
    call = null;
    if (was) { pause.onCall(null); Hooks.emit('phoneCall', null, was); }
    if (win) win.dispose();
    win = null;
    iphone = null;
    Hooks.emit('callsPlugin', false);
    sound.stop(); // its sound too, before the phone is told: no calls, no sound here
    if (phone() && app.policy) app.policy(); // the phone stops sending its calls
  });

  ctx.state(() => ({ call, ended, muted, sound: sound.state(), contacts: !file ? null : contacts ? contacts.view : { loaded: false } }));
  // {a: 'load'} when its settings open, then contacts-backup.js's act: now | auto {on} | folder | reveal
  ctx.handle('contacts', (r) => {
    const b = r && typeof r === 'object' ? loadContacts(true) : null;
    if (!b) return undefined;
    if (r.a === 'load') return void ctx.refresh();
    return b.act(r);
  });
  ctx.handle('chat', (r) => sound.chat(r)); // an app's voice chat: {a: 'find'} | {a: 'here'|'phone', pkg}
  ctx.handle('sound', (r) => sound.act(r)); // {a: 'here'|'phone'|'connect'|'check'|'settings'|'forget'} | {a: 'device', id}
  // The page: {t: 'call.log' | 'contacts' | 'call.do', …}, to the phone (only while Calls is on and a phone is there).
  ctx.handle('ask', (m) => {
    if (!m || typeof m !== 'object' || !ASKS.includes(m.t) || !on() || !phone()) return false;
    const n = (v, max, d) => Math.max(1, Math.min(max, Number.isInteger(v) ? v : d));
    if (m.t === T.CALL_DO) return callAct(str(m.a, 20), m);
    if (m.t === T.CALL_LOG) send({ t: T.CALL_LOG, n: n(m.n, 300, 100) });
    else send({ t: T.CONTACTS, q: str(m.q, 80) });
    return true;
  });
  // The page's buttons: {a, number?, on?, key?, sim?}.
  ctx.handle('call', (r) => (r && typeof r === 'object' ? callAct(String(r.a || ''), r) : false));
};

exports.callOf = callOf; // for its test
