# Plugins

A plugin is a feature in a folder: a `twindesk-plugin.json` saying what it is and what it needs, and a
`.js` file that TwinDesk runs on the computer. New features can be written this way without touching
the apps' `main.js`, `settings.js`, `ipc.js` or window pages. The same plugin runs on the Mac, Windows
and Linux, alone or in Multi-device, and talks to the same plugin on your other computers.

The design and the road from here are in [plugins-proposal.md](plugins-proposal.md). This page is the
part that's built.

| Part | File |
|---|---|
| What a plugin may ask for, which systems give it, the checks on a manifest, its settings and its page | `shared/plugin-model.js` |
| Finding, running and stopping plugins; their messages; the Plugins page's actions; the Local API | `shared/plugin-host.js` |
| The Plugins page and each plugin's page | `shared/ui-plugins.js` |
| Upstream's capabilities and what a plugin adds to the window | [below](#upstreams-plugins-340) |
| The plugins that come with TwinDesk | `shared/plugins/<id>/` (today: `ping`, the example; `computer-use`, [computer-use-plugin.md](computer-use-plugin.md); `agent`, an AI agent inside TwinDesk, [agent-plugin.md](agent-plugin.md)) |
| Tests | `shared/test/plugins.js` |

## Where they live

- **Bundled:** `shared/plugins/<id>/` in the app. Off unless its manifest says `"default": true`.
- **Added by the person:** `<TwinDesk's folder>/plugins/<id>/` (Plugins › Add plugins › Install a
  plugin copies a folder there; Open shows it). Always off until switched on. A bundled plugin's id
  can't be taken by an added one.
- **What's on, and the settings:** `<TwinDesk's folder>/plugins-host.json`. A plugin's own files go in
  `ctx.dataDir()` (`<TwinDesk's folder>/plugin-data/<id>/`).

A plugin has two switches. **Enabled**, on the Plugins page, puts its page in the sidebar; disabled, the
page goes and the plugin stops. **On**, the switch on its own page, runs it, and only works while it's
enabled. A plugin without a page has only the first, which then switches it on as well. (A plugin that
was on before there were two counts as enabled.) `act({do: 'enable'})` is the Plugins page's switch;
`act({do: 'set'})` is the page's, and on enables it too.

Switching a plugin on or off takes effect at once. Pages are registered when the window loads, like every
page, so when the set of plugin pages changes (a plugin with a page installed, received through the mesh,
loaded by the Agent, or removed) the window loads again with the new list (`onPages` in
`shared/plugin-host.js`). A folder copied in by hand shows after a restart.

## The plugin store, and plugins made for upstream's TwinDesk

