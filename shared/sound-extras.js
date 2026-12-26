// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk's own windows whose sound is this computer's, not another's: a plugin's player (ctx.window.open with
// shareSound). Every system's capture leaves TwinDesk's playback out, so that a sound from another computer never goes
// back to it; these are added to what is sent, each taken from its window alone. What plays here for another computer
// still never is, so nothing loops.
//   add(webContents)                    until it's destroyed
//   feed({win() → webContents | null, send(m)}) → {start(), stop()}   for each sender (linux, windows/sound.js, mac/audio.js):
//     while it sends, its window hears {t: 'extras', list: [{key, fresh}]}; the mixing is sound-extras-mix.js there
//   handler(otherwise) → a session's display media handler: a sender's window asks for each fresh one with getDisplayMedia,
//     in their order, and gets that window's sound, still heard here too; any other request goes to otherwise(request, answer)
//   mute(on)                            quiet here, still sent ("Mute this computer while sending", where only the other
//                                       apps are muted by it: Linux)
'use strict';

const all = new Map(); // key → webContents
const feeds = new Set();
const due = new Map(); // a sender's webContents id → [the windows whose sound it will ask for]
let seq = 0;
let quiet = false;
let handled = false;

function add(wc) {
  const key = `x${++seq}`;
  all.set(key, wc);
  if (quiet) wc.setAudioMuted(true);
  wc.once('destroyed', () => { all.delete(key); for (const f of feeds) f(); });
  for (const f of feeds) f();
}

function feed({ win, send }) {
  const had = new Set(); // what its window has already
  const say = () => {
    const to = win();
    if (!to || to.isDestroyed()) return;
    if (!handled) { handled = true; to.session.setDisplayMediaRequestHandler(handler()); }
    const list = [];
    for (const [key, wc] of all) {
      if (wc.isDestroyed()) continue;
      const fresh = !had.has(key);
      if (fresh) { had.add(key); due.set(to.id, [...(due.get(to.id) || []), wc]); }
      list.push({ key, fresh });
    }
    for (const key of had) if (!all.has(key)) had.delete(key);
    send({ t: 'extras', list });
  };
  const forget = () => { had.clear(); const to = win(); if (to) due.delete(to.id); };
  return { start() { forget(); feeds.add(say); if (all.size) say(); }, stop() { feeds.delete(say); forget(); } };
}

function handler(otherwise = (_r, answer) => answer({})) {
  handled = true;
  return (request, answer) => {
    const { webContents } = require('electron');
    const from = request.frame && webContents.fromFrame(request.frame);
    const l = from && !request.videoRequested ? due.get(from.id) : null;
    if (!l || !l.length) return otherwise(request, answer);
    const wc = l.shift();
    if (wc.isDestroyed()) return answer({});
    answer({ audio: wc.mainFrame, enableLocalEcho: true });
  };
}

function mute(on) {
  if (quiet === !!on) return;
  quiet = !!on;
  for (const wc of all.values()) if (!wc.isDestroyed()) wc.setAudioMuted(quiet);
}

module.exports = { add, feed, handler, mute };
