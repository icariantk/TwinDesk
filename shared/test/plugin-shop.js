// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The plugin store in our host (shared/plugin-shop.js, shared/plugin-host.js): a signed list and hashed downloads,
// installed, updated and removed; a changed list, download or request for more refused; and what a plugin made for
// upstream's 3.4.0 uses (ctx.secret, ctx.openPage, a clicked notification, a page without the helper). And the
// settings file of our own: taken from plugins.json, ours or upstream's, which stays as it was.
// Run with: node shared/test/plugin-shop.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');
const { Shop } = require('../plugin-shop.js');
const Frame = require('../plugin-frame.js');
const Z = require('../zipstore.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-shop-'));
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const KEY = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
const BASE = 'https://store.test/';

const MAIN = `exports.activate = (ctx) => {
  ctx.state(() => ({ v: ctx.version }));
  ctx.handle('key', ({ set }) => { if (set !== undefined) ctx.secret.set('token', set); return ctx.secret.get('token'); });
  ctx.handle('say', () => { ctx.notify('Hi', 'there', () => ctx.openPage()); return true; });
  ctx.handle('sys', () => ({ arch: ctx.system.arch, os: ctx.system.os }));
  require('fs').writeFileSync(require('path').join(ctx.dataDir(), 'mine'), 'x');
};`;

// A store with one plugin; o changes what it says or serves.
function serve({ version = '1.0.0', needs = ['notify'], listed = needs, serial = 1, spoil = '', manifest = {}, twindesk = '', id = 'cat' } = {}) {
  const m = { id: 'cat', name: 'Cat', version, needs, page: { title: 'Cat', html: 'ui/index.html' }, ...manifest };
  const dir = fs.mkdtempSync(path.join(tmp, 'src-'));
  fs.mkdirSync(path.join(dir, 'ui'));
  fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify(m));
  fs.writeFileSync(path.join(dir, 'main.js'), MAIN);
  fs.writeFileSync(path.join(dir, 'ui', 'index.html'), '<!doctype html><html><head><script src="x.js"></script></head></html>');
  const zip = Z.zip(Z.folder(dir, ''));
  const url = `${BASE}cat-${version}.tdplugin`;
  const index = JSON.stringify({ format: 1, serial, plugins: [{ id, name: 'Cat', description: 'A cat', author: 'me', license: 'GPL-3.0', homepage: 'https://x.test', versions: [{ version, twindesk, needs: listed, notes: 'New', files: [{ os: 'any', arch: 'any', url, sha256: crypto.createHash('sha256').update(zip).digest('hex'), size: zip.length }] }] }] });
  const sig = crypto.sign(null, Buffer.from(index), privateKey).toString('base64');
  const files = { [`${BASE}index.json`]: spoil === 'index' ? index.replace('A cat', 'A dog') : index, [`${BASE}index.json.sig`]: sig, [url]: spoil === 'zip' ? Buffer.concat([zip, Buffer.from('x')]) : zip };
  const fetch = async (u) => {
    fetch.asked.push(u);
    if (spoil === 'down') throw new Error('offline');
    return u in files ? { ok: true, status: 200, body: [Buffer.from(files[u])] } : { ok: false, status: 404, body: [] };
  };
  fetch.asked = [];
  return Object.assign(fetch, { zip });
}

function computer(name, { files = {}, bundledDir = '' } = {}) {
  const dataDir = path.join(tmp, name);
  fs.mkdirSync(dataDir, { recursive: true });
  for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(dataDir, f), typeof v === 'string' ? v : JSON.stringify(v));
  const said = [];
  const pages = [];
  const make = () => {
    const h = new PluginHost({ system: 'linux', version: '3.4.1', bundledDir, userDir: path.join(dataDir, 'plugins'), dataDir, log() {}, services: { notify: (...a) => said.push(a), openPage: (p) => pages.push(p) } });
    h.shop = new Shop(h, { fetch: null, store: { key: KEY, base: BASE }, wait: 1 });
    h.start();
    return h;
  };
  return { dataDir, said, pages, make, host: make() };
}
const from = (h, o) => { h.shop.fetch = serve(o); h.shop.list = null; return h.shop.fetch; };
const cat = (h) => h.view().list.find((p) => p.id === 'cat');

