// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Agent's asks (docs/agent-plugin.md, Asking before risky actions): which of the agent's tool calls the person
// is asked about, and one question at a time. TwinDesk's MCP server (tools/twindesk-mcp) hands every call of an
// agent's run here before it runs it (the op `gate`) and runs it only after {ok: true}: the agent can't go around it,
// and when nobody answers, or the question can't be shown, the call isn't made.
//
//   risk(tool, input) -> null (nothing to ask) | {each, key, title, note}
//     each: asked every time; else a yes may cover the rest of the task (key: what for, with the computer)
//   new Gate({show, level, here, nameOf, after, onChange})
//     show(question, answer) -> close()   the window (askwin.js); answer('once' | 'task' | 'no' | 'stop' | 'fail')
//     level() -> 'risky' | 'every' | 'off'   the setting; here() -> {id, name}; nameOf(device) -> its name
//     after(ms, fn) -> cancel   the plugin's timers
//   .open(run, label) -> token    a run starts (run.abort: its AbortController); .close(token) when it's over
//   .check(token, tool, input) -> Promise<{ok, why?}>
//   .asking(run) -> whether a question of that run is waiting
'use strict';

const crypto = require('crypto');

const SHOW_MS = 120 * 1000; // a question waits this long: no answer is a no
const CALL_MS = 140 * 1000; // a call waits this long in all, other questions before it included (the MCP server gives TwinDesk 150 s)
const LEAST_MS = 20 * 1000; // less than this left when its turn comes: not shown, the person couldn't read it
const HANDS_MS = 1500; // after the click on Allow: Computer use refuses input while someone uses this computer
const NOS = 3; // no's (or no answers) in one task: nothing more is asked in it, or done
const TEXT_MAX = 20000;

// Tools that only look, or that ask the person by themselves. Any other tool is asked about, also one
// not known here (another plugin's).
const LOOKS = new Set([
  'mesh_devices', 'device_status', 'device_plugins', 'device_files', 'device_log', 'device_screenshot', 'device_diag', 'device_verbose', 'device_update_status',
  'device_request', // the person at that computer answers it
  ...['observe', 'inspect_region', 'resolve_point', 'get_displays', 'wait_for', 'get_capabilities', 'get_action_history', 'list_windows', 'release_inputs',
    'find_elements', 'inspect_element', 'read_text', 'detect_elements'].map((x) => `computer-use_${x}`),
  ...['skills', 'plugins', 'plugin_files', 'plugin_read', 'plugin_check', 'plugin_devices', 'plugin_state', 'ask_read', 'asks', 'ask_stop', 'ask_status', 'ask_wait'].map((x) => `agent_${x}`),
]);
const HANDS = new Set(['click', 'move_mouse', 'drag', 'scroll', 'type_text', 'press_keys', 'manage_window', 'launch_app', 'invoke'].map((x) => `computer-use_${x}`));
const PLUGIN_WORK = new Set(['agent_plugin_write', 'agent_plugin_test', 'agent_plugin_load']);

function risk(tool, input) {
  const a = input || {};
  if (LOOKS.has(tool)) return null;
  if (tool === 'device_run') return { each: true, title: 'run this command on {device}' };
  if (tool === 'device_update') return { each: true, title: 'update TwinDesk on {device}' };
  if (tool === 'device_restart') return { each: true, title: 'restart TwinDesk on {device}' };
  if (tool === 'computer-use_manage_window' && a.action === 'close') return { each: true, title: 'close a window on {device}', note: 'What isn’t saved in it may be lost.' };
  if (HANDS.has(tool)) return { key: 'control', title: 'use the mouse, keyboard and apps on {device}', note: 'This is the first thing it would do. “Allow for this task” lets it click, type, press keys and open apps there until this task is over, without asking again: also send or delete something.' };
  if (tool === 'agent_plugin_delete') return { each: true, title: 'delete a file of one of your plugins' };
  if (tool === 'agent_plugin_share') return { each: true, title: 'install one of your plugins on other computers', note: 'It runs inside TwinDesk there.' };
  if (PLUGIN_WORK.has(tool)) return { key: `plugin:${a.id}`, title: 'write and run the plugin {id}', note: 'Its code runs on this computer and can do what TwinDesk can. “Allow for this task” covers writing, testing and loading this plugin until this task is over.' };
  if (tool === 'agent_ask') return { key: 'ask', title: 'give a task to the agent on {device}' };
  return { key: `tool:${tool}`, title: 'use {tool} on {device}' };
}

