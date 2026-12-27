// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

// The selected peer can be offline while another device is still connected. TwinDesk Web is a plugin here: its part of
// the state isn't there as TwinDesk starts, nor while it's off.
function hasConnection(s) {
  return s.link?.state === 'connected' || !!s.phone?.connected || !!s.mesh?.connectedIds?.length
    || !!s.web?.devices?.some((d) => d.online);
}

function trayIconFile(style, light, connected) {
  const name = style !== 'plain' ? 'tray' : light ? 'tray-black' : 'tray-white';
  return name + (connected ? '-connected' : '') + '.ico';
}

module.exports = { hasConnection, trayIconFile };
