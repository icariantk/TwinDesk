// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The files a person's plugin carries, by what they are and not only by their name (docs/plugins.md › Files):
//   text      code and data anyone can read (any ending: .js, .json, .md, .py, .cs, .ps1 …): valid UTF-8, no NUL
//   asset     pictures, sounds and fonts, binary but data (.png, .jpg, .wav, .woff2 …): their first bytes must match
//   compiled  programs nobody can read (Windows MZ, ELF, Mach-O, .node, .dll …): never written by the Agent
// A script (a text file in a language that runs: Python, C#, PowerShell …) is text, and is listed as a program
// the plugin carries, so the person sees it (the Plugins page, the check) instead of it hiding as .txt.
//   accept(name, buf) → {type, lang?, mime?}            what a file may be written as, or throws why not
//   kind(name, head)  → {type, lang?, mime?}            what a file is, from its name and first bytes
//   scan(dir)         → {programs, starts, notes}       a plugin folder: the programs it carries, the .js files
//                                                        that start programs (child_process), and notes on files
//                                                        kept in disguise (code as .txt, base64 pictures)
//   isText(buf)                                          valid UTF-8 without NUL
//   runsPrograms(r), asksExec(m)                         whether a scan found programs, whether a manifest asks for exec
// CommonJS, main process and tests.
'use strict';

const fs = require('fs');
const path = require('path');

// Languages whose files run (a script, or source a plugin compiles: C# through PowerShell's Add-Type).
const SCRIPTS = {
  py: 'Python', pyw: 'Python', cs: 'C#', ps1: 'PowerShell', psm1: 'PowerShell', sh: 'shell', bash: 'shell', zsh: 'shell',
  command: 'shell', bat: 'batch', cmd: 'batch', vbs: 'VBScript', applescript: 'AppleScript', swift: 'Swift', rb: 'Ruby',
  pl: 'Perl', lua: 'Lua', c: 'C', cc: 'C++', cpp: 'C++', m: 'Objective-C', java: 'Java', kt: 'Kotlin', go: 'Go', rs: 'Rust',
};

// Binary data a plugin may carry, each with the bytes it starts with.
const at = (b, i, s) => b.length >= i + s.length && b.subarray(i, i + s.length).equals(Buffer.from(s, 'latin1'));
const ASSETS = {
  png: { mime: 'image/png', is: (b) => at(b, 0, '\x89PNG\r\n\x1a\n') },
  jpg: { mime: 'image/jpeg', is: (b) => at(b, 0, '\xff\xd8\xff') },
  jpeg: { mime: 'image/jpeg', is: (b) => at(b, 0, '\xff\xd8\xff') },
  gif: { mime: 'image/gif', is: (b) => at(b, 0, 'GIF87a') || at(b, 0, 'GIF89a') },
  webp: { mime: 'image/webp', is: (b) => at(b, 0, 'RIFF') && at(b, 8, 'WEBP') },
  ico: { mime: 'image/x-icon', is: (b) => at(b, 0, '\x00\x00\x01\x00') },
  wav: { mime: 'audio/wav', is: (b) => at(b, 0, 'RIFF') && at(b, 8, 'WAVE') },
  mp3: { mime: 'audio/mpeg', is: (b) => at(b, 0, 'ID3') || (b.length > 1 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) },
  ogg: { mime: 'audio/ogg', is: (b) => at(b, 0, 'OggS') },
  woff: { mime: 'font/woff', is: (b) => at(b, 0, 'wOFF') },
  woff2: { mime: 'font/woff2', is: (b) => at(b, 0, 'wOF2') },
  ttf: { mime: 'font/ttf', is: (b) => at(b, 0, '\x00\x01\x00\x00') || at(b, 0, 'true') },
  otf: { mime: 'font/otf', is: (b) => at(b, 0, 'OTTO') },
};
const ASSET_LIST = Object.keys(ASSETS).join(', ');

// Compiled programs and libraries: by their ending, and by their first bytes whatever they're called.
const COMPILED_EXT = new Set(['exe', 'dll', 'so', 'dylib', 'node', 'msi', 'com', 'scr', 'sys', 'app', 'scpt', 'jar', 'class', 'pyc', 'wasm']);
const compiledBytes = (b) => at(b, 0, 'MZ') || at(b, 0, '\x7fELF') || at(b, 0, '\x00asm')
  || [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca].some((n) => b.length >= 4 && b.readUInt32BE(0) === n);
const HEAD = 16; // bytes kind() needs

const ext = (name) => { const m = /\.([a-z0-9]+)$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; };
const isText = (b) => { if (b.includes(0)) return false; try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch (_) { return false; } };

// What a file is, from its name and its first bytes (at least HEAD of them).
function kind(name, head) {
  const e = ext(name);
  if (COMPILED_EXT.has(e) || compiledBytes(head)) return { type: 'compiled', lang: 'compiled program' };
  if (ASSETS[e]) return { type: 'asset', mime: ASSETS[e].mime };
  if (SCRIPTS[e]) return { type: 'text', lang: SCRIPTS[e] };
  return { type: 'text' };
}