Upstream's TwinDesk (3.4.0 on) runs plugins too, with a runner made from an early version of this one and a
[store](https://github.com/InukaAsith/twindesk-plugins). The manifest and the messages between computers are the
same, so its plugins run here, and talk to the same plugin on a computer with upstream's TwinDesk.

- **Plugins › Plugin store** (`shared/plugin-shop.js`): *Browse* asks for the list, never before. The checks are
  upstream's own file, `shared/plugin-store.js`: the list's Ed25519 signature, no list older than the last one seen,
  and each download's SHA-256. What a plugin asks for is said before *Install* and, if a new version asks for more,
  before *Update*; the host refuses anything beyond that. One from the store is on once installed.
- **Updates** are looked for only when something came from the store and *Check for updates* is on. Nothing updates by itself.
- A plugin of the same name that comes with TwinDesk, or that you added, isn't offered or replaced.
- A `.tdplugin` file (*Load a plugin*) is installed like a folder: off, and without updates.
- **The settings file is our own** (`plugins-host.json`). Up to 3.4.0 it was `plugins.json`, the name upstream uses for a
  file with another shape. The first start takes over what's there, ours or upstream's, leaves it as it was and keeps
  a copy (`plugins.json.before-3.4.1`), so going from one TwinDesk to the other loses nothing.
- **Kept in step with upstream:** `plugin-store.js` is taken as it is at each merge, `shared/plugins-app.js` and
  `plugins-window.*` (its window and loader) aren't: two hosts would run the same plugins twice. When upstream's `ctx`
  gains something, ours gets it too; `shared/test/plugin-shop.js` runs a plugin that uses each of those.

## What a plugin carries

A plugin carries its files as what they are, under their real names:

- **Code and data as text**, any ending: `.js`, `.json`, `.html`, `.css`, `.md`, and the scripts it runs
  (`.py`, `.cs`, `.ps1`, `.sh`, `.swift`, `.applescript` …). A script is shown to the person on the Plugins page
  ("Programs it carries"), with its language. A plugin that carries one, or whose code requires
  `child_process`, asks for `exec` in `needs`.
- **Pictures, sounds and fonts** as the real files (`png`, `jpg`, `gif`, `webp`, `ico`, `wav`, `mp3`, `ogg`,
  `woff`, `woff2`, `ttf`, `otf`): `assets/cat.png`, loaded by `main.js` from `ctx.dir` or by `page.html` with
  `<img src="assets/cat.png">`. The Agent writes them with `plugin_write` and `encoding: "base64"`; the first
  bytes must match the ending.
- **Never** compiled programs (`.exe`, `.dll`, `.so`, `.dylib`, `.node` …): nobody can read them. Carry the
  source and build or run it at run time (C# through PowerShell's `Add-Type`, Python with `python3`).
- **Never in disguise**: no code renamed `.txt` (`helper.py.txt`), no picture kept as base64 text. The check
  (`plugin_check`) says so in `notes`, and the review fails it.

`shared/plugin-filetypes.js` decides what a file is (by its ending and its first bytes). The Agent's `plugin_write`
and `plugin_read` follow it; the check (`ctx.plugins.check`) lists the programs, refuses a plugin that runs
programs without asking for `exec`, and gives `notes` on files in disguise. The person's plugins show their
programs on the Plugins page, and one received through the mesh that brings programs it didn't carry before says
so in a notification.

## Capabilities, and which systems give them

A plugin lists what it can't work without in `needs`, and what it uses when it's there in `wants`. It
gets exactly those in its `ctx`: anything it didn't ask for isn't there (`ctx.notify` is `undefined`
unless it asked for `notify`). The Plugins page shows the list in plain words.

| Capability | In ctx | Mac | Windows | Linux | Android, iPhone, TV, Web |
|---|---|---|---|---|---|
| `peer` | `ctx.peer` — the same plugin on the other devices | ✓ | ✓ | ✓ | — |
| `remote` (with `peer`) | `ctx.remote`: `on(op, fn(data, from))`, `allowed(device)`, `onRevoke(fn(device))` — what only the devices allowed here may ask for (below, Tools for agents, and other devices) | ✓ | ✓ | ✓ | — |
| `page` | a sidebar page (set by `page` in the manifest) | ✓ | ✓ | ✓ | — |
| `notify` | `ctx.notify(title, body, onClick)` | ✓ | ✓ | ✓ | — |
| `open` | `ctx.open(url or absolute path)` | ✓ | ✓ | ✓ | — |
| `files` | `ctx.pickFiles()` → paths | ✓ | ✓ | ✓ | — |
| `clipboard` | `await ctx.clipboard.read()`, `.write(text)` | ✓ | ✓ | ✓ | — |
| `localApi` | its `ctx.handle()` ops answer `POST /v1/plugins/<id>/<op>` | ✓ | ✓ | ✓ | — |
| `net` | declared only: the network through Node | ✓ | ✓ | ✓ | — |
| `exec` | declared only: running programs through Node | ✓ | ✓ | ✓ | — |
| `input` | `ctx.input`: `move`, `click`, `drag`, `wheel`, `keys`, `type`, `releaseAll` (desktop points). **A plugin you add asks first** ([Asking first](#asking-first)); one that comes with TwinDesk has its own switches. Refused while mouse and keyboard sharing drives or is driven here, or someone used this computer's own mouse or keyboard in the last second | — (not yet) | ✓ | ✓ (Wayland: no `type`) | — |
| `windows` | `ctx.windows`: `list`, `front`, `focus`, `place`, `close`, `launch` — **only plugins that come with TwinDesk** | — (not yet) | ✓ | ✓ (X11) | — |
| `accessibility` | `ctx.ui`: `tree(windowId)`, `at(x, y)`, `act(rid, action, value)`, `status()` / `enable(on)` (Linux) — the controls of apps (UI Automation, the Mac's accessibility, AT-SPI) — **only plugins that come with TwinDesk**; `act` refused as input is | ✓ | ✓ | ✓ (AT-SPI with python3 and PyGObject; no positions on Wayland) | — |
| `screen` | see [screen](#screen): a picture of this computer's screen, **once the person allows it**. Plugins that come with TwinDesk have their own form: `ctx.screen.displays()`, `.capture({display, rect, maxSide, format})`; `ctx.image.size()`, `.diff()` | ✓ | ✓ (with Screen Recording allowed) | ✓ (Wayland: an installed tool, every display in one picture) | — |
| `power` | `ctx.power.awake(on)` (the display stays on while any plugin holds it; let go when it stops), `.onLock(fn(how))` (this computer locked: powerMonitor, and logind's LockedHint on Linux), `.lock()` → Promise — **only plugins that come with TwinDesk** (shared/plugin-power.js) | ✓ | ✓ | ✓ | — |
| `messages` | `ctx.wire`: TwinDesk's own messages of the prefixes in the manifest's `messages`, to and from every connected device, of any version: `on(type, fn(msg, from))`, `send(to \| '*', {t, …})` → count — **only plugins that come with TwinDesk** (features moved out of the app keep their wire format) | ✓ | ✓ | ✓ | — |
| `devices` | `ctx.devices`: `list()` → `[{id, name, os}]` every connected device, of any TwinDesk (phones too); `known()` → `[{id, name, os, online}]` every device known here (Multi-device: through another one, or not there now); `onChange(fn)` (one came or went), `onUp(fn(id))`, `onDown(fn(id))` (devices already connected when the plugin starts come as `onUp` too); `actions(fn() → {deviceId: [action]})`: buttons on devices' rows in Overview › Paired (below); `retry()`: reach paired devices again now (one just woke up); `peer(id)` → `{id, name, os, online, app, plugins: {id: {v, state}}}` (app: `plugins`, `older`, `phone` or `unknown`: what that device said of its plugins); `pair(id)` → `{mode, here, there, ok, fix}`: whether this plugin works with that device now and what would fix it (below, Devices and pairs) | ✓ | ✓ | ✓ | — |
| `network` | `ctx.network`: `interfaces()` → `[{name, address, netmask, broadcast, mac}]` (IPv4, not internal), `address()` (the one TwinDesk gives out first), `macs()` (shared/plugin-network.js) | ✓ | ✓ | ✓ | — |
| `deck` | `ctx.deck`: actions and widgets on the Deck (below): `kind(k, {run, after})`, `state(key, {want, get})`, `widget(what, {run})`, `caps(fn)`, `refresh()` (shared/deck-ext.js) | ✓ | ✓ | ✓ | — |
| `electron` | `ctx.electron`: Electron itself, for windows of its own (the AirPlay receiver's) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `hooks` | `ctx.hooks.provide(name, fn)`: answers a named place in TwinDesk's own code (shared/app-hooks.js: `airplayTarget`, `fileReceived`, `cameraFrom`, `terminalUnit`, `hubBackup`, `callSound`, `callMute`, `callSoundView`, `callSoundDo`) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `app` | `ctx.app.service(name)`, `ctx.app.ready(name)` → Promise: what only the app's main has, served by name (shared/app-hooks.js: `iphones`, `hud` {show(kind, {key, vars})}, `rezume`, `phones` {link(), set?(), a2dp?()}, `gamepad` {loadPad?(), lane?(id)}, `camera` {on(), link?, peerName?(), hub?}, `phoneLink` {link(), adb(), cableSerial(id), winHelper? (Windows), receiver(), hubState(), policy(), folders(), callSound(), unasked()}, `terminal` {link | server (the Mac), hub?, names?, ps? (Windows), scopedPeer? (the Mac, Multi-device)}) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `settings` | `ctx.appSettings(section)`: a section of the app's own settings, kept there (pairs sync them): `get()` the live section, `set(partial)` through the app's own checks (saved, pushed), `save()` as it is, `onChange(fn)` when something else changed it (a pair, or the app's own page whose switch the plugin's feature hangs on) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `pairs` | `ctx.pairs`: Multi-device's two-way switches, one per pair of devices (shared/consent.js): `get(id, feature, dir)` that pair's switch (out: this computer's feature there, in: that device's here), `onChange(fn(id))`. One-to-one it's null: the one pair's switches are the app's settings (`ctx.appSettings`) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `plugins` | `ctx.plugins`: the person's own plugins, for the Agent making them (docs/agent-plugin.md, Making plugins): `dir()`, `list()`, `get(id)` (state, error, ops, last log lines), `check(id)` (the folder as it would load), `reload(id, on)` (loaded afresh, on or off) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `tray` | `ctx.tray.items(fn() → [{label, click}])`: items in TwinDesk's tray (the menu bar's on the Mac), read each time the menu is made | ✓ | ✓ | ✓ | — |
| `helper` | `ctx.helper.request(op, args, ms)`: one of TwinDesk's native helper's ops, only those the manifest's `helper` names — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `shell` | `ctx.shell`: `run(file, args)` → stdout (no shell); `admin(script)` → `sh -c` as root after the system's password prompt (Linux: pkexec, Mac: osascript), rejects `cancelled` when declined; `ps(file.ps1, params, {admin})` (Windows: a script of its own folder, elevated with one UAC prompt) — **only plugins that come with TwinDesk** (shared/plugin-shell.js) | ✓ | ✓ | ✓ | — |

A capability marked first-party (`windows`, `accessibility`, `power`, `messages`, `shell`, `helper`, `electron`, `hooks`, `app`, `settings`) is never given to a plugin added
by hand, whatever it asks: the Plugins page says "Only plugins that come with TwinDesk can use: windows".

### Asking first

`input` gives an added plugin nothing until the person at the computer says yes (`ask` in `CAPS`, `shared/plugin-asks.js`).
Its first call opens TwinDesk's own question: **Deny**, **Allow once** (that one call), **For an hour**, **Always allow**. The
answer can be changed or taken back at any time under Permissions, with the plugin on the Plugins page or on its own page.

```js
await ctx.input.click(400, 300, { why: 'To press Play in your music app' }); // also button: 'right', count: 2
await ctx.input.keys('Ctrl+S');
await ctx.input.type('Hello');
```

| Call | |
|---|---|
| `move(x, y, {why})` `click(x, y, {button, count, why})` `drag(x0, y0, x1, y1, {button, why})` | desktop points; not on the Mac yet |
| `wheel(dx, dy, {why})` | lines, at most 100 |
| `keys('Ctrl+S', {why})` | pressed together, then let go |
| `type(text, {why})` | at most 20000 characters; not on Wayland |
| `can()` | `{pointer, keys, type, why}`: what this computer can do, and why not now |
| `allowed()` `onAllowed(fn(how))` | `'ask'`, `'hour'`, `'always'` or `'no'`; `fn` hears it change, an hour's end too |

- Each call is a promise. It throws `not allowed` after a no, and for 30 seconds after one there is no new question.
- `why` is shown as the plugin's reason, in 200 characters at most. The rest of the question is TwinDesk's.
- **Never on TwinDesk itself:** calls throw while one of its windows has the focus or a question is open, and for a point
  where one of its windows is. Otherwise a plugin allowed once could press Always allow. Wayland doesn't say where windows
  are, so there the pointer is refused while any window of TwinDesk's is open.
- While another computer's mouse and keyboard are used here, it works the same: that's the same person. While this computer
  drives another one it's refused, without a question.
- After a yes it waits (at most 10 seconds) until the person's hands are off the mouse and keyboard and TwinDesk's window is
  no longer in front, so there is time to go to the app it's for.
- Taking the permission back or turning the plugin off stops an action halfway, and lets go of what it held down.
- Plugins run inside TwinDesk with Node's full access, so this keeps an honest plugin to what you allowed. It isn't a sandbox
  against a hostile one.

The systems and their capabilities are `SYSTEMS` in `shared/plugin-model.js`. A plugin that needs
something a system doesn't give says so on the Plugins page and can't be switched on there. Phones,
TVs and TwinDesk Web don't run plugins (iOS can't load code at all); a plugin's
`ctx.peer.devices()` lists them with `has: false`.

**Not a sandbox yet.** A plugin runs in TwinDesk's own process, so `net` and `exec` are declared, not
enforced, and a plugin could `require()` anything. That's why added plugins stay off until switched
on, and why the Plugins page warns. Running each added plugin in its own process is the next step
(proposal, step 6); the `ctx` API is shaped so that plugins won't need to change for it.

## The manifest

```json
{
  "id": "ping",
  "name": "Ping",
  "version": "1.0.0",
  "description": "How long a message takes to reach each of your devices and come back.",
  "author": "TwinDesk",
  "homepage": "https://github.com/…",
  "engines": { "api": 1, "twindesk": ">=3.3.0" },
  "platforms": ["mac", "win", "linux"],
  "main": "main.js",
  "needs": ["peer", "localApi"],
  "wants": ["notify"],
  "page": { "title": "Ping", "icon": "link", "desc": "One line under the page's title." },
  "settings": [
    { "key": "every", "type": "number", "label": "Ping every (seconds)", "hint": "0: only when you press Ping now", "default": 0, "min": 0, "max": 3600 },
    { "key": "alert", "type": "bool", "label": "Tell me when a device stops answering", "default": false }
  ]
}
```

| Field | |
|---|---|
| `id` | 2–40 lowercase letters, digits and dashes, starting with a letter. Its messages, settings and page are keyed by it |
| `version` | `1.2.3` (a pre-release suffix is allowed) |
| `engines.api` | the plugin API it was written for; a TwinDesk with another one refuses it (now `1`) |
| `engines.twindesk` | `>=3.3.0`, or `>=3.3.0 <4`; anything else is refused |
| `platforms` | `mac`, `win`, `linux` (default all three) |
| `main` | a `.js` file inside the folder (default `main.js`) |
| `needs`, `wants` | capabilities, above. A `page` adds `page` to `needs` |
| `page` | `title`, `desc`, `icon` (one of `ICONS` in `plugin-model.js`; else `apps`) |
| `tools` | tools for AI agents (MCP): `[{op, description, input, remote}]`. `op` is one of its `ctx.handle()` ops, `input` a JSON Schema object of its arguments, `remote: true` lets other devices of the mesh call it here (only those the person allowed, below). Adds `localApi` to `needs` |
| `shortcuts` | keys that run its ops from anywhere on the computer: `[{op, label, keys?, device?}]`. `op` is one of its `ctx.handle()` ops, `label` its name in Plugins › Keyboard shortcuts, `keys` a default (an Electron accelerator such as `Control+Alt+D`; held only for a bundled plugin, one added by hand gets a key when the person gives it one), `device: true` when the person picks the device it goes to. The op gets `{device: id or '' (none picked), by: 'shortcut'}`; an answer `{ok: false, why}` is shown in a notification |
| `settings` | `bool`, `text` (`max`, `secret`), `number` (`min`, `max`), `choice` (`options: [{value, label}]`); each with `key`, `label`, `hint`, `default` |
| `default` | bundled plugins only: on until the person switches it off |
| `messages` | bundled plugins only: the prefixes of TwinDesk's own messages it owns (`["lock"]`: `lock.*`). Adds `messages` to `needs`; no two plugins may own the same one |
| `helper` | the native helper's ops it calls (`["deckMediaCtl"]`). Adds `helper` to `needs` (first-party) |
| `ui` | bundled plugins only: its window scripts and styles (`["ui.js", "ui.css"]`), loaded while it's enabled (below) |
| `pair` | what it needs on another device to work with it: `"both"` (itself there too: Clipboard), `"one"` (this side is enough), `"none"` (no other device; the default), or `{mode?, with?, devices?}`: `with` another plugin there instead (Share screen needs Receive screen), `devices` `"phones"` or `"computers"` (who it's for; `"all"` by default). The device bar, plugin pages and `device_plugins` read it (below, Devices and pairs) |
| `places` | the app's pages it adds to or takes from (`["deck"]`): they light up in the sidebar when it's turned on or off (a window script can say so too: `TdPlugin(id).places([...])`). Its own page lights up anyway. A bundled plugin must have one of the three (shared/test/ui-plugin-moves.js) |
| `schemes` | bundled plugins only: links of these kinds `ctx.open` opens too (`["spotify"]`); otherwise web pages and files only |

A bundled plugin's text (name, description, labels, hints, card titles) is translated like the rest of
TwinDesk: add its strings to `shared/lang`. A plugin added by hand is shown as written.

**A feature moved out of TwinDesk** (proposal, 2.1) exports `migrate(old, {dataDir})` next to `activate`:
the first time it runs, with no settings of its own yet, it gets TwinDesk's own settings (`settings.json`)
and returns its values; data that isn't a setting goes in its `dataDir()` (the app's folder is `appDir`), and
`$enabled: false` keeps it off when it was a module switched off in General › Modules (`shared/plugins/power`:
`app.keepAwake` → `awake`, `wake.peers` → `wake.json`).

A `secret` text setting (a password, a token) is kept sealed in plugins-host.json by the system's keychain
where Electron has one (shared/seal.js); the plugin reads it in the clear, the window never sees it.

Settings are drawn for you: on the plugin's page (where its page doesn't place them itself), or on the
Plugins page for a plugin without one. Values are checked against the definition every time they're
saved or read; a `secret` text is never sent to the window.

## The code

```js
exports.activate = (ctx) => {
  ctx.peer.on('ping', (d, from) => ({ pong: Date.now() }));          // a question from another device: the answer
  ctx.handle('now', async (args) => {                                   // a page button, or POST /v1/plugins/ping/now
    const d = ctx.peer.devices().find((x) => x.has);
    return d ? ctx.peer.ask(d.id, 'ping', {}) : null;
  });
  ctx.page(() => [{ title: 'Devices', rows: ctx.peer.devices().map((d) => ({ label: d.name, value: d.has ? 'on' : 'off' })) }]);
  const stop = ctx.every(60000, () => ctx.refresh());
  return { dispose() { /* close what isn't a ctx timer or handler */ } };
};
exports.deactivate = () => {}; // optional, as is dispose
```

`activate` may be `async`. If it throws, or its promise fails, the plugin is stopped and the error is
shown on its page. Switched off, the host runs `dispose()`, `deactivate()` and `ctx.onStop()`
functions, clears its timers and forgets its handlers.

### ctx

| | |
|---|---|
| `ctx.id`, `ctx.version`, `ctx.dir` | its id, version and folder |
| `ctx.system` | `{os: 'mac' \| 'win' \| 'linux', mesh, version, api, id(), name(), language()}`: `id()` and `name()` are this device's, `language()` the app's |
| `ctx.can(cap)` | whether it has a capability here (for `wants`) |
| `ctx.log(...)` | into TwinDesk's log, as `[plugin <id>]` |
| `ctx.dataDir()` | its own folder for files, made on first use |
| `ctx.settings()`, `ctx.save({key: value})`, `ctx.onSettings(fn(values))` | its settings |
| `ctx.secret.get(key)`, `ctx.secret.set(key, text)` | a password or token it got itself, sealed by the system's keychain, never in a view (`''` when none; set `''` to forget) |
| `ctx.openPage()` | TwinDesk's window on its own page (a page, or `notify`) |
| `ctx.handle(op, fn(args) → value)` | an action: the page's buttons, `/v1/plugins/<id>/<op>` with `localApi` |
| `ctx.page(fn() → cards)`, `ctx.refresh()` | its page, read again with every state push; refresh() pushes now |
| `ctx.stream(fn(what) → {size, type, read(at, length)})` | bytes for its own pages as they ask for them, in windows and contributed pages (`page.html`'s frame can't): see [Streams](#streams) |
| `ctx.state(fn() → value)` | its part of the window's state, `state.plugins.state[id]`, read with every push: what its window scripts draw |
| `ctx.toWindow(m)` | a bundled plugin with window scripts: a message (`{t, …}`) to them, heard with `TdPlugin(id).on(t, fn)`; for answers that stream in (the phone's texts), not state |
| `ctx.t(text, vars)` | in the app's language (a bundled plugin's words are in shared/lang; another's are only filled in) |
| `ctx.every(ms, fn)`, `ctx.after(ms, fn)` → cancel | timers stopped with it (every: at least 250 ms) |
| `ctx.onStop(fn)` | run when it's switched off or TwinDesk quits |
| `ctx.bin(data, buffer, mime)` | an answer with bytes (a picture): from `ctx.handle()` or `peer.on()`; arrives as `{data, bin, mime}`, in MCP as an image. At most 16 MB, in 128 KB pieces; through Bluetooth at most 64 KB |
| `ctx.onRevoke(fn(device?))` | the person here took back a device's permission, or pressed Stop: let go of what it was doing |
| `ctx.deviceName(id)` | a device's name (a handler's second argument is the calling device's id; none on this computer) |
| `ctx.peer.devices()` | `[{id, name, os, has, version}]` every connected device; `has`: the plugin is on there |
| `ctx.peer.send(to, op, data)` → count | to a device id, or `'*'` (every device that has it) |
| `ctx.peer.ask(to, op, data, ms?)` → Promise | the other side's `peer.on(op)` return value, or its error; 10 s by default |
| `ctx.peer.on(op, fn(data, from))`, `ctx.peer.onChange(fn)` | its messages; devices or their plugins changed |
| `ctx.peer.sendFile(to, op, pathOrBuffer, {data, name, onProgress, signal})` → Promise | a file of up to 4 GB to the plugin on that device: its `onFile` handler's return value, or why it didn't get there. See Files between computers |
| `ctx.peer.onFile(op, {max, accept, onProgress}, fn(file, from))` | receive them: `file` is `{path, name, size, data}` |
| `ctx.notify`, `ctx.open`, `ctx.pickFiles`, `ctx.clipboard` | with their capabilities |

`op` names: a letter, then letters, digits, `_`, `.`, `-` (up to 64). A message's `data` is JSON, at most
256 KB.

### Files between computers

With `peer`, for anything bigger than a message (`shared/plugin-peer-files.js`):

```js
const stop = new AbortController();
const d = ctx.peer.devices().find((x) => x.files);  // it has the plugin on, and its TwinDesk takes files
await ctx.peer.sendFile(d.id, 'photo', '/path/to/photo.jpg', {
  data: { note: 'abc' },                            // JSON that goes with it
  onProgress: ({ sent, size }) => {}, signal: stop.signal,   // stop.abort() cancels
});

ctx.peer.onFile('photo', { max: 50e6, accept: ({ name, size, data }, from) => size > 0 }, async (file, from) => {
  await fs.promises.rename(file.path, path.join(ctx.dataDir(), 'photo.jpg'));   // keep it: move it
  return { saved: true };                           // what sendFile gives at the other end
});
```

- The file goes from disk to disk in small pieces, and the handler runs only once all of it is there and its
  SHA-256 matches. It's deleted after the handler, unless the handler moved it.
- `max` is 100 MB unless said (4 GB at most). `accept` may ask the person first; false or an error refuses.
- `file.name` is safe to save under, but it's what the other computer said: don't overwrite by it.
- A plugin's files for one computer go one after another. Other messages get through meanwhile, a little slower.
- It ends with an error when the person sets either computer to *Not allowed*, the connection goes, the plugin is
  turned off, or nothing moves for 30 s. It doesn't resume: send it again. Through Bluetooth at most 64 KB.

### Streams

For a song or a film that isn't in the plugin's folder, or is on another computer (`shared/plugin-stream.js`):

```js
ctx.stream((what) => {                              // 'song/abc': whatever comes after the plugin's id in the address
  const s = songs.get(what.slice(5));
  return s && { size: s.size, type: 'audio/mpeg', read: (at, length) => s.bytes(at, length) };   // a Buffer, or its Promise
});
```

A contributed page's html or a `ctx.window` plays it with `<audio src="td-stream://<plugin's id>/song/abc">` (also
`<video>` and `<img>`). A page with a policy of its own needs `media-src td-stream:` in it.

- It's asked for at most 256 KB at a time, and only as the page takes them. Jumping ahead (Range) works. `read` may give
  less than asked, never none.
- `type` is `audio/…`, `video/…` or `image/…`. null, or an error: the page gets an error.
- Only the plugin's own pages reach it, while it's on. An older TwinDesk has no `ctx.stream`: look before using it.
- From another computer, `read` can `peer.ask` for the piece: base64 of 180000 bytes fits an answer.

### The page

A plugin's page is data, not code: the window draws it with its own parts (`TdPlugins.page()` keeps it
to these shapes, text only). Tabs: a card may name its `tab`; cards with tabs are shown one tab at a time
under a tab bar (the window's own Other devices and Settings cards in the last). A row may have up to three
`buttons` instead of one; a button may ask first (`confirm: 'Delete it?'`, Cancel runs nothing) and switch to
a tab once it ran (`tab: 'Chat'`). Tested in `shared/test/plugin-page-tabs-window.js`.

```js
[
  { title: 'Devices', note: { kind: 'info' | 'good' | 'warn' | 'bad', text: '…' }, rows: [
    { label: 'Gaming PC', hint: 'win', value: '2 ms', kind: 'good' },        // a value on the right
    { label: 'Ping all', button: { label: 'Ping now', op: 'now', args: {}, primary: true } }, // calls ctx.handle('now')
    { setting: 'every' },                                                    // one of its settings, here
    { label: 'Let the other computer wake {me}', vars: { me: 'nitro' },      // a switch: ctx.handle('wakeOn') gets {on}
      toggle: { on: true, op: 'wakeOn', disabled: false } },
  ], hide: ['key'] },             // settings that don't apply now: not drawn, not even under Settings
]
```

`vars` fill `{names}` in a row's label, hint and value. A bundled plugin's text is translated first, so
`{me}` stays a name, not part of the sentence to translate.

A card may be a chat instead (the Agent plugin's page): the window keeps it while the page is open and
changes it in place, so what's being written, the scroll and the opened steps stay.

```js
{ chat: {
  status: { text: 'Claude · ready', kind: 'good' },          // a line on top
  messages: [
    { from: 'you', text: 'What’s on my mesh?', at },         // you | agent | step | error | note
    { from: 'step', label: 'Mesh devices', sub: 'nitro', state: 'ok', detail: '{…}', result: '…', at },
    { from: 'agent', text: 'Two computers:\n- nitro\n- Ryzen9', at }, // **bold**, `code`, lists, ``` blocks
  ],
  send: { op: 'run', arg: 'prompt', placeholder: '…' },     // the box: ctx.handle('run') gets {prompt}
  busy: { text: 'Working · 12 s' }, stop: { op: 'stop', label: 'Stop' }, // while busy, Send is Stop
  disabled: 'Install it first.',                              // the box is off, and says why
  actions: [{ label: 'New conversation', op: 'reset' }], suggestions: ['…'], empty: { title, text },
  link: { op: 'open' },                                       // a link clicked in a message: ctx.handle('open') gets {url}
} }
```

So a plugin can't put HTML or script in the window, and the same page could later be drawn by a phone.

### Its own HTML page (`page.html`)

`"page": { "title": …, "html": "ui/index.html" }` draws that file of the plugin's folder on its page, above its
cards and settings, for what cards can't do (an editor, a board). Any plugin may have one, added by hand too:

- **Served** from `tdplugin://<id>/…` (`shared/plugin-frame.js`, registered in each `main.js` before ready,
  handled by the host's `start()`): files of its folder only, never through a link out of it, only file types
  a page uses, only while it runs. The windows' own policy allows frames from `tdplugin:` and nothing else.
- **Its policy is TwinDesk's**, on every file: `default-src 'none'`; scripts, styles, pictures, fonts and media
  from `tdplugin://<id>` (inline too); `connect-src 'none'` (no `fetch`, XHR or WebSockets), no frames,
  workers, objects, forms sent anywhere or `<base>`.
- **The frame**: `sandbox="allow-scripts allow-forms"`, no same-origin (an opaque origin: no storage, no access
  to the window or Node), no popups, no navigating the window.
- **The bridge** (`shared/ui-plugins.js` `pluginFrame`, and the helper `tdplugin://<id>/_td/page.js`):
  `TwinDesk.call(op, args)` runs one of its own plugin's ops as its buttons do (an op name, at most 256 KB
  of arguments), `TwinDesk.onState(fn)` gets its `ctx.state()`, `TwinDesk.theme` the app's colours as
  `--td-*` variables; the frame's height follows its content. Messages are taken from its own frame only.
  A page that doesn't load the helper gets it put in, before its own scripts: one made for upstream's window.
- It's loaded again when the plugin is (`since`, the time it started, in its URL), and gone while it's off.
- Its colour scheme is the window's, on the frame and on the page (`scheme=` in its URL, set by the helper
  before it draws, then with each theme): when they differ, Chromium paints the page's canvas opaque, white
  under a dark window's light text (seen on Ryzen9's Shared notepad 2.0.0).

Tests: `shared/test/plugin-frame.js` (the manifest, what's served and refused, the window's policy) and
`shared/test/plugin-frame-window.js` (a real sandboxed window: the bridge, and what the page can't reach).

### Window scripts (bundled plugins)

A plugin that comes with TwinDesk may bring window code of its own, when a page made of cards isn't
enough (pictures, a now-playing card, a part of another page). Its manifest's `ui` lists the files;
shared/plugin-ui.js writes them into every app window right after shared/ui-plugins.js, while the plugin is
enabled (a change shows after the window restarts, as pages do). They use the window's own parts (`UI`),
fill the app's slots (`UI.airplayCard`, `UI.airplayPlaying` …: the pages draw without them otherwise), and
talk to their plugin through `TdPlugin(id)`:

```js
const P = TdPlugin('airplay');
const a = P.state(s);              // ctx.state()'s value, in the window's state
P.call('set', { on: true });       // ctx.handle('set')
P.on('sms.new', (m) => {});        // each ctx.toWindow({t: 'sms.new', …})
```

A plugin added by hand never has window code: its page is data (above).

A core page that links to, lists or previews a plugin's page (Home, Explore, the first-start setup) asks
`UI.pageOff('<page id>', s)` first (shared/ui-kinds.js): true while the plugin that page belongs to is off. It then
leaves the entry out, or opens Plugins instead. `UI.pagePlugin(id)` says which plugin that is, from `TdPlugin.owners`.
Plugins and every `plugin-<id>` page stay in the sidebar with nothing connected.

### The Deck

With `deck`, a plugin runs tiles, fills the Deck's state and answers widgets' taps, on every Deck of this
computer (the phones', TwinDesk Web's, Multi-device's). The phones draw tiles from catalogs they carry, so
a plugin takes over a kind or a state key they already know (OBS Studio: `obs`; Spotify: `spotify`;
Coding agents and builds: the `agents` and `builds` state and the `build` widget's tap):

```js
ctx.deck.kind('obs', { run: (action) => obs.run(action.what, action.name), after: 400 }); // its state again 400 ms later
ctx.deck.state('obs', { want: ({ widgets, uses, req }) => req.obs || uses('obs'), get: () => obs.state() });
ctx.deck.widget('build', { run: (action) => ctx.open(urlOf(action)) });
ctx.deck.caps(() => ({ spotify: true, spotifyModes: true }));
```

`want` is asked first, so nothing is tried while no tile, widget or editor needs it. A kind no plugin
runs isn't offered (`obs`, `spotify`), and its tile says "Not on this computer". Switched off, all of it
goes, and the devices are told at once.

### Buttons on devices (Overview)

With `devices`, `ctx.devices.actions(fn)` puts buttons on devices' rows in Overview › Paired, on all six
apps. `fn` is read again with every state push and returns, per device id:

```js
{ 'device-id': [{ op: 'wake', args: { id }, label: 'Wake', when: 'offline',   // offline | online | any
  busy: false, hint: 'Waking {name}…', vars: { name: 'Ryzen9' } }] }        // hint: the row's line while busy
```

A press calls `ctx.handle(op, args)`. The apps' own code reaches them too: `host.deviceRun(id, op)` and
`host.deviceIds(op)` (Multi-device's manager wakes a computer through the Power plugin's `wake`).

## Devices and pairs

Every device tells the others what plugins it has and their state (`plugin.hi`'s `ps`, below). From that and a
plugin's `pair` (the manifest), the host works out whether the plugin works with each device and what would fix it
(`shared/plugin-pairs.js`), for the plugin (`ctx.devices.pair(id)`), the app's pages and Debug (`device_plugins`):

| `there` | | `fix` |
|---|---|---|
| `on` | on there (or, with `with`, the plugin it needs) | |
| `off` | installed there, off | `askThere`: ask that device to turn it on (`perm.ask` `plugin.on`; MCP `device_request what=plugin.on`) |
| `missing` | not there: an older build without it | `updateThere` |
| `error` | it failed to start there | `checkThere` |
| `offline` | the device isn't connected: nothing works with it now | `wake` (a computer), `connect` (a phone: open its app) |
| `builtin` | a phone: its app has its side built in | |
| `older` | a TwinDesk that sends no states: its features are built in | |
| `n/a` | `pair` `none`: no other device needed | |

`ok` is true when it's on here, the device is connected and, for `both` and `with`, the other side is `on`, `builtin`
or `older`; off here,
`fix` is `turnOnHere`. A plugin for phones only (`devices: "phones"`) isn't listed against a computer, and the other
way round, and nor is one that doesn't fit this system.

The window shows it (`shared/ui-pairbar.js`, from `state.plugins.pairs`): under each page's title, whether that page's
plugins work with the device picked in the device bar (`shared/ui-devbar.js`), or, on a page for every device
(Clipboard, Notifications, a plugin's own page), with which ones; what's wrong with each other one, with its fix as a
button where the app can do it (Turn on here; Ask {device} to turn it on, through `perm.ask` `plugin.on`, in
Multi-device; Wake {device}, through the Power plugin's Wake-on-LAN, or saying it never told how; Connect a phone
that's nearby; Update it from Debug and Show its log, opening Debug on that device: no device can make another
update itself, and Debug's Update sends it an installer); and a mark in the sidebar on the features that don't work with the picked device (not for one that's
only off-line). A page belongs to the plugins whose own page it is or whose `places` name it.

## On the wire

Two message types, carried on the session or the mesh like any other (an app without plugins ignores
them):

| Message | | |
|---|---|---|
| `plugin.hi` | `{v: 1, pl: {id: version}, ps: {id: [version, state]}}` | `pl`: the plugins on here that use `peer` (messages go only to those); `ps`: every plugin here, on or not (state `on`, `off`, `error`, `unfit`), for the pair status. Sent when a device connects and whenever one is switched on or off; an older app sends no `ps` |
| `plugin` | `{p: id, op, d, q?}` | a message for plugin `p`; with `q`, a question |
| `plugin` | `{p: id, r: q, d \| e}` | the answer to question `q`, or its error |
| `plugin` | `{p: id, r: q, x: 1, part, more, d?, m?, b}` | an answer with bytes (`ctx.bin()`): part 0 has `d` and the type `m`; `b` is a base64 piece of 128 KB at most; the next piece goes only while the socket has under 512 KB queued |
| `plugin` | `{p: id, tool: op, d: args, q}` | an agent's call of a remote tool, from another device; refused (`not allowed`) unless the person here allowed that device |

A message goes only to the plugin of that id, and only while it's on with `peer`. A question to a
plugin that's off is answered with an error at once.

## The Local API

With General › Local API on (docs/local-api.md):

- `GET /v1/plugins` → `[{id, version, on, ops}]` (`ops`: the actions it answers, with `localApi`)
- `POST /v1/plugins/<id>/<op>` with a JSON body → what `ctx.handle(op)` returns (500 with its error)

```sh
curl -s -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d '{}' \
  http://127.0.0.1:$PORT/v1/plugins/ping/now
```

## Tools for agents, and other devices

A plugin's `tools` are what an AI agent (Claude Code, any MCP client) can call:

- `POST /v1/plugins/<id>/tools/<op>` with `{device, args}` → `{data}`, or `{data, bin, mime}` for `ctx.bin()`.
  `device`: `self` (or nothing) for this computer, or a connected device's name or id.
- `tools/twindesk-mcp` lists every tool of the plugins on here as `<plugin>_<op>`, with a `device`
  argument for remote ones, and returns pictures as MCP images.

A tool marked `remote` runs on another computer only if **the person there** allowed this computer, on the
plugin's page (or the Plugins page) under **Other devices**. They choose **for an hour** or **until I switch it off**,
see who's using it now and the last thing it did, and **Stop** takes every permission back at once
(the plugin hears `ctx.onRevoke`). A device that asks and isn't allowed is shown there too. It can also
**ask** for it (`device_request what=plugin.grant`, docs/debug.md, Asking): the person here answers For an
hour or Always in a notification, and Debug › Permissions lists it with Revoke. The first use
by a device (and again after 5 minutes without one) shows a notification on that computer.

`ctx.peer.on(op, fn)` answers the same plugin on **every** connected device. For what the person here should decide
first (showing the screen, running something) without a tool for agents, a plugin asks for `remote` and offers it with
`ctx.remote.on(op, fn)`; the other side asks with `ctx.peer.ask()` as ever. It has the same permission as its remote
tools, in the same place, with the same Stop and asking. The others get `not allowed`, an answer isn't sent once the
device isn't allowed any more, and `ctx.remote.onRevoke(fn(device))` is called for each device whose permission is taken
back or whose hour ends. An op given to both `peer.on` and `remote.on` is for allowed devices only. This is the same
`remote` as upstream's engine has in https://github.com/InukaAsith/TwinDesk/pull/583, so one plugin runs in both; a
TwinDesk without it must not run such a plugin unguarded: list it in `needs`, not `wants`.

## Writing a new feature as a plugin

1. Make `shared/plugins/<id>/` (to ship it with TwinDesk) or any folder (to install it on your own).
2. Write the manifest: ask only for what it needs.
3. `exports.activate = (ctx) => { … }`: handlers, page, peer messages.
4. Test it like `shared/test/plugins.js` does: a `PluginHost` with a fake mesh or session, no Electron.
5. Enable it in Plugins (its page appears in the sidebar), then switch it on there.

**With Claude:** Plugins › Add plugins › **Download skills for plugins** saves `twindesk-plugin-skills.zip`
(`shared/plugin-skills`, made by `shared/zipstore.js`): two Claude Code skills, `twindesk-plugin` (make or change a
plugin, with a working starter and its test in `templates/`) and `twindesk-plugin-review` (check one against these
rules), and the guide for people, `docs/plugin-guide.pdf` (from `docs/plugin-guide.html`:
`electron tools/plugin-guide-pdf.js`). Change them with the plugin system: `shared/test/plugin-skills.js` runs the
starter in a real host.

What a plugin can't do yet: run code on phones, or add actions the phones' own Deck catalogs don't have
(a new kind shows in this computer's Deck editor only). The proposal's 2.1 lists what each of today's features is waiting for. Those are the next extension points (proposal, 4.5 and 4.6); until then, a
feature that needs them is built in the usual way. [computer-use-plugin.md](computer-use-plugin.md)
works out the screen, input and windows capabilities for a computer-use plugin.

## Upstream's plugins (3.4.0)

What upstream's TwinDesk 3.4.0 added for the store's plugins works here too, given by the same host. The rest of this
section is upstream's own text. Where this fork differs:

- There's no Plugins window: *Plugins* is a page of the sidebar, and a plugin's own page is one too (`page.html` in a
  sandboxed frame there, [above](#its-own-html-page-pagehtml)). The windows and the html of contributed pages are upstream's.
- `contributes` needs no restart. Switching the plugin shows or hides what it adds at once; installing, updating or
  removing one that adds something loads the window again. A contributed page lights up in the sidebar like any other
  plugin's (`TdPlugin(id).places`, said by `shared/ui-plugin-adds.js`).
- `ctx.ui` holds `page`, `card`, `general` and `refresh` for every plugin; one that comes with TwinDesk and has
  `accessibility` finds that capability's functions (`tree`, `at`, `act` …) beside them.
- Calls, Messages, Photos, Phone Files, Notifications and the phone's media are plugins here: `phone`, `events` and
  `control.pages` treat one that's off as upstream treats a module that's off (`shared/plugin-pages.js`).
- `app.keepAwake`, `app.keepAwakeAlways` and `app.lockTogether` in `control` are Power's settings here (`SETTINGS` in
  `shared/plugin-pages.js`), and aren't offered while it's off.
- `control.plugins` lists the plugins the person added, and switches on only the store's: one added by hand is switched
  on by the person.
- Which computers' own copy of a plugin gets through (`ctx.peer`: *Other computers*, `host.allow`) is apart from
  `ctx.remote`, where nobody gets in until the person allows it.

| Part | File |
|---|---|
| The capabilities, and the events' sources | `shared/plugin-services.js`, `plugin-control.js`, `plugin-watch.js`, `plugin-phonewindow.js`, `crossanim.js` |
| Its windows, TwinDesk's question | `shared/plugin-windows.js`, `plugin-page-preload.js`, `plugin-confirm.*` |
| What it adds to the window, and its rows' controls | `shared/ui-plugin-adds.js`, `plugin-rows.js` |
| Tests | `shared/test/plugins-v2.js`, `plugin-control.js`, `plugin-adds.js`, `plugins-ui-window.js` |

### In TwinDesk's window: contributes

```json
"contributes": {
  "pages":   [{ "id": "main", "title": "LocalSend", "desc": "", "icon": "files", "color": "#30b0c7", "html": "ui/x.html" }],
  "cards":   [{ "id": "keys", "page": "camera", "tab": "controller", "title": "Key mapping" }],
  "general": [{ "id": "main", "title": "Rules" }],
  "themes":  [{ "id": "night", "name": "Night", "light": {}, "dark": {} }]
}
```

Up to 8 pages, 20 cards and 8 sections; an `id` is 1 to 20 lowercase letters, digits and dashes.

- **pages**: an entry in the sidebar. Its page id is `p-<plugin>-<id>`, and it takes part in Arrange, groups, search
  and the layout kept per device like any other. It is there with every kind of device and with none. `icon` is one of
  folder, apps, deck, explore, overview, display, phone, multi, link, globe, cursor, keyboard, remote, message, call,
  bell, photo, camera, audio, files, doc, clipboard, activity, terminal, rezume, pin, general, or your own: `{ "line": "M8 33h11…", "fill": "M…" }`, SVG path data on
  64 × 64 (one of them is enough), drawn in the sidebar's style and the theme's colours. With `html` the page is
  your own file, in a view of its own (*HTML pages*); without it, the cards of `ctx.ui.page()`.
- **cards**: a card at the end of one of TwinDesk's pages, or of a tab in it. Pages: home, connection, overview, messages,
  calls, media, papps, mirror, share, receive (Mac), mac-pc and pc-mac (Windows, Linux), apps, cursor, keyboard, remote,
  deck, activity, clipboard, notifications, files, pfiles, mount, audio, camera, rezume, terminal, drop, web, airplay, multi, general,
  about. Tabs: `camera` and `controller` in camera; `share`, `shelf`, `drive`, `folders` and `settings` in files; `sharing`,
  `screen`, `feel` and `more` in cursor. A page this app or device doesn't have is
  simply not shown. A page with a plugin's card shows its settings at once, without its introduction. An unknown tab: at the end of the page.
- **general**: a section of General, in its list.
- **themes**: a look for TwinDesk's window, up to 8: the person picks it in General › Appearance › Style, or with *Use* in the
  Plugins window's Themes tab. It's used at once, without a restart. See *Themes* below.

Each is filled by a function, asked only while the place can be seen: when it comes into view, after something in it
was used, and after `ctx.ui.refresh()`.

```js
ctx.ui.page('main', () => [{ title: 'Devices', rows: [...] }, ...]);  // cards
ctx.ui.card('keys', () => [{ label: 'Jump', keys: { op: 'key', args: { id: 1 }, value: 'Space', any: true } }]); // rows
ctx.ui.general('main', () => ({ note: { kind: 'warn', text: '…' }, rows: [...], list: [...] }));  // rows, or one card
```

Return what you have at once (these aren't async): load in the background, then `ctx.ui.refresh()`. A function that
throws leaves its place empty.

#### Themes

```json
{ "id": "night", "name": "Night", "radius": 14, "colors": ["#b5ead7", "#ffcdb2", "#cdb4f6"],
  "light": { "background": "#f6f6f4", "card": "#ffffff", "text": "#1d1d1f", "accent": "#1f7a55" },
  "dark":  { "background": "#151517", "card": "#202023", "text": "#f4f4f5", "accent": "#b5ead7" } }
```

Only data: a plugin with nothing but themes has no `main`, and nothing of it runs. Colours are `#rrggbb`. Both `light` and `dark`
are needed, as Theme (System, Light, Dark) stays the person's.

- `background`, `card`, `text` and `accent` are needed; `sidebar`, `control`, `muted`, `good`, `warn` and `bad` are optional, and
  the rest (lines, hover, faint text) comes from `text`.
- `colors`: three, one after the other on the sidebar's icons and the tiles that are on. Without it, the accent.
- `accents`: up to 12 more accent colours, `{ "id": "peach", "name": "Peach", "light": "#b0561f", "dark": "#ffccab" }`. General ›
  Appearance › Accent colour then has your `accent` first and these after it. Without `accents` that setting isn't shown.
- `radius`: the cards' corners, 0 to 24. 10 without it.
- `base`: a look TwinDesk had until 3.4.2, in the person's own accent: `"glass"`, frosted panes over a gradient, or `"simple"`, flat. The colours are then
  only its picture in Style, and `accents`, `colors` and `radius` aren't used. After 3.4.2: say so in `engines.twindesk`.
- A theme that can't be read is refused: `text` needs a contrast of 4.5 on `background`, `card`, `sidebar` and `control`, `muted`
  4.5 on `card`, `accent` and each of `accents` 3 on `card`. What stands on the accent and on `colors` is black or white, whichever reads better.

A theme may be dark in both, or light in both. What `good`, `warn` and `bad` leave out is chosen to suit `card`. Its picture in
Style is drawn from its colours. `shared/test/theme-contrast-window.js` measures the contrast of every text on every page: put
yours in its `THEMES` to try it.

A theme is for TwinDesk's main window; other windows take its accent.

#### Cards and rows

The same for `ctx.page()` and `ctx.ui`. Everything is text: HTML shows as it's written.

A card: `{ title, note: { kind, text }, rows, list }`. Up to 20 cards of 50 rows; `list` is for long lists (1000 rows,
in a box that scrolls). `kind` is '', 'good', 'warn' or 'bad'.

A row: `label`, `hint`, `icon` (a `data:image/png` or `webp` of up to 32 KB), and any of:

| | |
|---|---|
| `value`, `kind` | text at the right |
| `button` `buttons` | `{label, op, args, primary, danger, confirm: 'text to ask first'}`, up to 6 |
| `menu` | `[{label, op, args, danger, confirm}]`: More, up to 20 |
| `switch` | `{op, args, value, disabled}` |
| `select` | `{op, args, value, options: ['a', {value, label}]}`, up to 200 |
| `pick` | `{op, args, value, options: [{value, label, image}]}`: pictures to pick from, up to 40, 8 to 5. `image` is a `data:` URL of a `png`, `webp` or `svg+xml` in base64, up to 32 KB |
| `slider` | `{op, args, value, min, max, step}` |
| `input` | `{op, args, value, placeholder, max, password}`: when the person leaves it or presses Enter |
| `color` | `{op, args, value, options: [{value, label, color}]}`: round swatches, the last one for any `#rrggbb`. An option without a `color` shows the accent; `colors` (2 to 6) shows them all in one |
| `keys` | `{op, args, value}` records a shortcut as `Control+Shift+K` (Command or Super for that key), '' when cleared. With `any: true`, one key on its own by its code (`KeyW`, `ShiftLeft`, `Space`) or a mouse button (`Mouse1` middle, `Mouse2` right) |
| `setting` | the key of one of the manifest's settings: its own control |

`op` is one of your `ctx.handle()` names. It gets `args`, and `value` in it from `switch` to `keys`. What it throws is shown to
the person under the card, so throw a sentence. The place is drawn again after each.

#### HTML pages

`page.html`, a contributed page's `html` and `ctx.window` load only files of the plugin's folder: no network, no
permissions, no Node, a session of their own that keeps nothing. Reach the network from `main.js`. Scripts are files, not
inline, if you set a Content-Security-Policy (do). In the page:

| `TwinDesk.` | |
|---|---|
| `call(op, args)` | runs a `ctx.handle()` op → its value, or throws its error |
| `onState(fn)` | `ctx.state()`'s value, now and at each `ctx.refresh()` |
| `send(msg)` `onMessage(fn)` `drop(files)` `close()` | in a `ctx.window` window only |

`language` and `accent` (#rrggbb) are in the address; light or dark is `prefers-color-scheme`. A contributed page is out of the way while something of TwinDesk's is
drawn over it, and keeps running while another page is shown.

### A page on the phone

Since 3.6.0. The plugin still runs on the computer; its page shows in TwinDesk on an Android phone or an iPhone or iPad (Plugins there), over Wi-Fi.
It's there by itself; the person can remove it from a phone, and bring it back, in General › Plugins on that phone (its kept data goes with it).

```json
"phone": { "title": "Boards", "desc": "Draw here", "html": "ui/index.html", "uses": ["notify", "clipboard"] }
```

It's also in [TwinDesk Web](../README.md#twindesk-web), under Plugins, on any device with a browser. The page is the same; it loads its files from the
computer, at an address only that device has, in a frame that reaches nothing else.

The phone gets the files of the html's folder and of the folders in it, never `main.js` or anything beside it: 200 files and 8 MB at
most. Its icon and colour are those of the plugin's first `contributes.pages`. The page has `TwinDesk.call(op, args)` and
`TwinDesk.onState(fn)`, as on the computer, plus `TwinDesk.phone` (below; not there on a computer) and `TwinDesk.look` (`{dark, accent}`). It has no network and
no other page to go to. A script needs a file of its own: none in the html.

`ctx.phonePage` is there when the manifest has `phone` and TwinDesk can do it, so look first:

```js
if (ctx.phonePage) {
  ctx.phonePage.handle('add', async (args, device) => list.add(args.text)); // what a phone may ask for
  ctx.phonePage.state((device) => ({ items: list.all() }));                 // what its page shows
  list.onChange(() => ctx.phonePage.refresh());                             // sent only while the page is open there
}
```

What `ctx.handle` registers can't be reached from a phone. Treat what comes in as you would anything from another device. A message
is 256 KB at most, each way. The person can keep a phone out in the plugin's rows, as with a computer.

**The phone itself.** `TwinDesk.phone` in the page. What has a name in the last column works only when the manifest's `phone.uses`
lists it; `TwinDesk.phone.can(name)` says whether it is there. All of it works only while the page is on the screen.

| | | uses |
|---|---|---|
| `os` `name` | `'android'`, `'ios'` or `'web'` (TwinDesk Web); the model | |
| `onBack(fn)` | Back was pressed: return true if you went back inside the page, else it closes | |
| `close()` | closes the page | |
| `haptic(kind)` | `'tap'` `'heavy'` `'good'` `'bad'` | |
| `awake(on)` | the screen stays on | |
| `turn(how)` | `'portrait'` `'landscape'` `'any'` | |
| `store.get(key)` `store.set(key, value)` | kept on this phone for this plugin, 256 KB in all; null removes | |
| `copy(text)` `paste()` | the phone's clipboard; iOS asks the person before it gives it | `clipboard` |
| `keep(key, value)` `kept(key)` | what the page needs while the computer is away (below) | |
| `away` `onAway(fn)` | true: it opened without the computer; `fn(false)` once it's back | |
| `share({title, text})` | the phone's share sheet | `share` |
| `open(url)` | an https address, in the browser | `open` |
| `voice()` | one sentence, spoken; `''` if nothing was. Android only: the iPhone's keyboard has dictation | `voice` |
| `motion(fn)` | `fn({rot, up, dt})` up to 80 times a second: the turn in radians since the last one, and which way is up, by the phone's x, y and z. null: no gyroscope. Returns a function that ends it | `motion` |

A picture or a photo: `<input type="file" accept="image/*">`.

TwinDesk Web has no `voice` and doesn't open without the computer (no `keep` or `away`). The rest is there when the browser has it, so ask
`TwinDesk.phone.can(name)`.

**Without the computer.** With `"away": true` in `phone`, the page also opens while the computer isn't connected, to read: `TwinDesk.phone.away`
is true, `onState` gets the last state it had, and every `TwinDesk.call` fails. Keep what else it needs as it comes, and read it back then:

```js
const phone = TwinDesk.phone, reads = phone && phone.keep;        // not in TwinDesk 3.5.1
async function note(id) {
  if (reads && phone.away) return phone.kept(`note.${id}`);       // null: never opened on this phone
  const n = await TwinDesk.call('get', { id });
  if (reads) phone.keep(`note.${id}`, n).catch(() => {});
  return n;
}
```

2 MB each and 8 MB for a plugin; past that, the ones kept longest ago go. The phone may clear it when it's short of space. Turn off what
changes things while `away` is true. TwinDesk says over the page that it's read-only. Once the computer is back, `onAway(fn)` gets false,
then the state comes and calls work. A page that was open when the computer went stays as it is. Removing the plugin from the phone or on
the computer, or forgetting the computer on the phone, removes the copy.

**When the page is closed**, with `"notify"` in `phone.uses`, also over Bluetooth:

```js
const ok = await ctx.phonePage.ask({ title: 'Send the mail?', text: 'To Ada: See you at 5', allow: 'Send', deny: 'Don’t', timeout: 300000 });
if (ok === true) send();              // false: they said no. null: nobody answered in time (5 minutes unless you say; 1 hour at most)
ctx.phonePage.notify({ title: 'Done', text: 'The mail is sent' }); // → how many phones were told; 20 a minute at most
```

`ask` shows a notification with two buttons on every phone the person lets the plugin use, or only on `device`; the first answer counts
and the others go. Allowing needs the phone unlocked. At most 8 questions wait at once. `ctx.phonePage.devices()` lists the phones there now.
Take only `true` as a yes. iOS stops an app that is out of sight after a while, so an iPhone may hear a question only once TwinDesk is
open again.

### The newer capabilities

`actions` `events` `phone` `control` `confirm` `shortcuts` `window` `phonewindow` `crossing` `flick` `computer` `screen` `input`. The names in `ctx` are the same, but
for `ctx.phoneWindow`. Their code is loaded when the first plugin that asks for one starts. Devices are named by id
(`ctx.phone.devices()`, `ctx.devices.list()`); where a phone's id may be left out, it is the last one that connected.
Functions that ask a phone return promises, and throw a sentence you can show.

#### actions

What the Deck can do, without the Deck module and without a phone, and a few things on a phone.

- `actions.catalog()` → `[{id, label, desc, group, fields, ok, why}]`, in the person's language. `ok` is false with `why`
  where this computer can't. `fields`: `[{key, type, label, min, max}]` with type text, number, switch, keys, path,
  paths, app, device or steps. `label` changes with the language: keep `id`.
- `actions.run({id, args})` → `{ok, why}`; never throws. `args` by the fields' keys.
- `actions.apps()` → `[{id, name}]`, for a field of type app.

```js
await ctx.actions.run({ id: 'volume.set', args: { level: 30 } });
await ctx.actions.run({ id: 'keys', args: { combo: 'Mod+Shift+KeyK' } });
await ctx.actions.run({ id: 'macro', args: { steps: [{ action: { id: 'url', args: { url: 'https://…' } } }, { wait: 500 }, { action: { id: 'sys.lock' } }] } });
await ctx.actions.run({ id: 'phone.torch', args: { device: id, on: true } });
```

The phone's: `phone.ring` `phone.ringstop` `phone.lock` `phone.dnd {on}` `phone.torch {on}` `phone.volume {level 0–100}`
`phone.sendfile {paths}` `phone.sendclip` `phone.notify {title, text}`, each with an optional `device`. `ok` means the
phone was told; whether it may (Do Not Disturb access, Lock) is the phone's.

#### events

`events.on(name, fn, options)` → the function that stops it. `events.names` lists them; `events.why(name)` is '' or, where this
computer can't tell of it, a sentence to show. `on()` is then harmless, and nothing is polled in its place. A source is watched from its first
listener to its last, once for all plugins.

| Name | `fn` gets | How it is known |
|---|---|---|
| `device.connected` `device.disconnected` | `{device, name, os, phone}` | the connection |
| `device.near` `device.away` | `{device, name, os}` | TwinDesk's own search; away after 20 s without it |
| `call.ringing` `call.started` `call.ended` | `{device, number, name, dir: 'in' or 'out'}`, ended also `missed` | the phone (Calls on) |
| `sms` | `{device, thread, from, name, text, at}` | the phone (Messages on) |
| `notification` | `{device, id, app, appName, title, text, at, reply}` | the other device (Notifications on) |
| `battery` | `{device, level, charging}` | the device says |
| `computer.battery` | `{level, charging}` | Windows; `pmset -g pslog`; UPower |
| `computer.locked` `computer.unlocked` | `{}` | the system |
| `computer.idle` | `{idle, seconds}` | `options.seconds` (300 if not given): one timer, see below |
| `computer.awake` | `{}` | the system: it slept and is back |
| `wifi` | `{device, ssid, connected}`, device '' for this computer | Windows; `route monitor`; `nmcli monitor`. A phone's when it says |
| `app.front` | `{device, app, title}`, device '' for this computer | Windows and macOS say; `xprop -spy` on X11. Not on Wayland: only phones' own |
| `clipboard` | `{device: '', text}`: something copied here | Windows says; macOS and Linux: a look every 2 s |
| `file.received` | `{device, paths, count, complete}` | TwinDesk |
| `media` | `{device, app, title, artist, album, playing}` | Windows, macOS and MPRIS say; the phone too (Media controls on) |
| `kvm` | `{mode, device}`: 'home', or where the mouse and keyboard are | TwinDesk |
| `computer.fullscreen` (3.4.2) | `{on}`: an app covers the whole screen, or no longer | Windows says. Not on macOS and Linux: `why` says so |
| `computer.windowDrag` (3.4.2) | `{at, id, x, y}`: a window held by its title bar: `at` is `start`, `move` or `end` | Windows says, on a Mac TwinDesk's helper, and only while a plugin listens |
| `transfers` (3.4.2) | `{moving}`: a transfer of File Sharing started or ended; how many are going | How far each is: `control.transfers()`, asked while one moves |
| `rezume` (3.4.2) | `{offer}`: what the other device offers to go on with, as `control.rezume.offer()`, or null | TwinDesk (ReZume on) |

`events.now(name)` reads how something is at this moment, once, and watches nothing: a promise of what the event gives, or
null where this computer can't tell. For `wifi`, `app.front`, `computer.battery` (this computer's), `computer.locked`
→ `{locked}` (on Linux only where the desktop says) and `computer.idle` → `{seconds}`.

Where a look can't be avoided it's slow and only while you listen: the clipboard on macOS (its change number only) and
Linux, 2 s; idle, a timer set for when the time can be up at the soonest, and while idle a look every 15 s for the
return; a system program that isn't there (nmcli, xprop, dbus-monitor), 30 s.

`title` in `app.front` is the title when the app came to the front; on Windows and Linux a changed title alone isn't told.
What a password manager marks as concealed isn't told as `clipboard`.

#### phone

Everything follows the person's switches: Calls, Messages, Photos, Files, Notifications and Media controls off in
TwinDesk is refused, with *Messages is off in TwinDesk*. The last argument is the phone's id.

| `phone.` | |
|---|---|
| `devices()` | `[{id, name, os, battery, charging}]`, connected ones |
| `notifications.list(id)` `.reply(nid, text, id)` `.act(nid, i, id)` `.dismiss(nid, id)` `.picture(nid, id)` | list: `[{id, app, appName, title, text, at, reply, picture, actions: [{i, label}]}]`. Since 3.6.0 `picture` says it came with one, and `.picture()` gives it: a data URL or ''. Phones send them while TwinDesk's own pop-ups are on |
| `messages.threads(id, n)` `.thread(threadId, {before, n}, id)` `.send(to, text, id)` | thread: `{items, more}` |
| `calls.log(id, n)` `.contacts(query, id)` `.dial(number, id)` `.answer(id)` `.hangup(id)` | |
| `photos.list({kind, before, n}, id)` `.thumb(photoId, id)` `.save(ids, id)` `.delete(ids, id)` | kind: all, photos, videos, screenshots. list: `{items, more, next}`; `next` is the `before` of the next page. thumb: base64 JPEG. save: they arrive as received files (`file.received`). delete: `{gone, failed, confirm}`; the phone asks the person |
| `files.list(path, id)` `.save(paths, id)` `.upload(folder, localPaths, id)` `.rename(path, name, id)` `.mkdir(folder, name, id)` `.delete(paths, id)` | paths are inside the phone's shared storage, '' its top. list: `{path, items, free, total}` |
| `media.state(id)` `.act('play', 'pause', 'toggle', 'next', 'prev' or 'seek', {pos}, id)` | state: `{app, appName, title, artist, album, playing, duration, position, art}` or null; `art` (3.4.2): the cover, a data URL or '' |
| `apps.list(id)` `.open(appId, id)` | open: the app in a window here, as from its page (needs wireless debugging or TwinDesk's own screen sharing) |
| `toggles.get(id)` `.set(name, value, id)` | wifi, bluetooth, data, hotspot, torch, dnd, rotate, saver: true or false; volume 0–1; ringer normal, vibrate, silent. What the phone can't change it refuses |
| `ring(on, id)` `lock(id)` | |
| `screen(id)` | the phone's screen in a window here, as from its page |

An iPhone has only what TwinDesk has there: no calls, messages or notifications of its own.

#### control

- `control.list()` → `[{path, type: 'switch', 'number', 'select' or 'color', label, value, options, min, max, step, offOnly}]`:
  the settings this app has that a plugin may change. `control.get(path)`; `control.set(path, value)` → `{ok, value, why}`.
  They change through the same calls as TwinDesk's own window. Keys, tokens, passwords and pairings are not among them.
- `offOnly: true` marks the switches that let another device in, or a plugin at your phone's things. They can be switched
  off here, never on: *Only you can switch this on, in TwinDesk*.
- `control.layout.get()` and `.set()`: in Multi-device `{selfId, cells: [{id, x, y}]}`; one-to-one `{side}`, where the
  other computer is: left, right, top or bottom; `along` there is how far along that side, null when centred.
- `control.layout.move()`, one exact place: `{id, cell: {x, y}}` in the grid, `{id, x, y, snap}` on the monitor map (snap 0: right there), `{reset: true}`,
  `{skip}` (pass devices that are away); one-to-one `{side, along}`. `control.layout.map()`: where every monitor is (Multi-device, else null).
- `control.devices()` → `[{id, name, os, phone, paired, connected, selected, nearby, dial}]`: every device TwinDesk knows, not only the
  connected ones. `control.connect(id)` asks a paired one for its connection and `control.disconnect(id)` ends it. Pairing is the person's.
- `control.monitors()` → `[{device, id, name, x, y, width, height, scale, primary}]`; device '' is this computer, and one-to-one has the other's too.
- `control.share.get()` → `{on, mode, status, error, targets}`; `.start({mode: 'mirror' or 'extend', monitor, device})`, `.stop(device)`: this
  computer's screen on the other device, as Share Screen.
- `control.plugins.list()` and `.set(id, on)`: the switches of the Plugins window. Here: the person's own plugins, and it switches on only the store's.
- `control.pairs.get()` and `.set(id, feature, {out, in})`, Multi-device's per-device switches. `in: true` and `terminal` are refused.
- `control.audio.get()` and `.set({send, …})`, as `/v1/audio` in docs/local-api.md; receiving and microphones can't be switched on.
- `control.kvm.get()` → `{mode, device}`; `.home()`; `.to(id)`, the keyboard and mouse straight to that device, or
  `.to(id, {display, side, offset})` to a place on an edge there (offset 0 to 1) → whether they went; `.displays(id)` →
  `[{id, name, x, y, w, h}]`, that computer's displays; `.locked()` and `.lock(on)`, the pointer kept where it is.
- `control.send(paths, id)` sends files. `control.clipboard.get()`, `.set(text)`, `.send(id, text)` (what's copied, without text).
  `.recent()` → `[{at, dir: 'in' or 'out', image, text}]`, Clipboard's Recent with the start of each text; `.copy(at)` puts one back.
- `control.pages.list()` → `[{id, title, page, words}]`: TwinDesk's pages (`page` is '') and what is on them, as its own search
  has it, without those of modules that are off. `control.pages.open(id)` opens its window there.
- `control.devices.list()` → `[{id, name, os, phone, connected, near, connect}]`: the devices paired with this computer.
  `control.devices.connect(id)` connects one that is near (`connect` is true). It never pairs a new one.
- Since 3.4.2 `list()` also has `battery` (0 to 100, or null) and `charging`, a computer's too, and:
  `control.devices.state(id)` → `{can, battery, charging, volume, bluetooth, dnd, ringing}` or null, what that phone or computer
  says of itself (null where it doesn't); `control.devices.do(id, what, value)`: `ring` `ringStop` `lock` `sleep`, `bluetooth` and
  `dnd` with true or false, `volume` with 0 to 1. `can` has the ones it takes. Any TwinDesk at the other end will do.

- `control.portals.get()` → `{supported, on, mine, peers: [{id, name, displays, rules}]}`, Mouse › Cursor portals; `.set(rules, device)` → `{ok, why}`.
- `control.shelf.open('shelf' or 'recent')`, `control.shelf.add(paths)`: File Shelf's window. `control.transfers()`: File Sharing ›
  Transfers. `control.apps()`: the other computer's apps, after `control.run('listApps')`.
- Since 3.4.2: `control.screen(id)`, another computer's screen in a window here, as Receive screen's button (a phone's: `phone.screen(id)`).
  `control.rezume.offer()` → `{id, kind: 'web', 'doc', 'app' or 'window', title, name, url, app, icon, at}` or null, what the other device
  offers to go on with; `.take()` opens it here, `.dismiss()` leaves it.
- `control.run(name, …args)`: more of what TwinDesk's window does, with the arguments its page gives (`*/ipc.js`). `control.can()`
  lists what this app has of: `pauseSend` `resumeSend` `forgetSend` `cancelDrop` `transfer` `pinHistory` `muteNotifApp`
  `openReceivedFolder` `openDrive` `listApps` `launchApp` `wakePeer` `refreshFound` `openMonitor` `remoteScreen` `iosScreen`
  `identifyDisplays` `addVirtual` `resizeVirtual` `removeVirtual` `checkUpdates`.
- Not for plugins: pairing, what other devices may do here, debugging, the terminal, shared folders, the camera and microphones.

#### confirm

```js
const a = await ctx.confirm({ title: 'Delete 3 files?', body: 'From the phone.', detail: 'a.txt\nb.txt', allow: 'Delete', timeout: 60000 });
```

→ `'once'`, `'always'` or `'deny'`, in a window of TwinDesk's own that says which plugin asks. Deny is the default, Enter
never allows, and closing it or the timeout (60 s) is deny. Remembering `'always'` is the plugin's. At most 5 wait at
once; more are denied. `signal` (an AbortSignal) takes the question back: aborted, it closes and is `'deny'`.

#### shortcuts

`shortcuts.set(id, accelerator, fn)` → `{ok, why}`: works in every app. `accelerator` as `row.keys` gives it, or
Electron's words; '' removes it. It needs Ctrl, Alt or Command (F1 to F24 and media keys don't). `why` says when TwinDesk or
another app has it. Not on Wayland, which lets no app have them.

`shortcuts.command(id, fn)` → a command that runs `fn` in the TwinDesk that is open, to show to the person for a shortcut of
the system's own (`twindesk --plugin=<plugin>/<id>`). Linux only, '' elsewhere. `id` is 1 to 20 lowercase letters, digits
and dashes. With TwinDesk not open it opens TwinDesk.

#### window

`window.open({html, width, height, frame, onTop, center, corner, focus, hideOnBlur})` → `{send(msg), on(name, fn), show(), hide(), close(), visible}`.
`on`: message, closed, blur, shown, hidden. `html` is a file of the plugin. With `hideOnBlur` it hides when the person
clicks elsewhere: `show()` brings it back at once, so keep one that opens often. Up to 6. On Wayland the system places it.
It opens in the middle of the display the pointer is on, unless `center` is false; with `center: true` also at each `show()`.
Without a frame and with `onTop` it is a panel on the Mac: it takes the keys while the app in front stays in front.
`corner: true` puts it at the bottom right instead of the middle, and with `focus: false` it never takes the keyboard.
Since 3.6.0 a page in a window with a frame may fill the screen (`requestFullscreen()`, on a click); Esc and F11 leave it.

A window with a frame may fill the screen (`requestFullscreen()`, after a click or a key); a page inside TwinDesk's window may not.

**One that plays**: TwinDesk's own sound isn't sent to another computer with this one's, so that what comes from there never goes back.
`shareSound: true` makes this window's part of what is sent, wherever the person set this computer's sound to go (Audio), muted here with it.
It may stay hidden. What another computer plays here is still never sent on, so nothing loops.

**One that floats** over other apps: at an edge, round a Mac's notch, a strip that catches the pointer. Any of these makes one; it
has no frame and may be of any size.

| Option | |
|---|---|
| `at` | `'top'` `'bottom'` `'left'` `'right'`: the middle of that edge of the display, kept as displays change; or `{x, y}`. Since 3.4.2 also `'top-left'` `'top-right'` `'bottom-left'` `'bottom-right'` |
| `display` | the id of the display for `at`; without it, the one the pointer is on |
| `over: true` | over the menu bar, the taskbar and full-screen apps |
| `transparent: true` | only what the page draws is seen |
| `clickThrough: true` | clicks go to what is under it |
| `focusable: false` | it never takes the keyboard |

- `win.place({at, display, width, height})`: another size or place, growing from its edge. `win.clickThrough(on)`.
- `win.shape({x, y, width, height})` (3.4.2): only this part of it is there, and what is under the rest gets the clicks; `null`: all of it. `win.keyboard(on)` (3.4.2): one with `focusable: false` takes the keyboard while something is typed in it, and gives it back.
  Nothing moves or is sized, so an animation inside doesn't jump. On a Mac it returns false: `place` it.
- Files dropped on it (`files` capability): in the page `TwinDesk.drop([...event.dataTransfer.files])`, and `win.on('drop', paths)`
  in the plugin gets their paths. The page never does.
- Files out of it (`files`): `win.drag(paths)`, asked for by its page's `dragstart`.
- `window.displays()` → a promise of `[{id, name, x, y, width, height, work, scale, primary, notch}]`; `notch` is `{width, height}` at the middle
  of its top, or null. `window.pointer()` → `{x, y}`.

It goes away while TwinDesk asks something (`confirm`) and comes back after. Windows draws none smaller than 32 × 39: what is
beyond your size is cut off, so give the page's parts sizes in px. A page that isn't moving costs next to nothing: use CSS
transitions, and no timers while it is idle.

A portal of your own is a thin strip that asks for the crossing. At rest it runs nothing:

```js
const [to] = ctx.devices.list();
const strip = ctx.window.open({ html: 'strip.html', at: 'left', width: 2, height: 300, transparent: true, focusable: false, focus: false });
strip.on('message', () => ctx.control.kvm.to(to.id, { display: ctx.control.kvm.displays(to.id)[0].id, side: 'top', offset: 0.5 })); // sent on mouseenter
```

#### computer

Since TwinDesk 3.4.2; an older one refuses a plugin that has it in `needs`, and gives no `ctx.computer` to one that has it in
`wants`. This computer, as the Deck and TwinDesk's helper already read and change it. Each call is one question or one
command, a promise; nothing is watched for it. Levels are 0 to 1. For changes, listen to `events`: a volume changed
elsewhere has none.

| `computer.` | |
|---|---|
| `can()` | `{sound, mixer, media, brightness, bluetooth, windows, apps, share}`, at once: false where this computer hasn't it |
| `share(paths)` | the system's own Share for files, at the pointer: the Mac's menu (AirDrop is in it), Windows' Share. None on Linux |
| `sound.get()` | `{level, muted, mic: {level, muted}, outputs, inputs}`, the last two `[{id, name, on}]` |
| `sound.set({level, muted})` `.mic({level, muted})` `.output(id)` `.input(id)` | either of the two may be left out |
| `mixer.list()` `.set(name, {level, muted})` | each app's volume, `[{name, level, muted}]`. Not on a Mac |
| `media.now({art})` | `{app, title, artist, album, playing, position, duration}` or null. Seconds; null where the app doesn't say. With `art: true` also the cover, a data URL or '' (on Linux only one that is a file) |
| `media.act('play', 'pause', 'toggle', 'next', 'prev' or 'seek', {pos})` | |
| `brightness.list()` `.set(level, id)` | `[{id, name, level, internal}]` |
| `bluetooth.get()` `.set(on)` `.connect(id, on)` | `{on, devices: [{id, name, connected, audio}]}` |
| `windows.list()` `.act(id, 'front', 'minimize', 'restore' or 'close')` `.place(id, {x, y, width, height})` `.snap(id, {x, y, width, height}, {display, next})`: a part of its display, 0 to 1, or of another. `.board()` → `{apps: [{name, icon, windows: [{id, title, minimized, front, display, x, y, width, height}]}], displays}`, places 0 to 1; also `desktops: [{id, name, current, windows}]` and `can: {add, move}`. `.desktop(id)` goes to a virtual desktop (`'new'`: a new one), `.desktop(id, window)` moves a window there. Desktops: Windows and macOS, moving: Windows | `[{id, app, title, minimized, front, x, y, width, height}]`. Not on Wayland |
| `apps.list({icons})` `.open(id)` | `[{id, name, icon}]` |
| `state()` | `{dark, cpu, memory, temp}`: cpu since the last ask |

Position moves on by itself while something plays: ask once and count, don't ask each second.

#### crossing

The animation where the pointer leaves or arrives, in place of TwinDesk's own. You give its frames once; TwinDesk draws them, and
nothing of yours runs at a crossing. Off on the Mouse page is off for yours too.

- `crossing.set({leave, arrive, leaveSpot, arriveSpot})`, or null for TwinDesk's own; it throws what's wrong. The last plugin to set one
  has it, until it stops. `crossing.preview({arriving})` plays it at the nearest edge. `crossing.why()` is '' or why nothing shows.
- Each is `{ms, frames}`: 100 to 1500 ms, up to 90 frames of up to 80 shapes, 200 KB in all.
- A shape is `[kind, colour, alpha, width, …numbers]`. Kind 0 is a circle (x, y, r), 1 a closed shape (x, y, …), 2 a line (x, y, …), 3 a soft
  spot of light (x, y, r). Colour is 0xRRGGBB, or -1 for the system's accent. Width 0 is filled.
- x is how far in from the edge and y along it from the pointer, both up to 200; TwinDesk turns it to the edge crossed. `leaveSpot`
  and `arriveSpot` are for a jump with no edge, around the pointer.

#### flick

Since 3.6.0. The [animation of files](flick.md) dragged or flicked to another device, in place of TwinDesk's own.

- `flick.set({html, data, light})`, or null for TwinDesk's own; it throws what's wrong. `html` is a page of your plugin, `data` anything JSON for it.
  With `light`, a colour as `#ff3b2f`, TwinDesk makes the edge glow and bend under your page in it. Your page never gets the screen.
  The last plugin to set one has it, until it stops. With Animation on None yours isn't shown either.
- `flick.preview({leaving})` plays it at the side nearest to the pointer. `flick.why()` is '' or why nothing can show.
- The page lies over the whole screen, see-through, and no click reaches it. It's made for a flick and closed after it: call
  `TwinDesk.close()` as soon as yours has ended. Load no network content, and stop drawing when nothing moves.
- `TwinDesk.onMessage(fn)` gets `{do: 'hold'|'go', side, at, x, y, dx, dy, land, width, height, count, files, drag, leaving, data}`: files
  held at the point x, y of the border (dx, dy points into the screen), then let go. `land` is where they end, `leaving` says they go away
  from here, and `files` are the first three, as `{name, dir, thumb}`. Then `at` (they moved along the edge), `pics` (their pictures, a
  moment later), `off` (taken back), and with `drag`, `follow {x, y}` with the pointer until `drop`.
- **On the phones** connected to this computer the scene you set plays too, with the same data and light, as soon as it's set (TwinDesk 3.6.2).
  They get the files beside its page: html, js, css, json, pictures and fonts, without `main.js`, the manifest, `test/` and `pictures/` at the
  plugin's top; keep them under 200 files and 8 MB. For a scene of their own: `"phone": {"scene": true, "html": "scene/scene.html"}` in the manifest, and the phones connected to this computer draw
  flicks with that page. The folder it's in goes to them, so keep only the scene there. Say how it looks with
  `ctx.phonePage.state(() => ({data, light}))`, or null for TwinDesk's own, and `ctx.phonePage.refresh()` when that changes. The page gets
  the same messages.
- `flick.setDrag({html, data, light})`: the same for files dragged across and not flicked. Without it they get the light at the edge.

#### screen

Since TwinDesk 3.5.0. A picture of this computer's screen, **only after the person at it allows it**. TwinDesk asks, in its own words and window: *Allow
once*, *For an hour*, *Always allow* or *Deny*. The answer is kept by TwinDesk, shown on the plugin's page (Permissions) with when it
was last used, and changed or taken back there at any time. A plugin can't answer or change it.

```js
const p = await ctx.screen.capture({ why: 'To read the error on it', format: 'jpeg', maxSide: 1600 });
// { data: Buffer, mime, width, height, display, area: { x, y, width, height }, at }
```

- `screen.capture({display, rect, maxSide, maxBytes, format, quality, why})`: `display` is an id of `displays()` (the main one if not given);
  `rect` only that part, in the desktop's points; `format` 'png' or 'jpeg' (`quality` 30 to 95). `maxBytes` makes it smaller until it
  fits: 180000 leaves room for base64 in one `peer` message. `why` is shown under the question as the plugin's reason.
- While the computer is locked or its displays are off there may be no picture (a Mac gives none): it throws and says so.
- It throws `not allowed` after a no. It may then ask again after 30 seconds. One question at a time.
- `area` is what the picture covers in the desktop's points, and `display` its id, or 'all' when it holds every display.
- `screen.displays()` → `[{id, name, x, y, width, height, scale, primary}]`. `screen.why()` is '' or why there can be no picture here.
- `screen.allowed()` → 'ask', 'hour', 'always' or 'no'. `screen.onAllowed(fn)`: `fn(how)` when that changes, also when the hour ends.
  Returns the function that stops it. A plugin that takes pictures again and again stops there.
- For another computer's screen, `peer.ask` the plugin there: it captures, and the person there is asked.

#### phonewindow

`ctx.phoneWindow`: the windows of a phone's screen, its apps and its camera on this computer.

- `on('open' | 'close' | 'app' | 'rotate', fn)`, `list()`: `{id, device, kind: 'screen', 'app' or 'camera', app, title, width, height, focused, fingers}`.
  `width` and `height` are the picture's. `fingers`: how many it can hold at once, 10 through wireless debugging, 1 otherwise (pointer 0). `app` is '' for the screen unless the phone tells which app is in front (its Accessibility, in the full app).
- `button(win, {icon, title, op, args})` → `{remove()}`: in its title bar. `icon` is one of the Deck's symbols by name, or the
  `d` of a 24 by 24 path. Your op gets `{win}`.
- `layer(win, {js, css, data})` → `{send(msg), on('message' | 'closed', fn), remove()}`: a script of yours in that window, in a
  JavaScript world of its own. In it is `layer`:

| `layer.` | |
|---|---|
| `data` `root` | what you passed; an element over the window, for what you draw (it takes no clicks unless you say so) |
| `canvasRect` `size` `locked` | the picture on screen `{x, y, width, height}`, the phone's `{width, height}`, whether the pointer is held |
| `capture(fn)` | `fn(event)` sees keys and the mouse over the picture first; true keeps it from the phone. `null` ends it |
| `touch(action, pointerId, x, y)` | 'down', 'move', 'up', 'cancel'; pointer 0–9, x and y 0–1 of the picture |
| `scroll(x, y, dx, dy)` `pointerLock(on)` | |
| `send(msg)` `on('message' | 'size' | 'lock' | 'stop', fn)` | |

Events: `{type: 'keydown', 'keyup', 'mousedown', 'mouseup', 'mousemove', 'wheel' or 'blur', code, key, repeat, button, buttons, x, y,
dx, dy, deltaX, deltaY, pointer, shift, ctrl, alt, meta}`. A mouse button you kept is told when
it's let go wherever the pointer is by then. Let go of your fingers on `blur`; TwinDesk lifts those still down
when the layer goes. Until `capture()` the window's input is untouched, and with no layer it has none of this.

### By system

| | Windows | Mac | Linux X11 | Linux Wayland |
|---|---|---|---|---|
| `app.front` of this computer | yes | yes; without Accessibility only app switches | yes, with xprop | no, `events.why('app.front')` says so |
| `shortcuts` | yes | yes | yes | no, `why` says so |
| `wifi` of this computer | name needs Location on | macOS may hide the name: '' | with NetworkManager | with NetworkManager |
| `clipboard` event | at once | up to 2 s | up to 2 s | up to 2 s, where the desktop lets apps read it |
| `crossing` | yes | yes | with compositing | no, `why()` says so |
| Placed windows (`at`) | yes | yes | yes | the system places them |
| `screen` | yes | with Screen Recording allowed | yes | with spectacle, grim or gnome-screenshot; every display in one picture |
| `actions` | the catalogue says what isn't there | the same | the same | fewer: no windows, no app in front |

Multi-device's layout and pairs aren't in one-to-one. Everything else is the same in both.

The format and the runner come from [icariantk](https://github.com/icariantk)'s plugin system (#497).
