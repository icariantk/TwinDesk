// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What makes this TwinDesk the plugin fork's and not upstream's (docs/fork.md):
//   REPO          where its own releases are: updates come from there (shared/updates.js), never from
//                 upstream's, which would put a TwinDesk without its plugins in its place
//   UPSTREAM      upstream's version it's built on, set at each merge (shared/test/fork.js checks it)
//   phones(v)     the version of the phones' apps that goes with version v. A fork's version is
//                 <version>-fork.<n>; the phones' apps are upstream's, so for them it's UPSTREAM.
'use strict';

const REPO = 'icariantk/TwinDesk';
const UPSTREAM = '3.4.0';
const isFork = (v) => /^\d+\.\d+\.\d+-fork\.\d+$/.test(String(v || ''));
const phones = (v) => (isFork(v) ? UPSTREAM : v);

module.exports = { REPO, UPSTREAM, isFork, phones };
