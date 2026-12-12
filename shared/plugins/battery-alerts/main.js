// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone battery alerts (docs/plugins-proposal.md, 2.1, Wave 4): a desktop alert when a connected phone's battery
// falls to 15% or reaches 100% while charging (./watch.js, was shared/battery-alerts.js). Its switch stays the app's
// setting (settings.notifs.batteryAlerts, on the Notifications page: ./ui.js), so pairs keep syncing it as before.
// The mains still hear the phones (each its own way: one phone, Multi-device's, the Mac's), and tell it through the
// phoneBattery hook: ('begin', ctx) a phone's session started, ('end', ctx) it closed, ('info', msg, ctx) its
// phone.info, ('reset') a computer connected instead, ('forget', id) a phone forgotten. A click on an alert shows
// TwinDesk's window (ctx.app 'hud' window()). Turned off: no hook, nothing remembered, no alert.
'use strict';

const W = require('./watch.js');

exports.activate = async (ctx, o = {}) => {
  const S = ctx.appSettings('notifs');
  const electron = o.electron || ctx.electron || null;
  const hud = await ctx.app.ready('hud');
  let stopped = false;
  const on = () => !stopped && !!S.get() && S.get().batteryAlerts === true;
  const watch = W.createPhoneBatteryWatch({
    getEnabled: on,
    notify: (alert) => W.showDesktopNotification(alert, { Notification: electron && electron.Notification, t: ctx.t, onClick: () => hud.window && hud.window() }),
  });
  S.onChange(() => watch.setting(on())); // switched off elsewhere (the app's page, a pair's sync): nothing remembered
  ctx.onStop(() => { stopped = true; watch.reset(); });

  const str = (v) => (typeof v === 'string' && v.length <= 200 ? v : '');
  ctx.hooks.provide('phoneBattery', (what, a, b) => {
    if (stopped) return false;
    switch (what) {
      case 'begin': watch.begin(a); return true;
      case 'end': watch.end(a); return true;
      case 'info': return watch.info(a, b).length > 0;
      case 'reset': watch.reset(); return true;
      case 'forget': if (!str(a)) return false; watch.forget(a); return true;
      default: return false;
    }
  });

  ctx.state(() => ({ on: on() }));
  // The Notifications page's switch: through the app's settings (pairs sync it).
  ctx.handle('set', (r) => {
    if (stopped || !r || typeof r.on !== 'boolean' || !S.set({ batteryAlerts: r.on })) return false;
    watch.setting(on());
    return true;
  });
};
