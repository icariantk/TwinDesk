// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's player sent with this computer's sound (shared/sound-extras.js): which sender's window gets which sound, once,
// in its order; nobody else gets any; muted with the rest. With Electron also a real one, taken and still playing here.
// Run: node shared/test/sound-extras.js, and linux/node_modules/electron/dist/electron shared/test/sound-extras.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');

function plain() {
  const load = require('module')._load, wcs = new Map();
  require('module')._load = function (id, ...a) { return id === 'electron' ? { webContents: { fromFrame: (f) => wcs.get(f.wc) || null } } : load.call(this, id, ...a); };
  const X = require('../sound-extras.js');
  let n = 0;
  const wc = () => { const w = new EventEmitter(); Object.assign(w, { id: ++n, gone: false, muted: false, mainFrame: { wc: n }, isDestroyed: () => w.gone, setAudioMuted: (v) => { w.muted = v; }, session: { setDisplayMediaRequestHandler: (h) => { w.session.h = h; } }, die: () => { w.gone = true; w.emit('destroyed'); } }); wcs.set(n, w); return w; };
  const heard = { a: [], b: [] }, A = wc(), B = wc(), other = [];
  let aWin = A;
  const a = X.feed({ win: () => aWin, send: (m) => heard.a.push(m.list) }), b = X.feed({ win: () => B, send: (m) => heard.b.push(m.list) });
  a.start(); assert.strictEqual(heard.a.length, 0, 'nothing plays: nothing said');
  const p = wc(), q = wc(); X.add(p); X.add(q);
  assert.deepStrictEqual(heard.a, [[{ key: 'x1', fresh: true }], [{ key: 'x1', fresh: false }, { key: 'x2', fresh: true }]]);
  assert.strictEqual(heard.b.length, 0, 'one that doesn’t send');
  assert.ok(A.session.h, 'a system without a handler of its own gets one');
  const h = X.handler((r, cb) => { other.push(r); cb('theirs'); });
  const ask = (from, video = false) => { let got; h({ frame: from ? from.mainFrame : null, videoRequested: video }, (x) => { got = x; }); return got; };
  assert.strictEqual(ask(B), 'theirs', 'another window gets none of it'); assert.strictEqual(ask(p), 'theirs'); assert.strictEqual(ask(null), 'theirs'); assert.strictEqual(ask(A, true), 'theirs', 'a screen is another matter');
  assert.deepStrictEqual(ask(A), { audio: p.mainFrame, enableLocalEcho: true }); assert.strictEqual(ask(A).audio, q.mainFrame); assert.strictEqual(ask(A), 'theirs', 'each once');
  b.start(); assert.deepStrictEqual(heard.b[0].map((x) => x.fresh), [true, true]); p.die(); assert.deepStrictEqual(ask(B), {}, 'gone before it was taken'); assert.strictEqual(ask(B).audio, q.mainFrame);
  assert.deepStrictEqual(heard.a.at(-1), [{ key: 'x2', fresh: false }]);
  X.mute(true); assert.ok(q.muted); const late = wc(); X.add(late); assert.ok(late.muted); X.mute(false); assert.ok(!q.muted && !late.muted);
  a.stop(); const was = heard.a.length; X.add(wc()); assert.strictEqual(heard.a.length, was, 'stopped: nothing more'); assert.strictEqual(ask(A), 'theirs');
  a.start(); assert.ok(heard.a.at(-1).every((x) => x.fresh), 'sending again: all of them again');
  aWin = null; assert.doesNotThrow(() => { X.add(wc()); a.stop(); });
  require('module')._load = load;
  console.log('sound-extras: ok');
}

async function real() {
  const { app, BrowserWindow } = require('electron'), fs = require('fs'), os = require('os'), path = require('path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-extras-')), X = require('../sound-extras.js'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  app.setPath('userData', tmp); app.on('window-all-closed', () => {}); app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  setTimeout(() => { console.error('sound-extras: timed out'); app.exit(1); }, 40000);
  await app.whenReady();
  const wav = Buffer.alloc(44 + 960000); wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(96000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(960000, 40);
  for (let i = 0; i < 480000; i++) wav.writeInt16LE(Math.round(16000 * Math.sin((i * 2 * Math.PI * 440) / 48000)), 44 + i * 2);
  fs.writeFileSync(path.join(tmp, 't.wav'), wav); fs.writeFileSync(path.join(tmp, 'p.html'), '<audio id=a loop src=t.wav></audio>'); fs.writeFileSync(path.join(tmp, 's.html'), `<script src="file://${path.resolve(__dirname, '../sound-extras-mix.js')}"></script>`);
  const S = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } }); await S.loadFile(path.join(tmp, 's.html'));
  // The sender: a silent captured track, and a stand-in for its RTCRtpSender that measures what goes out.
  await S.webContents.executeJavaScript(`(()=>{const c=window.c=new AudioContext({sampleRate:48000}),d=c.createMediaStreamDestination(),an=window.an=c.createAnalyser();an.fftSize=4096;window.plain=d.stream.getAudioTracks()[0];let n=null;
    window.sender={track:plain,replaceTrack:async(t)=>{sender.track=t;if(n)n.disconnect();n=c.createMediaStreamSource(new MediaStream([t]));n.connect(an)}};window.mix=SoundExtras.mix(plain,sender);window.level=()=>{const f=new Float32Array(4096);an.getFloatTimeDomainData(f);return Math.sqrt(f.reduce((q,v)=>q+v*v,0)/4096)};return c.resume()})()`, true);
  const feed = X.feed({ win: () => S.webContents, send: (m) => S.webContents.executeJavaScript(`mix.set(${JSON.stringify(m.list)})`, true).catch(() => {}) }); feed.start();
  const level = () => S.webContents.executeJavaScript('level()'), until = async (what, fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await wait(60); } throw new Error(what); };
  const P = new BrowserWindow({ show: false }); await P.loadFile(path.join(tmp, 'p.html')); X.add(P.webContents); await P.webContents.executeJavaScript('a.play().then(()=>1)', true);
  await until('its sound goes out', async () => Math.abs((await level()) - 0.345) < 0.03);
  X.mute(true); await wait(500); assert.ok((await level()) > 0.3, 'quiet here, still sent'); X.mute(false);
  await P.webContents.executeJavaScript('a.pause()'); await until('paused', async () => (await level()) < 0.001);
  P.destroy(); await until('the plain track again', () => S.webContents.executeJavaScript('sender.track===plain'));
  fs.rmSync(tmp, { recursive: true, force: true }); console.log('sound-extras (window): ok'); app.exit(0);
}

if (process.versions.electron) real().catch((e) => { console.error(e); require('electron').app.exit(1); }); else plain();
