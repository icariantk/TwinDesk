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
