// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Agent's question window (askwin.js): everything as plain text, never HTML. The buttons work after
// READ_MS, so a click meant for what was under the window answers nothing.
'use strict';

(async () => {
  const READ_MS = 800;
  const $ = (id) => document.getElementById(id);
  const buttons = { once: $('once'), task: $('task-yes'), no: $('no'), stop: $('stop') };
  for (const b of Object.values(buttons)) b.disabled = true;
  const q = await window.agentAsk.question();
  $('title').textContent = `The agent wants to ${q.title}`;
  $('task').textContent = q.task ? `Task: ${q.task}` : '';
  $('text').textContent = `${q.tool}\n${q.text}`.trim();
  $('note').textContent = q.note;
  $('more').hidden = !q.more;
  $('more').textContent = q.more ? `${q.more} more characters aren’t shown.` : '';
  buttons.task.hidden = !q.once;
  buttons.once.textContent = q.once ? 'Allow once' : 'Allow';
  const tick = () => { $('left').textContent = `${Math.max(0, Math.ceil((q.until - Date.now()) / 1000))} s`; };
  tick();
  setInterval(tick, 1000);
  for (const [how, b] of Object.entries(buttons)) b.addEventListener('click', (e) => { if (e.isTrusted) window.agentAsk.answer(how); });
  setTimeout(() => { for (const b of Object.values(buttons)) b.disabled = false; }, READ_MS);
})();
