// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a person's plugin carries (shared/plugin-filetypes.js): text under any name, scripts by language, pictures,
// sounds and fonts only when their bytes match, never a compiled program; a folder's programs, the .js that start
// programs (not its tests), and files in disguise (code as .txt, base64 pictures).
// Run with: node shared/test/plugin-filetypes.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const F = require('../plugin-filetypes.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-filetypes-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001', 'hex');
const refuses = (name, buf, re) => assert.throws(() => F.accept(name, buf), re, name);

try {
  // Text: any ending, scripts named by language.
  assert.deepStrictEqual(F.accept('main.js', Buffer.from('x')), { type: 'text' });
  assert.deepStrictEqual(F.accept('README', Buffer.from('hi')), { type: 'text' });
  assert.deepStrictEqual(F.accept('notes.yaml', Buffer.from('a: ñ')), { type: 'text' });
  for (const [name, lang] of [['a.py', 'Python'], ['b.cs', 'C#'], ['c.ps1', 'PowerShell'], ['d.sh', 'shell'], ['e.swift', 'Swift'], ['f.applescript', 'AppleScript'], ['g.bat', 'batch']]) {
    assert.deepStrictEqual(F.accept(name, Buffer.from('x')), { type: 'text', lang });
  }
  refuses('a.txt', Buffer.from([0x41, 0, 0x42]), /isn’t text/);
  refuses('a.js', Buffer.from([0xc3, 0x28]), /isn’t text/);
  refuses('data.bin', Buffer.from([1, 2, 255]), /isn’t text: .*encoding: base64/);

  // Assets: their bytes must match.
  assert.deepStrictEqual(F.accept('cat.png', PNG), { type: 'asset', mime: 'image/png' });
  assert.deepStrictEqual(F.accept('a.JPG', Buffer.from('ffd8ffe0', 'hex')), { type: 'asset', mime: 'image/jpeg' });
  assert.deepStrictEqual(F.accept('a.gif', Buffer.from('GIF89a')), { type: 'asset', mime: 'image/gif' });
  assert.deepStrictEqual(F.accept('a.webp', Buffer.from('RIFF\0\0\0\0WEBP')), { type: 'asset', mime: 'image/webp' });
  assert.deepStrictEqual(F.accept('a.wav', Buffer.from('RIFF\0\0\0\0WAVE')), { type: 'asset', mime: 'audio/wav' });
  assert.deepStrictEqual(F.accept('a.woff2', Buffer.from('wOF2')), { type: 'asset', mime: 'font/woff2' });
  refuses('cat.png', Buffer.from('iVBORw0KGgo='), /isn’t a \.png file/);
  refuses('a.webp', Buffer.from('RIFF\0\0\0\0WAVE'), /isn’t a \.webp file/);

  // Compiled: by ending, and by bytes whatever the name.
  for (const name of ['a.exe', 'b.dll', 'c.so', 'd.dylib', 'e.node', 'f.pyc']) refuses(name, Buffer.from('x'), /compiled program/);
  for (const head of ['MZ\x90\x00', '\x7fELF', '\xcf\xfa\xed\xfe', '\xca\xfe\xba\xbe', '\x00asm']) refuses('innocent.txt', Buffer.from(head, 'latin1'), /compiled program/);
  refuses('cat.png', Buffer.from('MZ\x90\x00', 'latin1'), /compiled program/);
  assert.strictEqual(F.kind('x.txt', Buffer.from('\x7fELF', 'latin1')).type, 'compiled');

  // A folder: programs, what starts programs (not its tests), and disguises.
  const w = (rel, data) => { const f = path.join(tmp, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  w('main.js', "const { spawn } = require('child_process');\n");
  w('lib/run.mjs', "import { execFile } from 'node:child_process';\n");
  w('lib/plain.js', 'module.exports = 1;\n');
  w('test.js', "require('child_process');\n");
  w('test/helpers.js', "require('child_process');\n");
  w('lib/x.test.js', "require('child_process');\n");
  w('helper/win.cs', 'class A {}');
  w('helper/lin.py', 'print(1)');
  w('helper/old.bin', Buffer.from('MZ\x90\x00', 'latin1'));
  w('helper/mac.py.txt', 'print(1)');
  w('sheets/cat.txt', Buffer.concat([PNG, Buffer.alloc(1500)]).toString('base64').replace(/(.{76})/g, '$1\n'));
  w('sheets/words.txt', 'just some words\n'.repeat(200));
  w('sheets/short.txt', PNG.toString('base64'));
  w('node_modules/x/y.py', 'print(1)');
  w('assets/cat.png', PNG);
  const r = F.scan(tmp);
  assert.deepStrictEqual(r.programs, [{ file: 'helper/lin.py', lang: 'Python' }, { file: 'helper/old.bin', lang: 'compiled program' }, { file: 'helper/win.cs', lang: 'C#' }]);
  assert.deepStrictEqual(r.starts.sort(), ['lib/run.mjs', 'main.js']);
  assert.deepStrictEqual(r.notes, [
    'helper/mac.py.txt: a .py file kept as .txt: give it its own name (mac.py)',
    'sheets/cat.txt: base64 in a text file (a .png file): keep it as the real file (cat.png)',
  ]);
  assert.ok(F.runsPrograms(r));
  assert.ok(!F.runsPrograms({ programs: [], starts: [], notes: [] }));
  assert.ok(F.asksExec({ needs: ['exec'], wants: [] }) && F.asksExec({ needs: [], wants: ['exec'] }) && !F.asksExec({ needs: ['net'] }) && !F.asksExec(null));
  assert.deepStrictEqual(F.scan(path.join(tmp, 'nope')), { programs: [], starts: [], notes: [] });

  console.log('plugin-filetypes: ok');
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