(async () => {
  // ---- install, use, update, remove
  const a = computer('a');
  const h = a.host;
  const f1 = from(h, {});
  assert.deepStrictEqual(h.view().store.list, null, 'not asked for by itself');
  assert.strictEqual(await h.shop.check(), false, 'nothing from the store: no look for updates');
  assert.deepStrictEqual(f1.asked, [], 'and nothing sent');
  assert.deepStrictEqual(await h.act({ do: 'store' }), { ok: true, error: '' });
  assert.deepStrictEqual(h.view().store.list.map((e) => [e.id, e.version, e.needs]), [['cat', '1.0.0', ['notify']]]);
  assert.strictEqual((await h.act({ do: 'storeInstall', id: 'cat', needs: [] })).ok, false, 'asks for what the person wasn’t told');
  assert.ok(!cat(h));
  assert.deepStrictEqual(await h.act({ do: 'storeInstall', id: 'cat', needs: ['notify'] }), { ok: true, id: 'cat', version: '1.0.0' });
  assert.ok(cat(h).running && cat(h).store && !cat(h).update && cat(h).source === 'user', 'installed and on');
  assert.deepStrictEqual(h.view().store.list, [], 'no longer offered');
  assert.deepStrictEqual(fs.readdirSync(path.join(a.dataDir, 'plugins')), ['cat'], 'nothing left beside it');
  assert.deepStrictEqual(fs.readdirSync(path.join(a.dataDir, 'plugin-incoming')), []);

  // what a plugin made for 3.4.0 uses
  const call = (op, args, host = h) => host.act({ do: 'call', id: 'cat', op, args }).then((r) => { assert.ok(r.ok, r.error); return r.value; });
  assert.deepStrictEqual(await call('sys'), { arch: process.arch, os: 'linux' });
  assert.strictEqual(await call('key'), '');
  assert.strictEqual(await call('key', { set: 'hush-hush' }), 'hush-hush');
  assert.ok(!JSON.stringify(h.view()).includes('hush-hush'), 'in no view');
  await call('say');
  assert.strictEqual(a.said[0][0], 'Hi');
  a.said[0][2]();
  assert.deepStrictEqual(a.pages, ['plugin-cat'], 'the notification clicked: its page');
  const page = Frame.respond(h, 'tdplugin://cat/ui/index.html');
  assert.ok(page.body.indexOf('/_td/page.js') > 0 && page.body.indexOf('/_td/page.js') < page.body.indexOf('x.js'), 'the helper, before its own scripts');
  fs.writeFileSync(path.join(a.dataDir, 'plugins', 'cat', 'ui', 'index.html'), '<script src="/_td/page.js"></script>');
  assert.strictEqual(String(Frame.respond(h, 'tdplugin://cat/ui/index.html').body), '<script src="/_td/page.js"></script>', 'one that loads it: as it is');

  // a new version that asks for more
  from(h, { version: '1.1.0', needs: ['notify', 'clipboard'], serial: 2 });
  assert.strictEqual(await h.shop.check(), true);
  assert.deepStrictEqual(cat(h).update, { version: '1.1.0', notes: 'New', needs: ['clipboard'] });
  assert.strictEqual((await h.act({ do: 'storeInstall', id: 'cat' })).ok, false, 'not without saying so');
  assert.strictEqual(cat(h).version, '1.0.0');
  await h.act({ do: 'set', id: 'cat', on: false });
  assert.ok((await h.act({ do: 'storeInstall', id: 'cat', needs: ['clipboard'] })).ok);
  assert.ok(cat(h).version === '1.1.0' && !cat(h).running, 'updated, and still off');
  await h.act({ do: 'set', id: 'cat', on: true });
  assert.strictEqual(await call('key'), 'hush-hush', 'its secret stays');

  // an update that can't be put in place: the old one, running
  const cp = fs.renameSync;
  from(h, { version: '1.2.0', needs: ['notify'], serial: 3 });
  let tries = 0;
  fs.renameSync = (x, y) => { if (/\.new-cat$/.test(x)) { tries += 1; throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } return cp(x, y); };
  try { assert.strictEqual((await h.act({ do: 'storeInstall', id: 'cat' })).ok, false); } finally { fs.renameSync = cp; }
  assert.ok(tries > 1, 'tried again while its folder is busy');
  assert.ok(cat(h).version === '1.1.0' && cat(h).running, 'as it was');
  assert.deepStrictEqual(fs.readdirSync(path.join(a.dataDir, 'plugins')), ['cat']);

  // kept over a restart; an older list than the last one is refused
  h.stopAll();
  const h2 = a.make();
  assert.ok(cat(h2).running && cat(h2).store);
  assert.strictEqual(await call('key', {}, h2), 'hush-hush');
  h2.cfg.store.serial = 9;
  from(h2, { version: '2.0.0', serial: 3 });
  assert.strictEqual((await h2.act({ do: 'store' })).ok, false, 'a list from before');
  h2.act({ do: 'remove', id: 'cat' });
  assert.ok(!cat(h2) && !fs.existsSync(path.join(a.dataDir, 'plugins', 'cat')) && !fs.existsSync(path.join(a.dataDir, 'plugin-data', 'cat')));
  const left = read(path.join(a.dataDir, 'plugins-host.json'));
  assert.ok(!JSON.stringify(left).includes('"cat"'), 'nothing kept of it');
  h2.stopAll();

  // ---- refused
  for (const [why, o] of Object.entries({
    'a changed list': { spoil: 'index' }, 'a changed download': { spoil: 'zip' }, 'no connection': { spoil: 'down' },
    'more than the store lists': { needs: ['notify', 'clipboard'], listed: ['notify'] }, 'another plugin than listed': { manifest: { id: 'dog' } },
    'another version': { manifest: { version: '9.0.0' } }, 'what only TwinDesk’s own get': { needs: ['notify', 'windows'], listed: ['notify', 'windows'] },
    'a newer TwinDesk': { twindesk: '>=9.0.0' },
  })) {
    const b = computer('no-' + why.replace(/\W/g, ''));
    from(b.host, o);
    const r = await b.host.act({ do: 'storeInstall', id: 'cat', needs: ['notify', 'clipboard', 'windows'] });
    assert.ok(!r.ok && r.error, why);
    assert.strictEqual(b.host.plugins.size, 0, why);
    assert.deepStrictEqual(b.host.cfg.store.plugins, {}, why);
  }
  assert.strictEqual((await computer('noid').host.act({ do: 'storeInstall', id: '../x' })).ok, false);

  // ---- one the person added, or that comes with TwinDesk, isn't the store's to replace
  const c = computer('c');
  const own = path.join(tmp, 'own');
  fs.mkdirSync(own);
  fs.writeFileSync(path.join(own, 'twindesk-plugin.json'), JSON.stringify({ id: 'cat', name: 'My cat', version: '0.1.0' }));
  fs.writeFileSync(path.join(own, 'main.js'), 'exports.activate = () => {};');
  assert.ok((await c.host.install(own)).ok);
  assert.strictEqual(cat(c.host).enabled, false, 'by hand: off until switched on');
  from(c.host, { version: '5.0.0' });
  await c.host.act({ do: 'store' });
  assert.ok(!cat(c.host).update && !c.host.view().store.list.length);
  assert.strictEqual((await c.host.act({ do: 'storeInstall', id: 'cat', needs: ['notify'] })).ok, false);
  assert.strictEqual(cat(c.host).version, '0.1.0');
  const file = path.join(tmp, 'cat.tdplugin');
  fs.writeFileSync(file, serve({ version: '1.0.0' }).zip);
  assert.ok((await c.host.act({ do: 'installFile', path: file })).ok, 'a .tdplugin by hand');
  assert.ok(cat(c.host).version === '1.0.0' && !cat(c.host).store && !cat(c.host).running, 'no updates, and off');
  fs.writeFileSync(file, 'not a zip');
  assert.strictEqual((await c.host.act({ do: 'installFile', path: file })).ok, false);
  c.host.stopAll();

  // ---- the settings file: ours from before, once
  const ours = { on: { cat: true }, enabled: { cat: true }, settings: { cat: { a: 1 } }, grants: { cat: { pc: 0 } }, grantFor: {}, shortcuts: { 'cat/x': { keys: 'F9' } }, installs: { cat: { pc: 0 } } };
  const d = computer('d', { files: { 'plugins.json': ours } });
  for (const k of Object.keys(ours)) assert.deepStrictEqual(d.host.cfg[k], ours[k], k);
  assert.deepStrictEqual(read(path.join(d.dataDir, 'plugins.json')), ours, 'left as it was');
  assert.deepStrictEqual(read(path.join(d.dataDir, 'plugins.json.before-3.4.1')), ours, 'and a copy');
  d.host.cfg.on.cat = false;
  d.host._save();
  fs.writeFileSync(path.join(d.dataDir, 'plugins.json'), JSON.stringify({ installed: {}, settings: {}, secrets: {}, manual: false, serial: 4 })); // upstream's ran since
  const d2 = d.make();
  assert.strictEqual(d2.cfg.on.cat, false, 'ours is the one read from then on');
  assert.deepStrictEqual(d2.cfg.shortcuts, ours.shortcuts);
  assert.deepStrictEqual(read(path.join(d.dataDir, 'plugins.json')).serial, 4, 'and theirs isn’t written');

  // upstream's: what it had installed goes on running
  const e = computer('e', { files: { 'plugins.json': { installed: { cat: { version: '1.0.0', name: 'Cat', source: 'store', on: true }, hand: { version: '1.0.0', name: 'H', source: 'manual', on: true } }, settings: { cat: { a: 2 } }, secrets: { cat: { token: 'plain' } }, manual: false, serial: 7 } } });
  assert.deepStrictEqual([e.host.cfg.on, e.host.cfg.store], [{ cat: true, hand: false }, { plugins: { cat: '1.0.0' }, serial: 7 }]);
  assert.deepStrictEqual([e.host.cfg.settings.cat, Object.keys(e.host.cfg.secrets)], [{ a: 2 }, ['cat']]);

  // none, and a damaged one
  const g = computer('g');
  assert.deepStrictEqual(g.host.cfg.on, {});
  assert.ok(!fs.existsSync(path.join(g.dataDir, 'plugins.json.before-3.4.1')));
  const x = computer('x', { files: { 'plugins-host.json': '{"on": {"cat"', 'plugins.json': ours } });
  assert.deepStrictEqual(x.host.cfg.on, {});
  assert.strictEqual(fs.readFileSync(path.join(x.dataDir, 'plugins-host.json.damaged'), 'utf8'), '{"on": {"cat"', 'kept, not written over');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-shop: ok');
})().catch((err) => { console.error(err); process.exit(1); });
