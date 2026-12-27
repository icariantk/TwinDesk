// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Calls plugin's sound (it was the Call sound plugin, merged into Calls so one plugin has the one tab): the phone's
// calls talked and heard on this computer, which connects to the phone over Bluetooth as its hands-free, like a
// headset. shared/phonehub.js ran it; each system's callaudio.js (linux/, windows/, mac/) still does the Bluetooth
// part, made by the main, as its native helper is found from where the app is installed. Its hub.bt messages stay as
// they are, and so do its settings (settings.hub: callAudio, Calls › Talk and listen here, and btDevices, the phone's
// Bluetooth device). It runs only while Calls and Talk and listen here are on with a phone connected.
// Without Bluetooth (or picked): a call's sound over TwinDesk's own connection (./callsound.js), loaded with the first call
// that needs it. Calls › Call sound through picks (settings.hub.callVia): 'auto' (Bluetooth while it's connected, else the
// connection), 'bt' or 'link'. An app's voice chat, which the phone doesn't tell as a call, is looked for by a click (chat).
// start(ctx, app, o) → {state() (Calls' state.sound), act(r) (Calls' 'sound' action), chat(r), link() (the
// connection's part of state), fromHere() (a call answered or dialed here: its sound comes here), stop()}, from ./main.js.
// What only the app has, served by each main (ctx.app 'phoneLink', passed as app):
//   link()          the phone's session as Calls and Messages have it
//   callSound()     {make(opts) (callaudio.js; none: this computer can't), btSettings()?, limit?, store?}
//   overAdb()       {adb, serial(), askMic?()}: the phone over wireless debugging or the cable (none: not on this computer)
//   policy()        hub.policy again: the phone told whether to be heard here (the callSound hook)
//   unasked()       a Save's exception goes (Forget here, as the phone's Forget)
// The Phone hub asks it: callSound() (hub.policy bt), callMute(on) (true: muted here). It hears each call
// ('phoneCall': the sound here as one starts, the microphone back as it ends) and Calls' switches ('settings' 'hub').
'use strict';

const P = require('../../protocol.js');
const Hooks = require('../../app-hooks.js');
const { gate } = require('../../plugin-gate.js');

const T = P.T;
const isPhone = (c) => !!c && P.isPhoneOs(c.os);
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const PAIR_WATCH_MS = 5 * 60000; // looking for the phone's pairing this long after setup or Forget
const PAIR_POLL_MS = 3000;
const PULL_MS = 1200; // a call under way: its sound comes here this long after (the phone may keep it at first)

