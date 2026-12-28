// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins (docs/plugins.md): what a plugin may ask for, which systems give it, and the checks on what a
// plugin brings (its manifest, its settings, the page it describes). No I/O here: shared/plugin-host.js
// loads and runs plugins, shared/ui-plugins.js draws them.
//   CAPS        every capability a plugin can ask for: needs (required) or wants (used when there)
//   SYSTEMS     each kind of TwinDesk: whether plugins run there, and the capabilities it gives
//   manifest(raw, {bundled}) → {ok, m, why}         a twindesk-plugin.json, checked and cleaned
//   fit(m, system, version) → {ok, why, missing, granted}   can it run here, and with what
//   settings(m, saved) → values                     the plugin's settings, defaults filled, out of range dropped
//   page(model) → cards                             a page as a plugin describes it, kept to known shapes
//   tool(raw) → {op, description, input, remote} | null   one of the manifest's tools (MCP, docs/plugins.md)
//   one(model) → card                              what ctx.ui.card and ctx.ui.general return, as one card
//   contributes(raw, name) → {ok, c, why}           what it adds to TwinDesk's window: pages, cards, General, themes
//   onlyThemes(m), about(readme), insidePath(v, ext), tabId(plugin, page)
//   shortcut(raw) → {op, label, keys, device} | null   one of the manifest's shortcuts (shared/plugin-shortcuts.js)
// CommonJS in main and tests, a plain <script> in renderers (window.TdPlugins).
'use strict';

