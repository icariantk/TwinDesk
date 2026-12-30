# This fork, and upstream

[InukaAsith/TwinDesk](https://github.com/InukaAsith/TwinDesk) is upstream. This fork adds the plugin host, the
features moved into plugins, the Agent and Computer use. It has to go on working on its own, whatever upstream takes.

| Branch | What it holds | Rule |
|---|---|---|
| `main` | upstream's `main`, exactly | only pulled, never committed to |
| `twindesk-plugins` | the fork (the default branch) | tested work only; builds and installs come from here |
| `merge-<version>` | the fork with a newer `main` merged in | tried on one computer, merged into `twindesk-plugins`, deleted |
| `pr-<what>` | one small change for upstream | cut from `main`, never from the fork's branches |

`fork-main-before-2026-12-22` is the tag where `main` stopped being the fork's branch.

## Taking upstream's work

1. `git fetch origin && git push fork origin/main:main`: a plain push. If it's refused, something was committed to
   `main`: move it to a branch of its own first, don't force it.
2. `git switch -c merge-<version> fork/twindesk-plugins && git merge main`, soon after each upstream release, or before it
   to have it sooner. A merge, not a rebase: it keeps what was solved before.
3. Conflicts:
   - ours is the base: `shared/plugin-host.js`, `plugin-model.js`, `docs/plugins.md`, `shared/test/plugins.js`;
   - upstream's as it is: `shared/plugin-store.js`;
   - upstream's `shared/ui-plugins.js` (what plugins add to the window) is `shared/ui-plugin-adds.js` here, as that name is
     our Plugins page: its changes go there;
   - upstream's as they are, with small additions of ours: `shared/plugin-services.js` (`runs`, `hubOn`), `plugin-windows.js`,
     `plugin-control.js`, `plugin-computer.js`, `ui-live-cards.js` (a feature that's a plugin here has its state in `plugins.state`), `plugin-watch.js`, `plugin-phonewindow.js`, `plugin-rows.js`, `plugin-page-preload.js`, `plugin-confirm.*`,
     `plugins-window.css` (the question's look), `plugin-screen.js` (an added plugin's `ctx.screen`; our own plugins' is
     `shared/plugin-shots.js` here; both are asked for through `shared/plugin-asks.js`, not upstream's `grants`);
   - upstream's files of a feature that's a plugin here, at their place in it: `callsound*` and `preload-callsound.js` in
     `shared/plugins/calls/`, `smsmanage.js` in `shared/plugins/messages/`; `shared/callwin.js` stays out;
   - upstream's window tests of such a feature: the plugins' window scripts and `plugins.state` put in, as
     `shared/test/calls-window.js` does;
   - an iPhone over Bluetooth (`shared/ancs*.js`, each main's `ancs` and `ancsCalls`) is upstream's as it is, in the app itself;
     only its call window is the Calls plugin's (hook `iphoneCall`, event `callsPlugin`), and its Calls and Messages pages
     are in those plugins' `ui.js`, gone while they're off. The ring, `shared/callring.js`, stays in `shared/`;
   - `shared/plugin-input.js`, `plugin-peer-files.js` and their tests are ours (upstream has them from us);
   - plugins' pages on phones (`shared/plugin-phone.js`) and streams (`plugin-stream.js`) are upstream's; our host calls them
     (`_phones()`, `plugin-frame.js` registers both schemes at once);
   - `shared/phoneout.js` (dragging out of Photos and Phone Files, playing a phone's video) is upstream's, run by our smaller
     `phonehub.js`, only while the plugin of that page runs; the pages' side is in those plugins' `ui.js`;
   - Flick (`shared/flick*.js`) is upstream's; its throw follows the Files plugin (`flickThrow` in `shared/files-gate.js`);
   - Flick (`edgeflick`) and File Shelf (`fileshelf`) are modules here too (General › Modules), each off by itself, and both
     off with the Files plugin;
   - TwinDesk Web's new parts (`shared/web/pluginnet.js`, `appsbus.js`) are upstream's: our host takes its devices
     (`attachWeb`) each time the TwinDesk Web plugin turns on; a web device is one only for plugins' phone pages;
   - upstream's `shared/disconnect-alerts.js` is `shared/plugins/notifications/disconnect.js` here, `shared/drop.js` is
     `shared/plugins/drop/room.js`: git matches them only sometimes, so check both after a merge;
   - `shared/notifpop.js`: our one wiring for every popup, with upstream's rule in it (an act, a reply or a dismiss that
     answers false keeps the window);
   - a plugin's flick scene on the phones (`drawn` in `ctx.flick`'s host part) goes through our host's `_phones()`;
   - Arabic, Persian and Korean came whole from upstream: our own texts are in English there;
   - packages (`tools/join-scripts.js`, `make-apppack.js`, upstream's): the window's scripts are joined into a few files, all but
     `shared/plugin-ui.js` (`ALONE`), which finds the plugins' window scripts by its own address. From source nothing shows
     if that breaks: try a built package after a merge;
   - upstream's Controller module and page (`shared/ui-pads.js`) are the Controller sharing plugin's here;
   - the phone's Gamepad page (in `shared/ui-remote.js`) is upstream's, in the Remote module; the title bar (`shared/ui-titlebar.*`,
     `titlebar-main.js`) too, with our device bar under it;
   - this computer's network adapters come from upstream's `shared/ifaces.js`, in our discovery and multicast DNS as well;
   - an Android TV sees this computer's camera through the `camera` service's link in each main (`camTv`);
   - `Store.unzip` (`shared/plugin-store.js`) is async: `shared/plugin-shop.js` waits for it;
   - texts upstream has in no language yet are listed in `shared/test/i18n-untranslated.json`;
   - stays out: `shared/plugins-app.js`, `plugins-window.js` and `.html`, `plugins-preload.js` (a second host and its window),
     and the Plugins entry above General (`UI.pluginsWindow` in `shared/ui-arrange.js`);
   - translations: entry by entry, upstream's wording where it changed or added one.
4. Upstream's changes to a feature that's a plugin here go into that plugin (`shared/plugins/<id>/`), and what a store
   plugin's `ctx` gains goes into our host.
5. `UPSTREAM` in `shared/fork.js` is the version merged (`shared/test/fork.js` fails until it is).
6. The tests, a build, a few days on one computer; then into `twindesk-plugins`, and the other computers.

A Full KVM build for Linux needs GStreamer's and PipeWire's headers (`linux/kde`, moving windows from KDE Wayland). On a
computer without GStreamer: `TWINDESK_NO_KDE=1 TWINDESK_EDITION=full-kvm npm run dist`, without that feature.

## Sending work to upstream

The plugin system's own plan, what was done and what is missing: [plugins-one-version.md](plugins-one-version.md).

Tried in the fork first, then only that change on a `pr-<what>` branch from `main`, tested there again. Fixes as small
pull requests; general plugins to the [store](https://github.com/InukaAsith/twindesk-plugins). When upstream takes one, it comes back
through `main`: the merge keeps upstream's version of it.

## Versions and updates

- `<version>-fork.<n>`: 3.4.1-fork.1, then -fork.2; the next upstream release merged starts its own, once
  it's higher (3.4.0 came into 3.4.1-fork.5: 3.4.0-fork.1 would look older than what's installed). A name of our own,
  as upstream may use the plain one.
- Update checks ask this fork's releases (`REPO` in `shared/fork.js`), never upstream's.
- A release here needs a tag `v<version>-fork.<n>` and the builds as its files; not a pre-release, or the check doesn't
  see it. Publishing one starts `.github/workflows/winget.yml`, upstream's: switch that workflow off first.
- The phones' apps are upstream's: `UPSTREAM` is the version they're held against and downloaded from.
