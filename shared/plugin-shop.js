// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The plugin store on the Plugins page (docs/plugins.md): what it lists that runs here, installing one, and
// updates of the ones that came from it. The store itself, its signature and hashes are shared/plugin-store.js
// (the same store, key and checks as upstream's); a plugin from it runs in our host like any other the person
// adds: switched on or off on the Plugins page, with only what it asked for.
//   new Shop(host, {fetch, updates() → may it look for updates by itself, arch, store})
//   refresh()            the store's list, asked for when the person presses Browse (nothing is sent)
//   install(id, needs)   needs: what the person was told it asks for; refused if it asks for more
//   installFile(file)    a .tdplugin the person has; not the store's, so it gets no updates
//   view()               for host.view(): {list, error, working}; updateOf(p) → {version, notes, needs} | null
//   start(), stop()      looks for updates of the store's plugins now and then, when there are any
'use strict';

const fs = require('fs');
const path = require('path');
const M = require('./plugin-model.js');

const CHECK_AFTER = 90 * 1000;
const CHECK_EVERY = 6 * 60 * 60 * 1000;
const BUSY = ['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']; // Windows, while a program of the plugin lets go of its folder
const IMPLIED = ['page', 'localApi']; // the model adds these for a page or a tool: nothing the store lists

const errText = (e) => String((e && e.message) || e || 'failed').slice(0, 300);
const asked = (m) => [...m.needs, ...m.wants].filter((c) => !IMPLIED.includes(c));

class Shop {
  constructor(host, { fetch, updates = () => true, arch = process.arch, store = {}, wait = 250 } = {}) {
    Object.assign(this, { host, fetch, updates, arch, store, wait });
    this.list = null; // what the store has for this computer, once asked
    this.error = '';
    this.working = ''; // the plugin being installed ('*': a file)
    this.asking = null;
    this.timers = [];
  }

  // Loaded when it's first needed: most people have no plugin from the store.
  _store() { return require('./plugin-store.js'); }

  refresh() {
    this.asking ||= (async () => {
      const { host } = this;
      const kept = host.cfg.store;
      try {
        const index = await this._store().fetchIndex({ fetch: this.fetch, minSerial: kept.serial, ...this.store });
        if (!this.store.base && index.serial !== kept.serial) { kept.serial = index.serial; host._save(); }
        this.list = this._store().pick(index, host.system, this.arch, host.version);
        this.error = '';
      } catch (e) {
        this.error = errText(e);
        host.log(`[plugins] store: ${this.error}`);
      }
    })().finally(() => { this.asking = null; this.host.push(); });
    this.host.push();
    return this.asking;
  }

  _entry(id) { return (this.list || []).find((x) => x.id === id && x.version) || null; }

  // Only one that came from the store: a plugin of the same name the person added is theirs.
  updateOf(p) {
    if (p.source !== 'user' || !this.host.cfg.store.plugins[p.m.id]) return null;
    const e = this._entry(p.m.id);
    if (!e || M.compare(e.version, p.m.version) <= 0) return null;
    const had = asked(p.m);
    return { version: e.version, notes: e.notes, needs: e.needs.filter((c) => !had.includes(c)) };
  }

  view() {
    return {
      asking: !!this.asking, error: this.error, working: this.working,
      list: this.list && this.list.filter((e) => !this.host.plugins.has(e.id)).map((e) => ({
        id: e.id, name: e.name, description: e.description, author: e.author, license: e.license, homepage: e.homepage, version: e.version, why: e.why || '', min: e.min || '', downloads: e.downloads || 0, needs: e.needs || [],
      })),
    };
  }

  async _one(what, fn) {
    if (this.working) return { ok: false, error: '' };
    this.working = what;
    this.host.push();
    try { return await fn(); } catch (e) {
      this.host.log(`[plugins] store: ${what}: ${errText(e)}`);
      return { ok: false, error: errText(e) };
    } finally { this.working = ''; this.host.push(); }
  }

  install(id, needs = []) {
    return this._one(id, async () => {
      if (!this.list) await this.refresh();
      const e = this._entry(id);
      if (!e) throw new Error(this.error || 'It isn’t in the plugin store');
      const had = this.host.plugins.get(id);
      if (had && !this.host.cfg.store.plugins[id]) throw new Error(had.source === 'bundled' ? `${id} comes with TwinDesk` : 'Already installed');
      const known = [...(had ? asked(had.m) : []), ...(Array.isArray(needs) ? needs : [])];
      if (e.needs.some((c) => !known.includes(c))) throw new Error('It asks for more than you were shown. Try again.'); // the list changed meanwhile
      const buf = await this._store().download({ fetch: this.fetch, entry: e });
      return this._place(buf, e);
    });
  }

  installFile(file) {
    return this._one('*', async () => this._place(fs.readFileSync(file), null));
  }

  // Unpacked outside the person's plugins, checked, then swapped in by the host.
  async _place(buf, entry) {
    const { host } = this;
    const tmp = path.join(host.dataDir, 'plugin-incoming', `store-${process.pid}-${Date.now()}`);
    try {
      fs.mkdirSync(tmp, { recursive: true });
      await this._store().unzip(buf, tmp);
      let raw = null;
      try { raw = JSON.parse(fs.readFileSync(path.join(tmp, 'twindesk-plugin.json'), 'utf8')); } catch (_) { throw new Error('The plugin’s file is damaged'); }
      const r = M.manifest(raw);
      if (!r.ok) throw new Error(r.why);
      if (entry && (r.m.id !== entry.id || r.m.version !== entry.version || asked(r.m).some((c) => !entry.needs.includes(c)))) throw new Error('The download isn’t the plugin the store lists');
      const fit = M.fit(r.m, host.system, host.version);
      if (!fit.ok) throw new Error(fit.why);
      const fresh = !host.plugins.has(r.m.id);
      let done;
      for (let i = 0; ; i++) {
        done = await host.install(tmp, { store: !!entry, on: !!entry && fresh });
        if (done.ok || !BUSY.includes(done.code) || i >= 20) break;
        await new Promise((res) => setTimeout(res, this.wait));
      }
      return done;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  // Only when a plugin came from the store, and the person leaves TwinDesk's own update checks on.
  async check() {
    if (!Object.keys(this.host.cfg.store.plugins).length || !this.updates()) return false;
    await this.refresh();
    return true;
  }

  start() {
    const look = () => { this.check().catch(() => {}); };
    this.timers = [setTimeout(look, CHECK_AFTER), setInterval(look, CHECK_EVERY)];
    for (const t of this.timers) if (t.unref) t.unref();
  }

  stop() { for (const t of this.timers) { clearTimeout(t); clearInterval(t); } this.timers = []; }
}

module.exports = { Shop };
