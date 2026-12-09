// Send one Slack message as Ty. Run in an app.slack.com tab on the Mac Mini (Claude in Chrome), logged in as Ty.
// Set window.__slackSend = {to: 'Devin', text: '...', skipNav: false} first, then run this. Poll window.__ss.done;
// window.__ss then has {ok, detail}. It opens the DM with `to` from the sidebar (unless skipNav, when the DM is already
// open), pastes the text into the message box, checks it, presses Enter and waits until the message shows in the
// conversation. It never retypes over a draft already in the box.
(() => {
  const R = window.__ss = { done: false, ok: false, detail: '' }, J = window.__slackSend || {};
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const key = t => String(t || '').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
  const box = () => document.querySelector('[data-qa="message_input"] [contenteditable="true"], .ql-editor[contenteditable="true"], [role="textbox"][contenteditable="true"]');
  const header = () => ((document.querySelector('[data-qa="channel_name"], .p-view_header__member_name, [data-qa="huddle_channel_header_button__channel_name"], .p-view_header__channel_title') || {}).innerText || '').trim();
  const shown = () => [...document.querySelectorAll('[data-qa="message-text"], .c-message_kit__blocks')].slice(-6).map(e => key(e.innerText));
  const done = (ok, detail) => { R.ok = ok; R.detail = detail; R.done = true; };
  (async () => {
    try {
      const to = String(J.to || '').trim(), text = String(J.text || '').trim();
      if (!to || !text) return done(false, 'missing recipient or text');
      if (!J.skipNav) {
        const want = key(to), el = [...document.querySelectorAll('.p-channel_sidebar__channel, .p-channel_sidebar__link, [data-qa^="channel_sidebar_name"]')]
          .find(e => key((e.innerText || '').split('\n')[0]) === want);
        if (!el) return done(false, `no DM with ${to} in the Slack sidebar`);
        el.click(); await sleep(2500);
      }
      if (key(header()).indexOf(key(to)) < 0) return done(false, `the open conversation is "${header() || 'unknown'}", not ${to}`);
      const b = box(); if (!b) return done(false, 'no message box in that conversation');
      if (key(b.innerText)) return done(false, 'something is already typed in that Slack conversation; left it alone');
      const before = shown().join('|');
      b.focus(); await sleep(200);
      const dt = new DataTransfer(); dt.setData('text/plain', text);
      b.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      await sleep(600);
      if (!key(b.innerText).startsWith(key(text).slice(0, 30))) { document.execCommand('selectAll'); document.execCommand('delete'); return done(false, 'could not type the message into the box'); }
      b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      for (let i = 0; i < 40; i++) { await sleep(250); const s = shown(); if (s.join('|') !== before && s.some(x => x.includes(key(text).slice(0, 40)))) return done(true, ''); }
      return done(false, key(box() && box().innerText) ? 'pressed Enter but the message is still in the box (not sent)' : 'sent, but could not see it in the conversation afterwards; check Slack before sending again');
    } catch (e) { done(false, 'error: ' + e); }
  })();
})();
