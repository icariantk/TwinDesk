// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The small API the main window gets from the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (name) => (...args) => ipcRenderer.invoke(name, ...args);

contextBridge.exposeInMainWorld('macshare', {
  getState: call('getState'),
  setLanguage: call('setLanguage'),
  setLook: call('setLook'), // General › Appearance: theme and accent colour
  onState: (fn) => ipcRenderer.on('state', (_e, s) => fn(s)),
  onShowUpdate: (fn) => ipcRenderer.on('show-update', () => fn()),
  onGo: (fn) => ipcRenderer.on('go', (_e, tab) => fn(tab)),
  onPhoneLink: (fn) => ipcRenderer.on('phone-link', (_e, link) => fn(link)), // sms: and tel: links (shared/phonelinks.js)
  hub: call('hub'), // the Phone hub's switches and Allow (shared/phonehub.js)
  onCamPreview: (fn) => ipcRenderer.on('vcam:preview', (_e, buf) => fn(buf)), // Camera › the picture (a JPEG)
  pair: call('pair'),
  connectAddress: call('connectAddress'),
  refreshFound: call('refreshFound'),
  copyText: call('copyText'),
  copyLiteral: call('copyLiteral'), // Activity: a notification or a call, text only
  deviceDo: call('deviceDo'),
  // Overview: the other device's controls
  setChats: call('setChats'), // Messages: chat apps in one inbox
  qrPair: call('qrPair'), // Connection: pair a phone with a QR code
  wallpaper: call('wallpaper'), // Home: this computer's desktop picture (shared/wallpaper.js)
  qrShare: call('qrShare'), // File Sharing: Share by QR code (shared/ui-qrshare.js)
  adbQr: call('adbQr'), // wireless debugging: pair with a QR code (on / off)
  notifReply: call('notifReply'), // answer a phone chat's notification
  skipSetup: call('skipSetup'),
  confirmCode: call('confirmCode'),
  cancelPair: call('cancelPair'),
  forget: call('forget'),
  disconnect: call('disconnect'),
  connectAgain: call('connectAgain'),
  connectGuest: call('connectGuest'),
  respondPair: call('respondPair'),
  forgetGuest: call('forgetGuest'),
  openMonitor: call('openMonitor'),
  remoteScreen: call('remoteScreen'),
  setKvm: call('setKvm'),
  setPortals: call('setPortals'),
  setLayout: call('setLayout'),
  moveKvm: call('moveKvm'),
  identifyDisplays: call('identifyDisplays'),
  setKeys: call('setKeys'),
  recordPresetKey: call('recordPresetKey'),
  setApp: call('setApp'),
  setProximityLock: call('setProximityLock'),
  setUpdates: call('setUpdates'),
  skipUpdate: call('skipUpdate'),
  unskipUpdate: call('unskipUpdate'),
  checkUpdates: call('checkUpdates'),
  openUpdate: call('openUpdate'),
  openLink: call('openLink'),
  setMonitor: call('setMonitor'),
  setClipboard: call('setClipboard'),
  copyHistory: call('copyHistory'),
  openClip: call('openClip'),
  clearHistory: call('clearHistory'),
  clearNotifHistory: call('clearNotifHistory'),
  pinHistory: call('pinHistory'),
  history: call('history'),
  setTab: call('setTab'),
  setMulti: call('setMulti'),
  setModules: call('setModules'), // General › Modules
  plugins: call('plugins'), onPluginsUi: (fn) => ipcRenderer.on('plugins-ui', (_e, o) => fn(o)), // what a plugin adds to the window (shared/ui-plugin-adds.js)
  plugin: call('plugin'), // Plugins (shared/plugin-host.js)
  onPlugin: (fn) => ipcRenderer.on('plugin-event', (_e, x) => fn(x)), // a bundled plugin's messages to its window scripts (ctx.toWindow)
  soundRoute: call('soundRoute'), soundSpeakers: call('soundSpeakers'), soundOwn: call('soundOwn'), soundVolume: call('soundVolume'), // Audio › the mixer
  relaunch: call('relaunch'),
  setAudio: call('setAudio'),
  camera: call('camera'),
  pcMedia: call('pcMedia'), // shared/ownmedia.js
  setTerminal: call('setTerminal'),
  setRemote: call('setRemote'), // Remote tab (shared/phone-remote.js)
  openTerminal: call('openTerminal'),
  setupSshd: call('setupSshd'),
  setFiles: call('setFiles'),
  setDrive: call('setDrive'), // File Sharing › TwinDesk Drive
  pickDriveFolder: call('pickDriveFolder'),
  resetDriveFolder: call('resetDriveFolder'),
  openDriveFolder: call('openDriveFolder'),
  folderShare: call('folderShare'), folderSheet: call('folderSheet'), folderAdd: call('folderAdd'), folderRemove: call('folderRemove'), // Shared folders (shared/folders-host.js)
  folderDevices: call('folderDevices'), folderAccept: call('folderAccept'), folderDecline: call('folderDecline'), folderOpen: call('folderOpen'),
  cancelDrop: call('cancelDrop'),
  pauseSend: call('pauseSend'),
  resumeSend: call('resumeSend'),
  forgetSend: call('forgetSend'),
  transfer: call('transfer'), // {op, id}: File Sharing › Transfers (shared/transfers.js)
  clearFiles: call('clearFiles'),
  showFileShelf: call('showFileShelf'),
  flickPreview: call('flickPreview'), // shared/flick.js
  onHub: (fn) => ipcRenderer.on('hub', (_e, m) => fn(m)), // how a drag out of Photos or Phone Files, or a video, goes (shared/phoneout.js)
  dragReceived: (at) => ipcRenderer.send('dragReceived', at), // Files › Recent: a received file dragged out of the window
  revealDrop: call('revealDrop'), // Activity: show a received file by its index
  setShareOn: call('setShareOn'),
  chooseReceivedFolder: call('chooseReceivedFolder'),
  resetReceivedFolder: call('resetReceivedFolder'),
  openReceivedFolder: call('openReceivedFolder'),
  chooseShareFolder: call('chooseShareFolder'),
  removeShare: call('removeShare'),
  openMacDrive: call('openMacDrive'),
  listApps: call('listApps'),
  launchApp: call('launchApp'),
  pinApp: call('pinApp'),
  setPcScreen: call('setPcScreen'),
  setPcScreenMode: call('setPcScreenMode'),
  connectPhone: call('connectPhone'),
  disconnectPhone: call('disconnectPhone'),
  setPhone: call('setPhone'),
  phonePair: call('phonePair'),
  phoneScreen: call('phoneScreen'),
  phoneCamera: call('phoneCamera'),
  takePhoto: call('takePhoto'),
  scanDocument: call('scanDocument'),
  phoneListCameras: call('phoneListCameras'),
  phoneOpenApp: call('phoneOpenApp'),
  phoneCloseView: call('phoneCloseView'),
  phoneScreenAct: call('phoneScreenAct'),
  phoneRetry: call('phoneRetry'),
  phoneAssets: call('phoneAssets'),
  setPcApps: call('setPcApps'),
  ownApps: call('ownApps'),
  setMacApps: call('setMacApps'),
  installVdd: call('installVdd'),
  removeVdd: call('removeVdd'),
  checkFirewall: call('checkFirewall'),
  fixFirewall: call('fixFirewall'),
  kwinComponent: call('kwinComponent'),
  fixInput: call('fixInput'),
  leaveInputGroup: call('leaveInputGroup'),
  removeInput: call('removeInput'),
  setStartup: call('setStartup'),
  quit: call('quit'),
  phoneInstallFull: call('phoneInstallFull'),
  setNet: call('setNet'),
  wifiSetup: call('wifiSetup'),
  netCancel: call('netCancel'),
  netWifi: call('netWifi'),
  netJoinHotspot: call('netJoinHotspot'),
  openBluetoothSettings: call('openBluetoothSettings'),
  sendFiles: call('sendFiles'),
  chooseSendFiles: call('chooseSendFiles'),
  pathsOf: (files) => [...files].map((f) => webUtils.getPathForFile(f)).filter(Boolean), // dropped files → paths
  setNotifs: call('setNotifs'),
  muteNotifApp: call('muteNotifApp'),
  setAncs: call('setAncs'), // iPhone notifications/calls/now-playing/battery over Bluetooth
  ancsBond: call('ancsBond'),
  iphoneBt: call('iphoneBt'), // linux/iphonebt.js
  ancsScan: call('ancsScan'),
  ancsMedia: call('ancsMedia'),
  ancsCall: call('ancsCall'),
  ancsDo: call('ancsDo'),
  winMinimize: () => ipcRenderer.send('win:minimize'),
  winMaximize: () => ipcRenderer.send('win:maximize'),
  winClose: () => ipcRenderer.send('win:close'),
  winIsMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  onWinMaximized: (fn) => { const h = (_e, v) => fn(v); ipcRenderer.on('win:maximized', h); return () => ipcRenderer.removeListener('win:maximized', h); },
});
