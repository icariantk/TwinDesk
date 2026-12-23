// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Agent asking before risky actions (shared/plugins/agent/gate.js): which tools are asked about, a yes once or for
// the task, no, no answer, Stop, one question at a time; and end to end: TwinDesk's MCP server, spawned as the agent
// has it, runs a tool only after the window's yes. Run: node shared/test/plugin-agent-ask.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const { Gate, risk, detail, LOOKS } = require('../plugins/agent/gate.js');
const { TOOLS } = require('../../tools/twindesk-mcp/server.js');
const { PluginHost } = require('../plugin-host.js');

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what, ms = 8000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}`); await tick(); } };

function make(level = 'risky') {
  const shown = [];
  const timers = [];
  const o = { level };
  const gate = new Gate({
    show: (q, answer) => { if (o.broken) throw new Error('no windows'); const s = { q, answer, open: true }; shown.push(s); return () => { s.open = false; }; },
    level: () => o.level, here: () => ({ id: 'dev-me', name: 'nitro' }), nameOf: (d) => ({ 'dev-mac': 'MacBook' }[d] || ''),
    after: (ms, fn) => { const t = { ms, fn }; timers.push(t); if (ms < 10000) { t.fired = true; setTimeout(fn, 0); } return () => { t.off = true; }; },
  });
  const run = { abort: new AbortController() };
  return { o, gate, shown, timers, run, token: gate.open(run, 'tidy up') };
}

async function rules() {
  // Every tool of the app's own is decided on: a new one fails here until someone says whether it only looks.
  const all = [...TOOLS.map((t) => t.name)];
  for (const id of ['computer-use', 'agent']) for (const t of require(`../plugins/${id}/twindesk-plugin.json`).tools) all.push(`${id}_${t.op}`);
  for (const t of LOOKS) assert.ok(all.includes(t), `${t}: no such tool any more`);
  assert.deepStrictEqual(all.filter((t) => risk(t, {})).sort(), ['agent_ask', 'agent_plugin_delete', 'agent_plugin_load', 'agent_plugin_share', 'agent_plugin_test', 'agent_plugin_write',
    'computer-use_click', 'computer-use_drag', 'computer-use_invoke', 'computer-use_launch_app', 'computer-use_manage_window', 'computer-use_move_mouse', 'computer-use_press_keys',
    'computer-use_scroll', 'computer-use_type_text', 'device_restart', 'device_run', 'device_update']);
  assert.ok(risk('someplugin_do', {}), 'a tool not known here is asked about');

  // Hidden and text-turning characters are written out, long text says what's left out.
  assert.strictEqual(detail({ device: 'x', command: 'a\u202eb\u200bc\u0007' }).text, 'command: a\\u202eb\\u200bc\\u0007');
  assert.strictEqual(detail({ t: 'x'.repeat(20100) }).more, 103);

  // Looking: no question. A command: every time, whole, no "for this task".
  let m = make();
  assert.deepStrictEqual(await m.gate.check(m.token, 'device_log', { device: 'AMX' }), { ok: true });
  assert.strictEqual(m.shown.length, 0);
  let p = m.gate.check(m.token, 'device_run', { device: 'dev-mac', command: 'rm -rf ~/x' });
  await tick();
  assert.deepStrictEqual([m.shown[0].q.title, m.shown[0].q.text, m.shown[0].q.once, m.shown[0].q.task], ['run this command on MacBook', 'command: rm -rf ~/x', false, 'tidy up']);
  assert.ok(m.gate.asking(m.run));
  m.shown[0].answer('once');
  assert.strictEqual((await p).ok, true);
  assert.ok(!m.shown[0].open && !m.gate.asking(m.run), 'the window goes');
  p = m.gate.check(m.token, 'device_run', { device: 'dev-mac', command: 'rm -rf ~/x' });
  await tick();
  assert.strictEqual(m.shown.length, 2, 'the same command again: asked again');
  m.shown[1].answer('task');
  assert.strictEqual((await p).ok, false, '"for this task" isn’t an answer to it');

  // Hands on a computer: once for the task, per computer; closing a window still asked.
  m = make();
  p = m.gate.check(m.token, 'computer-use_click', { device: 'dev-mac', x: 1, y: 2 });
  await tick(); m.shown[0].answer('task');
  assert.strictEqual((await p).ok, true);
  assert.ok(!m.timers.some((t) => t.ms === 1500), 'another computer: no pause');
  assert.strictEqual((await m.gate.check(m.token, 'computer-use_type_text', { device: 'macbook', text: 'hi' })).ok, true, 'the same computer by its name');
  assert.strictEqual(m.shown.length, 1);
  p = m.gate.check(m.token, 'computer-use_manage_window', { device: 'dev-mac', action: 'close', window_id: 'w' });
  await tick(); assert.match(m.shown[1].q.title, /close a window/); m.shown[1].answer('once'); await p;
  p = m.gate.check(m.token, 'computer-use_click', { x: 1, y: 2 });
  await tick(); assert.match(m.shown[2].q.title, /on nitro$/, 'this computer: its own yes'); m.shown[2].answer('once');
  assert.strictEqual((await p).ok, true);
  assert.ok(m.timers.some((t) => t.ms === 1500), 'here: a pause after the click on Allow');
  p = m.gate.check(m.token, 'computer-use_click', { device: 'self', x: 1, y: 2 });
  await tick(); assert.strictEqual(m.shown.length, 4, 'Allow once was for one'); m.shown[3].answer('no');
  assert.match((await p).why, /said no/);
  assert.match((await m.gate.check(m.token, 'computer-use_click', { device: 'self', x: 1, y: 2 })).why, /already said no/);
  assert.strictEqual(m.shown.length, 4);
  // Another task: asked afresh, also for what the first may do.
  const token2 = m.gate.open({ abort: new AbortController() }, 'other');
  p = m.gate.check(token2, 'computer-use_click', { device: 'dev-mac', x: 1, y: 2 });
  await tick(); assert.strictEqual(m.shown.length, 5); m.shown[4].answer('no'); await p;

  // One question at a time; what's allowed already waits too (its click could press Allow).
  m = make();
  p = m.gate.check(m.token, 'computer-use_click', { device: 'dev-mac', x: 1 });
  await tick(); m.shown[0].answer('task'); await p;
  const order = [];
  const a = m.gate.check(m.token, 'device_restart', { device: 'dev-mac' }).then(() => order.push('restart'));
  const b = m.gate.check(m.token, 'computer-use_click', { device: 'dev-mac', x: 3 }).then(() => order.push('click'));
  const c = m.gate.check(m.token, 'device_run', { device: 'dev-mac', command: 'ls' }).then(() => order.push('run'));
  await tick(30);
  assert.deepStrictEqual([m.shown.length, order], [2, []]);
  m.shown[1].answer('once'); await a; await b; await tick();
  assert.deepStrictEqual([m.shown.length, order], [3, ['restart', 'click']]);
  m.shown[2].answer('once'); await c;

  // No answer is a no; three of them, and nothing more is asked in that task.
  m = make();
  for (let i = 0; i < 3; i++) {
    p = m.gate.check(m.token, 'device_run', { command: `c${i}` });
    await tick(); m.timers.filter((t) => !t.off && !t.fired).pop().fn();
    assert.match((await p).why, /Nobody answered on nitro/);
  }
  assert.match((await m.gate.check(m.token, 'device_run', { command: 'x' })).why, /3 times/);
  assert.strictEqual(m.shown.length, 3);

  // Stop in the window stops the run; a run that ends or is stopped closes its question; an unknown run is refused.
  m = make();
  p = m.gate.check(m.token, 'device_run', { command: 'x' });
  await tick(); m.shown[0].answer('stop');
  assert.strictEqual((await p).ok, false);
  assert.ok(m.run.abort.signal.aborted);
  m = make();
  p = m.gate.check(m.token, 'device_run', { command: 'x' });
  await tick(); m.run.abort.abort();
  assert.strictEqual((await p).ok, false); assert.ok(!m.shown[0].open);
  m = make();
  p = m.gate.check(m.token, 'device_run', { command: 'x' });
  await tick(); m.gate.close(m.token);
  assert.strictEqual((await p).ok, false);
  for (const t of [m.token, '', undefined, 'forged']) assert.strictEqual((await m.gate.check(t, 'mesh_devices', {})).ok, false);

  // It can't be shown: refused. Never: nothing asked. Every: each click, on its own.
  m = make(); m.o.broken = true;
  assert.match((await m.gate.check(m.token, 'device_run', { command: 'x' })).why, /couldn’t ask/);
  m = make('off');
  assert.strictEqual((await m.gate.check(m.token, 'device_run', { command: 'x' })).ok, true);
  m = make('every');
  for (let i = 0; i < 2; i++) { p = m.gate.check(m.token, 'computer-use_click', { device: 'dev-mac', x: 1 }); await tick(); assert.strictEqual(m.shown[i].q.once, false); m.shown[i].answer('once'); await p; }
  assert.strictEqual(m.shown.length, 2);
}

// Electron's part, as askwin.js uses it.
const wins = [];
class BrowserWindow {
  constructor(o) {
    this.o = o; this.ev = new EventEmitter(); wins.push(this);
    this.webContents = { on() {}, setWindowOpenHandler() {}, ipc: { handle: (n, fn) => { this.question = fn(); }, on: (n, fn) => { this.say = (how) => fn({}, how); } } };
  }
  setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} on(e, f) { this.ev.on(e, f); } once(e, f) { this.ev.once(e, f); }
  loadFile(f) { assert.ok(fs.existsSync(f)); return Promise.resolve(); }
  isDestroyed() { return !!this.gone; } destroy() { this.gone = true; this.ev.emit('closed'); }
}
const display = { workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
const electron = { BrowserWindow, nativeTheme: {}, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => display } };

async function whole() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agent-ask-'));
  const sdk = path.join(tmp, 'sdk', 'node_modules', '@anthropic-ai', 'claude-agent-sdk');
  fs.mkdirSync(sdk, { recursive: true });
  fs.writeFileSync(path.join(sdk, 'package.json'), JSON.stringify({ version: '9', type: 'module', exports: './sdk.mjs' }));
  fs.writeFileSync(path.join(sdk, 'sdk.mjs'), `export function query({ options }) { return (async function* () {
    globalThis.__srv = options.mcpServers.twindesk;
    const s = options.abortController.signal;
    await new Promise((r) => s.addEventListener('abort', r)); throw new Error('aborted'); })(); }`);
  process.env.TWINDESK_AGENT_SDK_DIR = path.join(tmp, 'sdk');
  process.env.TWINDESK_API_FILE = path.join(tmp, 'local-api.json');
  const host = new PluginHost({ system: 'linux', version: '3.4.1', bundledDir: path.join(__dirname, '..', 'plugins'), userDir: path.join(tmp, 'plugins'), dataDir: tmp,
    services: { name: () => 'nitro', id: () => 'dev-me', electron }, push() {}, log() {} });
  const ran = [];
  const api = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', async () => {
      const body = JSON.parse(b || '{}');
      const m = /^\/v1\/plugins\/agent\/(\w+)$/.exec(req.url);
      let r = { code: 200, body: { ok: true, device: 'AMX', data: { out: 'done' } } };
      if (m) r = await host.api('agent', m[1], body); else ran.push(body);
      res.statusCode = r.code; res.end(JSON.stringify(r.body));
    });
  });
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  fs.writeFileSync(process.env.TWINDESK_API_FILE, JSON.stringify({ port: api.address().port, key: 'k' }));
  let srv = null;
  try {
    host.start();
    assert.ok((await host.act({ do: 'set', id: 'agent', on: true })).ok);
    await host.act({ do: 'setting', id: 'agent', key: 'reach', value: 'all' });
    assert.ok((await host.act({ do: 'call', id: 'agent', op: 'run', args: { prompt: 'fix it' } })).ok);
    await until(() => global.__srv, 'the run');
    const s = global.__srv;
    assert.match(s.env.TWINDESK_AGENT_GATE, /^[0-9a-f]{48}$/);
    srv = spawn(s.command, s.args, { env: { ...process.env, ...s.env }, stdio: ['pipe', 'pipe', 'inherit'] });
    const got = new Map();
    let buf = '';
    srv.stdout.on('data', (d) => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) { const v = JSON.parse(x); got.set(v.id, v.result); } });
    let n = 0;
    const tool = (name, args) => { const id = ++n; srv.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })}\n`); return id; };
    const answer = async (id) => { await until(() => got.has(id), 'an answer'); return got.get(id); };

    let id = tool('device_run', { device: 'AMX', command: 'whoami' });
    await until(() => wins.length === 1, 'the window');
    assert.match(wins[0].question.text, /whoami/);
    assert.strictEqual(wins[0].o.focusable, false, 'it never takes the keyboard');
    const page = () => host.view().list.find((p) => p.id === 'agent').cards;
    assert.match(page()[0].chat.busy.text, /Waiting for your answer/);
    await tick(100);
    assert.deepStrictEqual([ran.length, got.has(id)], [0, false], 'nothing runs before the answer');
    wins[0].say('nonsense');
    assert.ok(!wins[0].gone);
    wins[0].say('no');
    let r = await answer(id);
    assert.ok(r.isError && /Not done\. The person said no/.test(r.content[0].text) && ran.length === 0);
    id = tool('device_run', { device: 'AMX', command: 'id' });
    await until(() => wins.length === 2, 'the second window');
    wins[1].say('once');
    r = await answer(id);
    assert.ok(!r.isError && ran.length === 1 && ran[0].args.cmd === 'id', JSON.stringify(r));
    // The window closed some other way: a no.
    id = tool('device_run', { device: 'AMX', command: 'date' });
    await until(() => wins.length === 3, 'the third window');
    wins[2].destroy();
    assert.ok((await answer(id)).isError);
    // The run over (Stop), then the plugin off: the same server gets nothing more done.
    await host.act({ do: 'call', id: 'agent', op: 'stop', args: {} });
    await until(() => !page()[0].chat.busy, 'the end');
    assert.ok((await answer(tool('mesh_devices', {}))).isError);
    await host.act({ do: 'set', id: 'agent', on: false });
    assert.match((await answer(tool('device_run', { device: 'AMX', command: 'id' }))).content[0].text, /couldn’t ask/);
    assert.strictEqual(ran.length, 1);
  } finally { if (srv) srv.kill(); api.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
}

(async () => { await rules(); await whole(); console.log('plugin-agent-ask: ok'); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); });
