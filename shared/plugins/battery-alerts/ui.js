// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone battery alerts' window part (manifest ui, ./main.js): its switch on the Notifications page, there only while
// the plugin runs (its state through TdPlugin('battery-alerts')). The Notifications pages (linux/, windows/ and
// mac/ui-notifs.js) check UI.batteryAlertsCard and put it above the sync's introduction, so it stays when
// notification sync is off.
// UI.batteryAlertsCard(title) → {el, update(state)}.
'use strict';

(function () {
const P = window.TdPlugin('battery-alerts');
P.places(['notifications']); // turned on or off: Notifications lights up

UI.batteryAlertsCard = (title = '') => {
  const t = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text;
  const label = t('Phone battery alerts');
  const sw = UI.switch((v) => P.call('set', { on: v }), { label });
  sw.el.classList.add('local-setting');
  const card = UI.card(title, [UI.row(label, t('When the phone’s battery falls to 15% or reaches 100% while charging'), [sw])], { cls: 'keep-on' });
  return {
    el: card,
    update(s) {
      const v = P.state(s); // the plugin off: none
      card.hidden = !v;
      if (v) sw.set(!!v.on);
    },
  };
};
})();
