// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins of this fork that were only an on/off switch and went back to upstream's modules (shared/modules.js,
// docs/plugins-one-version.md, step A).
//   take(settings, file, save)  at each start, before the modules off at start are read: a plugin that was off (file:
//                               plugins-host.json, before the plugin host reads it) becomes a module that's off, with
//                               the feature's own switches off, as General › Modules leaves them. What was said there is
//                               then dropped from the file, so it's done once. → the ids found off
//   states()                    what other computers are told (plugin.hi ps): a TwinDesk that still has these as
//                               plugins would say this one lacks them
'use strict';

const fs = require('fs');

const OUT = ['debug', 'remote', 'apps'];
// The feature's switches: [section, key]. Each pair keeps its own too (settings.pairSync, by the feature's id).
const SWITCHES = {
  remote: [['remote', 'allow']],
  apps: [['pcApps', 'allow'], ['pcApps', 'moveWindows'], ['macApps', 'on'], ['apps', 'offer'], ['apps', 'moveWindows'], ['papps', 'on']], // the PC's and Linux's, then the Mac's
};
// Its page's own switch, which comes back on with the module (UI.setModule's wasOn).
const MASTER = { remote: [['remote', 'allow']], apps: [['pcApps', 'allow'], ['macApps', 'on'], ['apps', 'offer'], ['papps', 'on']] };

let off = [];

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

function take(settings, file, save = () => {}) {
  const Mods = require('./modules.js');
  let was = [];
  try {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    const said = (k, id) => isObj(cfg[k]) && Object.hasOwn(cfg[k], id);
    const known = OUT.filter((id) => said('on', id) || said('enabled', id));
    if (known.length) {
      was = known.filter((id) => (said('on', id) && cfg.on[id] === false) || (said('enabled', id) && cfg.enabled[id] === false));
      for (const id of was) {
        const at = ([s, k]) => isObj(settings[s]) && settings[s][k] === true;
        settings.modules = Mods.set(settings.modules, id, false, (MASTER[id] || []).some(at));
        for (const [s, k] of SWITCHES[id] || []) if (isObj(settings[s]) && k in settings[s]) settings[s][k] = false;
        for (const p of Object.values(isObj(settings.pairSync) ? settings.pairSync : {})) if (isObj(p) && isObj(p[id])) for (const d of ['in', 'out']) if (d in p[id]) p[id][d] = false;
      }
      const back = known.filter((id) => !was.includes(id) && !Mods.isOn(settings.modules, id)); // off as a module once, on as a plugin since
      for (const id of back) settings.modules = Mods.restored(Mods.set(settings.modules, id, true), id);
      if (was.length || back.length) save(); // first: stopped between the two, it's only done again
      for (const id of known) for (const k of ['on', 'enabled']) if (isObj(cfg[k])) delete cfg[k][id];
      fs.writeFileSync(`${file}.new`, JSON.stringify(cfg, null, 2), { mode: 0o600 });
      fs.renameSync(`${file}.new`, file);
    }
  } catch (e) { if (e.code !== 'ENOENT') console.log(`[plugins] the switches that are modules now: ${e.message}`); }
  off = OUT.filter((id) => !Mods.isOn(settings.modules, id));
  return was;
}

const states = () => Object.fromEntries(OUT.map((id) => [id, ['1.0.0', off.includes(id) ? 'off' : 'on']]));

module.exports = { take, states, OUT };
