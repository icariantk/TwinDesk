// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The fork's own identity (shared/fork.js): updates from its releases and never upstream's, its version names in
// order, and the phones' apps, which are upstream's, held against the upstream version it's built on.
// Run with: node shared/test/fork.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Fork = require('../fork.js');
const { Updates, compare, REPO } = require('../updates.js');
const A = require('../appinfo.js');

const ROOT = path.join(__dirname, '..', '..');

(async () => {
  assert.strictEqual(REPO, 'icariantk/TwinDesk');
  // The newest version in upstream's changelog: a merge that forgets UPSTREAM fails here.
  const newest = /^## (\d+\.\d+\.\d+)/m.exec(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'))[1];
  assert.strictEqual(Fork.UPSTREAM, newest, 'UPSTREAM in shared/fork.js: the version merged');

  const inOrder = ['3.3.5', '3.4.1-fork.1', '3.4.1-fork.2', '3.4.1-fork.10', '3.4.1', '3.4.2-fork.1', '3.4.2-fork.2', '3.4.2-fork.3'];
  for (let i = 1; i < inOrder.length; i++) for (const c of [compare, A.compare]) assert.ok(c(inOrder[i], inOrder[i - 1]) > 0, `${inOrder[i]} after ${inOrder[i - 1]}`);

  // Only the fork's releases are asked for; none yet is said as such, not as an update or an error.
  const asked = [];
  let answer = { status: 404, ok: false };
  const u = new Updates({ current: '3.4.1-fork.1', platform: 'linux', arch: 'x64', full: true, getSettings: () => ({ updates: { auto: false } }), save() {}, notify() {}, onChange() {}, getLanguage: () => 'en', isBusy: () => false, selfUpdate: null, fetch: async (url) => { asked.push(url); return answer; } });
  await u.check();
  assert.ok(u.status.noReleases && !u.status.available && !u.status.error, JSON.stringify(u.status));
  const release = (v) => ({ status: 200, ok: true, json: async () => ({ tag_name: `v${v}`, assets: [{ name: `TwinDesk-FullKVM-${v}-x86_64.AppImage`, browser_download_url: 'https://x.test/a' }] }) });
  answer = release('3.4.1-fork.2');
  await u.check();
  assert.ok(u.status.available && u.status.download, 'the fork’s next one');
  answer = release('3.4.1-fork.1');
  await u.check();
  assert.ok(!u.status.available, 'the same');
  assert.strictEqual(asked.length, 3);
  for (const url of asked) assert.ok(url.startsWith('https://api.github.com/repos/icariantk/TwinDesk/releases/latest'), url);
  if (u.stop) u.stop();

  // The phones: upstream's current app isn't older; one before it is. Any other version: as it was.
  const phone = (v, ours = '3.4.1-fork.1') => A.check(ours, { v, f: null }, { phone: true });
  assert.ok(!phone(Fork.UPSTREAM).older && phone('3.3.5').older);
  assert.ok(A.check('3.4.1-fork.1', { v: '3.4.0', f: [] }).older, 'a computer with upstream’s is');
  assert.deepStrictEqual([Fork.phones('3.4.1-fork.1'), Fork.phones('3.3.5'), Fork.phones('3.4.1-beta.1'), Fork.phones('')], [Fork.UPSTREAM, '3.3.5', '3.4.1-beta.1', '']);
  console.log('fork: ok');
})().catch((e) => { console.error(e); process.exit(1); });
