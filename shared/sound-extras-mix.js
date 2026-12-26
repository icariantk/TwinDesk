// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// In the window that sends this computer's sound: the sounds of shared/sound-extras.js mixed into it. Without any, the
// captured track goes out as it is; with one, a mix of both takes its place, without a new connection.
//   const mix = SoundExtras.mix(track, sender)   the RTCRtpSender that has the track
//   mix.set([{key, fresh}])                      what there is now; fresh: to be asked for, once, in this order
//   mix.close()
'use strict';

window.SoundExtras = {
  mix(track, sender) {
    const on = new Map(); // key → {stream, node}
    let ctx = null, out = null, over = false;
    const drop = (x) => { if (x.node) x.node.disconnect(); if (x.stream) x.stream.getTracks().forEach((t) => t.stop()); };
    const plain = () => { if (!ctx) return; const c = ctx; ctx = null; out = null; sender.replaceTrack(track).catch(() => {}).then(() => c.close()); };
    async function start() {
      ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
      out = ctx.createMediaStreamDestination();
      out.channelCount = 2;
      ctx.createMediaStreamSource(new MediaStream([track])).connect(out);
      const mine = ctx;
      await ctx.resume();
      if (ctx === mine) await sender.replaceTrack(out.stream.getAudioTracks()[0]);
    }
    let turn = Promise.resolve(); // one list after the other: main answers in the order it was asked
    return {
      set(list) { return (turn = turn.then(() => this._set(list)).catch((e) => console.error('extra sound:', e.message))); },
      async _set(list) {
        if (over) return;
        const now = new Set(list.map((x) => x.key));
        for (const [key, x] of on) if (!now.has(key)) { on.delete(key); drop(x); }
        for (const { key, fresh } of list) {
          if (on.has(key) || !fresh) continue;
          const x = { stream: null, node: null };
          on.set(key, x);
          try {
            x.stream = await navigator.mediaDevices.getDisplayMedia({ video: false, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } });
            if (over || on.get(key) !== x) { drop(x); continue; }
            if (!ctx) await start();
            if (over || !ctx || on.get(key) !== x) { drop(x); continue; }
            x.node = ctx.createMediaStreamSource(x.stream);
            x.node.connect(out);
          } catch (e) { on.delete(key); drop(x); console.error('extra sound:', e.message); }
        }
        if (!on.size) plain();
      },
      close() { over = true; for (const x of on.values()) drop(x); on.clear(); if (ctx) ctx.close().catch(() => {}); ctx = null; },
    };
  },
};
