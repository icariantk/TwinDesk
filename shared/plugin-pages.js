// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's pages that plugins switch in this fork (docs/fork.md): page id → [plugin id, the page's name, as in
// upstream's shared/modules.js]. For what upstream's plugin capabilities ask of a module (shared/plugin-services.js):
// is it on, and what is its page called.
'use strict';

const PAGES = {
  share: ['share-screen', 'Share screen'], 'pc-mac': ['share-screen', 'Share screen'], receive: ['receive-screen', 'Receive screen'], 'mac-pc': ['receive-screen', 'Receive screen'],
  apps: ['apps', 'Apps'], remote: ['remote', 'Remote'], activity: ['activity', 'Activity'], clipboard: ['clipboard', 'Clipboard'], notifications: ['notifications', 'Notifications'],
  files: ['files', 'File Sharing'], mount: ['mount', 'Mount'], audio: ['audio', 'Audio'], camera: ['camera', 'Camera'], rezume: ['rezume', 'ReZume'], terminal: ['terminal', 'Terminal'],
  calls: ['calls', 'Calls'], messages: ['messages', 'Messages'], media: ['photos', 'Media'], pfiles: ['phone-files', 'Phone files'], papps: ['phone-apps', 'Phone apps'],
  mirror: ['phone-screen', 'Phone screen'], deck: ['deck', 'Deck'], drop: ['drop', 'Drop'], debug: ['debug', 'Debug'], web: ['web', 'TwinDesk Web'], airplay: ['airplay', 'AirPlay'], iossign: ['iossign', 'TwinDesk iPhone'],
};
// The phone's parts (settings.hub) and the plugin each one is.
const HUB = { calls: 'calls', messages: 'messages', media: 'photos', files: 'phone-files' };

// Settings upstream keeps in the app's own and a plugin keeps here: path → [plugin id, its key, what it reads as
// upstream has it, what the plugin's becomes when it's set].
const SETTINGS = {
  'app.keepAwake': ['power', 'awake', (v) => v !== 'off', (on, v) => (!on ? 'off' : v === 'off' ? 'connected' : v)],
  'app.keepAwakeAlways': ['power', 'awake', (v) => v === 'always', (on, v) => (on ? 'always' : v === 'always' ? 'connected' : v)],
  'app.lockTogether': ['power', 'lockTogether', (v) => v === true, (on) => on],
};

module.exports = { PAGES, HUB, SETTINGS };