exports.start = (ctx, app, o = {}) => {
  const S = ctx.appSettings('hub');
  const g = gate();
  ctx.onStop(() => g.stop()); // closed even if starting fails part way (its listeners would keep the plugin in memory)
  const link = g.link(app.link());
  const cs = (app.callSound && app.callSound()) || {};
  const make = cs.make || null;
  const later = o.setTimeout || setTimeout;
  let audio = null;
  let pairTimer = null;
  let pulled = false;
  let stopped = false;
  let bt = { name: '', forget: false }; // what the phone said of its Bluetooth (hub.state bt)
  let call = null; // the call under way, as the hub has it
  let over = null; // the call's sound over TwinDesk's connection (./callsound.js), made when needed
  let here = 0; // answered or dialed here at: that call's sound comes here
  let muted = false;
  let chats = null; // apps in a voice chat on the phone, as last looked for: {busy, items, error}

  const phone = () => { const c = link.current; return isPhone(c) ? c : null; };
  const refresh = () => { ctx.refresh(); Hooks.emit('callSound'); }; // the page, and the call's small window (shared/plugins/calls/callwin.js)

  // ---- over TwinDesk's own connection ----
  const reach = () => (app.overAdb && app.overAdb()) || null;
  const makeOver = () => {
    const r = !stopped && reach();
    if (over || !r) return over;
    over = new (o.CallSound || require('./callsound.js').CallSound)(r);
    over.on('change', () => { if (!stopped) refresh(); });
    return over;
  };
  const canLink = () => {
    const r = reach(), p = phone();
    return !!(r && p && p.os === 'android' && r.adb && r.adb.available && r.serial());
  };
  // A call's sound would go over the connection now: picked, or Bluetooth can't carry it.
  const viaLink = () => {
    const via = S.get().callVia;
    if (via === 'bt' || !canLink()) return false;
    if (via === 'link') return true;
    const v = audio && audio.view;
    return !(v && v.state === 'ready' && v.canMove !== false);
  };
  const isOver = (...st) => !!over && st.includes(over.view.state);
  const bring = (pkg = '') => {
    const c = makeOver();
    if (!c) return;
    c.mute(muted);
    c.start(pkg);
  };
  const dropOver = () => { chats = null; if (over) { over.stop(); over.pushed = ''; } }; // another phone, or none

  // The Bluetooth device the connected phone is (each phone its own: one paired before isn't this one), or set it.
  const device = (id) => {
    const s = S.get();
    const p = phone() && phone().deviceId;
    if (id === undefined) return (p && s.btDevices && s.btDevices[p]) || '';
    if (!p) return;
    s.btDevices = { ...(s.btDevices || {}), [p]: id };
    S.save();
  };

  const unwatchPair = () => {
    if (!pairTimer) return;
    clearInterval(pairTimer);
    pairTimer = null;
    refresh();
  };
  // Back from pairing: the phone looked for every few seconds for a while, and connected to as soon
  // as it's there (callaudio's check() only looks while it isn't).
  const watchPair = () => {
    clearInterval(pairTimer);
    const until = Date.now() + PAIR_WATCH_MS;
    pairTimer = setInterval(() => {
      const st = audio && audio.view.state;
      if (!st || ['ready', 'connecting', 'off'].includes(st) || Date.now() > until) return unwatchPair();
      if (audio.check) audio.check();
    }, PAIR_POLL_MS);
    refresh();
  };

  // Running only while Calls and its Bluetooth option are on, with a phone connected.
  const apply = () => {
    const s = S.get();
    const want = !!(!stopped && make && s.calls && s.callAudio && s.callVia !== 'link' && phone() && phone().os !== 'ios'); // an iPhone's: shared/ancscall.js
    if (!want) {
      unwatchPair();
      if (audio) {
        audio.stop();
        audio = null;
        refresh();
      }
      return;
    }
    if (audio) return;
    try {
      audio = make({ device: () => device(), save: (id) => device(id) });
    } catch (e) {
      ctx.log && ctx.log(`call sound: ${e.message}`);
      audio = null;
      return;
    }
    if (!audio) return;
    audio.on('change', refresh);
    audio.on('address', (address) => phone() && link.sendToClient({ t: T.HUB_BT, address }));
    audio.start(bt.name);
    refresh();
  };

  // This computer's Bluetooth settings, where the person pairs the phone over classic Bluetooth (the
  // kind a call goes through; TwinDesk doesn't pair them itself); the phone is looked for until it's there.
  const pairHere = () => {
    if (cs.btSettings) cs.btSettings();
    watchPair();
  };

  // Forget: both forget each other, over classic Bluetooth and LE, so neither keeps keys the other
  // dropped (TwinDesk's own LE link fails on those), and this computer's Bluetooth settings open to
  // pair them again. The phone hears first: over Bluetooth LE the session may go with the pairing.
  const forget = (fromPhone) => {
    if (!fromPhone && app.unasked) app.unasked(); // the phone's Forget: the hub drops it itself
    if (!audio) return;
    if (!fromPhone && phone()) link.sendToClient({ t: T.HUB_BT, address: audio.view.address || '', unpair: true });
    if (audio.unpair) audio.unpair();
    pairHere();
  };

  const on = (t, fn) => link.on(`t:${t}`, (m, c) => isPhone(c) && fn(m));
  link.on('client', (c) => { if (!isPhone(c)) return; bt = { name: '', forget: false }; dropOver(); apply(); });
  link.on('closed', (c) => { if (!isPhone(c)) return; call = null; bt = { name: '', forget: false }; dropOver(); apply(); });
  on(T.HUB_STATE, (m) => {
    const b = m.bt && typeof m.bt === 'object' ? m.bt : {};
    // The phone couldn't drop its old pairing and asks its person to forget this computer: this
    // computer forgets the phone too, or it keeps keys the phone no longer has and TwinDesk's own
    // Bluetooth LE link to it fails on them.
    if (b.forget && !bt.forget && audio && audio.unpair) audio.unpair();
    bt = { name: str(b.name, 100), forget: !!b.forget };
    if (audio) audio.phone(bt.name);
  });
  on(T.HUB_BT, (m) => m.unpair && forget(true)); // Forget on the phone: this computer forgets it too
  S.onChange(() => {
    const s = S.get();
    if (over && (!s.calls || !s.callAudio || s.callVia === 'bt')) over.stop();
    apply();
  }); // Calls, Call sound through, or Talk and listen here, switched (here, or on the phone)

  // A call under way with the hands-free link up: its sound comes here (the phone may keep it on itself
  // when the call started there), unless it was sent to the phone during this call. Ended: the microphone as it was.
  ctx.onStop(Hooks.on('phoneCall', (now, was) => {
    if (stopped) return;
    call = now;
    if (!now) { here = 0; muted = false; }
    if (!now && was && audio) audio.idle();
    if (!now && was && over && over.view.app === (was.pkg || '')) over.stop();
    if (now && now.state === 'offhook' && (!was || was.state !== 'offhook')) {
      pulled = false;
      // Over TwinDesk's connection only one answered or dialed here comes by itself: one answered on the phone has a
      // person holding it.
      const mine = here && Date.now() - here < 90000;
      later(() => {
        if (stopped) return;
        if (mine && call && call.state === 'offhook' && !pulled && S.get().callAudio && viaLink()) { pulled = true; bring(call.pkg); return; }
        const v = audio && audio.view;
        if (!call || call.state !== 'offhook' || pulled || !v || v.state !== 'ready' || v.here || v.canMove === false) return;
        pulled = true;
        audio.transfer(true);
      }, PULL_MS);
    }
  }));
  // hub.policy: whether the phone sends its calls' sound here.
  ctx.hooks.provide('callSound', () => !stopped && !!make && !!S.get().callAudio && S.get().callVia !== 'link');
  // Mute during a call: here when the sound is here and can be, else the phone mutes it.
  ctx.hooks.provide('callMute', (on) => {
    muted = !!on;
    if (isOver('on')) { over.mute(muted); return true; }
    const v = audio && audio.view;
    if (!v || v.state !== 'ready' || v.canMute === false) return false;
    audio.mute(muted);
    return true;
  });
  apply(); // the phone is told by Calls, once all of it has started (./main.js)

  // Stopped (Calls turned off): the hands-free link down, so the phone gets its calls' sound back. Calls stops it
  // before telling the phone (./main.js); here too, in case Calls' start failed part way.
  const stop = () => {
    if (stopped) return;
    stopped = true;
    g.stop();
    if (over) { over.removeAllListeners(); over.stop(); over = null; } // its helper on the phone and its window end
    apply();
  };
  ctx.onStop(stop);
  // The sound over TwinDesk's connection (null: not on this computer). can: the phone is reached for it now; via: a call
  // would go that way now.
  const linkView = () => (reach() ? { can: canLink(), via: viaLink(), ...(over ? over.view : { state: 'off', app: '', error: '' }), chats } : null);
  // A game's or a chat app's voice chat: {a: 'find'} | {a: 'here'|'phone', pkg}.
  const chat = async (r) => {
    const a = String((r && r.a) || ''), pkg = str(r && r.pkg, 200);
    if (stopped || !S.get().calls || !reach() || !phone()) return;
    if (a === 'phone') { if (over) over.stop(); return; }
    if (a === 'here') { if (pkg && !(call && (call.pkg || '') !== pkg)) bring(pkg); return; } // a call has the sound
    if (a !== 'find' || (chats && chats.busy)) return;
    const mine = chats = { busy: true, items: [], error: '' };
    refresh();
    let next;
    try { next = { busy: false, items: await makeOver().chats(), error: '' }; } catch (e) { next = { busy: false, items: [], error: e.message }; }
    if (stopped || chats !== mine) return; // off, or another phone meanwhile
    chats = next;
    refresh();
  };
  // Calls › Sound: what it does now, what this computer can.
  const state = () => ({
    audio: audio ? audio.view : null, can: !!make, limit: cs.limit || '', store: !!cs.store,
    btSettings: !!cs.btSettings, pairWatch: !!pairTimer, device: device(), link: linkView(),
  });
  // {a: 'here'|'phone'|'connect'|'check'|'settings'|'forget'} | {a: 'device', id}; the call's small window too.
  const act = (r) => {
    const a = String((r && r.a) || '');
    if (a === 'device' && typeof r.id === 'string') { // the phone's Bluetooth device, picked: connected to again
      device(r.id.slice(0, 400)); // Windows' device ids are long
      if (audio) { audio.stop(); audio = null; }
      return apply();
    }
    if (a === 'phone' && isOver('starting', 'on')) { pulled = true; return void over.stop(); }
    if (a === 'here' && call && viaLink()) { pulled = true; return void bring(call.pkg); }
    if (!audio) return;
    if (a === 'here' || a === 'phone') { pulled = true; audio.transfer(a === 'here'); }
    else if (a === 'connect') audio.start(bt.name);
    else if (a === 'check') { if (audio.check) audio.check(); } // back in the window: paired meanwhile?
    else if (a === 'settings') pairHere();
    else if (a === 'forget') forget(false);
  };
  ctx.hooks.provide('callSoundDo', act);
  ctx.hooks.provide('callSoundView', () => (audio ? audio.view : null));
  return { state, act, chat, link: linkView, fromHere: () => { here = Date.now(); }, stop };
};
