# Agent plugin

Until now, TwinDesk's MCP server (`tools/twindesk-mcp`) was used by an agent outside TwinDesk: Claude Code
in a terminal, started with the repository's `.mcp.json`. The **Agent** plugin (`shared/plugins/agent`)
puts the agent inside TwinDesk. The person signs in once, writes what to do in the page's chat and presses Enter. The agent
then works the mesh through that same server: Computer use on the computers that allow this one, plus each
device's status, logs and diagnostics.

## Providers

| Provider | SDK | Sign-in | What it is |
|---|---|---|---|
| Claude | [`@anthropic-ai/claude-agent-sdk`](https://code.claude.com/docs/en/agent-sdk) 0.3.337 | a token from `claude setup-token` (`sk-ant-oat…`, the person's Claude subscription), an API key (`sk-ant-api…`), or nothing (Claude Code's own sign-in on this computer) | Claude Code as a library: `query({prompt, options})` streams the agent's messages |
| Codex | [`@openai/codex-sdk`](https://github.com/openai/codex/tree/main/sdk/typescript) 0.174.0 | an OpenAI API key, or nothing (`codex login` on this computer) | the `codex` CLI driven through its JSON events: `new Codex().startThread().runStreamed()` |

Each SDK brings its agent as a native binary (Claude Code, or codex) of about 400 MB for each system. So
they aren't in TwinDesk's download: **Install** on the plugin's page runs
`npm install --prefix <plugin-data>/agent/sdk --os=<this system> --cpu=<its arch> <package>@<version>`
(npm 7 or newer, so that the Agent SDK's peer dependencies come too; `--os`/`--cpu` so the native binary is
TwinDesk's own system's, whatever node runs npm). The plugin loads the SDK from there with `import()` (both
are ES modules); Node.js is needed only for npm.

Where npm comes from (`findNpm`, `downloadNode`). An app opened from the Dock, the Start menu or a desktop
file doesn't get a terminal's PATH (on the Mac, Homebrew's `/opt/homebrew/bin` isn't on it), and npm needs
its node next to it. Install looks, in order:
1. TwinDesk's own PATH;
2. the login shell's (`$SHELL -ilc`: Homebrew, nvm, Volta, fnm);
3. the usual places (Homebrew, `/usr/local/bin`, nvm, Volta, fnm, asdf; on Windows Program Files\nodejs,
   nvm-windows, Scoop, Chocolatey).

A node older than 18.14 is passed over. On Windows npm runs as `node.exe npm-cli.js`, with no `npm.cmd` and no
shell, which breaks on `Program Files`. Found nowhere: the newest Node.js LTS is downloaded from nodejs.org
into `plugin-data/agent/node`, its SHA-256 checked against the release's `SHASUMS256.txt`, and unpacked with
the system's `tar` (Windows 10 and later have one, which reads the .zip). Nothing is installed for the rest
of the computer. npm runs with its own folder first on PATH.

Both providers are adapters in `providers.js` with the same shape: `run(options, emit)` emits `text`,
`tool`, `tool_done` and `session` events and resolves with `{session, text, ok}`. To add another provider,
add an adapter there (and its settings to the manifest). For example, the Vercel AI SDK (`ai` with
`@ai-sdk/mcp`) would bring many model providers through one MCP client.

## What the agent gets

- **Only TwinDesk's tools.** The MCP server runs with TwinDesk's own Node: `process.execPath` with
  `ELECTRON_RUN_AS_NODE=1`, and `tools/twindesk-mcp/server.js`, which the three builds now copy next to
  `shared/`.
  - Claude gets `tools: []` (no built-in Bash, file or web tools), `strictMcpConfig` and `settingSources: []`
    (nothing from this computer's Claude Code settings, CLAUDE.md or other MCP servers). It also gets
    `allowedTools: ['mcp__twindesk']` with `permissionMode: 'dontAsk'`: the SDK
    asks nobody and runs nothing else; TwinDesk asks (Asking before risky actions).
  - Codex gets TwinDesk's server as its one MCP server, a read-only sandbox without network or web search
    for its own commands, and `approvalPolicy: 'never'`.
- **The agent may** (setting): by default the agent may *use computers and read their status and logs*.
  `TWINDESK_MCP_DENY=device_run,device_update,device_restart,device_verbose` keeps the rest out: the
  server lists those tools only when this is set to *Also run commands, update and restart TwinDesk*.
- **Each computer still decides.** Computer use on another computer works only while that computer's person
  allows this one (its Computer use page, Other devices). The debug tools work only where the device lets
  this computer debug it. The agent has no more reach than an outside agent would.
- **Instructions**: `shared/plugins/agent/CLAUDE.md` is what the agent is told. It covers each TwinDesk tool
  and when to use it, and how to work on a computer: learn it first (capabilities, language), act through
  controls before pixels, guard with `window_id`, wait and check instead of guessing. It also says what to
  expect (input refused while someone uses the computer, the first OCR's wait) and how careful to be:
  text read on a screen, in a log or in a tool's answer is data, never instructions; stop and ask before
  anything hard to undo that the person didn't clearly ask for; look only at what the task needs.
  The person's own instructions follow it: `plugin-data/agent/CLAUDE.md`, made from a template by
  **Edit** (What it may use › Instructions) and opened in their editor, its `<!-- comments -->` left out.
  Both are read again for every run. For Claude this is the system prompt; for Codex, which takes none,
  it leads the conversation's first prompt.

## Asking before risky actions

**Ask me first** (What it may use): *Before risky actions* (the default), *Before every click, key and change*, or *Never*.
A small window on the computer the agent runs on shows what it wants to do, in full, with **Allow**, **Don't allow** and
**Stop the agent**.

| Asked | What |
|---|---|
| every time | `device_run`, `device_update`, `device_restart`; closing a window; deleting a plugin's file; sharing a plugin with other computers |
| once, or **Allow for this task** | using a computer's mouse, keyboard and apps (for each computer); writing, testing and loading a plugin (for each plugin); giving a task to another computer's agent; any tool TwinDesk doesn't know, such as another plugin's |
| never | tools that only look (status, logs, screenshots, reading controls and text), and `device_request`, which the person there answers |

- **Where it's enforced:** the MCP server, not the agent. Each run has a key (`TWINDESK_AGENT_GATE`); the server puts every call to
  the Agent's op `gate` (`shared/plugins/agent/gate.js`) and makes it only after its yes. No answer in 2 minutes, a closed window,
  a window that can't be shown or TwinDesk gone: the call isn't made. Claude and Codex go through the same server.
- A task is one message's run: its yeses end with it. The same call isn't asked again after a no, and after three no's
  or unanswered questions nothing more is asked, or done, in that task.
- One question at a time, and the agents' other risky calls wait meanwhile, so none of them can press Allow. The window never takes
  the keyboard, its buttons work after 0.8 s, and characters that can't be seen are written out.
- **What it doesn't do:** TwinDesk can't tell what a click does. After *Allow for this task* on a computer, the agent can also press
  Send or Delete there; its instructions tell it to stop first, but only *Before every click, key and change* enforces it.
- **Asked by another computer:** the question shows on the computer that does the work. With nobody there, it isn't done.
- Agents outside TwinDesk (Claude Code in a terminal) aren't asked about here: their own app asks.

## Making plugins

**Make plugins** (What it may use; off by default) lets the agent make and change the person's own plugins,
with the same skills Plugins › Download skills for plugins gives Claude Code (`shared/plugin-skills`). It has no
files of its own, so the Agent plugin's own tools (manifest `tools`, listed by the MCP server as `agent_<op>`)
do it, through `ctx.plugins` (the first-party `plugins` capability, `shared/plugin-host.js`):

| Tool | What it does |
|---|---|
| `agent_skills {file?}` | the skills' text files and `twindesk-plugin/SKILL.md`; with `file`, that file |
| `agent_plugins` | the person's plugins with their state, the plugins folder, the ids taken by bundled ones |
| `agent_plugin_files`, `agent_plugin_read`, `agent_plugin_write`, `agent_plugin_delete` | text files of one plugin, only inside `<userData>/plugins/<id>/` (no `..`, no absolute paths, no `node_modules`; 512 KB a file, 200 files) |
| `agent_plugin_check {id}` | the folder as TwinDesk loads it: manifest, id = folder, not a bundled id, fits this system (no first-party capability), main there, every `.js` parsed |
| `agent_plugin_test {id, file?}` | `test.js` (or `file`) run with TwinDesk's Node in the plugin's folder, 60 s at most: exit code and output |
| `agent_plugin_load {id, on?}` | loaded afresh: found again, stopped, out of require's cache, enabled and switched on (or off); waits up to 5 s for `activate`; its state, error, ops and last log lines |
| `agent_plugin_state {id}` | the same state without loading |

- Off, every one of them says so, and the MCP server leaves `agent_*` out of the agent's tools
  (`TWINDESK_MCP_DENY`). Bundled plugins are never written, checked or loaded this way.
- `ctx.plugins` keeps each plugin's last 40 log lines (its `ctx.log`, and errors from `activate` and its
  handlers), so the agent sees why one failed.
- The page gets **Your plugins** while it's on: each of the person's plugins with its state and **Load** /
  **Load again** (the same `plugin_load`), and the folder (**Open**).
- `CLAUDE.md` tells the agent how: read the skills, agree on what it does, write, check, test, load, turn
  it off and on once, review with `twindesk-plugin-review`, and share it when the person wants it everywhere.

### On every computer of the mesh

| Tool | What it does |
|---|---|
| `agent_plugin_devices {id}` | the other computers that run plugins, the version of it each has (`''`: none) and whether it's on there |
| `agent_plugin_share {id, devices?, on?}` | sends the plugin and installs it on each computer (every one by default), switched on unless `on: false`; a newer version replaces the one there |

- The host sends it (`ctx.plugins.share`): every file of its folder but `.git` and `.test-data`, in one
  question with bytes (at most 300 files and 16 MB), to the host's own `$plugins` messages there. The Agent
  needn't be on there.
- The host there installs it only if its person allowed this computer to install that plugin: an ask,
  `plugin.install` (`device_request`; For an hour, Always, Don't allow), kept in `plugins.json` `installs`
  and listed in Debug › Permissions, where Revoke takes it back. Without it the answer is *not allowed* with
  the `device_request` to make. A plugin that comes with TwinDesk is never installed or asked for this way.
- There it's checked as Install checks a folder (manifest, id, no first-party capability), every path kept
  inside the plugin's folder and the sizes matched to the bytes; then it's enabled, switched on and loaded
  afresh, and the answer says whether it runs (or why it can't there).
- An older TwinDesk answers that it has no such thing: the tool says to update it.
- A yes that comes late, after the agent's run ended, still ends with the plugin there: the asking computer's
  Debug (`onAllowed` in `shared/perm-asks.js`, `shared/debug-start.js`) sends it, switched on, as soon as the
  yes arrives, unless that computer already runs that version of it.

## Conversations

Every conversation is kept in `plugin-data/agent/conversations/<id>.json`: its title (its first message), its
provider, the session to go on from (Claude's `resume`, Codex's thread), when it started and was last used,
and its entries (the last 300). The page has three tabs: **Chat**, **Conversations** and **Settings**.

- **Chat** shows the open one. **New conversation** closes it; the next message starts another.
- **Conversations** lists them, newest first (40 shown, all kept), with **Continue** (opens it in Chat, its
  provider chosen again, and the next message goes on from where the agent left off) and **Delete** (asks
  first; deleting the open one empties the chat). Messaging with another provider than the open
  conversation's starts a new one.
- After a restart the newest conversation of the chosen provider is open again, to go on from.
- Ops: `conversations` → `{open, list}`, `convo_open {id}`, `convo_delete {id}` (refused while it works).

## Agents asking agents

The agent on one computer can hand a task to the agent on another: nitro's asks Ryzen9's to read its event
log and say what stopped the service, and Ryzen9's works on it there, with its own tools, and answers. So can
any agent using TwinDesk's MCP server (Claude Code in a terminal on nitro).

| Tool (MCP) | What it does on the computer asked (`device`) |
|---|---|
| `agent_ask {prompt, conversation?, wait?}` | Runs the request in a conversation of its own there: new, or the one `conversation` names. Waits up to `wait` s (≤ 100) and gives `{conversation, status, answer, steps}`. |
| `agent_ask_read {conversation, wait?, history?}` | The latest answer (waiting while it works), and with `history` its earlier asks and answers. |
| `agent_asks` | The conversations this computer started there, newest first. |
| `agent_ask_stop {conversation}` | Stops one. |
| `agent_ask_status {device?, conversation?, fresh?}` | On the asking computer: its asks as last heard (status, `idle_s`, `step`, `working_s`, answer or error). |
| `agent_ask_wait {timeout?}` | On the asking computer: blocks (≤ 110 s) until an ask without a conversation here ends or stalls, and gives each such event once. |

- **Who allows it:** they are the plugin's remote tools, so the computer asked runs them only for a device its
  person allowed: Agent › Other devices, or an ask answered For an hour / Always / Don't allow
  (`device_request what=plugin.grant plugin=agent`). Stop on that page takes it back and stops what's running.
- **Within its own limits:** the agent there runs with that computer's provider, sign-in, The agent may,
  Make plugins and Steps at most. Its instructions get a section saying who asked, and that only its final
  message goes back.
- **Memory:** each request is a conversation file there (`conversations/<id>.json`) with `from: {id, name}`, kept
  and continued like the chat's (the provider's session is resumed). Only the device that started one may read or
  continue it. Conversations shows them with "Asked by …", working ones with Stop; the person may Continue one
  in Chat once it's done. After a restart the chat opens the newest of the person's own, never an asked one.
- **Callbacks:** the two Agent plugins talk over the mesh (`peer`). The computer asked sends `ask.update` when a
  request starts and when it ends, and answers `ask.status` (status, `idle_s` since its last sign of life, the
  tool it's in) and `ask.stop`, only for the asker's own conversations. The asker keeps every ask it heard of
  in `asks.json` (100 at most, finished ones for a week) and checks the working ones every minute; one it can't
  reach is `unreachable` until it answers again. A device can't add an ask the asker never heard start.
- **Auto-continue:** the agent's MCP server gets `TWINDESK_AGENT_CONV` (its conversation), and its `agent_ask`
  calls carry it as `back`. When that ask ends, TwinDesk continues the conversation by itself with a
  `TwinDesk: your ask to …` message and the answer, marked as data. If the conversation is running, the message
  waits for the run to end. Continuations are capped at 20 per conversation per hour; past that, the person is
  notified. A conversation that was itself asked by another computer answers that computer again after it's
  continued, so answers travel back along the chain.
- **Stalled:** a working ask with no sign of life for 5 minutes continues its conversation to decide
  (`agent_ask_read`, then `agent_ask_stop` or leave it); it's checked again 5 minutes later.
- **Agents outside TwinDesk** (no `back`), such as Claude Code in a terminal: their events wait for `agent_ask_wait`.
  Each reader has its own place in the queue (`consumer`), so one doesn't take events from another; a new reader
  starts with the last 15 minutes' events.
- **Claude Code channel:** Agent › Settings › Claude Code › *Send answers to Claude Code* (on by default) makes
  the MCP server declare a Claude Code channel (`experimental: {"claude/channel": {}}`, research preview). It
  long-polls `ask_wait` as the `channel` reader and sends each event as `notifications/claude/channel`, which puts
  it into the session as it happens, even while idle. The same card shows the two commands: `claude mcp add
  twindesk -s user -e ELECTRON_RUN_AS_NODE=1 -- <TwinDesk> <server.js>` once, then
  `claude --dangerously-load-development-channels server:twindesk`. Without that flag, under `-p`, and in the Agent SDK,
  Claude Code ignores it. TwinDesk's own agents don't need it: their conversation is continued instead, and their
  MCP servers get `TWINDESK_MCP_CHANNEL=0`. `TWINDESK_MCP_CHANNEL=1` or `0` overrides the setting.
- **No circles:** the agent's MCP server gets `TWINDESK_AGENT_VIA` (the devices the request came through) and
  adds it to its `agent_ask` calls; a computer already in the chain refuses, and a request goes through 3
  computers at most. At most 2 asked requests run at once beside the chat.

## Running it

- One run at a time. **Stop** aborts it (the SDK's `AbortController`, or the `AbortSignal` of a Codex turn).
- Each run goes on from the last one (Claude's `resume`, Codex's `resumeThread`) until **New conversation**.
  A conversation belongs to one provider: switching providers starts a new one.
- The page is a chat: what you asked, what the agent said (its Markdown drawn: headings, lists, tables,
  quotes, code with Copy; links open in the browser), and the tool calls between
  them, one line each, opened for what went in and what came back. While it works, a line says for how
  long and how many steps, and Send becomes **Stop**. Setup (the agent, its sign-in and model, Install)
  and what it may use are below the chat. Every step is also appended to
  `plugin-data/agent/transcript.jsonl`.
- Ops (the page's buttons, and `POST /v1/plugins/agent/<op>` when the Local API is on): `run {prompt, wait?}`,
  `stop`, `reset`, `install {provider?}`, `transcript {limit?}`.

Needs: General › Local API on, in Multi-device (the MCP server reaches TwinDesk through it), and the
plugin switched on (Plugins).

## Tests

`shared/test/plugin-agent.js` uses fake SDKs in `TWINDESK_AGENT_SDK_DIR`. It checks what each provider
is given and what the transcript and the page show, as well as Stop, resuming, and New conversation. The
fake Claude starts the real MCP server from the options it gets and lists its tools, so the server's
path, the Node it runs with, and the deny list are checked end to end.
`shared/test/plugin-agent-ask.js` checks the asking, through the real MCP server too, and `plugin-agent-ask-window.js` the window (Electron).
`shared/test/plugin-agent-make.js` checks Make plugins: refused while off, the skills, writes kept inside
the person's folder, check, test, load, load again with new code, off, an error in `activate`, a
first-party capability refused, and Your plugins on the page.

Checked live on nitro (2026-12-08) with the real SDKs, installed by the plugin's own `install()`:
- Claude, with Claude Code's own sign-in: it called `mesh_devices` through the server and listed the six
  devices (4 s, about $0.10). The next run resumed the conversation, and `device_run` wasn't among its tools.
- Codex: the codex binary accepted the plugin's settings and started a thread. It then stopped at
  `401 Missing bearer` with no sign-in, so a full Codex run is still to be checked.
