// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal (docs/plugins-proposal.md, 2.1): a shell on another computer from this one (terminal.js: an ed25519 key
// handed over the paired link, `ssh twindesk` in ~/.ssh/config) and on this one from another (sshd.js: its key in
// authorized_keys, the OpenSSH server set up once), as a bundled plugin, Windows and Linux (./win, ./linux). The
// Mac's (mac/terminal.js, mac/ssh-client.js) is still the app's. Its ssh.* messages stay as they are.
// What stays the app's: its two switches (settings.terminal: allowMac, enabled), which pairs sync (one-to-one) or
// each pair keeps (Multi-device: shared/consent.js, read here through ctx.pairs); Multi-device's nicknames
// (shared/term-names.js) and the requests to open one here (pair asks), which the Mac shares.
// What only the app has, served by each main (ctx.app 'terminal'):
//   link    the session (one-to-one), or the selected device's (Multi-device)
//   hub     Multi-device: the mesh (each computer's own link, which is selected)
//   names   Multi-device: the nicknames, alias(id, name) (`twindesk-<name>`); renamed: the 'termNames' event (ids)
//   ps      Windows: the app's PowerShell runner (windows/ps.js), for the OpenSSH server
// Turned off, the keys it let in are taken out (nobody opens a shell here while it's off); not on quit.
'use strict';

const Hooks = require('../../app-hooks.js');
const { gate } = require('../../plugin-gate.js');

const OFF_VIEW = { status: 'off', message: '', command: 'ssh twindesk' };

// General › Modules had it: off there, off as a plugin.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('terminal') ? { $enabled: false } : {});

exports.activate = async (ctx, o = {}) => {
  const app = await ctx.app.ready('terminal');
  const S = ctx.appSettings('terminal');
  const settings = { get terminal() { return S.get(); } }; // what the engines read (settings.terminal)
  const dir = ctx.system.os === 'win' ? './win' : './linux';
  const Sshd = o.Sshd || require(`${dir}/sshd.js`);
  const loadTerminal = () => o.Terminal || require(`${dir}/terminal.js`); // only once it's on
  const g = gate();
  const link = g.link(app.link);
  const refresh = () => ctx.refresh();
  let quitting = false;
  if (ctx.electron && ctx.electron.app) {
    const q = () => { quitting = true; };
    ctx.electron.app.on('before-quit', q);
    ctx.onStop(() => ctx.electron.app.removeListener('before-quit', q));
  }

  let terminal = null; // this computer → another: one-to-one a Terminal, Multi-device one per computer
  let sshd = null; // another → this computer
  let unitOf = () => null; // Multi-device: a computer's Terminal
  if (app.hub) {
    const hub = g.hub(app.hub);
    const P = require('../../protocol.js');
    const SshConfig = require('../../sshconfig.js');
    const Terminal = loadTerminal();
    // One per computer (shared/papps-mesh.js), each with its own alias, `ssh twindesk-<name>`, and its own pair's
    // switch; `ssh twindesk` is the selected device's (#313).
    terminal = require('../../papps-mesh.js').appsSet({
      selectedId: () => hub.selectedId, empty: { status: 'no_mac', message: '', user: null, command: 'ssh ' + SshConfig.ALIAS },
      all: ['apply'], selected: ['open'],
    });
    unitOf = (id) => terminal.byId.get(id) || null;
    require('../../scoped-link.js').eachDevice(hub, (pid, scoped) => {
      const l = g.link(scoped); // its own link, gated too
      const x = hub.sessions.get(pid);
      if (!x || P.isPhoneOs(x.peerOs)) return;
      terminal.ensure(pid, () => new Terminal({
        link: l, settings, onChange: refresh, alias: app.names.alias(pid, x.displayName()),
        enabled: () => !!(ctx.pairs && ctx.pairs.get(pid, 'terminal', 'in')), isDefault: () => hub.selectedId === pid,
        address: () => (l.current && l.current.address) || '', peerName: () => (l.current && l.current.name) || '',
      }));
    });
    hub.on('selected', (pid) => { // `ssh twindesk`: the selected device's, or none
      const u = terminal.byId.get(pid);
      if (u) u.takeDefault();
      else try { SshConfig.setHost(null); } catch (_) { /* config not writable */ }
    });
    // Renamed (a nickname, here or on another computer): each one's alias again.
    ctx.onStop(Hooks.on('termNames', (ids) => {
      for (const id of ids || []) {
        const u = terminal.byId.get(id);
        const x = hub.sessions.get(id);
        if (u && x) u.rename(app.names.alias(id, x.displayName()));
      }
    }));
    sshd = new Sshd({ link, bus: hub.bus, consent: { get: (id, f, d) => !!(ctx.pairs && ctx.pairs.get(id, f, d)) }, settings, save: () => S.save(), onChange: refresh, ps: app.ps }); // every device's key, by its own pair
    if (ctx.pairs) ctx.pairs.onChange(() => { sshd.apply(); terminal.apply(); }); // a device's pair: its keys again
  } else {
    sshd = new Sshd({ link, settings, save: () => S.save(), onChange: refresh, ps: app.ps });
  }
  // One-to-one: made once its switch is on (Open a terminal on {name}).
  const loadOne = () => {
    if (app.hub || terminal || !S.get().enabled) return terminal;
    const Terminal = loadTerminal();
    terminal = new Terminal({ link, settings, onChange: refresh });
    terminal.apply();
    return terminal;
  };
  loadOne();
  // Its switches changed (its page, a pair's sync): each side again.
  S.onChange(() => { if (terminal) terminal.apply(); else loadOne(); sshd.apply(); refresh(); });
  // This device forgotten: it may not log in any more.
  ctx.onStop(Hooks.on('forgotten', () => sshd.revokeAll()));
  // Multi-device's Terminal page asks how a computer's Terminal stands (shared/term-mesh.js unit).
  ctx.hooks.provide('terminalUnit', (id) => { const u = unitOf(id); return u ? { ready: u.status === 'ready', why: u.status } : null; });

  ctx.onStop(() => {
    g.stop(); // the app's link and mesh no longer reach these
    if (!quitting) { try { const r = sshd.revokeAll(); if (r && r.catch) r.catch(() => {}); } catch (_) { /* nothing let in */ } }
  });

  ctx.state(() => ({ view: terminal ? terminal.view() : OFF_VIEW, server: sshd.view() }));
  ctx.handle('setup', () => sshd.setup()); // the OpenSSH server, set up once (asks for a password or admin rights)
  ctx.handle('open', () => terminal && terminal.open()); // Open Terminal: a shell there
};