(function (root) {
  const API = 1; // the host API's version (engines.api); a change old plugins can't ignore raises it

  // risk: how it's shown when a plugin asks for it. enforced: false where the host can't stop a plugin
  // that doesn't ask (a plugin runs in TwinDesk's own process): it's listed so people know. firstParty:
  // only plugins that come with TwinDesk get it (the screen): never one added by hand. ask: an added one gets nothing of it
  // before the person says yes (shared/plugin-asks.js); a bundled one has its own switches.
  const CAPS = {
    peer: { label: 'Talk to this plugin on your other devices', risk: 'low', enforced: true },
    remote: { label: 'Be used from your other computers: only the ones you allow', risk: 'medium', enforced: true },
    page: { label: 'A page in the sidebar', risk: 'low', enforced: true },
    notify: { label: 'Show notifications', risk: 'low', enforced: true },
    open: { label: 'Open links and files', risk: 'medium', enforced: true },
    files: { label: 'Ask you to pick files', risk: 'medium', enforced: true },
    clipboard: { label: 'Read and change what you copy', risk: 'high', enforced: true },
    localApi: { label: 'Answer your scripts through the Local API', risk: 'medium', enforced: true },
    net: { label: 'Use the network', risk: 'medium', enforced: false },
    exec: { label: 'Run programs on this computer', risk: 'high', enforced: false },
    screen: { label: 'See this computer’s screen, once you allow it', risk: 'high', enforced: true, since: '3.5.0', ask: true },
    input: { label: 'Move the pointer, click and type on this computer', risk: 'high', enforced: true, ask: true },
    windows: { label: 'See, move and close this computer’s windows, and open apps', risk: 'high', enforced: true, firstParty: true },
    accessibility: { label: 'Read and use the controls of this computer’s apps (buttons, fields, menus)', risk: 'high', enforced: true, firstParty: true },
    power: { label: 'Keep this computer awake, hear when it locks, and lock it', risk: 'medium', enforced: true, firstParty: true },
    // A feature moved from TwinDesk into a plugin keeps its own messages (lock.now …), so older
    // TwinDesks and the phones still understand it: the manifest's `messages` are the prefixes it owns.
    messages: { label: 'TwinDesk’s own messages to your computers', risk: 'medium', enforced: true, firstParty: true },
    devices: { label: 'See your connected devices, and add buttons to them in Overview', risk: 'low', enforced: true },
    network: { label: 'See this computer’s network addresses', risk: 'low', enforced: true },
    shell: { label: 'Run programs on this computer, and ask for the administrator’s password', risk: 'high', enforced: true, firstParty: true },
    deck: { label: 'Add actions and widgets to the Deck', risk: 'medium', enforced: true },
    helper: { label: 'Use TwinDesk’s own helper for this computer’s system', risk: 'high', enforced: true, firstParty: true },
    electron: { label: 'Open windows of its own', risk: 'high', enforced: true, firstParty: true },
    hooks: { label: 'Answer TwinDesk’s own features where they ask for it', risk: 'medium', enforced: true, firstParty: true },
    app: { label: 'Use what TwinDesk itself has (its phones’ connections, Bluetooth, cables)', risk: 'high', enforced: true, firstParty: true },
    tray: { label: 'Add items to TwinDesk’s menu in the tray', risk: 'low', enforced: true },
    settings: { label: 'Read and change TwinDesk’s own settings for its feature', risk: 'high', enforced: true, firstParty: true },
    pairs: { label: 'Read which of your devices allow its feature, each pair’s own switch', risk: 'medium', enforced: true, firstParty: true },
    plugins: { label: 'Make, change and switch on your own plugins', risk: 'high', enforced: true, firstParty: true },
    // Upstream's (3.4.0), for the store's plugins too: shared/plugin-services.js gives them.
    actions: { label: 'Perform actions on this computer and your phones: apps, files, scripts, key presses, sound and windows', risk: 'high', enforced: true },
    events: { label: 'Receive events: devices, calls, notifications, messages, battery, the active app and clipboard changes', risk: 'high', enforced: true },
    phone: { label: 'Access your phones: notifications, messages, calls, photos, files, media and apps, where enabled', risk: 'high', enforced: true },
    control: { label: 'View and change TwinDesk’s settings, and send files and the clipboard', risk: 'high', enforced: true },
    computer: { label: 'View and change this computer’s sound, playing media, brightness, Bluetooth, windows and apps', risk: 'high', enforced: true, since: '3.4.2' }, // since: the first TwinDesk that has it, for the store's check
    confirm: { label: 'Ask for your confirmation', risk: 'low', enforced: true },
    shortcuts: { label: 'Register keyboard shortcuts that work in every app', risk: 'medium', enforced: true },
    window: { label: 'Open its own windows', risk: 'medium', enforced: true },
    phonewindow: { label: 'Read and send keyboard, mouse and touch input in your phone’s windows', risk: 'high', enforced: true },
    crossing: { label: 'Change the animation shown when the pointer crosses to another computer', risk: 'low', enforced: true },
    flick: { label: 'Change the animation shown when files are dragged or flicked to another device, with their names and small pictures', risk: 'low', enforced: true, since: '3.6.0' },
  };
  const DESKTOP = Object.keys(CAPS);

  // Every kind of TwinDesk. Plugins run on the computers, alone or in Multi-device; the phones, TVs
  // and browsers have their features built in (iOS can't load code at all), so there a plugin is only
  // what its computer shows them.
  const SYSTEMS = {
    mac: { label: 'Mac', runs: true, caps: DESKTOP },
    win: { label: 'Windows', runs: true, caps: DESKTOP },
    linux: { label: 'Linux', runs: true, caps: DESKTOP },
    android: { label: 'Android', runs: false, caps: [], why: 'Plugins run on computers; the phone’s features are built into its app' },
    ios: { label: 'iPhone and iPad', runs: false, caps: [], why: 'iOS doesn’t let apps load code' },
    tv: { label: 'Android TV', runs: false, caps: [], why: 'Plugins run on computers' },
    web: { label: 'TwinDesk Web', runs: false, caps: [], why: 'Plugins run on computers' },
  };
  const PLATFORMS = ['mac', 'win', 'linux'];
  const ICONS = ['apps', 'deck', 'display', 'cursor', 'keyboard', 'clipboard', 'activity', 'files', 'terminal', 'audio', 'bell', 'phone', 'message', 'photo', 'doc', 'folder', 'camera', 'remote', 'globe', 'link', 'multi', 'debug', 'drive'];

  // The messages: one hello per session (which plugins are on, with their versions) and one envelope
  // for every plugin's own messages. An app without plugins ignores both.
  // What a page on a phone may use there, once its manifest names it (phone.uses).
  const PHONE_USES = ['notify', 'voice', 'motion', 'clipboard', 'share', 'open'];
  const T = { HI: 'plugin.hi', MSG: 'plugin', PHONE: 'plugin.ph' };
  const MAX_MSG = 256 * 1024; // a plugin message's JSON, either way
  const MAX_BIN = 16 * 1024 * 1024; // the bytes of an answer made with ctx.bin() (a screenshot), in pieces

  const ID = /^[a-z][a-z0-9-]{1,39}$/;
  const PREFIX = /^[a-z][a-z0-9]{1,19}$/; // a message prefix a plugin owns (manifest messages): lock → lock.*
  const OP = /^[a-zA-Z][\w.-]{0,63}$/;
  const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const capsOf = (v) => [...new Set((Array.isArray(v) ? v : []).filter((c) => typeof c === 'string' && Object.hasOwn(CAPS, c)))];
  const unknownCaps = (v) => (Array.isArray(v) ? v : []).filter((c) => !(typeof c === 'string' && Object.hasOwn(CAPS, c)));

  // 1.2.3 against 1.10.0: -1 | 0 | 1 (pre-releases count as their release).
  function compare(a, b) {
    const x = SEMVER.exec(String(a || '')), y = SEMVER.exec(String(b || ''));
    if (!x || !y) return !x && !y ? 0 : !x ? -1 : 1;
    for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) < Number(y[i]) ? -1 : 1;
    return 0;
  }
  // engines.twindesk: '>=3.3.0', or '>=3.3.0 <4.0.0'. Anything else: refused.
  function satisfies(version, range) {
    if (!range) return true;
    const parts = String(range).trim().split(/\s+/);
    if (!parts.length || parts.length > 2) return false;
    return parts.every((p) => {
      const m = /^(>=|<|>|<=|=)?(\d+(?:\.\d+){0,2})$/.exec(p);
      if (!m) return false;
      const want = m[2].split('.').concat(['0', '0']).slice(0, 3).join('.');
      const c = compare(version, want);
      switch (m[1]) {
        case '<': return c < 0;
        case '>': return c > 0;
        case '<=': return c <= 0;
        case '>=': return c >= 0;
        default: return c === 0;
      }
    });
  }

  // Colours to pick from: {value, label, color}. value is an id or #rrggbb, color what's shown (a #rrggbb value itself without
  // it; nothing: the window's accent), or colors: 2 to 6 of them in one. Any other #rrggbb can be picked too.
  function colors(list) {
    return (Array.isArray(list) ? list : []).slice(0, 12).filter((x) => x && typeof x.value === 'string' && x.value)
      .map((x) => ({ value: HEX6.test(x.value) ? x.value.toLowerCase() : x.value.slice(0, 40), label: str(x.label, 60) || x.value.slice(0, 40), color: [x.color, x.value].find((c) => typeof c === 'string' && HEX6.test(c)) || '',
        ...(Array.isArray(x.colors) && x.colors.length > 1 && x.colors.length < 7 && x.colors.every((c) => typeof c === 'string' && HEX6.test(c)) ? { colors: x.colors.map((c) => c.toLowerCase()) } : {}) }));
  }
  const colorOf = (list, v) => (typeof v !== 'string' ? '' : HEX6.test(v) ? v.toLowerCase() : list.some((x) => x.value === v) ? v : '');

  const TYPES = ['bool', 'text', 'number', 'choice', 'color'];
  function setting(s) {
    if (!s || typeof s !== 'object' || !/^[a-zA-Z][\w]{0,39}$/.test(s.key || '') || !TYPES.includes(s.type)) return null;
    const o = { key: s.key, type: s.type, label: str(s.label, 80) || s.key, hint: str(s.hint, 300) };
    if (s.type === 'bool') o.default = s.default === true;
    if (s.type === 'text') { o.max = Math.min(2000, Math.max(1, Number(s.max) || 200)); o.default = str(s.default, o.max); o.secret = s.secret === true; }
    if (s.type === 'number') {
      o.min = Number.isFinite(s.min) ? s.min : 0;
      o.max = Number.isFinite(s.max) ? s.max : 1e9;
      if (o.max < o.min) return null;
      o.default = Math.min(o.max, Math.max(o.min, Number.isFinite(s.default) ? s.default : o.min));
    }
    if (s.type === 'choice') {
      o.options = (Array.isArray(s.options) ? s.options : []).slice(0, 20)
        .filter((x) => x && typeof x.value === 'string').map((x) => ({ value: x.value.slice(0, 40), label: str(x.label, 60) || x.value }));
      if (!o.options.length) return null;
      o.default = o.options.some((x) => x.value === s.default) ? s.default : o.options[0].value;
    }
    if (s.type === 'color') {
      o.options = colors(s.options);
      o.default = colorOf(o.options, s.default) || (o.options[0] ? o.options[0].value : '#0a84ff');
    }
    return o;
  }

  const insidePath = (v, ext) => typeof v === 'string' && v.length <= 200 && ext.test(v) && /^[\w][\w./-]*$/.test(v) && !v.split('/').some((x) => !x || x === '.' || x === '..');

  // ---- what a plugin adds to TwinDesk's window: contributes {pages, cards, general, themes} ----

  const CONTRIB_ID = /^[a-z][a-z0-9-]{0,19}$/;
  const PAGE = /^[a-z][a-z0-9-]{0,39}$/;
  // A name in the window: {me} and {name} would be filled in as TwinDesk's own names are.
  const title = (v, max) => str(typeof v === 'string' ? v.replace(/[{}]/g, '') : '', max);
  const tabId = (plugin, id) => `p-${plugin}-${id}`;
  // A theme: colours, and nothing that runs. Refused when it couldn't be read: its text on its background and cards
  // needs the contrast WCAG asks for (4.5), its accent 3 on a card.
  const HEX6 = /^#[0-9a-f]{6}$/i;
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((n, c, i) => n + c * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const SHADES = ['background', 'card', 'text', 'accent', 'sidebar', 'control', 'muted', 'good', 'warn', 'bad']; // the first four: needed
  function themes(list) {
    const bad = (why) => ({ ok: false, why: `contributes.themes: ${why}` });
    if (!Array.isArray(list) || list.length > 8) return bad('a list of up to 8');
    const out = [];
    for (const x of list) {
      if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !CONTRIB_ID.test(x.id) || out.some((o) => o.id === x.id)) return bad('each needs an id of its own, 1–20 lowercase letters, digits and dashes');
      const o = { id: x.id, name: title(x.name, 40), radius: Number.isFinite(x.radius) ? Math.min(24, Math.max(0, Math.round(x.radius))) : 10 };
      if (!o.name) return bad(`${x.id}: name`);
      for (const k of ['light', 'dark']) {
        const c = x[k] && typeof x[k] === 'object' ? x[k] : {};
        for (const [i, s] of SHADES.entries()) if (c[s] === undefined ? i < 4 : typeof c[s] !== 'string' || !HEX6.test(c[s])) return bad(`${x.id}.${k}.${s}: a colour like #1e1e1f`);
        o[k] = Object.fromEntries(SHADES.filter((s) => c[s]).map((s) => [s, c[s].toLowerCase()]));
        for (const [a, b, least] of [['text', 'background', 4.5], ['text', 'card', 4.5], ['text', 'sidebar', 4.5], ['text', 'control', 4.5], ['muted', 'card', 4.5], ['accent', 'card', 3]]) {
          if (c[a] && c[b] && contrast(c[a], c[b]) < least) return bad(`${x.id}.${k}: ${a} can’t be read on ${b} (contrast ${contrast(c[a], c[b]).toFixed(1)}, at least ${least})`);
        }
      }
      if (x.colors !== undefined) {
        if (!Array.isArray(x.colors) || x.colors.length !== 3 || !x.colors.every((c) => typeof c === 'string' && HEX6.test(c))) return bad(`${x.id}.colors: three colours`);
        o.colors = x.colors.map((c) => c.toLowerCase());
      }
      if (x.accents !== undefined) { // what Accent colour offers beside the theme's own; without them there's no such setting
        if (!Array.isArray(x.accents) || x.accents.length > 12) return bad(`${x.id}.accents: a list of up to 12`);
        o.accents = [];
        for (const a of x.accents) {
          const n = { id: a && a.id, name: title(a && a.name, 40) };
          if (typeof n.id !== 'string' || !CONTRIB_ID.test(n.id) || !n.name || o.accents.some((y) => y.id === n.id)) return bad(`${x.id}.accents: each needs a name, and an id of its own`);
          for (const k of ['light', 'dark']) {
            if (typeof a[k] !== 'string' || !HEX6.test(a[k])) return bad(`${x.id}.accents.${n.id}.${k}: a colour like #1e1e1f`);
            if (contrast(a[k], o[k].card) < 3) return bad(`${x.id}.accents.${n.id}.${k}: can’t be read on card (contrast ${contrast(a[k], o[k].card).toFixed(1)}, at least 3)`);
            n[k] = a[k].toLowerCase();
          }
          o.accents.push(n);
        }
        if (!o.accents.length) delete o.accents;
      }
      out.push(o);
    }
    return { ok: true, list: out };
  }
  // An icon of its own for the sidebar: SVG path data on 64 × 64, {line} drawn as lines and {fill} filled, in the sidebar's colours.
  function drawing(v) {
    const o = {};
    for (const k of ['line', 'fill']) if (v && typeof v[k] === 'string' && v[k].length <= 1500 && /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9 .,-]*$/.test(v[k])) o[k] = v[k];
    return o.line || o.fill ? o : null;
  }
  function contributes(raw, name) {
    const out = { pages: [], cards: [], general: [] };
    if (raw === undefined || raw === null) return { ok: true, c: null };
    if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: 'contributes: an object of pages, cards, general and themes' };
    if (raw.themes !== undefined) {
      const r = themes(raw.themes);
      if (!r.ok) return r;
      if (r.list.length) out.themes = r.list;
    }
    const ICONS_NAV = require('./navlayout.js').ICONS; // manifests are only read in the main
    for (const [kind, max] of [['pages', 8], ['cards', 20], ['general', 8]]) {
      if (raw[kind] === undefined) continue;
      if (!Array.isArray(raw[kind]) || raw[kind].length > max) return { ok: false, why: `contributes.${kind}: a list of up to ${max}` };
      const ids = new Set();
      for (const x of raw[kind]) {
        if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !CONTRIB_ID.test(x.id) || ids.has(x.id)) return { ok: false, why: `contributes.${kind}: each needs an id of its own, 1–20 lowercase letters, digits and dashes` };
        ids.add(x.id);
        const o = { id: x.id, title: title(x.title, 40) || name };
        if (kind === 'pages') {
          o.desc = title(x.desc, 300);
          o.icon = ICONS_NAV.includes(x.icon) ? x.icon : drawing(x.icon) || 'apps';
          o.color = /^#[0-9a-f]{6}$/i.test(x.color || '') ? x.color : '#6e6e73';
          if (x.html !== undefined) {
            if (!insidePath(x.html, /\.html$/)) return { ok: false, why: 'contributes.pages: html is an .html file inside the plugin' };
            o.html = x.html;
          }
        } else if (kind === 'cards') {
          if (typeof x.page !== 'string' || !PAGE.test(x.page)) return { ok: false, why: 'contributes.cards: page is the id of a TwinDesk page' };
          o.page = x.page;
          if (typeof x.tab === 'string' && PAGE.test(x.tab)) o.tab = x.tab;
        }
        out[kind].push(o);
      }
    }
    return { ok: true, c: out.pages.length || out.cards.length || out.general.length || out.themes ? out : null };
  }

  // Themes and nothing else: the Plugins window has them in a tab of their own.
  const onlyThemes = (m) => !m.main && !!(m.contributes && m.contributes.themes);

  // A tool for agents (MCP): an op of the plugin's ctx.handle(), what it does, its arguments as JSON
  // Schema (an object), and remote: other devices may call it here (only those the person allowed).
  function tool(t) {
    if (!t || typeof t !== 'object' || !OP.test(t.op || '')) return null;
    const description = str(t.description, 1000);
    if (!description) return null;
    const input = t.input === undefined ? { type: 'object', properties: {} } : t.input;
    if (!input || typeof input !== 'object' || Array.isArray(input) || input.type !== 'object') return null;
    let json;
    try { json = JSON.stringify(input); } catch (_) { return null; }
    if (json.length > 8192) return null;
    return { op: t.op, description, input: JSON.parse(json), remote: t.remote === true };
  }

  // A shortcut (shared/plugin-shortcuts.js): an op of the plugin's ctx.handle() a key runs from anywhere, its
  // name in the Shortcuts list, its default keys (an Electron accelerator; held only for a bundled plugin, a
  // plugin added by hand gets a key when the person gives it one) and device: true when the person picks the
  // device it goes to (the handler gets {device: id, or '' for none picked}).
  function shortcut(x) {
    if (!x || typeof x !== 'object' || !OP.test(x.op || '')) return null;
    const label = str(x.label, 60);
    if (!label) return null;
    const keys = typeof x.keys === 'string' && x.keys.length <= 60 && /^[\w`\-=[\]\\;',./+ ]+$/.test(x.keys) ? x.keys : '';
    return { op: x.op, label, keys, device: x.device === true };
  }

  // A twindesk-plugin.json. bundled: one that came with the app (may be on by default).
  function manifest(raw, { bundled = false } = {}) {
    const bad = (why) => ({ ok: false, m: null, why });
    if (!raw || typeof raw !== 'object') return bad('not a JSON object');
    if (!ID.test(raw.id || '')) return bad('id: 2–40 lowercase letters, digits and dashes, starting with a letter');
    if (!SEMVER.test(raw.version || '')) return bad('version: like 1.0.0');
    const name = str(raw.name, 60);
    if (!name) return bad('name');
    const con = contributes(raw.contributes, name.replace(/[{}]/g, ''));
    if (!con.ok) return bad(con.why);
    const main = str(raw.main || (con.c && con.c.themes && !raw.page ? '' : 'main.js'), 200); // only themes: no code at all
    if (main && (!/^[\w./-]+\.js$/.test(main) || main.split('/').includes('..') || main.startsWith('/'))) return bad('main: a .js file inside the plugin');
    const eng = raw.engines && typeof raw.engines === 'object' ? raw.engines : {};
    if (eng.api !== undefined && eng.api !== API) return bad(`engines.api: this TwinDesk has plugin API ${API}`);
    const platforms = Array.isArray(raw.platforms) ? raw.platforms.filter((p) => PLATFORMS.includes(p)) : PLATFORMS.slice();
    if (!platforms.length) return bad('platforms: mac, win and/or linux');
    const odd = unknownCaps(raw.needs); // wants: what this TwinDesk hasn't is left out
    if (odd.length) return bad(`needs: this TwinDesk doesn’t give ${odd.map(String).join(', ').slice(0, 100)}`);
    const needs = capsOf(raw.needs);
    const wants = capsOf(raw.wants).filter((c) => !needs.includes(c));
    if ([...needs, ...wants].includes('remote') && !needs.includes('peer')) return bad('needs: remote goes with peer');
    let page = null;
    if (raw.page && typeof raw.page === 'object') {
      page = { title: str(raw.page.title, 40) || name, desc: str(raw.page.desc, 300), icon: ICONS.includes(raw.page.icon) ? raw.page.icon : 'apps' };
      // Its own HTML, drawn in a sandboxed frame on its page (shared/plugin-frame.js): a file of its folder.
      if (raw.page.html !== undefined) {
        const h = typeof raw.page.html === 'string' ? raw.page.html.replace(/\\/g, '/') : '';
        if (!/^[A-Za-z0-9_][A-Za-z0-9_.\/-]{0,199}\.html?$/.test(h) || h.split('/').some((x) => !x || x === '.' || x === '..') || /^_td\//.test(h)) return bad('page.html: an .html file inside the plugin’s folder, like ui/index.html');
        page.html = h;
      }
      if (!needs.includes('page')) needs.push('page');
    }
    const settings = (Array.isArray(raw.settings) ? raw.settings : []).slice(0, 80).map(setting).filter(Boolean);
    if (new Set(settings.map((s) => s.key)).size !== settings.length) return bad('settings: two with the same key');
    const tools = (Array.isArray(raw.tools) ? raw.tools : []).slice(0, 40).map(tool);
    if (tools.some((x) => !x)) return bad('tools: each one an op, a description and input as a JSON Schema object');
    if (new Set(tools.map((x) => x.op)).size !== tools.length) return bad('tools: two with the same op');
    if (tools.length && !needs.includes('localApi')) needs.push('localApi'); // agents reach them through the Local API
    const shortcuts = (Array.isArray(raw.shortcuts) ? raw.shortcuts : []).slice(0, 20).map(shortcut);
    if (shortcuts.some((x) => !x)) return bad('shortcuts: each one an op and a label (keys and device optional)');
    if (new Set(shortcuts.map((x) => x.op)).size !== shortcuts.length) return bad('shortcuts: two with the same op');
    const messages = [...new Set(Array.isArray(raw.messages) ? raw.messages.slice(0, 20) : [])];
    if (messages.some((x) => typeof x !== 'string' || !PREFIX.test(x) || x === 'plugin')) return bad('messages: prefixes like "lock" (2–20 lowercase letters and digits)');
    if (messages.length && !needs.includes('messages')) needs.push('messages');
    // helper: the native helper's ops it calls (ctx.helper.request), each named.
    const helper = [...new Set(Array.isArray(raw.helper) ? raw.helper.slice(0, 40) : [])];
    if (helper.some((x) => typeof x !== 'string' || !/^[a-zA-Z][\w]{1,40}$/.test(x))) return bad('helper: the helper’s op names');
    if (helper.length && !needs.includes('helper')) needs.push('helper');
    // ui: its window scripts and styles (.js, .css in its folder), drawn with the app's own parts; bundled only.
    const ui = bundled ? [...new Set(Array.isArray(raw.ui) ? raw.ui.slice(0, 10) : [])].filter((x) => typeof x === 'string' && /^[\w-]+(\/[\w-]+)*\.(js|css)$/.test(x)) : [];
    // schemes: links of these kinds ctx.open may open too (spotify: …), for a bundled plugin; else web pages only.
    const schemes = bundled ? [...new Set(Array.isArray(raw.schemes) ? raw.schemes.slice(0, 10) : [])].filter((x) => typeof x === 'string' && /^[a-z][a-z0-9+.-]{1,30}$/.test(x) && !['file', 'javascript', 'data', 'vbscript'].includes(x)) : [];
    // places: the app's pages it adds to or takes from (their ids: 'deck', 'media' …), which light up in the
    // sidebar when it's turned on or off (shared/ui-plugin-moves.js); its own page lights up anyway.
    const places = [...new Set(Array.isArray(raw.places) ? raw.places.slice(0, 12) : [])].filter((x) => typeof x === 'string' && /^[a-z][\w-]{0,40}$/.test(x));
    // pair: what it needs on the other device to work with it (shared/plugin-pairs.js): 'both' (itself there too:
    // Clipboard), 'one' (this side is enough: Phone screen), 'none' (no other device: the default), or an object
    // {mode?, with?, devices?}: with: another plugin there instead (Share screen needs Receive screen); devices:
    // 'all' (the default), 'phones' or 'computers': the devices it's for (Phone screen: phones only).
    const pr = raw.pair && typeof raw.pair === 'object' ? raw.pair : { mode: raw.pair };
    const pair = {
      mode: ID.test(pr.with || '') ? 'with' : ['both', 'one', 'none'].includes(pr.mode) ? pr.mode : 'none',
      ...(ID.test(pr.with || '') ? { with: pr.with } : {}),
      devices: ['phones', 'computers'].includes(pr.devices) ? pr.devices : 'all',
    };
    // Its page on a phone (shared/plugin-phone.js): with the files of the folder it is in, and nothing else of the plugin.
    let phone = null;
    if (raw.phone && typeof raw.phone === 'object') {
      if (!insidePath(raw.phone.html, /\.html$/) || !raw.phone.html.includes('/')) return bad('phone.html: an .html file in a folder of the plugin');
      phone = { title: str(raw.phone.title, 40) || name, desc: str(raw.phone.desc, 200), html: raw.phone.html, uses: PHONE_USES.filter((u) => Array.isArray(raw.phone.uses) && raw.phone.uses.includes(u)), away: raw.phone.away === true, ...(raw.phone.scene === true ? { scene: true } : {}) };
    }
    return {
      ok: true,
      why: '',
      m: {
        id: raw.id, name, version: raw.version, main, platforms, needs, wants, page, phone, contributes: con.c, settings, tools, shortcuts, messages, helper, schemes, ui, places, pair,
        description: str(raw.description, 300), author: str(raw.author, 100), license: str(raw.license, 40), homepage: /^https:\/\//.test(raw.homepage || '') ? str(raw.homepage, 300) : '',
        twindesk: str(eng.twindesk, 40), api: API,
        default: bundled && raw.default === true,
        bundled: !!bundled,
      },
    };
  }

  // The first TwinDesk a range takes: '>=3.4.2 <4' → '3.4.2'.
  const from = (range) => { const m = />=(\d+(?:\.\d+){0,2})/.exec(String(range || '')); return m ? m[1].split('.').concat(['0', '0']).slice(0, 3).join('.') : ''; };

  // Can m run on this system (an id of SYSTEMS) of this TwinDesk version, and which capabilities it gets:
  // its needs, plus the wants the system has.
  function fit(m, system, version) {
    const sys = SYSTEMS[system];
    const no = (why, missing = []) => ({ ok: false, why, missing, granted: [] });
    if (!sys || !sys.runs) return no(sys ? sys.why : 'unknown system');
    if (!m.platforms.includes(system)) return no(`Not made for ${sys.label}`);
    if (m.twindesk && version && !satisfies(version, m.twindesk)) return no(from(m.twindesk) && !satisfies(version, `>=${from(m.twindesk)}`) ? `Requires TwinDesk ${from(m.twindesk)} or later` : 'Not made for this version of TwinDesk');
    const missing = m.needs.filter((c) => !sys.caps.includes(c));
    if (missing.length) return no(`${sys.label} can’t give it: ${missing.join(', ')}`, missing);
    const own = (c) => !CAPS[c].firstParty || m.bundled;
    const theirs = m.needs.filter((c) => !own(c));
    if (theirs.length) return no(`Only plugins that come with TwinDesk can use: ${theirs.join(', ')}`, theirs);
    return { ok: true, why: '', missing: [], granted: [...m.needs, ...m.wants.filter((c) => sys.caps.includes(c) && own(c))] };
  }

  // The plugin's settings: saved values that fit, defaults for the rest.
  function settings(m, saved) {
    const s = saved && typeof saved === 'object' ? saved : {};
    const out = {};
    for (const d of m.settings) out[d.key] = value(d, s[d.key]);
    return out;
  }
  function value(d, v) {
    if (d.type === 'bool') return typeof v === 'boolean' ? v : d.default;
    if (d.type === 'text') return typeof v === 'string' ? v.slice(0, d.max) : d.default;
    if (d.type === 'number') return Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.min(d.max, Math.max(d.min, Number(v))) : d.default;
    if (d.type === 'choice') return d.options.some((o) => o.value === v) ? v : d.default;
    if (d.type === 'color') return colorOf(d.options, v) || d.default;
    return undefined;
  }

  // A page as a plugin describes it: cards of rows, each row a label, a hint, and at most one of a
  // value (text), a button (an op of the plugin), a toggle (a switch: its op gets {on}) or a setting
  // (by key). Everything else is dropped, so the window only ever draws known parts with text in them
  // (no HTML). vars fill {names} in a row's label, hint and value (translated first, for a bundled plugin).
  // A card may instead be a chat (an agent, a bot): its messages, a box whose text goes to an op, and
  // while busy a line saying so and Stop. Agent text is drawn with a little Markdown (paragraphs,
  // lists, **bold**, `code`, code blocks), still as text.
  // A card may name its tab: cards with tabs are shown one tab at a time, under a tab bar (in their order). A
  // row may have up to three buttons instead of one; a button may ask first (confirm: the question) and switch
  // to a tab once it ran (tab).
  // Upstream's rows (3.4.0): an icon and more controls, each naming an op that gets {…args, value}: a switch, a select,
  // pictures to pick from, a slider, an input, a colour, a shortcut recorder, a menu. A card may have a long list too.
  const KINDS = ['', 'good', 'warn', 'bad'];
  const ICON_MAX = 32 * 1024;
  const LIST_MAX = 1000;
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const scalar = (v) => (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) ? v : typeof v === 'string' ? v.slice(0, 4000) : null);
  // {op, args} of a control, or null when it names no op.
  const run = (x) => (isObj(x) && typeof x.op === 'string' && OP.test(x.op) ? { op: x.op, args: isObj(x.args) ? x.args : {} } : null);
  const icon = (v) => (typeof v === 'string' && v.length <= Math.ceil(ICON_MAX / 3) * 4 + 30 && /^data:image\/(png|webp);base64,[A-Za-z0-9+/]+=*$/.test(v) ? v : '');
  // The picture of a choice: also an SVG, which as an <img> runs and loads nothing.
  const picture = (v) => icon(v) || (typeof v === 'string' && v.length <= Math.ceil(ICON_MAX / 3) * 4 + 30 && /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+=*$/.test(v) ? v : '');
  function options(list) {
    return (Array.isArray(list) ? list : []).slice(0, 200).map((x) => (isObj(x) ? { value: scalar(x.value), label: str(x.label, 80) } : { value: scalar(x), label: '' }))
      .filter((x) => x.value !== null).map((x) => ({ value: x.value, label: x.label || String(x.value) }));
  }
  const FROM = ['you', 'agent', 'step', 'error', 'note'];
  const STEP = ['running', 'ok', 'failed', 'stopped'];
  const button = (b) => (b && OP.test(b.op || '') ? {
    label: str(b.label, 40) || b.op, op: b.op, args: isObj(b.args) ? b.args : {}, primary: b.primary === true,
    ...(b.danger === true ? { danger: true } : {}), ...(str(b.confirm, 300) ? { confirm: str(b.confirm, 300) } : {}), ...(str(b.tab, 30) ? { tab: str(b.tab, 30) } : {}),
  } : null);
  // A file added to a message (an agent's chat): its name and kind, with its id and size while it waits to go.
  const FILE_KINDS = ['text', 'image', 'pdf', 'file'];
  const file = (f) => (f && str(f.name, 120) ? {
    name: str(f.name, 120), kind: FILE_KINDS.includes(f.kind) ? f.kind : 'file',
    ...(/^[\w-]{1,40}$/.test(f.id || '') ? { id: f.id } : {}), ...(Number.isFinite(f.size) && f.size >= 0 ? { size: f.size } : {}),
  } : null);
  function chat(c) {
    const msgs = (Array.isArray(c.messages) ? c.messages : []).slice(-150).filter((m) => m && FROM.includes(m.from)).map((m) => {
      const out = { from: m.from, text: str(m.text, 6000), at: Number.isFinite(m.at) ? m.at : 0 };
      const files = Array.isArray(m.files) ? m.files.slice(0, 20).map(file).filter(Boolean) : [];
      if (files.length) out.files = files;
      if (m.from === 'step') Object.assign(out, { label: str(m.label, 80), sub: str(m.sub, 80), state: STEP.includes(m.state) ? m.state : 'ok', detail: str(m.detail, 2000), result: str(m.result, 2000) });
      return out;
    });
    const send = c.send && OP.test(c.send.op || '') ? { op: c.send.op, arg: /^[a-z]\w{0,30}$/i.test(c.send.arg || '') ? c.send.arg : 'text', placeholder: str(c.send.placeholder, 120), label: str(c.send.label, 20) } : null;
    return {
      status: c.status ? { text: str(c.status.text, 120), kind: KINDS.includes(c.status.kind) ? c.status.kind : '' } : null,
      messages: msgs,
      busy: c.busy ? { text: str(c.busy.text, 120) } : null,
      send, stop: button(c.stop),
      // Files for the next message: a button (its op gets {pick: true}), drops and pastes (its op gets {name, data:
      // base64}), each waiting file with × (its op gets {remove: id}).
      attach: c.attach && OP.test(c.attach.op || '') ? { op: c.attach.op, hint: str(c.attach.hint, 160), files: (Array.isArray(c.attach.files) ? c.attach.files : []).slice(0, 20).map(file).filter((f) => f && f.id) } : null,
      link: c.link && OP.test(c.link.op || '') ? { op: c.link.op } : null, // a link in a message: this op gets {url}
      disabled: str(c.disabled, 300),
      actions: (Array.isArray(c.actions) ? c.actions : []).slice(0, 4).map(button).filter(Boolean),
      suggestions: (Array.isArray(c.suggestions) ? c.suggestions : []).slice(0, 6).map((x) => str(x, 200)).filter(Boolean),
      empty: c.empty ? { title: str(c.empty.title, 80), text: str(c.empty.text, 300) } : null,
    };
  }
  const vars = (v) => {
    if (!v || typeof v !== 'object') return null;
    const out = {};
    for (const [k, x] of Object.entries(v).slice(0, 10)) if (/^[a-zA-Z]\w{0,30}$/.test(k) && ['string', 'number'].includes(typeof x)) out[k] = str(String(x), 200);
    return Object.keys(out).length ? out : null;
  };
  const toggle = (g) => (g && OP.test(g.op || '') ? { on: g.on === true, op: g.op, disabled: g.disabled === true } : null);
  function row(r) {
    const o = { label: str(r && r.label, 120), hint: str(r && r.hint, 300) };
    if (!isObj(r)) return o;
    if (vars(r.vars)) o.vars = vars(r.vars);
    if (icon(r.icon)) o.icon = icon(r.icon);
    const many = (v, n) => (Array.isArray(v) ? v : []).slice(0, n).map(button).filter(Boolean);
    if (r.value !== undefined && r.value !== null) o.value = { text: str(String(r.value), 200), kind: KINDS.includes(r.kind) ? r.kind : '' };
    else if (button(r.button)) o.button = button(r.button);
    else if (toggle(r.toggle)) o.toggle = toggle(r.toggle);
    else if (typeof r.setting === 'string') o.setting = r.setting.slice(0, 40);
    if (many(r.buttons, 6).length) o.buttons = many(r.buttons, 6);
    if (many(r.menu, 20).length) o.menu = many(r.menu, 20);
    let x = run(r.switch);
    if (x) o.switch = { ...x, value: r.switch.value === true, ...(r.switch.disabled === true ? { disabled: true } : {}) };
    x = run(r.select);
    if (x && options(r.select.options).length) o.select = { ...x, value: scalar(r.select.value), options: options(r.select.options) };
    x = run(r.pick);
    if (x) {
      const list = (Array.isArray(r.pick.options) ? r.pick.options : []).slice(0, 40).filter((y) => isObj(y) && scalar(y.value) !== null && picture(y.image))
        .map((y) => ({ value: scalar(y.value), label: str(y.label, 40) || String(scalar(y.value)), image: picture(y.image) }));
      if (list.length) o.pick = { ...x, value: scalar(r.pick.value), options: list };
    }
    x = run(r.slider);
    if (x) {
      const min = num(r.slider.min, 0), max = num(r.slider.max, 100);
      if (max > min) o.slider = { ...x, min, max, step: num(r.slider.step, 1) > 0 ? num(r.slider.step, 1) : 1, value: Math.min(max, Math.max(min, num(r.slider.value, min))) };
    }
    x = run(r.input);
    if (x) o.input = { ...x, value: typeof r.input.value === 'string' || typeof r.input.value === 'number' ? String(r.input.value).slice(0, 4000) : '', placeholder: str(r.input.placeholder, 120), max: Math.round(Math.min(4000, Math.max(1, num(r.input.max, 200)))), ...(r.input.password === true ? { password: true } : {}) };
    x = run(r.color);
    if (x) { const list = colors(r.color.options); o.color = { ...x, value: colorOf(list, r.color.value), options: list }; }
    x = run(r.keys);
    if (x) o.keys = { ...x, value: str(r.keys.value, 80), ...(r.keys.any === true ? { any: true } : {}) }; // any: one key on its own, by its code
    return o;
  }
  const rows = (list, max = 50) => (Array.isArray(list) ? list : []).slice(0, max).map(row);
  function card(c) {
    return {
      title: str(c && c.title, 80),
      ...(c && str(c.tab, 30) ? { tab: str(c.tab, 30) } : {}),
      note: c && c.note ? { kind: KINDS.includes(c.note.kind) ? c.note.kind || 'info' : 'info', text: str(c.note.text, 500) } : null,
      ...(c && c.chat && typeof c.chat === 'object' ? { chat: chat(c.chat) } : {}),
      // Settings that don't apply now (another provider's key): not drawn under Settings either.
      ...(c && Array.isArray(c.hide) ? { hide: c.hide.filter((k) => typeof k === 'string').slice(0, 40).map((k) => k.slice(0, 40)) } : {}),
      rows: rows(c && c.rows),
      ...(c && Array.isArray(c.list) ? { list: rows(c.list, LIST_MAX) } : {}), // long: it scrolls in a box of its own
    };
  }
  const page = (model) => (Array.isArray(model) ? model : model && Array.isArray(model.cards) ? model.cards : []).slice(0, 20).map(card);
  // What ctx.ui.card and ctx.ui.general return: rows, or one card {note, rows, list}.
  const one = (model) => card(Array.isArray(model) ? { rows: model } : isObj(model) ? model : {});

  // A plugin's README as its page in the Plugins window shows it: without its title and the bold line under it (the page has the
  // description), the pictures (they're shown above it)
  // and what only makes sense on GitHub.
  function about(md) {
    const out = [];
    let skip = false;
    let picture = false;
    for (const l of String(md || '').replace(/\r/g, '').replace(/^\s*# .*\n+(\*\*[^*\n]+\*\*\n)?/, '').split('\n')) {
      if (/^## /.test(l)) skip = /^## (Install|Pictures|Tests)\s*$/.test(l);
      const caption = picture && /^\*[^*].*\*$/.test(l);
      picture = /^!\[.*\]\(.*\)\s*$/.test(l);
      if (!skip && !picture && !caption) out.push(l);
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 20000);
  }


  // What a plugin puts on a device's row in Overview (ctx.devices.actions): {deviceId: [action]}.
  // when: 'offline' (shown while it isn't connected), 'online', or 'any'. busy: shown, not pressable.
  // hint: replaces the row's own line while the action is busy (a bundled plugin's, translated; vars fill it).
  const WHEN = ['offline', 'online', 'any'];
  function actions(model) {
    const out = {};
    if (!model || typeof model !== 'object') return out;
    for (const [dev, list] of Object.entries(model).slice(0, 100)) {
      if (typeof dev !== 'string' || dev.length > 100 || !Array.isArray(list)) continue;
      const acts = list.slice(0, 4).map((a) => (a && OP.test(a.op || '') && str(a.label, 40) ? {
        op: a.op, label: str(a.label, 40), args: a.args && typeof a.args === 'object' ? a.args : {},
        when: WHEN.includes(a.when) ? a.when : 'any', busy: a.busy === true, hint: str(a.hint, 200), ...(vars(a.vars) ? { vars: vars(a.vars) } : {}),
      } : null)).filter(Boolean);
      if (acts.length) out[dev] = acts;
    }
    return out;
  }

  const api = { API, CAPS, PHONE_USES, SYSTEMS, PLATFORMS, ICONS, T, MAX_MSG, MAX_BIN, ID, OP, SEMVER, compare, satisfies, from, manifest, tool, shortcut, fit, settings, value, page, one, actions, contributes, onlyThemes, about, insidePath, tabId };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TdPlugins = api;
})(typeof window !== 'undefined' ? window : globalThis);