// Text as it is, with what can't be seen or turns text around (control characters, bidi marks, zero-width ones)
// written out: what the person reads is what would run.
const plain = (s) => String(s).replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g,
  (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const line = (s, n) => { const t = plain(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// Everything that goes into the call, each argument under its name.
function detail(input) {
  const parts = Object.entries(input || {}).filter(([k]) => k !== 'device').map(([k, v]) => {
    let t;
    try { t = typeof v === 'string' ? v : JSON.stringify(v, null, 2); } catch (_) { t = String(v); }
    t = plain(t === undefined ? '' : t);
    return `${plain(k)}:${t.includes('\n') ? '\n' : ' '}${t}`;
  });
  const all = parts.join('\n');
  return all.length > TEXT_MAX ? { text: all.slice(0, TEXT_MAX), more: all.length - TEXT_MAX } : { text: all, more: 0 };
}

const NO = 'Don’t try it another way: say what you wanted to do and why, and go on without it or stop.';

class Gate {
  constructor(o) {
    this.o = o;
    this.runs = new Map(); // token -> {run, label, yes: Set, no: Set, nos}
    this.last = Promise.resolve(); // the question before
    this.now = null; // the one shown: {task, answer}
  }

  open(run, label) {
    const token = crypto.randomBytes(24).toString('hex');
    this.runs.set(token, { run, label: line(label || '', 200), yes: new Set(), no: new Set(), nos: 0 });
    return token;
  }

  close(token) {
    const task = this.runs.get(token);
    this.runs.delete(token);
    if (this.now && task && this.now.task === task) this.now.answer('stop');
  }

  asking(run) { return !!(this.now && this.now.task.run === run); }
  stop() { this.runs.clear(); if (this.now) this.now.answer('stop'); }

  // The computer a call is for: this one without device (or named), else as the mesh calls it.
  _where(input) {
    const here = this.o.here();
    const d = input && input.device !== undefined && input.device !== null ? String(input.device).trim() : '';
    if (!d || d === 'self' || d === here.id || d.toLowerCase() === String(here.name).toLowerCase()) return { here: true, key: '', name: here.name };
    const name = this.o.nameOf(d) || d;
    return { here: false, key: String(name).toLowerCase(), name: line(name, 60) };
  }

  async check(token, tool, input) {
    const task = this.runs.get(String(token || ''));
    tool = String(tool || '');
    if (!task) return { ok: false, why: 'This task is over: nothing more is done in it.' };
    const r = risk(tool, input);
    if (!r) return { ok: true };
    const until = Date.now() + CALL_MS;
    // One after the other, those already allowed too: while the person is asked, no agent's hand is on this
    // computer's mouse, so none can press Allow.
    const before = this.last;
    let done;
    this.last = new Promise((res) => { done = res; });
    try {
      await before;
      return await this._one(task, token, tool, input, r, until);
    } finally { done(); }
  }

  async _one(task, token, tool, input, r, until) {
    const over = () => !this.runs.has(token) || task.run.abort.signal.aborted;
    if (over()) return { ok: false, why: 'The person stopped this task.' };
    const level = this.o.level();
    if (level === 'off') return { ok: true };
    const where = this._where(input);
    const each = r.each || level === 'every';
    const key = `${r.key}|${where.key}`;
    if (!each && task.yes.has(key)) return { ok: true };
    const exact = `${tool}|${JSON.stringify(input || {})}`;
    if (task.no.has(exact)) return { ok: false, why: `The person already said no to exactly this. ${NO}` };
    if (task.nos >= NOS) return { ok: false, why: `The person said no, or didn’t answer, ${NOS} times in this task, so nothing more is asked in it. Stop here and say what is left.` };
    const left = Math.min(SHOW_MS, until - Date.now());
    if (left < LEAST_MS) return { ok: false, why: 'The person is still at another question: wait for that one, then try this again.' };

    const fill = (t) => t.replace(/\{(device|tool|id)\}/g, (_, k) => (k === 'device' ? where.name : k === 'tool' ? line(tool, 80) : line((input || {}).id, 60)));
    const d = detail(input);
    const answer = await new Promise((resolve) => {
      let close = null;
      let ended = false;
      let cancel = () => {};
      const signal = task.run.abort.signal;
      const onAbort = () => end('stop');
      const end = (how) => {
        if (ended) return;
        ended = true;
        cancel();
        signal.removeEventListener('abort', onAbort);
        this.now = null;
        if (close) { try { close(); } catch (_) { /* gone already */ } }
        resolve(how);
      };
      this.now = { task, answer: end };
      signal.addEventListener('abort', onAbort);
      cancel = this.o.after(left, () => end('time'));
      try {
        close = this.o.show({ title: fill(r.title), tool, device: where.name, note: level === 'every' && !r.each ? '' : r.note || '', task: task.label,
          text: d.text, more: d.more, once: !each, until: Date.now() + left }, (how) => end(['once', 'task', 'no', 'stop'].includes(how) && !(how === 'task' && each) ? how : 'fail'));
        if (ended && close) close();
      } catch (_) { end('fail'); }
      if (this.o.onChange) this.o.onChange();
    });
    if (this.o.onChange) this.o.onChange();

    if (answer === 'once' || answer === 'task') {
      if (answer === 'task') task.yes.add(key);
      if (where.here && HANDS.has(tool)) await new Promise((res) => { this.o.after(HANDS_MS, res); });
      return over() ? { ok: false, why: 'The person stopped this task.' } : { ok: true, asked: answer };
    }
    if (answer === 'stop') {
      if (!task.run.abort.signal.aborted) task.run.abort.abort();
      return { ok: false, asked: 'stop', why: 'The person stopped this task.' };
    }
    if (answer === 'fail') return { ok: false, asked: 'fail', why: `TwinDesk couldn’t ask the person on ${this.o.here().name}, so this wasn’t done. Say so and stop.` };
    task.nos += 1;
    if (answer === 'time') return { ok: false, asked: 'time', why: `Nobody answered on ${this.o.here().name}, so this wasn’t done. Say what needs their yes there; ask again only if the person tells you to.` };
    task.no.add(exact);
    return { ok: false, asked: 'no', why: `The person said no. ${NO}` };
  }
}

module.exports = { Gate, risk, detail, plain, LOOKS, HANDS_MS, NOS };