// Whether buf may be written as name into a person's plugin: {type, lang?, mime?}, or an Error saying why not.
function accept(name, buf) {
  const base = path.basename(String(name || ''));
  const e = ext(base);
  if (COMPILED_EXT.has(e) || compiledBytes(buf)) {
    throw new Error(`${base} is a compiled program: a plugin carries its programs as source anyone can read (a .cs, .py, .ps1 …), never built`);
  }
  if (ASSETS[e]) {
    if (!ASSETS[e].is(buf)) throw new Error(`${base} isn’t a .${e} file: its first bytes don’t match (send its bytes with encoding: base64)`);
    return { type: 'asset', mime: ASSETS[e].mime };
  }
  if (!isText(buf)) {
    throw new Error(`${base} isn’t text: a plugin’s files are text (any ending), or pictures, sounds and fonts (${ASSET_LIST}) with encoding: base64`);
  }
  return SCRIPTS[e] ? { type: 'text', lang: SCRIPTS[e] } : { type: 'text' };
}

// Bytes in disguise: a .txt (or a file without an ending) that is only base64, or a script or picture named
// x.py.txt. Said in the check so the agent stores the real file instead.
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
function disguise(rel, readHead) {
  const base = path.basename(rel);
  const inner = /\.([a-z0-9]+)\.txt$/i.exec(base);
  if (inner && (SCRIPTS[inner[1].toLowerCase()] || ASSETS[inner[1].toLowerCase()])) {
    return `${rel}: a .${inner[1].toLowerCase()} file kept as .txt: give it its own name (${base.slice(0, -4)})`;
  }
  if (!/\.(txt|b64|base64)$/i.test(base) && ext(base)) return '';
  const text = readHead(64 * 1024).toString('latin1').replace(/[\r\n]+/g, ''); // base64 has line breaks at most: words have spaces
  if (text.length < 1024 || !B64.test(text)) return '';
  const head = Buffer.from(text.slice(0, 64), 'base64');
  const what = Object.entries(ASSETS).find(([, a]) => a.is(head));
  return `${rel}: base64 in a text file${what ? ` (a .${what[0]} file)` : compiledBytes(head) ? ' (a compiled program)' : ''}: keep it as the real file${what ? ` (${base.replace(/\.(txt|b64|base64)$/i, '')}.${what[0]})` : ''}`;
}

const TESTS = /(^|\/)(tests?\/|test[^/]*\.[cm]?js$|[^/]*\.test\.[cm]?js$)/i; // run by plugin_test, never by TwinDesk
const STARTS = /\brequire\(\s*['"](?:node:)?child_process['"]\s*\)|\bfrom\s+['"](?:node:)?child_process['"]/;

// A plugin folder: the programs it carries ({file, lang}), its .js files that start programs, and notes.
// had: what is read already (scanQuiet): file → its bytes.
function scan(dir, { max = 500, had = null } = {}) {
  const programs = [];
  const starts = [];
  const notes = [];
  let n = 0;
  const walk = (d, pre, depth) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (n >= max) return;
      const f = path.join(d, e.name);
      const rel = pre + e.name;
      if (e.isDirectory()) { if (depth < 8 && !['node_modules', '.git', '.test-data'].includes(e.name)) walk(f, `${rel}/`, depth + 1); continue; }
      if (!e.isFile()) continue;
      n++;
      const bytes = had && had.get(f);
      const readHead = (len) => {
        if (bytes) return bytes.subarray(0, len);
        let fd;
        try { fd = fs.openSync(f, 'r'); const b = Buffer.alloc(len); return b.subarray(0, fs.readSync(fd, b, 0, len, 0)); } catch (_) { return Buffer.alloc(0); } finally { if (fd !== undefined) fs.closeSync(fd); }
      };
      const k = kind(e.name, readHead(HEAD));
      if (k.lang) programs.push({ file: rel, lang: k.lang });
      if (/\.(c?js|mjs)$/i.test(e.name) && !TESTS.test(rel)) {
        try { if (STARTS.test(bytes ? bytes.toString('utf8') : fs.readFileSync(f, 'utf8'))) starts.push(rel); } catch (_) { /* unreadable: the check parses it */ }
      }
      const note = disguise(rel, readHead);
      if (note) notes.push(note);
    }
  };
  walk(dir, '', 0);
  return { programs, starts, notes };
}

// The same without holding up the main process: every file read in the background first.
async function scanQuiet(dir, { max = 500 } = {}) {
  const had = new Map();
  const walk = async (d, depth) => {
    for (const e of await fs.promises.readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (had.size >= max) return;
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 8 && !['node_modules', '.git', '.test-data'].includes(e.name)) await walk(f, depth + 1); } else if (e.isFile()) await fs.promises.readFile(f).then((b) => had.set(f, b), () => {});
    }
  };
  await walk(dir, 0);
  return scan(dir, { max, had });
}

const asksExec = (m) => [...((m && m.needs) || []), ...((m && m.wants) || [])].includes('exec');
const runsPrograms = (r) => !!(r && (r.programs.length || r.starts.length));

module.exports = { SCRIPTS, ASSETS, COMPILED_EXT, HEAD, ext, isText, kind, accept, scan, scanQuiet, asksExec, runsPrograms };
