// Approve Ty's undecided video reviews in Discord. Run in a discord.com tab on the Mac Mini (Claude in Chrome), logged in as Ty.
// Set window.__approveList = {guildId, channels:[{id, name}]} first, then run this. Poll window.__appr.done;
// window.__appr.items then holds one entry per approval tried: {channelId, channel, ok, detail}.
// In each channel it looks at the last few days of messages for a bot video review that still has an enabled
// "Approve" button, clicks it (and the confirm button if Discord asks), and checks the button changed. It never clicks
// anything else (no Send back / Reject), never types, never sends a message.
(() => {
  const A = window.__appr = { done: false, progress: 'starting', items: [], scanned: 0, errors: [] };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const go = p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); };
  const APPROVE = /^\s*(✅\s*)?approve(d)?\b(?!.*\b(all|application)\b)/i, CONFIRM = /^\s*(approve|confirm|yes|submit|ok)\b/i;
  const REVIEWISH = /video|draft|review|submission|content|post|clip|media/i;
  const isOn = b => b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const msgs = ch => [...document.querySelectorAll(`li[id^="chat-messages-${ch}-"]`)];
  const recent = li => { const t = li.querySelector('time[datetime]'); return !t || Date.now() - new Date(t.getAttribute('datetime')) < 10 * 864e5; };
  const isBot = li => !!li.querySelector('[class*="botTag"],[class*="appTag"]') || (() => { let p = li.previousElementSibling; for (let i = 0; i < 20 && p; i++, p = p.previousElementSibling) { if (p.querySelector('[id^="message-username-"]')) return !!p.querySelector('[class*="botTag"],[class*="appTag"]'); } return false; })();
  const approveBtn = li => [...li.querySelectorAll('[id^="message-accessories-"] button, [id^="message-accessories-"] [role="button"]')].find(b => APPROVE.test((b.innerText || b.getAttribute('aria-label') || '').trim()) && isOn(b));

  async function oneChannel(c) {
    if (!/^\d+$/.test(String(c.id)) || !/^\d+$/.test(String(window.__approveList.guildId))) return;
    go(`/channels/${window.__approveList.guildId}/${c.id}`);
    for (let i = 0; i < 40; i++) { await sleep(250); if (location.pathname.endsWith(c.id) && msgs(c.id).length) break; }
    await sleep(1200);
    if (!location.pathname.endsWith(c.id)) { A.errors.push('#' + c.name + ': could not open the channel'); return; }
    A.scanned++;
    for (let pass = 0; pass < 10; pass++) {           // a channel can have several undecided reviews
      const li = msgs(c.id).filter(recent).reverse().find(l => isBot(l) && approveBtn(l) && (REVIEWISH.test(l.innerText || '') || l.querySelector('video,[class*="video"],[class*="attachment"]')));
      if (!li) break;
      const btn = approveBtn(li), id = li.id;
      li.scrollIntoView({ block: 'center' }); await sleep(400);
      btn.click(); await sleep(1500);
      // Discord or the bot may ask to confirm
      const dlg = document.querySelector('[role="dialog"]');
      if (dlg) { const ok = [...dlg.querySelectorAll('button')].find(b => CONFIRM.test(b.innerText || '') && isOn(b)); if (ok) { ok.click(); await sleep(1500); } }
      let changed = false;
      for (let i = 0; i < 16; i++) { const now = document.getElementById(id); if (!now || !approveBtn(now) || /approved/i.test((now.innerText || '').slice(-300))) { changed = true; break; } await sleep(500); }
      const err = document.querySelector('[class*="interactionFailed"],[class*="errorMessage"]');
      A.items.push({ channelId: c.id, channel: '#' + c.name, ok: changed && !err, detail: changed ? (err ? 'Discord said the interaction failed' : '') : 'clicked Approve but the button did not change; check the channel' });
      if (!changed) break;                              // don't keep clicking a review that isn't reacting
      await sleep(800);
    }
  }
  (async () => {
    const L = window.__approveList || {}, list = Array.isArray(L.channels) ? L.channels : [];
    for (const [i, c] of list.entries()) { A.progress = `${i + 1}/${list.length}`; try { await oneChannel(c); } catch (e) { A.errors.push('#' + c.name + ': ' + e); } await sleep(600); }
    A.progress = 'done'; A.done = true;
  })();
})();
