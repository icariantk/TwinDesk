// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Small API for the control window: getState/onState plus one call per action in ipc.js.
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const ACTIONS = [
  'setSharing', 'setStreamInput', 'selectDisplay', 'setDisplayMode', 'setVirtual', 'setStreamMaxHeight',
  'setBitrate', 'setKvm', 'setPortals', 'moveKvm', 'identifyDisplays', 'setApp', 'setAudio', 'camera', 'setTerminal', 'setRemote', 'openSharingSettings', 'setFiles', 'setDrive', 'pickDriveFolder', 'resetDriveFolder', 'openDriveFolder', 'folderShare', 'folderSheet', 'folderAdd', 'folderRemove', 'folderDevices', 'folderAccept', 'folderDecline', 'folderOpen', 'pickDropFolder', 'resetDropFolder', 'revealDrop', 'clearFiles', 'pauseSend', 'resumeSend', 'forgetSend', 'transfer', 'cancelSend', 'setSmb', 'setShareMac', 'chooseShareFolder', 'stopSharingFolder', 'openPcShare', 'setApps', 'setReceive', 'showPcView', 'closePcView', 'setPcApps', 'listPcApps', 'openPcApp', 'openPcShell', 'setScreenSound', 'setKeys', 'setClipboard', 'copyHistory', 'clearHistory', 'clearNotifHistory', 'pinHistory', 'history', 'setTab', 'setLanguage', 'setLook', 'setSharingOpts', 'remoteScreen',
  'pairRespond', 'forget', 'openSettings', 'relaunch', 'setMulti', 'setModules', 'setProximityLock',
  'keepPcAppInDock', 'sendFiles', 'chooseSendFiles', 'setNotifs', 'muteNotifApp', 'allowFullDisk',
  'setAncs', 'ancsScan', 'ancsMedia', 'ancsCall', // iPhone notifications/calls/now-playing/battery over Bluetooth

  'connectAddress', 'bleFind', 'connectBle', 'pairWith', 'confirmGuestCode', 'cancelGuestPair', 'forgetHost', 'refreshDiscovery', 'copyText', 'allowPermission', 'skipSetup',
  'connectPhone', 'disconnectPhone', 'disconnect', 'connectAgain', 'setPhone', 'phonePair', 'phoneScreen', 'phoneCamera', 'takePhoto', 'scanDocument', 'phoneListCameras', 'phoneOpenApp', 'phoneCloseView', 'phoneScreenAct', 'phoneRetry', 'phoneInstallFull', 'phoneAppMenu',
  'deviceDo', 'setChats', 'notifReply', 'adbQr', // the redesign: Overview, Messages, QR codes
  'showFileShelf', 'flickPreview',
  'copyLiteral',
  'setUpdates', 'skipUpdate', 'unskipUpdate', 'checkUpdates', 'openUpdate', 'openLink', 'setNet', 'netJoinHotspot', 'netCancel', 'netWifi', 'hub',
];

const api = {
  recordPresetKey: on => ipcRenderer.invoke('recordPresetKey', !!on),
  getState: () => ipcRenderer.invoke('getState'),
  phoneAssets: () => ipcRenderer.invoke('phoneAssets'),
  ownApps: () => ipcRenderer.invoke('ownApps'), // shared/plugins/phone-apps/ui-share.js
  pcMedia: (o) => ipcRenderer.invoke('pcMedia', o), // shared/ownmedia.js
  soundRoute: (o) => ipcRenderer.invoke('soundRoute', o), soundSpeakers: (l) => ipcRenderer.invoke('soundSpeakers', l), soundOwn: (v) => ipcRenderer.invoke('soundOwn', v), soundVolume: (level) => ipcRenderer.invoke('soundVolume', level), // Audio › the mixer
  onState: (fn) => ipcRenderer.on('state', (_e, s) => fn(s)),
  onShowUpdate: (fn) => ipcRenderer.on('show-update', () => fn()),
  onHub: (fn) => ipcRenderer.on('hub', (_e, m) => fn(m)), // how a drag out of Photos or Phone Files, or a video, goes (shared/phoneout.js)
  dragReceived: (at) => ipcRenderer.send('dragReceived', at), // Files › Recent: a received file dragged out of the window
  onCamPreview: (fn) => ipcRenderer.on('vcam:preview', (_e, buf) => fn(buf)), // Camera › the picture (a JPEG)
  onGo: (fn) => ipcRenderer.on('go', (_e, tab) => fn(tab)), // show a page (the call window's Calls)
  pathsOf: (files) => [...files].map((f) => webUtils.getPathForFile(f)).filter(Boolean), // dropped files -> paths
};
for (const name of ACTIONS) api[name] = (arg) => ipcRenderer.send(name, arg);
api.qrPair = () => ipcRenderer.invoke('qrPair');
api.wallpaper = () => ipcRenderer.invoke('wallpaper'); // Home: this computer's desktop picture (shared/wallpaper.js)
api.qrShare = (r) => ipcRenderer.invoke('qrShare', r); // File Sharing: Share by QR code (shared/ui-qrshare.js)
api.unlocker = (op, arg) => ipcRenderer.send('unlocker', { op, arg }); // Unlock other computers (shared/unlock-client.js)
// Connection: pair a phone with a QR code (its link)
api.plugins = (a) => ipcRenderer.invoke('plugins', a); // what a plugin adds to the window (shared/ui-plugin-adds.js)
api.onPluginsUi = (fn) => ipcRenderer.on('plugins-ui', (_e, o) => fn(o));
api.plugin = (a) => ipcRenderer.invoke('plugin', a); // Plugins (shared/plugin-host.js)
api.onPlugin = (fn) => ipcRenderer.on('plugin-event', (_e, x) => fn(x)); // a bundled plugin's messages to its window scripts (ctx.toWindow)
// The one action with two arguments (Camera › Start and Window: {facing, show}): sent as one.
api.phoneCamera = (open, opts) => ipcRenderer.send('phoneCamera', { open, opts });

contextBridge.exposeInMainWorld('macshare', api);
