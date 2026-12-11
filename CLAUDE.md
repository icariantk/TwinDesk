# TwinDesk: notes for Claude

## Plugins: the sidebar animation

Every plugin, bundled or not, looks the same in the sidebar when it's turned on or off. `shared/ui-plugin-moves.js`
and `.css` draw it in every window (Mac, PC, Linux, both modes). A plugin never animates the sidebar itself: it only
says which tabs are its own, and the script does the rest.

**The look:**

| Turned | Its tab is in the sidebar | Its tab is not in the sidebar (a phone's tab while a computer is picked, the Deck without tiles) |
|---|---|---|
| on | the tab slides in and glows in the accent colour (`td-move-in`), whether or not it was there before | a copy slides in where it would be, glows, and fades away (`td-move-peek`) |
| off, the tab stays | the tab turns red with a line through its name (`td-move-strike`), with no copy | a red, struck copy folds away where it would be (`td-move-out`) |
| off, the tab goes | a red, struck copy folds away where it was (`td-move-out`) | the same |

- Each tab has at most one copy at a time. If a plugin is turned on and off quickly, the newer copy replaces the
  older one.
- If a tab isn't in the sidebar, a note at the sidebar's foot also says "{name} turned on/off: {tabs}".
- If none of a plugin's tabs is in the window at all, the Plugins tab glows instead, and the note appears.
- When the person asks for less motion, the glow and the red stay, but nothing slides or folds.

**How a plugin says where it shows** (a new or moved plugin must do at least one; `shared/test/ui-plugin-moves.js`
checks every bundled plugin):

1. **Its own page:** a manifest `page` gives a `plugin-<id>` tab, which counts automatically.
2. **Its window script:** `TdPlugin('<id>').places(['media'])` (shared/plugin-ui.js), for the app's pages it adds to
   or takes from.
3. **Its manifest:** `"places": ["deck"]`, for plugins without a window script (the Deck's: OBS, Spotify, Coding
   agents and builds; Call sound's Calls).
4. **A core page that draws it:** that page calls `TdPlugin('<id>').places([...])` (as `shared/ui-camera.js` does
   for Camera sharing).

**Rules:**
- Place ids are page ids: the `id` of `UI.tab({ id })`, which becomes the button's `aria-controls="page-<id>"`.
- Don't add new animation classes or per-plugin special cases. If a plugin seems to need one, change the shared
  script for every plugin and update its test.
- A tab that's hidden (`[hidden]` on it or on a group around it) still exists in the DOM, so name it in `places`
  even when it's usually hidden. The copy shows where it would be.
- To check the result in the real app, start TwinDesk with `--remote-debugging-port=9229`, toggle the plugin with
  `window.macshare.plugin({do: 'set', id, on})` over the DevTools protocol, and watch for the `td-move-*` classes.

## Plugins: off means not in memory

- The host (`shared/plugin-host.js`) is the only thing that loads a plugin's files: it requires its main when the
  plugin turns on and, when it turns off (or fails to start), drops every file of its folder from require's cache
  and from the modules that required them. Turned on again, the plugin loads afresh.
- Nothing of the app's own (the mains, `shared/*.js`, the platforms' files) may `require` a file under
  `shared/plugins/`. Something only a main can give a plugin (a native driver, `callaudio.js`) is served through
  `Hooks.serve(...)` and required inside that service's function, so it loads only when the plugin asks.
- The window loads a bundled plugin's window scripts (manifest `ui`) only while it's on (`shared/plugin-ui.js`, the
  host's `pageQuery()` says which): turned on, the window loads again with them and the tabs slide in after the load;
  turned off, it loads again without them once the off animation has played. A plugin's window scripts must not
  assume they stay loaded: anything the app's own pages need from them goes through `TdPlugin(id)` or a slot
  (`UI.photoBackup`, `UI.phoneFoldersCard`) the page checks for.
- Out of require's cache isn't out of memory: anything of the app's that still holds one of the plugin's functions
  keeps all of its code. A plugin hands a listener to the app's long-lived objects (a link, the hub, its bus,
  Electron's `app`, `ipcMain`) only through `shared/plugin-gate.js` (`const g = gate(); ctx.onStop(() => g.stop());`
  right where it's made, then `g.link(link)` / `g.hub(hub)` / `g.wrap(fn)`), or takes it off itself in `ctx.onStop`,
  before anything else there that could throw. Engines written for the app get the gated link, not the raw one.
- `shared/test/plugins-off.js` checks all of this for every bundled plugin on every system: off at start, on,
  off again, on again; `shared/test/plugins-freed.js` that each one is garbage collected once off (with stand-ins
  of the app that keep every listener for good); `shared/test/plugin-window-load.js` checks the window's side.

## Plugins: tests

Every plugin moved out of the app (or written new) comes with `shared/test/plugin-<id>.js`. It needs positive cases
(it does its job: messages, hooks, page actions, settings) and negative ones (bad or unknown input refused, nothing
done while what it needs is off or missing, its hooks gone and the app told when it's turned off). It also needs a
manifest check (it fits each system it says it runs on, and its `places`). `plugins-off.js` covers loading for all
of them.
