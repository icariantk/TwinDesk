// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone apps (docs/plugins-proposal.md, 2.1, Wave 4): an Android phone's Apps page, each app opened in a window of its
// own, Install Apps (.apk files from here over ADB: ./install.js), the work profile's and cloned apps and Manage…
// (./phoneapps.js, loaded the first time the page asks; docs/phone-apps.md) and Preinstalled apps (the ones the phone
// came with, removed or brought back: ./sysapps.js). Its pages are ./ui.js with ./ui-manage.js, and ./ui-share.js (this
// computer's apps on the phone: the Apps plugin's switch, shown here). The phone's windows (phoneview.js), its app
// list with icons (phone.assetsView) and the right-click menu stay the app's, as the Phone page opens apps with them
// too; the page (./ui.js) uses them through the app's own calls. What only the app has, served by each main
// (ctx.app 'phoneLink'):
//   apps()   {bridge() → this computer's phone's PhoneBridge now (the one picked, in Multi-device), or null,
//             views() → the phone's windows (pin), settings() → settings.phone (manageApps), save(partial) → kept there}
// Turned off: no Install Apps (one already going finishes, its popup says how it went), no Preinstalled apps, and
// nothing of a phone's apps is asked or changed.
'use strict';

const Install = require('./install.js');
const { SysApps } = require('./sysapps.js');

// A module switched off in General › Modules: the plugin stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('papps') ? { $enabled: false } : {});

exports.activate = async (ctx, o = {}) => {
  const app = await ctx.app.ready('phoneLink');
  const svc = (app.apps && app.apps()) || {};
  const electron = o.electron || ctx.electron || null;
  let stopped = false;
  // Install Apps going or just done: {state: 'installing'|'done'|'failed', name, done, total}.
  const job = { now: null, change: () => { if (!stopped) ctx.refresh(); } };
  const bridge = () => { try { return (svc.bridge && svc.bridge()) || null; } catch (_) { return null; } };

  ctx.onStop(() => { stopped = true; });
  ctx.state(() => ({ install: job.now }));
  // Install Apps: pick .apk files here, then install them (only with the phone's wireless debugging ready).
  ctx.handle('install', () => {
    const b = bridge();
    if (stopped || !b || !electron || Install.busy(job)) return false;
    Install.choose(electron, b, job, ctx.t).catch((e) => ctx.log && ctx.log(`install apps: ${e.message}`));
    return true;
  });
  // Preinstalled apps: {a: 'list'} → {ok, apps}, {a: 'remove'|'restore', pkg} → {ok, error}, on the phone picked now
  // while its wireless debugging is ready.
  const sys = new SysApps({
    adb: () => { const b = bridge(); return (b && b.adb) || null; },
    serial: () => { const b = bridge(); return b && b.state === 'ready' && b.serial ? b.serial : null; },
  });
  // The page's own requests (./phoneapps.js act): {a: 'users' | 'list' | 'info' | 'manage' | 'stop' | …, dev, id, …} → {ok, error?, …}.
  let manage = null;
  ctx.handle('apps', (r) => {
    if (stopped) return { ok: false, error: 'Phone apps is off' };
    if (!r || typeof r !== 'object') return { ok: false, error: 'Not a request' };
    if (!manage) {
      manage = require('./phoneapps.js').forBridge({
        bridge, views: () => (svc.views ? svc.views() : null),
        settings: () => (svc.settings && svc.settings()) || {}, save: (partial) => { if (svc.save) svc.save(partial); },
      });
    }
    return manage.act(r);
  });
  ctx.handle('sysApps', (o) => {
    const a = o && typeof o === 'object' ? o.a : '';
    if (stopped) return { ok: false, error: 'Phone apps is off' };
    if (a === 'remove') return sys.remove(String(o.pkg || ''));
    if (a === 'restore') return sys.restore(String(o.pkg || ''));
    if (a === 'list') return sys.list();
    return { ok: false, error: 'Not a request' };
  });
};
