// Discord scan. Run in a discord.com tab (Claude in Chrome, Mac Mini). Read-only: opens channels and reads the DOM.
// Optional scope, set before running: window.__discScope = {mode:'all'} (default) | {mode:'campaign', key:'capcut'} |
//   {mode:'channel', key:'capcut', channelId:'123'} | {mode:'dms'} | {mode:'coaches'} | {mode:'parts', keys:['capcut','melius'], dms:true, coaches:true}.
// Starts in the background; poll window.__disc.progress until window.__disc.done is true.
// Then read window.__disc.mine (Ty's CapCut creators waiting), and call window.discSubmit(drafts, acks, TOKEN):
//   drafts = {"#channel-name": "reply text"}, acks = ["#channel-name", ...] (messages that need no reply).
(() => {
  const GUILDS = [
    ['capcut', '1569756845319520387', /Creators/i], ['artlist', '1570552478817067038', /^Team |Creators|Van Gogh|Da Vinci|Aristotle/i, { server: /artlist/i, fallbackOnly: true }],
    ['creatify', '1562201369811877949', /Creators/i], ['melius', '1559661121588306052', /Creators/i],
    // Stash: no saved server id yet, found by name in the server list; every coach category ("X's Creators" / "Team X")
    ['stash', null, /Creators|^Team /i, { server: /\bstash\b/i, fallbackOnly: true }],
    ['atria', null, /Creators|^Team /i, { server: /\batria\b/i, fallbackOnly: true }],
    ['astrocade', null, /Creators|^Team /i, { server: /\bastrocade\b/i, fallbackOnly: true }],
    // YRI lives in the shared UGC University server: no fixed id, found by server name; only the Team Ty category (Ty's creators).
    ['yri', null, /Team Ty\b/i, { server: /UGC\s*Univ/i, section: /\bYRI\b/i, coach: 'Ty McGuire', name: 'YRI', role: 'cm' }]];
  const MINE = ['capcut', 'yri']; // Ty is the coach: drafts are written for these
  // Find a server id from the server list on the left by its name.
  async function guildOf(G) {
    if (G[1]) return G[1];
    for (let i = 0; i < 20; i++) {
      const el = [...document.querySelectorAll('[data-list-item-id^="guildsnav___"]')].find(e => G[3].server.test((e.getAttribute('aria-label') || '') + ' ' + (e.innerText || '')));
      const id = el && el.getAttribute('data-list-item-id').slice(12); if (id && /^\d+$/.test(id)) return id;
      await sleep(300);
    }
    throw new Error('server not found in the Discord server list (is it inside a closed folder?)');
  }
  // Discord display names that don't start with the coach's first name (check-ins only count the coach's own messages)
  const ALIAS = { 'Mathew Wu': ['matwu'], 'Baraa Alrash': ['baroobi'], 'Ty McGuire': ['Ty M', 'tym0559'], 'Ryan Soto': ['yan', 'ryan'] };
  const isCoach = (coach, a) => { a = String(a || '').toLowerCase(); const f = String(coach || '').split(' ')[0].toLowerCase();
    return !!a && ((f.length > 1 && (a === f || a.startsWith(f + ' ') || a === String(coach).toLowerCase())) || (ALIAS[coach] || []).some(x => a === x.toLowerCase() || a.startsWith(x.toLowerCase()))); };
  const COACH = { 'Ty': 'Ty McGuire', 'Amrin': 'Amrin Jahan', 'Dakota': 'Dakota Crane', 'Team Aristotle': 'Joseph Ferrall', 'Team Da Vinci': 'Razeen Khan',
    'Team Van Gogh': 'Ryan Soto', 'Van Goghs': 'Ryan Soto', 'Van Gogh': 'Ryan Soto', 'Team Van Goghs': 'Ryan Soto', 'Razeen': 'Razeen Khan', 'Joseph': 'Joseph Ferrall', 'Mat': 'Mathew Wu', 'Eric': 'Eric Liang', 'Grace': 'Grace Goldstein', 'Anna': 'Anna Florek', 'Baraa': 'Baraa Alrash' };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const dkey = (cid, ch) => (cid === 'capcut' ? '' : cid + ' ') + ch; // draft/ack key
  const go = p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); };
  const SC = window.__discScope || { mode: 'all' };
  const STAFF = /^(Ty M|Amrin|Dakota|Reece|yan\b|Razeen|Joseph|matwu|Eric|Grace|baroobi|Anna)/i; // used when only one channel is read
  const D = window.__disc = { done: false, progress: 'starting', errors: [], campaigns: [], dms: null, mine: [], channelUpdates: null, scope: SC };

  async function sidebar() {
    const sc = document.querySelector('#channels'); if (!sc) throw new Error('channel list not found');
    const seen = new Map(); sc.scrollTop = 0; await sleep(400); let last = -1, stall = 0;
    for (let i = 0; i < 200; i++) {
      for (const el of sc.querySelectorAll('[data-list-item-id^="channels___"]')) {
        const id = el.getAttribute('data-list-item-id').slice(11); if (!/^\d+$/.test(id) || seen.has(id)) continue;
        seen.set(id, { id, name: (el.getAttribute('aria-label') || el.innerText || '').trim().slice(0, 80), isCat: !el.getAttribute('href'), top: el.getBoundingClientRect().top + sc.scrollTop });
      }
      sc.scrollTop += Math.floor(sc.clientHeight * 0.8); await sleep(250);
      if (sc.scrollTop === last) { if (++stall > 2) break; } else stall = 0; last = sc.scrollTop;
    }
    const arr = [...seen.values()].sort((a, b) => a.top - b.top); let cur = null;
    for (const x of arr) { if (x.isCat) cur = x; else x.catName = cur ? cur.name.replace(/ \(category\)$/, '') : null; }
    return arr;
  }
  // Read a channel's latest messages. With needMore (a test on what's loaded so far), keep scrolling up toward the start of
  // the channel while it says more is needed, e.g. to find a new creator's real first coach message. read.top tells whether
  // the start of the channel was reached.
  async function read(path, c, needMore) {
    go(path); let lis = [], prev = -1, stable = 0; read.top = null;
    for (let i = 0; i < 40; i++) {
      await sleep(150); lis = [...document.querySelectorAll(`li[id^="chat-messages-${c}-"]`)];
      if (i > 12 && !lis.length && location.pathname.endsWith(c) && document.querySelector('ol[data-list-id="chat-messages"]')) break;
      if (lis.length && lis.length === prev) { if (++stable >= 3) break; } else stable = 0; prev = lis.length;
    }
    let out = parse(lis);
    if (needMore && out.length && needMore(out)) {
      const all = new Map(out.map(m => [m.id, m])), ol = document.querySelector('ol[data-list-id="chat-messages"]');
      const sc = ol && (ol.closest('[class*="scroller"]') || (ol.parentElement && ol.parentElement.parentElement)); let same = 0; read.top = false;
      for (let i = 0; i < 40 && sc; i++) {
        if (sc.scrollTop === 0) { sc.scrollTop = 40; await sleep(80); } // already at the top: nudge so the jump fires a scroll
        sc.scrollTop = 0; await sleep(900);
        const n = all.size; parse([...document.querySelectorAll(`li[id^="chat-messages-${c}-"]`)]).forEach(m => all.set(m.id, m)); // collect as we go: Discord unloads the bottom
        const sorted = [...all.values()].sort((a, b) => (a.t < b.t ? -1 : 1));
        if (!needMore(sorted)) { read.top = true; break; }
        if (all.size === n) { if (++same >= 3) { read.top = true; break; } } else same = 0; // nothing older loads: this is the start
      }
      out = [...all.values()].sort((a, b) => (a.t < b.t ? -1 : 1));
    } else if (needMore) read.top = true;
    return out;
  }
  function parse(lis) {
    let author = null; const out = [];
    for (const li of lis) {
      const u = [...li.querySelectorAll('[id^="message-username-"]')].find(e => !e.closest('[id^="message-reply-context-"]'));
      if (u) author = u.innerText.trim();
      const tm = li.querySelector('time[datetime]');
      const ct = [...li.querySelectorAll('[id^="message-content-"]')].find(e => !e.closest('[id^="message-reply-context-"]'));
      const acc = li.querySelector('[id^="message-accessories-"]'), isB = !!li.querySelector('[class*="botTag"],[class*="appTag"]');
      // bot posts (e.g. "video submitted for review", "video approved") often keep their text in an embed
      const txt = ((ct ? ct.innerText : '') + (isB && acc ? ' ' + acc.innerText : '')).trim();
      const rc = li.querySelector('[id^="message-reply-context-"]'), ru = rc && rc.querySelector('[id^="message-username-"],[class*="username"]');
      if (author && tm) out.push({ id: li.id.split('-').pop(), a: author, t: tm.getAttribute('datetime'), x: txt.slice(0, 400) || (acc && acc.children.length ? '[attachment]' : ''), b: isB, r: ru ? ru.innerText.replace(/^@/, '').trim() : null,
        // me = Ty (the logged-in account) reacted to this message: Discord marks his own reactions as pressed
        me: !!li.querySelector('[id^="message-reactions-"] [aria-pressed="true"], [class*="reactionMe"], [class*="reaction_"][class*="selected"]'),
        // rx = someone reacted to this message (Discord only shows who on hover). In a creator channel that's the coach.
        rx: !!li.querySelector('[id^="message-reactions-"] [class*="reaction"], [id^="message-reactions-"] [role="button"]') });
    }
    return out;
  }
  // Channels made in the last 10 days whose loaded messages don't reach back to their creation: scroll up for the first messages.
  const born = id => Number((BigInt(id) >> 22n) + 1420070400000n);
  const needStart = id => { const b = born(id); if (Date.now() - b > 10 * 864e5) return null; return ms => { const o = ms.find(m => m.t); return !!o && +new Date(o.t) - b > 2 * 36e5; }; };
  const clean = a => a.split('\n')[0].replace(/,\s*$/, '').trim(), isBot = m => m.b || /\bAPP\b/.test(m.a);
  // Coach check-in windows, ET: start 5am-noon, mid noon-5pm, end 5pm-2am. Midnight to 2am counts as the previous day's end check-in.
  const ET = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const win = t => { const p = Object.fromEntries(ET.formatToParts(new Date(t)).map(x => [x.type, x.value])), h = +p.hour; const w = h >= 5 && h < 12 ? 'a' : h >= 12 && h < 17 ? 'b' : h >= 17 || h < 2 ? 'c' : null; if (!w) return null;
    const d = h < 2 ? new Date(Date.UTC(+p.year, +p.month - 1, +p.day) - 864e5).toISOString().slice(0, 10) : `${p.year}-${p.month}-${p.day}`; return `${d}:${w}`; };
  const WARM = /warm(ing)?[\s-]?up|warming|warmup|warm(ed)? (my|the|up)?\s*(acc|account|feed|page)/i;
  const ACK = /^(ok(ay)?|okk+|k+|kk|bet|thanks?( you)?|thank u|tysm|ty|got it|gotcha|got you|sounds good|will do|i will|i'?ll|dw|no worries|noted|understood|appreciate( it)?|for sure|sure|alright|aight|perfect|awesome|cool|great|yes+|yessir|yep|yup|ofc|of course|👍|🙏|❤️|🔥|💪|lol|np|done|on it)[\s!.,'a-z👍🙏❤️🔥💪]*$/i;
  // A question or a problem always needs a reply, even if it starts with "ok" or "thanks".
  const QUESTION = /\?|\b(what|whats|what's|when|where|why|how|who|which|wdym|hbu)\b|^\s*(can|could|should|shall|do|does|did|is|are|am|was|were|would|have|has|any|anyone)\b/im;
  const PROBLEM = /\b(help|need|issue|problem|wrong|error|stuck|confused|can'?t|won'?t|not|banned|flagged|shadow ?banned|pay|paid|payment|money|invoice|link)\b/i;
  // No reply needed: a short acknowledgment ("ok", "thanks!", "🔥") with no question or problem in it. Attachments need a look.
  // Video review: a request always needs a reply; an approval (or rejection) of a video is a reply to everything before it.
  const REVIEW = /\b(review|approv(e|al))\b[^\n]{0,40}\b(video|vid|post|draft|submission|content|clip|this)\b|\b(video|vid|post|draft|submission|content|clip)s?\b[^\n]{0,40}\b(review|approv(e|al)|submitted)\b|\b(submitted|uploaded|sent)\b[^\n]{0,30}\b(video|vid|post|draft|clip|submission)s?\b|\bready for (a )?review\b|\bneeds? (a )?review\b|\b(can|could|pls|please) (you |u )?(review|approve|check|look at)\b|\bthoughts on (this|my)\b/i;
  const DECIDED = /\b(approved|rejected|declined|changes requested|request(ed)? changes|good to post|ok to post|okay to post|go ahead and post|lgtm)\b|✅/i;
  // A coach's decision on a creator's video (for the approval rate): approved vs sent back.
  const APPROVE = /\b(approved|approve(d)? it|good to post|ok(ay)? to post|go ahead and post|you'?re good to post|post it|lgtm|looks good,? (go ahead|post))\b|✅/i;
  const SENDBACK = /\b(rejected|not approved|redo|re-?do it|re-?film|re-?record|re-?shoot|needs? (some )?(changes|edits|fixing)|change (this|the|that)|fix (this|the|that)|don'?t post|do not post|try again|send (me )?(a )?(new|another) (one|version|draft))\b|❌/i;
  // A creator saying they're rewarming an account
  const REWARM = /\bre-?warm(ing|ed|ed up|ing up)?\b|\bwarm(ing)? (it|my|the|this) (account|acc|page|feed) (back )?up again\b|\bback to warming\b|\bwarming (it|my|the) (account|acc|page) back up\b/i;
  const noReply = x => { x = String(x || '').trim(); if (REVIEW.test(x)) return false; return !x || (x.length <= 60 && x !== '[attachment]' && ACK.test(x) && !QUESTION.test(x) && !PROBLEM.test(x)); };
  // When the reply clock starts for a run of creator messages: at the first message that needs a reply (null = none does).
  // Ty reacting to a message counts as acknowledging it and everything before it in the run; only later messages can start it.
  // A reaction on a creator message (Ty's, or anyone's in a creator channel: that's the coach) acknowledges it and everything before it in the run.
  const clockStart = r => { let k = -1; r.ms.forEach((m, i) => { if (m.me || m.rx) k = i; }); const m = r.ms.slice(k + 1).find(m => !noReply(m.x)); return m ? m.t : null; };
  const COACHES = { id: '1552479657566142566', own: '1567608337720152285',
    cats: /capcut|artlist|creatify|melius|stash|atria|astrocade|yri|ugc op|\bops\b|admin/i,
    skip: /polymarket/i, // Ty no longer oversees Polymarket: never read its categories (even ones like "Polymarket Admin")
    skipCh: /hotline/i, skipIds: ['1555005292360630333'], // the Launchpoint Hotline channel: never notify Ty about it
    lead: /^(Rich Lin|Andrew Shin|Henry Pan|RichBot|Robo-?Pan|benlemwomper|andrewcshin|henrypandisc)/i };
  const isTyName = a => /^Ty\b/i.test(a || '') || /^tym0559/i.test(a || '');
  const MENTION = /@Ty\b|@tym0559|@UGC Op/i, ALLPING = /@everyone|@here/i;
  // a message from Ty that asks someone for something
  const ASKRE = /\?|@\w|\b(please|pls|plz|need (you|u)|can (you|u)|could (you|u)|make sure|by (eod|tonight|tomorrow|today|end of day|\d)|send|post|update|fix|let me know|lmk|confirm|get (this|that|it|these)|have .{1,30} ready|follow up|reach out|remove|add)\b/i;
  // Tech support: a platform word AND a problem/question word (see the tech support section of runner/support.md)
  const SUP_PLAT = /\b(dashboard|platform|portal|launch ?point|lp|app|site|website|link(s|ed|ing)?|log ?in|login|sign(ed)? ?in|password|access|invite|account|payouts?|payments?|paid|pay|stripe|invoice|views?|analytics|stats|leaderboard|track(ed|ing)?|sync(ed|ing)?|submi(t|ts|tted|ssions?)|upload(ed|ing)?|approv(e|al|als|ed)|relays?|formats?|brief|onboarding|bot|tiktok|instagram|ig|youtube|connect(ed|ing)?|button|tab|page|settings?|export|data|spend|cpm|feature|tool)\b/i;
  const SUP_PROB = /\?|\b((aren|isn|wasn|weren|don|doesn|didn|hasn|haven)'?t|what if|not work(ing)?|(is|was|does|did)n'?t work(ing)?|won'?t|can'?t|cannot|unable|error|errors|bug|bugged|glitch(ed|ing)?|broken|issues?|problem|stuck|missing|not (showing|loading|updating|tracking|syncing|counting|appearing|letting|going through)|blank|crash(ed|ing)?|wrong|help|how do (i|we|you)|anyone know|is there a way|keeps?)\b/i;
  const EODRE = /\bEOD\b|end of day|daily (update|report|recap)|progress (update|report)|day recap/i;
  // One item per channel, or null when nothing there needs Ty. Ty replying in the channel clears it.
  function coachItem(ch, name, ms, now) {
    let lastTy = -1; ms.forEach((m, i) => { if (isTyName(m.a) || m.me) lastTy = i; }); // a reaction from Ty counts as his answer
    const after = ms.slice(lastTy + 1).filter(m => now - m.t < 7 * 864e5); if (!after.length) return null;
    const own = ch.id === COACHES.own || /ty-?mcguire/i.test(name), announce = /announce/i.test(name);
    const kindOf = m => MENTION.test(m.x) || isTyName(m.r) ? 'mention' : own && !noReply(m.x) ? 'your channel'
      : COACHES.lead.test(m.a) && (ALLPING.test(m.x) || QUESTION.test(m.x) || PROBLEM.test(m.x)) ? 'leadership' : null;
    let first = after.findIndex(kindOf), kind = first >= 0 ? kindOf(after[first]) : null;
    if (first < 0 && !announce) { // a question nobody has answered yet: the last run in the channel, waiting an hour or more
      let j = ms.length - 1; while (j > 0 && ms[j - 1].a === ms[j].a) j--;
      const run = ms.slice(j);
      if (j > lastTy && run.length && !isTyName(run[0].a) && run.some(m => QUESTION.test(m.x) || PROBLEM.test(m.x)) && now - run[0].t > 36e5 && now - run[0].t < 3 * 864e5) {
        first = after.indexOf(run.find(m => QUESTION.test(m.x) || PROBLEM.test(m.x))); kind = 'question'; }
    }
    if (first < 0) return null;
    const rest = after.slice(first), m0 = rest[0], cat = ch.catName || '';
    return { id: ch.id + '-' + m0.t, channelId: ch.id, messageId: m0.id || null, channel: '#' + name, category: cat, kind, from: m0.a,
      people: [...new Set(rest.filter(m => !isTyName(m.a)).map(m => m.a))].slice(0, 4), startAt: new Date(m0.t).toISOString(), lastAt: new Date(rest[rest.length - 1].t).toISOString(),
      waitingMin: Math.round((now - m0.t) / 6e4), text: rest.map(m => (rest.length > 1 ? m.a + ': ' : '') + m.x).join('\n').slice(0, 700),
      context: (ms.slice(0, lastTy + 1).filter(m => isTyName(m.a)).pop() || { x: '' }).x.slice(-200) };
  }
  function analyze(chans, staffRe, opt) {
    opt = opt || {};
    const seenIn = {}; chans.forEach(c => new Set(c.msgs.filter(m => !isBot(m)).map(m => clean(m.a))).forEach(a => seenIn[a] = (seenIn[a] || 0) + 1));
    const staff = new Set(Object.keys(seenIn).filter(a => seenIn[a] >= 3)), now = Date.now(), wk = now - 7 * 864e5, mo = now - 31 * 864e5, un = [], tagged = [], channels = {}, rt = {}, wins = {}, winsBy = {}, posts = {}, resp = {}, acks = {}, reviews = {};
    for (const c of chans) {
      const key = c.cat.replace(/['’]s Creators.*$/i, '').trim(), coach = opt.coach || COACH[key] || key, general = /announcement|general/i.test(c.name);
      // Bots are skipped, except video review posts: a review request waits on the coach like a creator message,
      // and an approval/rejection counts as the coach's (or Ty's) reply to the creator's earlier messages.
      const hs = c.msgs.filter(m => !isBot(m) || DECIDED.test(m.x) || REVIEW.test(m.x)).map(m => { const bot = isBot(m), ap = bot ? DECIDED.test(m.x) : false;
        const st = bot ? ap : staffRe ? staffRe.test(clean(m.a)) || (opt.freq && staff.has(clean(m.a))) : staff.has(clean(m.a));
        return { id: m.id, a: clean(m.a), t: +new Date(m.t), x: m.x, me: m.me, rx: m.rx, r: m.r, st, ap: ap || (st && DECIDED.test(m.x) && /\b(approved|rejected|good to post|ok to post|okay to post|go ahead and post)\b|✅/i.test(m.x)), bot }; }), runs = [];
      for (const m of hs) { const L = runs[runs.length - 1]; if (L && L.st === m.st) { L.x += '\n' + m.x; L.end = m.t; L.n++; L.ms.push(m); } else runs.push({ st: m.st, a: m.a, t: m.t, end: m.t, x: m.x, n: 1, id: m.id, ms: [m] }); }
      // check-in windows per staff author; only the coach's own messages count (decided after all channels are read)
      hs.forEach(m => { if (m.st && !m.bot && m.t > mo) { const w = win(m.t), by = (winsBy[coach] = winsBy[coach] || {}); posts[coach] = posts[coach] || {}; posts[coach][m.a] = (posts[coach][m.a] || 0) + 1; if (w) (by[m.a] = by[m.a] || new Set()).add(w); } });
      // Someone wrote @Ty in this channel since Ty last spoke or reacted here: it's waiting on Ty himself, whoever the coach is.
      let lastTyI = -1; hs.forEach((m, i) => { if (isTyName(m.a) || m.me || m.ap) lastTyI = i; }); // approving a video answers an @Ty too
      const tagI = hs.findIndex((m, i) => i > lastTyI && !isTyName(m.a) && /@Ty\b|@tym0559/i.test(m.x) && now - m.t < 7 * 864e5);
      if (tagI >= 0) { const tm = hs[tagI], rest = hs.slice(tagI);
        tagged.push({ id: c.id + '-t' + tm.t, channelId: c.id, messageId: tm.id || null, startAt: new Date(tm.t).toISOString(), lastAt: new Date(rest[rest.length - 1].t).toISOString(), channel: '#' + c.name, coach, creator: tm.a,
          waitingMin: Math.round((now - tm.t) / 6e4), message: rest.map(m => (rest.length > 1 ? m.a + ': ' : '') + m.x).join('\n').slice(0, 600), context: (hs.slice(0, tagI).filter(m => m.st).pop() || { x: '' }).x.slice(-300), tagged: true }); }
      if (general) { channels[c.id] = { name: c.name, cat: c.cat, coach, general: true }; continue; }
      let asked = 0, answered = 0;
      // Response time: from the first creator message that needs a reply to the next coach message. Runs that are only
      // acknowledgments start no clock (counted in acks so the audit can say how many were left out).
      // resp entries: [clock start minute, minutes to reply, channel id, minute of the creator's last message in the run]
      runs.forEach((r, i) => { const nx = runs[i + 1], s0 = r.st ? null : clockStart(r);
        if (!r.st && s0 == null && r.t > mo) (acks[coach] = acks[coach] || []).push(Math.round(r.t / 6e4));
        if (s0 != null && nx && s0 > mo) (resp[coach] = resp[coach] || []).push([Math.round(s0 / 6e4), Math.round((nx.t - s0) / 6e4), c.id, Math.round(r.end / 6e4)]);
        if (s0 != null && nx && s0 > wk) (rt[coach] = rt[coach] || []).push((nx.t - s0) / 6e4); if (r.st) { if (nx) { asked++; answered++; } else if (now - r.end > 864e5) asked++; } });
      const L = runs[runs.length - 1], lastC = [...runs].reverse().find(r => !r.st), lastS = [...runs].reverse().find(r => r.st), firstS = hs.find(m => m.st);
      const warm = [...hs].reverse().find(m => !m.st && WARM.test(m.x)), iso = t => t ? new Date(t).toISOString() : null;
      const rewarm = [...hs].reverse().find(m => !m.st && !m.bot && REWARM.test(m.x) && now - m.t < 7 * 864e5);
      // Ty's daily nudges (sent by the portal or typed by Ty): when he last asked about formats / about not posting
      // The creator's latest LaunchPoint draft submission (a bot post "@name submitted a new draft…"). Once Ty approves it the
      // bot edits it to say "Approved by @Ty M", which the reply logic counts as staff, so it's kept separately here.
      const subm = [...c.msgs].reverse().find(m => isBot(m) && /submitted a (new )?draft/i.test(m.x || '')), lastSubmitAt = subm ? iso(+new Date(subm.t)) : null;
      // How many messages Ty/staff have sent in a row since the creator last wrote or submitted a draft (bot posts don't count).
      const lastCr = Math.max(0, ...hs.filter(m => !m.st && !m.bot).map(m => m.t), subm ? +new Date(subm.t) : 0);
      const staffStreak = hs.filter(m => m.st && !m.bot && m.t > lastCr).length;
      const tyLast = re => { const m = [...hs].reverse().find(m => m.st && isTyName(m.a) && re.test(m.x)); return m ? iso(m.t) : null; };
      // Video decisions: a staff message (or a bot approve/reject post) within 48h after the creator asked for a review or sent a video.
      { let ask = 0; for (const m of hs) { if (m.t < mo) continue;
          if (!m.st && !m.bot && (REVIEW.test(m.x) || m.x === '[attachment]' || /https?:\/\/\S*(tiktok|instagram|youtu|drive\.google|dropbox|frame\.io)/i.test(m.x))) { ask = m.t; continue; }
          if ((m.st || m.ap) && ask && m.t - ask < 48 * 36e5) { const rj = SENDBACK.test(m.x), ok = !rj && (APPROVE.test(m.x) || (m.bot && m.ap));
            if (ok || rj) { const r = reviews[coach] = reviews[coach] || { a: [], r: [] }; (ok ? r.a : r.r).push([Math.round(m.t / 6e4), c.id]); ask = 0; } } } }
      channels[c.id] = { name: c.name, cat: c.cat, coach, msgs: hs.length, responseRate: asked ? Math.round(answered / asked * 100) : null,
        lastSubmitAt, staffStreak, tyFormatsAt: tyLast(/what formats are you (going to|gonna) send/i), tyNoPostAt: tyLast(/didn'?t post yesterday|you didn'?t post/i),
        lastCreatorMsgAt: iso(lastC && lastC.end), lastStaffMsgAt: iso(lastS && lastS.end), lastStaffText: lastS ? lastS.x.slice(-300) : null, lastStaffBy: lastS ? lastS.a : null, firstStaffAt: iso(firstS && firstS.t), startLoaded: c.startLoaded ?? null,
        firstMsgAt: iso(c.msgs.reduce((m, x) => { const t = +new Date(x.t); return t && (!m || t < m) ? t : m; }, 0) || null), oldestMsgAt: iso(hs[0] && hs[0].t), // firstMsgAt: usually the LaunchPoint welcome (bots included)
        warmAt: iso(warm && warm.t), warmText: warm ? warm.x.slice(0, 160) : null, rewarmAt: iso(rewarm && rewarm.t), rewarmText: rewarm ? rewarm.x.slice(0, 200) : null,
        // the creator's Discord name here: whoever (not staff, not a bot) wrote most in their channel
        creatorName: (() => { const n = {}; hs.forEach(m => { if (!m.st && !m.bot) n[m.a] = (n[m.a] || 0) + 1; }); return Object.keys(n).sort((x, y) => n[y] - n[x])[0] || null; })() };
      const ls = L && !L.st ? clockStart(L) : null;
      if (L && !L.st) un.push({ id: c.id + '-' + L.t, channelId: c.id, messageId: L.id || null, startAt: iso(ls || L.t), lastAt: iso(L.end), channel: '#' + c.name, coach, creator: L.a, waitingMin: Math.round((now - (ls || L.t)) / 6e4), message: L.x.slice(0, 600),
        context: (runs[runs.length - 2] || { x: '' }).x.slice(-300), ack: ls == null });
    }
    const med = a => { a = a.slice().sort((x, y) => x - y); return a.length ? Math.round(a[Math.floor(a.length / 2)]) : null; }, coachStats = {};
    Object.keys(rt).forEach(k => coachStats[k] = { medianResponseMin: med(rt[k]), replies7d: rt[k].length, over15h7d: rt[k].filter(m => m > 900).length });
    // resp = every creator message -> next staff reply in the last 31 days, as [minute timestamp, minutes to reply], for any timeframe
    Object.keys(resp).forEach(k => (coachStats[k] = coachStats[k] || { medianResponseMin: null, replies7d: 0, over15h7d: 0 }).resp = resp[k].sort((a, b) => a[0] - b[0]).slice(-3000));
    Object.keys(acks).forEach(k => (coachStats[k] = coachStats[k] || { medianResponseMin: null, replies7d: 0, over15h7d: 0 }).acks = acks[k].slice(-3000));
    Object.keys(reviews).forEach(k => (coachStats[k] = coachStats[k] || { medianResponseMin: null, replies7d: 0, over15h7d: 0 }).reviews = { a: reviews[k].a.slice(-2000), r: reviews[k].r.slice(-2000) });
    // The coach's own Discord name(s): matched by name or alias; if none match, the staff member posting most in that category.
    const checkinBy = {};
    Object.keys(winsBy).forEach(k => { const authors = Object.keys(posts[k] || {}); let who = authors.filter(a => isCoach(k, a));
      if (!who.length) { const top = authors.filter(a => !isTyName(a) || isCoach(k, 'Ty')).sort((a, b) => posts[k][b] - posts[k][a])[0]; who = top ? [top] : []; }
      checkinBy[k] = who; wins[k] = new Set(who.flatMap(a => [...(winsBy[k][a] || [])])); });
    Object.keys(checkinBy).forEach(k => (coachStats[k] = coachStats[k] || { medianResponseMin: null, replies7d: 0, over15h7d: 0 }).checkinBy = checkinBy[k]);
    Object.keys(wins).forEach(k => (coachStats[k] = coachStats[k] || { medianResponseMin: null, replies7d: 0, over15h7d: 0 }).checkins = [...wins[k]].sort());
    return { coachStats, channels, unanswered: un, tagged };
  }
  (async () => {
    if (SC.mode === 'channel') {
      try {
        const G = GUILDS.find(x => x[0] === SC.key); if (!G || !/^\d+$/.test(String(SC.channelId))) throw new Error('bad channel scope');
        if (!G[1]) { go('/channels/@me'); await sleep(2500); }
        const gid = await guildOf(G);
        go(`/channels/${gid}`); await sleep(3000);
        const msgs = await read(`/channels/${gid}/${SC.channelId}`, SC.channelId), name = ((document.title.match(/#([^ |]+)/) || [])[1] || 'channel');
        const r = analyze([{ id: SC.channelId, name, cat: '', msgs }], STAFF, G[3]);
        D.channelUpdates = [{ campaign: SC.key, guildId: gid, channelId: SC.channelId, item: r.unanswered[0] || null, tagged: r.tagged[0] || null, info: r.channels[SC.channelId] || null }];
      } catch (e) { D.errors.push('channel: ' + e); }
    }
    if (SC.mode === 'mine') { // just Ty's own CapCut creator channels; each channel's result replaces only that channel
      try {
        const G = GUILDS.find(x => x[0] === 'capcut'), gid = await guildOf(G);
        go(`/channels/${gid}`); await sleep(3500);
        const sb = await sidebar(), mine = c => { const k = String(c || '').replace(/['’]s Creators.*$/i, '').trim(); return /^Ty\b/i.test(COACH[k] || k); };
        const cats = [...new Set(sb.filter(x => !x.isCat && x.catName && G[2].test(x.catName) && mine(x.catName)).map(x => x.catName))];
        if (!cats.length) throw new Error("no category for Ty's creators found on the CapCut server");
        const list = sb.filter(x => !x.isCat && cats.includes(x.catName) && !/voice channel|stage channel/i.test(x.name)), chans = [];
        for (const ch of list) { D.progress = `my channels ${chans.length}/${list.length}`; const msgs = await read(`/channels/${gid}/${ch.id}`, ch.id, needStart(ch.id)).catch(() => []); chans.push({ id: ch.id, name: ch.name.replace(/ \(.*$/, '').replace(/^unread, /, ''), cat: ch.catName, msgs, startLoaded: read.top }); }
        const r = analyze(chans);
        D.channelUpdates = chans.map(ch => ({ campaign: 'capcut', guildId: gid, channelId: ch.id, item: r.unanswered.find(u => u.channelId === ch.id) || null, tagged: r.tagged.find(u => u.channelId === ch.id) || null, info: r.channels[ch.id] || null }));
      } catch (e) { D.errors.push('my channels: ' + e); }
    }
    for (const G0 of GUILDS.filter(x => SC.mode === 'all' || (SC.mode === 'campaign' && x[0] === SC.key) || (SC.mode === 'parts' && (SC.keys || []).includes(x[0])))) {
      let G = G0; const [key, , re] = G0, opt = G0[3] && !G0[3].fallbackOnly ? G0[3] : null;
      try {
        if (!G[1]) { go('/channels/@me'); await sleep(2500); }
        let g = await guildOf(G);
        go(`/channels/${g}`); await sleep(3500);
        let sb = await sidebar();
        // Saved server id not working (no matching categories)? Find the server by name in the server list and try again.
        if (G0[1] && G0[3] && G0[3].server && !sb.some(x => !x.isCat && x.catName && re.test(x.catName))) {
          go('/channels/@me'); await sleep(2500); const alt = await guildOf([key, null, re, G0[3]]).catch(() => null);
          if (alt && alt !== g) { g = alt; go(`/channels/${g}`); await sleep(3500); sb = await sidebar(); D.errors.push(`${key}: saved server id had no coach categories; found the server by name (${g})`); }
        }
        let cats = [...new Set(sb.filter(x => !x.isCat && x.catName && re.test(x.catName)).map(x => x.catName))];
        if (opt && opt.section && cats.length > 1) { // several "Team Ty" categories: keep the YRI one(s)
          const heads = sb.filter(x => x.isCat).map(x => x.name.replace(/ \(category\)$/, ''));
          const yri = cats.filter(c => opt.section.test(c) || opt.section.test(heads[heads.indexOf(c) - 1] || ''));
          if (yri.length) cats = yri; else D.errors.push(key + ': several categories match, using all: ' + cats.join(', '));
        }
        if (!cats.length) throw new Error('no matching category found');
        const list = sb.filter(x => !x.isCat && cats.includes(x.catName) && !/voice channel|stage channel/i.test(x.name)), chans = [];
        for (const ch of list) { D.progress = `${key} ${chans.length}/${list.length}`; const msgs = await read(`/channels/${g}/${ch.id}`, ch.id, needStart(ch.id)).catch(() => []); chans.push({ id: ch.id, name: ch.name.replace(/ \(.*$/, '').replace(/^unread, /, ''), cat: ch.catName, msgs, startLoaded: read.top }); }
        const r = opt ? analyze(chans, STAFF, { ...opt, freq: true }) : analyze(chans);
        D.campaigns.push({ id: key, guildId: g, ...(opt ? { name: opt.name, role: opt.role, discordCategories: cats } : {}), discordScannedAt: new Date().toISOString(), discord: { coachStats: r.coachStats, channels: r.channels }, unanswered: r.unanswered, tagged: r.tagged });
      } catch (e) { D.errors.push(key + ': ' + e); }
    }
    if (SC.mode === 'all' || SC.mode === 'dms' || (SC.mode === 'parts' && SC.dms)) try {
      D.progress = 'dms'; go('/channels/@me'); await sleep(3000);
      const links = [...document.querySelectorAll('a[href^="/channels/@me/"]')].map(a => ({ id: a.getAttribute('href').split('/').pop(), label: (a.getAttribute('aria-label') || a.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 80) })).filter(x => /^\d+$/.test(x.id)).slice(0, 20);
      const res = []; for (const l of links) res.push({ ...l, ms: (await read(`/channels/@me/${l.id}`, l.id).catch(() => [])).map(m => ({ id: m.id, a: clean(m.a), t: m.t, x: m.x, me: m.me })).slice(-8) });
      const cnt = {}; res.forEach(r => new Set(r.ms.map(m => m.a)).forEach(a => cnt[a] = (cnt[a] || 0) + 1));
      const me = (Object.entries(cnt).sort((a, b) => b[1] - a[1])[0] || [''])[0], now = Date.now();
      D.dms = res.map(r => { const L = r.ms[r.ms.length - 1]; if (!L || L.a === me || L.me) return null; /* Ty answered, or reacted to their last message */ let i = r.ms.length - 1; while (i > 0 && r.ms[i - 1].a !== me) i--; const run = r.ms.slice(i);
        return { id: r.id, messageId: run[0].id || null, lastAt: run[run.length - 1].t || null, from: r.label.replace(/^unread, /, '').replace(/ \((direct message|group message)\).*$/, ''), channel: 'Discord DM', unread: /^unread/.test(r.label), waitingMin: Math.round((now - new Date(run[0].t)) / 6e4), text: run.map(m => m.x).join('\n').slice(0, 500) }; }).filter(x => x && x.waitingMin < 14 * 1440);
    } catch (e) { D.errors.push('dms: ' + e); }
    // Launchpoint Coaches server: what the CMs, coaches and leadership need from Ty. Same rules as Ty's campaign-report skill:
    // @mentions of Ty (or his UGC Operations role) and replies to him, anything in his own #ty-mcguire channel, leadership asks,
    // and questions left unanswered in his campaign and ops channels. Read-only.
    if (SC.mode === 'all' || SC.mode === 'coaches' || (SC.mode === 'parts' && SC.coaches)) try {
      const G = COACHES; D.progress = 'coaches'; go(`/channels/${G.id}`); await sleep(3500);
      const sb = await sidebar(), list = sb.filter(x => !x.isCat && x.catName && G.cats.test(x.catName) && !G.skip.test(x.catName) && !G.skipIds.includes(x.id) && !G.skipCh.test(x.name) && !/voice channel|stage channel/i.test(x.name));
      if (!list.length) throw new Error('no matching categories (is the Launchpoint Coaches server in the server list?)');
      const now = Date.now(), items = [], asks = [], eods = [], generals = {}, weekly = [], support = [];
      // Coach / CM status: per person (anyone but Ty, leadership and bots), across every channel read here.
      const people = {}, etDay = t => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      const AUDITRE = /notion\.(site|so)\/[^\s]*audit|weekly (coach |ai )?audit|audit (is )?(done|complete|finished|submitted)|here('s| is) my audit/i;
      // each campaign's general channel in this server (for "ready for the client call?" and the Sunday reminders)
      const CAMPRE = [['capcut', /cap\s?cut/i], ['artlist', /artlist/i], ['creatify', /creatify/i], ['melius', /melius/i], ['stash', /\bstash\b/i], ['atria', /\batria\b/i], ['yri', /\byri\b/i], ['weave', /weave|figma/i], ['astrocade', /astrocade/i]];
      list.forEach(ch => { const nm = ch.name.replace(/ \(.*$/, '').replace(/^unread, /, '').replace(/^\d+ mentions?, /, ''); if (!/general/i.test(nm)) return;
        const k = (CAMPRE.find(([, re]) => re.test(ch.catName) || re.test(nm)) || [])[0]; if (k && !generals[k]) generals[k] = { channelId: ch.id, channel: '#' + nm, category: ch.catName }; });
      for (const [i, ch] of list.entries()) {
        D.progress = `coaches ${i}/${list.length}`;
        const name = ch.name.replace(/ \(.*$/, '').replace(/^unread, /, '').replace(/^\d+ mentions?, /, ''), unread = /unread|mention/i.test(ch.name);
        const ms = (await read(`/channels/${G.id}/${ch.id}`, ch.id).catch(() => [])).map(m => ({ ...m, a: clean(m.a), t: +new Date(m.t) })).filter(m => !isBot(m) || G.lead.test(m.a));
        const item = coachItem(ch, name, ms, now); if (item) items.push({ ...item, unread });
        ms.filter(m => m.a && !isTyName(m.a) && !m.b && !G.lead.test(m.a)).forEach(m => { const k = m.a.replace(/\s*\[[^\]]*\]\s*$/, '').trim(); if (!k) return;
          const P = people[k] = people[k] || { name: k, tags: m.a, cats: {}, chans: {}, lastAt: 0, msgs7d: 0, lastEodAt: 0, eodDays: {}, lastAuditAt: 0 };
          if (m.t > P.lastAt) P.lastAt = m.t; if (now - m.t < 7 * 864e5) { P.msgs7d++; if (ch.catName) P.cats[ch.catName] = (P.cats[ch.catName] || 0) + 1; P.chans['#' + name] = (P.chans['#' + name] || 0) + 1; }
          if (String(m.x || '').length > 80 && EODRE.test(m.x)) { if (m.t > P.lastEodAt) P.lastEodAt = m.t; if (now - m.t < 8 * 864e5) P.eodDays[etDay(m.t)] = 1; }
          if (AUDITRE.test(m.x || '') && m.t > P.lastAuditAt) P.lastAuditAt = m.t; });
        // Ty's latest request in this channel (last 7 days) and what happened after it
        const ask = [...ms].reverse().find(m => isTyName(m.a) && now - m.t < 7 * 864e5 && String(m.x || '').length >= 12 && !noReply(m.x) && ASKRE.test(m.x));
        if (ask) { const after = ms.filter(m => m.t > ask.t && !isTyName(m.a)), names = [...String(ask.x).matchAll(/@([A-Z][\w.'-]*(?: [A-Z][\w.'-]*)?)/g)].map(x => x[1]).filter(n => !/^(everyone|here|Ty)\b/i.test(n));
          const to = names.length ? [...new Set(names)].join(', ') : /general|announce|ops/i.test(name) ? 'Team (#' + name + ')' : name.replace(/^[^\w]+/, '').split('-').map(w => w ? w[0].toUpperCase() + w.slice(1) : '').join(' ');
          asks.push({ id: ch.id + '-' + ask.t, channelId: ch.id, messageId: ask.id || null, channel: '#' + name, category: ch.catName || '', to, at: new Date(ask.t).toISOString(), text: String(ask.x).slice(0, 500),
            status: after.length ? 'replied' : 'no reply', reply: after.length ? after.slice(0, 3).map(m => m.a + ': ' + m.x).join(' / ').slice(0, 400) : null, repliedAt: after.length ? new Date(after[0].t).toISOString() : null, repliedBy: after.length ? after[0].a : null }); }
        // samples of Ty's end-of-day reports, so the daily brief can match his format
        ms.filter(m => isTyName(m.a) && String(m.x || '').length > 150 && EODRE.test(m.x) && now - m.t < 21 * 864e5).forEach(m => eods.push({ at: new Date(m.t).toISOString(), channel: '#' + name, text: String(m.x).slice(0, 1800) }));
        // Ty's weekly reminders with links (the audits coaches must do, the weekly call to book): templates for the Sunday button
        ms.filter(m => isTyName(m.a) && /https?:\/\//.test(m.x) && /audit|book|calendly|cal\.com|schedule|weekly call|1:1|one on one/i.test(m.x) && now - m.t < 60 * 864e5)
          .forEach(m => weekly.push({ at: new Date(m.t).toISOString(), channel: '#' + name, kind: /audit/i.test(m.x) ? (/book|calendly|cal\.com|schedule|call/i.test(m.x) ? 'both' : 'audit') : 'call', text: String(m.x).slice(0, 1800) }));
        // Possible tech support questions about the LaunchPoint platform (last 3 hours, anyone but Ty, no bots). Loose on purpose:
        // the Mac Mini reads each one and only sends Devin the ones that really are about the platform.
        ms.filter(m => !isTyName(m.a) && !m.b && now - m.t < 3 * 36e5 && String(m.x || '').length >= 15 && SUP_PLAT.test(m.x) && SUP_PROB.test(m.x))
          .forEach(m => support.push({ id: m.id || ch.id + '-' + m.t, channelId: ch.id, messageId: m.id || null, channel: '#' + name, category: ch.catName || '', author: m.a, at: new Date(m.t).toISOString(),
            text: String(m.x).slice(0, 800), url: m.id ? `https://discord.com/channels/${G.id}/${ch.id}/${m.id}` : `https://discord.com/channels/${G.id}/${ch.id}` }));
      }
      D.coaches = { guildId: G.id, scannedAt: new Date().toISOString(), channels: list.length, items: items.sort((a, b) => b.waitingMin - a.waitingMin),
        asks: asks.sort((a, b) => (a.at < b.at ? 1 : -1)), eodSamples: eods.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 3),
        people: Object.values(people).filter(P => P.lastAt && now - P.lastAt < 30 * 864e5).map(P => { const iso = t => (t ? new Date(t).toISOString() : null), top = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(x => x[0]);
          const fn = P.name.split(' ')[0].replace(/[^\w]/g, ''), myAsk = fn.length < 2 ? null : asks.filter(a => a.status === 'no reply' && new RegExp('\\b' + fn + '\\b', 'i').test(a.to)).sort((a, b) => (a.at < b.at ? -1 : 1))[0];
          return { name: P.name, tags: P.tags, campaigns: top(P.cats).slice(0, 4), channels: top(P.chans).slice(0, 3), lastAt: iso(P.lastAt), msgs7d: P.msgs7d, lastEodAt: iso(P.lastEodAt), eodDays7: Object.keys(P.eodDays).sort(), lastAuditAt: iso(P.lastAuditAt), noReplySince: myAsk ? myAsk.at : null, noReplyText: myAsk ? myAsk.text.slice(0, 160) : null }; })
          .sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1)).slice(0, 80),
        generals, weeklySamples: weekly.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 6), support: support.slice(0, 20) };
    } catch (e) { D.errors.push('coaches: ' + e); }
    // Ty's own waiting creators (CapCut + YRI), keyed "#channel" for CapCut and "yri #channel" for YRI.
    const line = (cid, u) => `${dkey(cid, u.channel)} | ${Math.round(u.waitingMin / 60)}h | COACH SAID: ${u.context.replace(/\n/g, ' ').slice(-160)} | CREATOR: ${u.message.replace(/\n/g, ' / ').slice(0, 360)}`;
    const one = D.channelUpdates && MINE.includes(SC.key) && D.channelUpdates[0] && D.channelUpdates[0].item;
    D.mine = one ? [one].filter(u => !u.ack).map(u => line(SC.key, u))
      : D.campaigns.filter(c => MINE.includes(c.id)).flatMap(c => c.unanswered.filter(u => !u.ack && /^Ty\b/.test(u.coach)).sort((a, b) => b.waitingMin - a.waitingMin).map(u => line(c.id, u)));
    // @Ty tags in any campaign's creator channels, keyed "tag <campaign> #channel"
    D.mine = D.mine.concat(D.campaigns.flatMap(c => (c.tagged || []).map(t => `tag ${c.id} ${t.channel} | ${Math.round(t.waitingMin / 60)}h | TAGGED TY (coach ${t.coach}) | LAST STAFF MSG: ${t.context.replace(/\n/g, ' ').slice(-160)} | MESSAGES: ${t.message.replace(/\n/g, ' / ').slice(0, 360)}`)));
    // Coaches server items, keyed "coaches #channel": who | why it needs Ty | what they said
    D.askLines = (D.coaches ? D.coaches.asks : []).map(a => `ask ${a.channel} | to ${a.to} | asked ${a.at} | TY ASKED: ${a.text.replace(/\n/g, ' / ').slice(0, 300)} | AFTER: ${a.reply ? a.reply.replace(/\n/g, ' / ') : '(nothing yet)'}`);
    D.coachLines = (D.coaches ? D.coaches.items : []).map(it => `coaches ${it.channel} (${it.category}) | ${Math.round(it.waitingMin / 60)}h | ${it.kind} | TY LAST SAID: ${it.context.replace(/\n/g, ' ').slice(-120)} | THEY SAID: ${it.text.replace(/\n/g, ' / ').slice(0, 400)}`);
    D.progress = 'done'; D.done = true;
  })();
  window.discSubmit = (drafts, acks, token, askStatus) => {
    const D = window.__disc; drafts = drafts || {}; acks = acks || []; askStatus = askStatus || {};
    if (D.coaches) D.coaches.asks = D.coaches.asks.map(a => { const v = askStatus['ask ' + a.channel]; return v && typeof v === 'object' && ['done', 'in progress', 'replied', 'no reply', 'not done'].includes(v.status) ? { ...a, status: v.status, note: String(v.note || '').slice(0, 200) } : a; });
    for (const c of D.campaigns) { c.unanswered.forEach(u => { const k = dkey(c.id, u.channel); if (acks.includes(k)) u.ack = true; if (MINE.includes(c.id) && drafts[k]) u.draft = drafts[k]; }); c.unanswered = c.unanswered.filter(u => !u.ack).map(({ ack, ...u }) => u); }
    for (const cu of D.channelUpdates || []) if (cu.item) { const k = dkey(cu.campaign, cu.item.channel); if (acks.includes(k)) cu.item = null; else { if (drafts[k]) cu.item.draft = drafts[k]; delete cu.item.ack; } }
    for (const c of D.campaigns) c.tagged = (c.tagged || []).filter(t => !acks.includes(`tag ${c.id} ${t.channel}`)).map(t => drafts[`tag ${c.id} ${t.channel}`] ? { ...t, draft: drafts[`tag ${c.id} ${t.channel}`] } : t);
    for (const cu of D.channelUpdates || []) if (cu.tagged) { const k = `tag ${cu.campaign} ${cu.tagged.channel}`; if (acks.includes(k)) cu.tagged = null; else if (drafts[k]) cu.tagged.draft = drafts[k]; }
    if (D.coaches) D.coaches.items = D.coaches.items.filter(it => !acks.includes('coaches ' + it.channel)).map(it => drafts['coaches ' + it.channel] ? { ...it, draft: drafts['coaches ' + it.channel] } : it);
    const payload = { campaigns: D.campaigns, ...(D.dms ? { dms: D.dms } : {}), ...(D.coaches ? { coaches: D.coaches } : {}), ...(D.channelUpdates ? { channelUpdates: D.channelUpdates } : {}), ...(D.scope.mode !== 'all' ? { completeRescans: true } : {}), scanStatus: { discord: D.errors.length ? 'partial: ' + D.errors.join('; ') : 'ok', discordAt: new Date().toISOString() } };
    const f = document.createElement('form'); f.method = 'POST'; f.action = 'https://gigca-cm-portal-production.up.railway.app/api/runner/ingest-form'; f.style.display = 'none';
    for (const [k, v] of [['token', token], ['payload', JSON.stringify(payload)]]) { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; f.appendChild(i); }
    document.body.appendChild(f); setTimeout(() => f.submit(), 300); return 'submitting ' + JSON.stringify(payload).length + ' bytes';
  };
})();
