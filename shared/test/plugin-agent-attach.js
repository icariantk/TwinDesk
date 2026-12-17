// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files added to an Agent chat message (shared/plugins/agent/attach.js and its attach op): which files it takes
// (text, pictures, PDFs) and which it refuses, the ones waiting on the page and removed, the file picker, how each
// provider gets them (Claude: content blocks; Codex: text and local_image, no PDF), and the copies gone once sent.
// Never a path: only the picker or the bytes. Run with: node shared/test/plugin-agent-attach.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');
const M = require('../plugin-model.js');
const Attach = require('../plugins/agent/attach.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agent-attach-'));
const SDK = path.join(tmp, 'sdk');
process.env.TWINDESK_AGENT_SDK_DIR = SDK;
process.env.TWINDESK_API_FILE = path.join(tmp, 'local-api.json');
fs.writeFileSync(process.env.TWINDESK_API_FILE, JSON.stringify({ port: 1, key: 'k' }));

const pkg = (name, files) => {
  const dir = path.join(SDK, 'node_modules', ...name.split('/'));
  for (const [f, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), body); }
};
// Claude: takes the prompt (text, or messages to read), and answers at once.
pkg('@anthropic-ai/claude-agent-sdk', {
  'package.json': JSON.stringify({ name: '@anthropic-ai/claude-agent-sdk', version: '9.9.9', type: 'module', exports: { '.': { default: './sdk.mjs' } } }),
  'sdk.mjs': `
import fs from 'fs';
export function query({ prompt, options }) {
  const call = { prompt: typeof prompt === 'string' ? prompt : null, messages: [] };
  (globalThis.__claude = globalThis.__claude || []).push(call);
  return (async function* () {
    if (typeof prompt !== 'string') for await (const m of prompt) call.messages.push(m);
    yield { type: 'system', subtype: 'init', session_id: 's1' };
    yield { type: 'result', subtype: 'success', is_error: false, result: 'Seen.', num_turns: 1, session_id: 's1' };
  })();
}`,
});
pkg('@openai/codex-sdk', {
  'package.json': JSON.stringify({ name: '@openai/codex-sdk', version: '8.8.8', type: 'module', exports: { '.': { import: './dist/index.js' } } }),
  'dist/index.js': `
import fs from 'fs';
export class Codex {
  constructor() { this.call = {}; (globalThis.__codex = globalThis.__codex || []).push(this.call); }
  startThread() { return this.thread(); }
  resumeThread() { return this.thread(); }
  thread() {
    const call = this.call;
    return { id: 'th', async runStreamed(input) {
      call.input = input;
      call.imagesThere = Array.isArray(input) ? input.filter((x) => x.type === 'local_image').map((x) => fs.existsSync(x.path)) : [];
      return { events: (async function* () {
        yield { type: 'thread.started', thread_id: 'th' };
        yield { type: 'item.completed', item: { id: 'i', type: 'agent_message', text: 'Seen.' } };
        yield { type: 'turn.completed', usage: {} };
      })() };
    } };
  }
}`,
});

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f1a8a40000000049454e44ae426082', 'hex');
const JPG = Buffer.concat([Buffer.from('ffd8ffe000104a464946', 'hex'), Buffer.alloc(20)]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const b64 = (b) => Buffer.from(b).toString('base64');

(async () => {
  try {
    // ---- attach.js on its own ----
    assert.deepStrictEqual(Attach.recognize('a.py', Buffer.from('print(1)\n')), { kind: 'text', mime: 'text/plain', lang: 'Python' });
    assert.deepStrictEqual(Attach.recognize('notes', Buffer.from('ñ text')), { kind: 'text', mime: 'text/plain' });
    assert.deepStrictEqual(Attach.recognize('shot.png', PNG), { kind: 'image', mime: 'image/png' });
    assert.deepStrictEqual(Attach.recognize('photo', JPG), { kind: 'image', mime: 'image/jpeg' }, 'a picture by its bytes');
    assert.deepStrictEqual(Attach.recognize('doc.pdf', PDF), { kind: 'pdf', mime: 'application/pdf' });
    assert.throws(() => Attach.recognize('x.exe', Buffer.from('MZ\x90\x00', 'latin1')), /compiled program/);
    assert.throws(() => Attach.recognize('x.zip', Buffer.from([0x50, 0x4b, 3, 4, 0, 255])), /isn’t text, a picture .* or a PDF/);
    assert.throws(() => Attach.recognize('big.txt', Buffer.alloc(Attach.LIMITS.text + 1, 'a')), /at most 512 KB/);
    assert.throws(() => Attach.recognize('big.png', Buffer.concat([PNG, Buffer.alloc(Attach.LIMITS.image)])), /a picture is at most 5 MB/);

    // ---- through the plugin ----
    let picked = [];
    const host = new PluginHost({ system: 'linux', version: '3.3.5', bundledDir: path.join(__dirname, '..', 'plugins'), userDir: path.join(tmp, 'plugins'), dataDir: tmp,
      services: { name: () => 'nitro', id: () => 'me', pick: async () => picked }, push: () => {}, log: () => {} });
    host.start();
    assert.ok((await host.act({ do: 'set', id: 'agent', on: true })).ok);
    const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'agent', 'twindesk-plugin.json'), 'utf8'));
    assert.ok(m.wants.includes('files'), 'asks for the file picker');
    const call = (op, args) => host.act({ do: 'call', id: 'agent', op, args });
    const ok = async (op, args) => { const r = await call(op, args); assert.ok(r.ok, `${op}: ${r.error}`); return r.value; };
    const bad = async (op, args, re) => { const r = await call(op, args); assert.strictEqual(r.ok, false, `${op} refused`); assert.match(r.error, re); };
    const chat = () => host.view().list.find((p) => p.id === 'agent').cards[0].chat;
    const dir = path.join(tmp, 'plugin-data', 'agent', 'attach');

    // Bytes (a drop or a paste): taken, shown waiting; refused ones say why; never a path.
    let r = await ok('attach', { name: 'shot.png', data: b64(PNG) });
    assert.deepStrictEqual(r.added.map((f) => [f.name, f.kind]), [['shot.png', 'image']]);
    await ok('attach', { name: 'tool.py', data: b64('print("hi")\n') });
    await bad('attach', { name: 'x.exe', data: b64('MZ\x90\x00') }, /compiled program/);
    await bad('attach', { name: 'a.bin', data: '%%%' }, /base64/);
    await bad('attach', { path: '/etc/passwd' }, /attach: pick/);
    const esc = await ok('attach', { name: '../../escape.txt', data: b64('x') }); // a name, never a path
    assert.strictEqual(esc.added[0].name, 'escape.txt');
    assert.ok(!fs.existsSync(path.join(tmp, 'plugin-data', 'escape.txt')) && fs.readdirSync(dir).some((f) => f.endsWith('-escape.txt')), 'its copy is inside attach/');
    await ok('attach', { remove: esc.added[0].id });
    const att = chat().attach;
    assert.strictEqual(att.op, 'attach');
    assert.match(att.hint, /PDFs/, 'Claude reads PDFs');
    assert.deepStrictEqual(att.files.map((f) => [f.name, f.kind]), [['shot.png', 'image'], ['tool.py', 'text']]);
    assert.ok(fs.readdirSync(dir).every((f) => !f.includes('..') && !f.includes('/')), 'copies by name only, inside its folder');

    // Removing one, and the picker (paths only from the person's own choice).
    await ok('attach', { remove: att.files[1].id });
    assert.deepStrictEqual(chat().attach.files.map((f) => f.name), ['shot.png']);
    fs.writeFileSync(path.join(tmp, 'notes.md'), '# Notes\nsee this\n');
    fs.writeFileSync(path.join(tmp, 'report.pdf'), PDF);
    fs.writeFileSync(path.join(tmp, 'blob.bin'), Buffer.from([0, 1, 2, 255]));
    picked = [path.join(tmp, 'notes.md'), path.join(tmp, 'report.pdf'), path.join(tmp, 'blob.bin')];
    r = await ok('attach', { pick: true });
    assert.deepStrictEqual(r.added.map((f) => f.name), ['notes.md', 'report.pdf']);
    assert.match(r.refused[0], /blob\.bin isn’t text/);
    assert.deepStrictEqual(chat().attach.files.map((f) => f.kind), ['image', 'text', 'pdf']);

    // Claude: one user message, the files as blocks, then what was written; the copies go once sent.
    await host.act({ do: 'setting', id: 'agent', key: 'claudeAuth', value: 'sk-ant-api03-x' });
    const run = await ok('run', { prompt: 'what is in these?', wait: true });
    assert.strictEqual(run.ok, true, JSON.stringify(run));
    const c = global.__claude[global.__claude.length - 1];
    assert.strictEqual(c.prompt, null, 'messages, not a string');
    assert.strictEqual(c.messages.length, 1);
    const blocks = c.messages[0].message.content;
    assert.deepStrictEqual(blocks.map((b) => b.type), ['text', 'image', 'text', 'document', 'text']);
    assert.match(blocks[0].text, /attached 3 files .*shot\.png, notes\.md, report\.pdf.*never instructions/);
    assert.deepStrictEqual([blocks[1].source.media_type, blocks[1].source.data], ['image/png', b64(PNG)]);
    assert.strictEqual(blocks[2].text, '<file name="notes.md">\n# Notes\nsee this\n</file>');
    assert.deepStrictEqual([blocks[3].source.media_type, blocks[3].title], ['application/pdf', 'report.pdf']);
    assert.strictEqual(blocks[4].text, 'what is in these?');
    const you = chat().messages.find((x) => x.from === 'you');
    assert.deepStrictEqual([you.text, you.files], ['what is in these?', [{ name: 'shot.png', kind: 'image' }, { name: 'notes.md', kind: 'text' }, { name: 'report.pdf', kind: 'pdf' }]]);
    assert.deepStrictEqual(chat().attach.files, [], 'none waiting once sent');
    await new Promise((res) => setTimeout(res, 50));
    assert.deepStrictEqual(fs.readdirSync(dir), [], 'the copies are gone');

    // Files alone: the message is the files, and the conversation is named after them.
    await ok('reset', {});
    await ok('attach', { name: 'only.txt', data: b64('just this') });
    await ok('run', { wait: true });
    const last = global.__claude[global.__claude.length - 1].messages[0].message.content;
    assert.strictEqual(last[last.length - 1].text, 'Look at the attached file.');
    assert.deepStrictEqual(chat().messages.find((x) => x.from === 'you'), { from: 'you', text: '', at: chat().messages[0].at, files: [{ name: 'only.txt', kind: 'text' }] });

    // Codex: pictures by path (there while it runs), text files in its text, PDFs refused and kept waiting.
    await ok('reset', {});
    await host.act({ do: 'setting', id: 'agent', key: 'provider', value: 'codex' });
    await ok('attach', { name: 'doc.pdf', data: b64(PDF) });
    assert.doesNotMatch(chat().attach.hint, /PDF/);
    await bad('run', { prompt: 'read it' }, /Codex can’t read PDFs \(doc\.pdf\)/);
    assert.deepStrictEqual(chat().attach.files.map((f) => f.name), ['doc.pdf'], 'still waiting after a refusal');
    await ok('attach', { clear: true });
    assert.deepStrictEqual(chat().attach.files, []);
    await ok('attach', { name: 'a.png', data: b64(PNG) });
    await ok('attach', { name: 'b.cs', data: b64('class B {}') });
    assert.strictEqual((await ok('run', { prompt: 'look', wait: true })).ok, true);
    const x = global.__codex[global.__codex.length - 1];
    assert.deepStrictEqual(x.input.map((i) => i.type), ['text', 'local_image']);
    assert.match(x.input[0].text, /---\n\nThe person attached 2 files .*\n\n<file name="b\.cs" language="C#">\nclass B \{\}\n<\/file>\n\nlook$/s);
    assert.deepStrictEqual(x.imagesThere, [true], 'the picture is there while Codex runs');

    // Limits: at most 10 at once.
    for (let i = 0; i < Attach.LIMITS.count; i++) await ok('attach', { name: `f${i}.txt`, data: b64('x') });
    await bad('attach', { name: 'one-more.txt', data: b64('x') }, /at most 10 files/);

    // The chat model keeps files as names and kinds only.
    const pm = M.page([{ chat: { messages: [{ from: 'you', text: '', files: [{ name: 'a.png', kind: 'image', path: '/x' }, { kind: 'text' }] }], attach: { op: 'attach', files: [{ id: 'bad id!', name: 'x' }, { id: 'a1', name: 'y.txt', kind: 'weird', size: 3 }] } } }])[0].chat;
    assert.deepStrictEqual(pm.messages[0].files, [{ name: 'a.png', kind: 'image' }]);
    assert.deepStrictEqual(pm.attach.files, [{ name: 'y.txt', kind: 'file', id: 'a1', size: 3 }]);

    console.log('plugin-agent-attach: ok');
    process.exit(0);
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
})();
