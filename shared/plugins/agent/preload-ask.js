// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Agent's question window (askwin.js): what is asked, and the answer.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('agentAsk', {
  question: () => ipcRenderer.invoke('agent-ask:question'),
  answer: (how) => ipcRenderer.send('agent-ask:answer', how),
});
