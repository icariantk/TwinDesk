// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Agent's question before a risky action (gate.js): a small window over the others, with what the agent wants to
// do in full. It never takes the keyboard (as shared/notifpop.js): a key meant for another window can't answer it, and
// the window the agent works in stays in front. Closed or broken without an answer is a no.
//   show(electron, question, answer) -> close()
'use strict';

const path = require('path');

const W = 540, H = 430, MARGIN = 16;
const HOW = ['once', 'task', 'no', 'stop'];

function show(electron, question, answer) {
  if (!electron || !electron.BrowserWindow) throw new Error('no windows here');
  const { BrowserWindow, nativeTheme, screen } = electron;
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const height = Math.min(H, area.height - 2 * MARGIN);
  const win = new BrowserWindow({
    x: Math.round(area.x + (area.width - W) / 2), y: Math.round(area.y + (area.height - height) / 3), width: W, height,
    show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, focusable: false, title: 'TwinDesk Agent',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#2a2a2c' : '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'preload-ask.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  let open = true;
  const close = () => { if (!open) return; open = false; if (!win.isDestroyed()) win.destroy(); };
  const say = (how) => { if (open) answer(how); };
  const wc = win.webContents;
  win.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.on('render-process-gone', () => say('fail'));
  wc.on('preload-error', () => say('fail'));
  wc.ipc.handle('agent-ask:question', () => question);
  wc.ipc.on('agent-ask:answer', (_e, how) => { if (HOW.includes(how)) say(how); });
  win.on('closed', () => say('no'));
  win.once('ready-to-show', () => { if (open && !win.isDestroyed()) win.showInactive(); });
  win.loadFile(path.join(__dirname, 'ask.html')).catch(() => say('fail'));
  return close;
}

module.exports = { show };
