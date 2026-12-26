// GigaCM Portal server: serves the dashboard, stores the latest scan, and holds the action queue
// that the Mac Mini runner drains (Discord sends for CapCut, rescans).
const express = require('express'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: false, limit: '10mb' }));

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data'); // mount a Railway volume here
const STATE = path.join(DATA_DIR, 'state.json'), QUEUE = path.join(DATA_DIR, 'queue.json');
const SAMPLE = path.join(__dirname, 'public', 'state.json');
const PASS = process.env.PORTAL_PASSWORD || '', TOKEN = process.env.RUNNER_TOKEN || '';
fs.mkdirSync(DATA_DIR, { recursive: true });

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f); };
const lpMcp = require('./lp-mcp');
const devin = require('./devin');
const supportRouting = require('./support-routing');
const { campaignMessages, INTERVAL } = require('./campaign-messages');
const gcal = require('./calendar'); // Google Calendar via its private iCal link (GOOGLE_CALENDAR_ICS_URL)
app.disable('x-powered-by');
if(process.env.RAILWAY_ENVIRONMENT||process.env.RAILWAY_PROJECT_ID)app.set('trust proxy',1);
const sessions=require('./portal-session').portalSessions(PASS);
app.use(sessions.guard);
const same = (a, b) => Buffer.byteLength(a) === Buffer.byteLength(b) && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const getState = () => readJson(STATE, null) || readJson(SAMPLE, { campaigns: [], slack: [], audits: [] });
const getQueue = () => readJson(QUEUE, []);

// --- auth: password cookie for you, bearer token for the Mini runner ---
function userAuth(req, res, next) {
  if (!PASS) return next();
  if (sessions.active(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'login required' });
  res.send('<!doctype html><meta name=viewport content="width=device-width"><body style="background:#0e1012;color:#eee;font:16px system-ui;display:grid;place-items:center;height:100vh"><form method=post action=/login><input type=password name=p placeholder=Password autofocus style="padding:10px;font:inherit"> <button style="padding:10px;font:inherit">Enter</button></form>');
}
function runnerAuth(req, res, next) {
  const h = (req.headers.authorization || '').replace(/^Bearer /, '');
  if (TOKEN && same(h, TOKEN)) return next();
  res.status(401).json({ error: 'bad runner token' });
}
const transport = require('./launchpoint-mcp');
const { mini } = transport;
const oauth = transport.setupOAuth(DATA_DIR, TOKEN);
if (oauth) {
  // No setup URL or OAuth credential is exposed to the public portal.
  app.post('/api/runner/mcp/oauth/begin', runnerAuth, async (req,res) => {
    res.set('Cache-Control','no-store');
    try { res.json(await oauth.begin(req.body?.port)); }
    catch { res.status(400).json({error:'Could not start Launchpoint pairing'}); }
  });
  app.post('/api/runner/mcp/oauth/finish', runnerAuth, async (req,res) => {
    res.set('Cache-Control','no-store');
    try {
      const campaigns = getState().campaigns || [];
      await transport.pair(req.body, lpMcp.programs().map(p => ({
        ...p, guildId:campaigns.find(c=>c.id===p.cid)?.guildId
      })));
      res.json({connected:true});
      messages.poll().catch(()=>console.error('Campaign message sync failed'));
    } catch { res.status(400).json({error:'Launchpoint verification failed'}); }
  });
}
if (mini) {
  app.post('/api/runner/mcp/claim', runnerAuth, (req,res) => {
    if (!['messages','analytics'].includes(req.body?.lane)) return res.sendStatus(400);
    res.set('Cache-Control','no-store').json({job:mini.claim(req.body.lane)});
  });
  app.post('/api/runner/mcp/result', runnerAuth, (req,res) =>
    res.sendStatus(mini.finish(req.body||{}) ? 200 : 409));
}
app.post('/login',sessions.login);
app.use((req,res,next)=>sessions.workerRequest(req)?next():userAuth(req,res,next));
app.post('/logout',sessions.logout);
app.get('/api/playbook',(req,res)=>res.json(require('./portal-playbook')));

// --- runner API (Mac Mini) ---
const RUNNER = path.join(DATA_DIR, 'runner.json'); // Mac Mini heartbeat + last scheduled slot
// Scopes: all | <campaign> | dms | slack | channel:<campaign>:<id> | parts:<list> where the list picks pieces, e.g.
// parts:lp.capcut,dc.artlist,slack (lp = LaunchPoint analytics, dc = Discord messages, for that campaign).
const CAMPS = ['capcut', 'artlist', 'creatify', 'melius', 'stash', 'atria', 'astrocade', 'yri'];
const MINE = ['capcut', 'yri']; // campaigns where Ty is the coach: replies can be sent from the portal
const SENDABLE = [...MINE, 'coaches']; // Oversight creator channels are read-only.
// Messages queued before sending was turned on were never meant to go out: cancel them once so they can't be sent by surprise.
{ const q = getQueue(); let n = 0;
  q.forEach(a => { if (a.type === 'discord_send' && a.status === 'pending' && !a.live) { a.status = 'cancelled'; a.detail = 'queued before sending was turned on'; n++; } });
  if (n) writeJson(QUEUE, q); }
const PART = `((lp|dc)\\.(${CAMPS.join('|')})|dms|slack|coaches)`;
const SCOPE_OK = new RegExp(`^(all|mine|${CAMPS.join('|')}|dms|slack|coaches|channel:(${CAMPS.join('|')}):\\d{15,22}|parts:${PART}(,${PART})*)$`);
const ALL_PARTS = [...CAMPS.map(c => 'lp.' + c), ...CAMPS.map(c => 'dc.' + c), 'dms', 'coaches', 'slack'];
function toParts(s) {
  if (s === 'all') return ALL_PARTS;
  if (CAMPS.includes(s)) return ['lp.' + s, 'dc.' + s];
  if (s === 'dms' || s === 'slack' || s === 'coaches') return [s];
  if (s.startsWith('channel:')) return ['dc.' + s.split(':')[1]];
  if (s === 'mine') return ['dc.capcut']; // merged with anything else, it widens to all of CapCut's Discord
  return s.slice(6).split(',');
}
// One run covers every waiting request: a single scope runs as is, several are merged into the pieces they need.
function mergeScopes(list) {
  const u = [...new Set(list)];
  if (u.length === 1) return normScope(u[0]);
  return partsScope(new Set(u.flatMap(toParts)));
}
// Only the coaches server -> the plain 'coaches' scope, so the Mac Mini gets one fixed instruction instead of a parts list.
const partsScope = set => ALL_PARTS.every(p => set.has(p)) ? 'all' : set.size === 1 && set.has('coaches') ? 'coaches' : 'parts:' + ALL_PARTS.filter(p => set.has(p)).join(',');
const normScope = s => s.startsWith('parts:') ? partsScope(new Set(toParts(s))) : s;
// Full scans at :43 past these hours, Chicago time. The Mac Mini asks every 30s; the portal decides when a scheduled scan is due.
const {interruptMcp,browserParts, mcpTargets, needsMap, refreshMessages, slackSlot, needsSlack, cancelDisabled, finishPart} = require('./scan-plan');
{
  const jobs=getQueue();
  if(interruptMcp(jobs,new Date().toISOString())) writeJson(QUEUE,jobs);
}
const SCHEDULE = { tz: 'America/Chicago', hours: [8, 11, 14, 17, 20, 23], minute: 43 };
function dueSlot(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: SCHEDULE.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(x => [x.type, x.value]));
  const h = +p.hour, m = +p.minute, slotH = [...SCHEDULE.hours].reverse().find(x => x < h || (x === h && m >= SCHEDULE.minute));
  if (slotH === undefined || (h - slotH) * 60 + m - SCHEDULE.minute > 90) return null; // only within 90 min of the slot
  return `${p.year}-${p.month}-${p.day} ${String(slotH).padStart(2, '0')}:${SCHEDULE.minute}`;
}

// ---------- Check-in texts: the Mac Mini iMessages Ty the CapCut threads waiting on him at his check-in times ----------
// Times are Chicago wall-clock. A CapCut Discord rescan is queued 15 minutes before; the text is handed to the Mac Mini
// about a minute early with the exact time to send it, so it lands on the minute. Ty's phone number lives only on the Mac Mini.
const PING_DEFAULT = { enabled: true, times: ['10:00', '16:00', '21:00'], allClear: true };
const getPings = () => ({ ...PING_DEFAULT, ...((readJson(SETTINGS, {}) || {}).pings || {}) });
const chiParts = t => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
// the UTC instant of a Chicago wall-clock time today (handles daylight saving)
function chiAt(hhmm, now = Date.now()) {
  const p = chiParts(now), [h, m] = hhmm.split(':').map(Number), guess = Date.UTC(+p.year, +p.month - 1, +p.day, h, m);
  const off = t => { const q = chiParts(t); return Date.UTC(+q.year, +q.month - 1, +q.day, +q.hour, +q.minute, +q.second) - t; };
  let at = guess - off(guess); at = guess - off(at); return at;
}
const hh36 = t => { let h = 2166136261; for (const ch of String(t || '')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h.toString(36); };
// The optional text digest retains its separate 24h follow-up section. Video alerts are portal-only.
function capcutWaiting() {
  const st = messages.view(getState()), c = st && (st.campaigns || []).find(x => x.id === 'capcut'); if (!c) return null;
  const read = readJson(READ, {}), q = getQueue(), now = Date.now(), g = c.guildId || '1569756845319520387';
  const isRead = u => !!read['u:' + (u.channelId || u.id) + ':' + (u.lastAt || '') + ':' + hh36(u.message)];
  const sent = u => q.some(a => a.type === 'discord_send' && a.live && a.channelId === u.channelId && a.status !== 'failed' && a.status !== 'cancelled' && +new Date(a.createdAt) >= +new Date(u.lastAt || 0) - 1000);
  const un = c.unanswered || [], mine = un.filter(u => /^Ty\b/.test(u.coach || '')), reply = (mine.length ? mine : un).filter(u => !isRead(u) && !sent(u));
  const own = new Set(reply.map(u => u.channelId)), tags = (c.tagged || []).filter(u => !own.has(u.channelId) && !isRead(u) && !sent(u));
  const waiting = new Set(un.concat(c.tagged || []).map(u => u.channelId)), ACK = /^(ok(ay)?|kk?|bet|thanks?( you)?|ty|tysm|got it|gotcha|sounds good|perfect|awesome|cool|great|nice|love it|lets go|let'?s go|yes+|yep|yup|np|done|👍|🙏|❤️|🔥|💪|🙌|💯)[\s!.,'a-z👍🙏❤️🔥💪🙌💯]*$/i;
  const chans = (c.discord || {}).channels || {}, byCh = Object.fromEntries((c.creators || []).filter(x => x.channelId).map(x => [x.channelId, x]));
  const follow = Object.entries(chans).filter(([id, v]) => !v.general && v.lastStaffMsgAt && !waiting.has(id)).map(([id, v]) => ({ channelId: id, channel: '#' + v.name, creator: (byCh[id] || {}).name || v.name, lastAt: v.lastStaffMsgAt, message: v.lastStaffText || '', st: +new Date(v.lastStaffMsgAt), cr: v.lastCreatorMsgAt ? +new Date(v.lastCreatorMsgAt) : 0 }))
    .filter(u => u.st > u.cr && now - u.st >= 864e5 && now - u.st <= 14 * 864e5 && !(u.message && ACK.test(u.message.trim().split('\n').pop())) && !isRead(u) && !sent(u));
  const name = u => (byCh[u.channelId] || {}).name || u.creator || u.channel, link = u => `https://discord.com/channels/${g}/${u.channelId}${u.messageId ? '/' + u.messageId : ''}`;
  const wait = m => m < 60 ? Math.round(m) + 'm' : m < 1440 ? Math.floor(m / 60) + 'h ' + Math.round(m % 60) + 'm' : Math.floor(m / 1440) + 'd ' + Math.floor(m % 1440 / 60) + 'h';
  return { scannedAt: c.messageCheckedAt || c.discordScannedAt || null,
    reply: reply.sort((a, b) => b.waitingMin - a.waitingMin).map(u => ({ who: name(u), wait: wait(u.waitingMin || 0), url: link(u) })),
    tags: tags.sort((a, b) => b.waitingMin - a.waitingMin).map(u => ({ who: name(u), wait: wait(u.waitingMin || 0), url: link(u) })),
    follow: follow.sort((a, b) => a.st - b.st).map(u => ({ who: u.creator, wait: wait((now - u.st) / 6e4), url: link(u) })) };
}
function pingBody(label) {
  const w = capcutWaiting(), P = getPings(); if (!w) return 'CapCut ' + label + ' check-in: no CapCut data yet.';
  const n = w.reply.length + w.tags.length + w.follow.length, asOf = w.scannedAt ? new Date(w.scannedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }) : null;
  const nu = nudgeSummary();
  if (!n) return P.allClear || nu ? `CapCut ${label} check-in: all clear ✅${asOf ? ' (Discord checked ' + asOf + ')' : ''}` + nu : null;
  const sec = (t, list) => list.length ? `\n${t} (${list.length}):\n` + list.slice(0, 8).map(x => `• ${x.who} · ${x.wait}\n${x.url}`).join('\n') + (list.length > 8 ? `\n+${list.length - 8} more on the portal` : '') : '';
  return (`CapCut ${label} check-in: ${n} waiting on you` + sec('Replies', w.reply) + sec('@ tags', w.tags) + sec('24h follow-ups', w.follow) + nu + (asOf ? `\n(Discord checked ${asOf})` : '')).slice(0, 3500);
}
const PLABEL = i => ['start', 'mid', 'end'][i] || 'check-in';
app.get('/api/runner/pending', runnerAuth, (req, res) => res.json(getQueue().filter(a => a.status === 'pending')));
// The Mac Mini calls this every 30s. Returns the work to do now (or scope:null), marking those rescans as running.
app.post('/api/runner/claim', runnerAuth, (req, res) => {
  const rn = readJson(RUNNER, {}), q = getQueue(), now = new Date().toISOString();
  if (cancelDisabled(q, readJson(SETTINGS,{}) || {}, now)) writeJson(QUEUE,q);
  rn.lastPollAt = now; rn.host = String((req.body || {}).host || '').slice(0, 60);
  const ch = (req.body || {}).chrome; rn.chrome = typeof ch === 'boolean' ? ch : null; // null = an older runner that doesn't report it
  if (q.some(a => ((a.type === 'rescan' && (!a.waitingFor || a.waitingFor.includes('browser'))) || a.type === 'audit' || a.type === 'brief' || a.type === 'offboard' || a.type === 'approve_videos' || a.type === 'slack_msg' || a.type === 'tech_support' || a.type === 'lp_stats' || a.live) && a.status === 'running')) { writeJson(RUNNER, rn); return res.json({ scope: null, why: 'the Mac Mini is busy' }); }
  // Replies to send go first: they're quick. A waiting scan is picked up on the next poll, 30 seconds later.
  for(const job of q){
    if(job.status!=='pending')continue;
    if(job.type==='discord_send'&&job.replyItem&&Date.now()-Date.parse(job.createdAt)>5*60000){
      job.status='failed';job.detail='Reply expired. Refresh Discord before sending.';job.finishedAt=now;writeJson(QUEUE,q);continue;
    }
    if((job.type==='discord_send'&&job.live&&!allowedPending(job))||(job.type==='approve_videos'&&capcutStopped(job.source))){
      job.status='cancelled';job.finishedAt=now;job.detail='Campaign paused or recipient no longer eligible';
      writeJson(QUEUE,q);
      if(job.type==='discord_send'&&job.campaign==='capcut'){
        if(job.source==='auto welcome'){
          const sent=readJson(WELCOMES,{});delete sent[job.channelId];writeJson(WELCOMES,sent);
        }else if(/^check-in:/.test(job.source)){
          const n=readJson(NUDGES,{});
          if(n.sent?.[job.channelId]){
            delete n.sent[job.channelId][/didn't post/.test(job.source)?'nopost':'formats'];
            writeJson(NUDGES,n);
          }
        }
      }
    }
  }
  const sends = q.filter(a => a.type === 'discord_send' && a.live && a.status === 'pending' && (!a.replyItem||req.body?.replyGuard===true)).slice(0, 10);
  if (sends.length) {
    sends.forEach(a => { a.status = 'running'; a.startedAt = now; });
    writeJson(QUEUE, q); writeJson(RUNNER, rn);
    return res.json({ scope: null, sends: sends.map(a => ({ id: a.id, guildId: a.guildId, channelId: a.channelId, channel: a.channel, text: a.text,expectedLastId:a.replyItem||null })) });
  }
  // Offboarding (message, kick, archive in Discord), one creator at a time; LaunchPoint removal follows when it reports back.
  const ob = q.find(a => a.type === 'offboard' && a.status === 'pending');
  const target = ob && getState().campaigns.find(c=>c.id==='capcut' && c.lpId===ob.programId);
  if (ob && (!lpMcp.writes() || !ob.removalPreview || ob.campaign !== 'capcut' ||
      !target?.creators?.some(x=>!restricted(target,x) && x.channelLinked && x.id===ob.creatorId && x.channelId===ob.channelId && x.name===ob.creator))) {
    ob.status='failed'; ob.detail='MCP removal unavailable or preview missing'; ob.finishedAt=now; writeJson(QUEUE,q);
  } else if (ob) { ob.status = 'running'; ob.startedAt = now; writeJson(QUEUE, q); writeJson(RUNNER, rn);
    return res.json({ scope: null, offboard: { id: ob.id, guildId: ob.guildId, channelId: ob.channelId, channel: ob.channel, creator: ob.creator, discordName: ob.discordName, discordHandle: ob.discordHandle, text: ob.text } }); }
  const smj = q.find(a => a.type === 'slack_msg' && a.status === 'pending');
  if (smj) { smj.status = 'running'; smj.startedAt = now; writeJson(QUEUE, q); writeJson(RUNNER, rn); return res.json({ scope: null, slackMsg: { id: smj.id, to: smj.to, text: smj.text } }); }
  const support = supportRouting.claim(q, req.body?.supportChannel, now, req.body?.devinThreads);
  if (support) { writeJson(QUEUE, q); writeJson(RUNNER, rn); return res.json({ scope: null, support }); }
  if(req.body?.devinThreads===true){
    const state=readJson(SUPPORT,{});
    const devinWatch=devin.claim(state,q,now);
    if(devinWatch){
      writeJson(SUPPORT,state); writeJson(RUNNER,rn);
      return res.json({scope:null,devinWatch});
    }
  }
  const lsj = q.find(a => a.type === 'lp_stats' && a.status === 'pending');
  if (lsj) { lsj.status = 'running'; lsj.startedAt = now; writeJson(QUEUE, q); writeJson(RUNNER, rn); return res.json({ scope: null, lpStats: { id: lsj.id, programs: lpMcp.programs() } }); }
  const apj = q.find(a => a.type === 'approve_videos' && a.status === 'pending');
  if (apj) { apj.status = 'running'; apj.startedAt = now; writeJson(QUEUE, q); writeJson(RUNNER, rn); return res.json({ scope: null, approveVideos: { id: apj.id, guildId: apj.guildId, channels: apj.channels } }); }
  let picked = q.filter(a => a.type === 'rescan' && a.status === 'pending');
  const claimTime = Date.parse(now);
  const slot = dueSlot();
  if (!picked.length && slot && rn.lastSlot !== slot) {
    const a = { id: crypto.randomUUID(), type: 'rescan', scope: 'all', source: 'schedule', status: 'pending', createdAt: now };
    q.push(a); picked = [a]; rn.lastSlot = slot;
  }
  // Linked campaign and Coaches messages already run on the five-minute MCP timer.
  // Skipped in the hours that already have a full check at :43, so each hour gets one Discord scan.
  { const M = mineCfg(), p = chiParts(Date.now()), h = +p.hour, m = +p.minute, inHours = M.hours.includes(h) && !SCHEDULE.hours.includes(h);
    const key = `${p.year}-${p.month}-${p.day} ${p.hour}`;
    if (M.enabled && !picked.length && inHours && m >= M.minute && m < M.minute + 40 && rn.lastMineSlot !== key && !q.some(a => a.type === 'rescan' && ['pending', 'running'].includes(a.status))) {
      const parts = ['dc.yri'];
      if(needsMap(coachesStatus.sidebarAt,claimTime)) parts.push('coaches');
      const a = { id: crypto.randomUUID(), type: 'rescan', scope: 'parts:' + parts.join(','), source: 'hourly', status: 'pending', createdAt: now }; q.push(a); picked = [a]; rn.lastMineSlot = key; } }
  // Slack runs independently of the optional hourly Discord window.
  const requested = picked.flatMap(a=>toParts(SCOPE_OK.test(String(a.scope||'all')) ? String(a.scope||'all') : 'all'));
  if (needsSlack(claimTime, rn.lastSlackSlot, requested, SCHEDULE.minute, rn.slackRetryAt)) {
    const a = {id:crypto.randomUUID(),type:'rescan',scope:'slack',source:'hourly',status:'pending',createdAt:now};
    q.push(a); picked.push(a);
  }
  if (!picked.length) {
    if(q.some(a=>a.type==="rescan" && a.status==="running")) {writeJson(RUNNER,rn); return res.json({scope:null});}
    // The in-depth campaign audit: when asked for, or every 2 days (7 AM to 9 PM Chicago), once nothing else is waiting.
    let au = q.find(a => a.type === 'audit' && a.status === 'pending');
    const hr = +new Intl.DateTimeFormat('en-US', { timeZone: SCHEDULE.tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date());
    if (!au && hr >= 7 && hr < 21 && (!rn.lastAuditAt || Date.now() - Date.parse(rn.lastAuditAt) > 48 * 36e5) && (!rn.lastAuditTry || Date.now() - Date.parse(rn.lastAuditTry) > 3 * 36e5)) {
      au = { id: crypto.randomUUID(), type: 'audit', source: 'schedule', status: 'pending', createdAt: now }; q.push(au); }
    if (au) { au.status = 'running'; au.startedAt = now; rn.lastAuditTry = now; writeJson(QUEUE, q); writeJson(RUNNER, rn); return res.json({ scope: null, audit: { id: au.id } }); }
    // The daily brief: when asked for, at 8:31 AM (day ahead), and at midnight Chicago for the end-of-day report on the day that just ended.
    let br = q.find(a => a.type === 'brief' && a.status === 'pending');
    const pp = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: SCHEDULE.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
    const pm = +pp.hour * 60 + +pp.minute, bslot = [[8 * 60 + 31, 'morning'], [0, 'evening']].find(([m]) => pm >= m && pm < m + 90);
    const bkey = bslot && `${pp.year}-${pp.month}-${pp.day} ${bslot[1]}`;
    if (!br && bkey && rn.lastBriefSlot !== bkey) { br = { id: crypto.randomUUID(), type: 'brief', source: 'schedule', mode: bslot[1], status: 'pending', createdAt: now }; q.push(br); rn.lastBriefSlot = bkey; }
    if (br) { br.status = 'running'; br.startedAt = now; writeJson(QUEUE, q); writeJson(RUNNER, rn); const bm = br.mode || 'morning', today = `${pp.year}-${pp.month}-${pp.day}`, bday = bm === 'evening' && +pp.hour < 5 ? new Date(Date.parse(today + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10) : today;
      return res.json({ scope: null, brief: { id: br.id, mode: bm, day: bday } }); }
    writeJson(RUNNER, rn); return res.json({ scope: null });
  }
  const scope = mergeScopes(picked.map(a => SCOPE_OK.test(String(a.scope || 'all')) ? String(a.scope || 'all') : 'all'));
  // LaunchPoint always comes from the LaunchPoint MCP (pulled by this server); the Mac Mini only does Discord and Slack.
  let send = scope;
  {
    // Ty's Discord DMs are only read when he asks for them specifically (Recheck DMs, or DMs ticked in a custom scan),
    // never in the regular scans: opening them on the Mac Mini marks them read before he sees them.
    const askedDms = picked.some(a => { const s = String(a.scope || ''); return s === 'dms' || (s.startsWith('parts:') && s.slice(6).split(',').includes('dms') && a.source !== 'hourly'); });
    const parts = toParts(scope);
    const mapDue=needsMap(coachesStatus.sidebarAt,claimTime);
    const browserFor=a=>browserParts(toParts(SCOPE_OK.test(a.scope)?a.scope:'all'),askedDms)
      .filter(p=>p!=='coaches'||mapDue||a.scope==='coaches'||a.scope?.startsWith('parts:'));
    const rest = [...new Set(picked.flatMap(browserFor))];
    if (rest.includes('slack')) {
      const key = slackSlot(claimTime, SCHEDULE.minute);
      rn.slackAttempts = rn.lastSlackSlot === key ? (rn.slackAttempts||1)+1 : 1;
      rn.lastSlackSlot = key;
      rn.slackRetryAt = 0;
      picked.filter(a=>toParts(a.scope||'all').includes('slack')).forEach(a=>{a.slackSlot=key;});
    }
    if (parts.some(p => p.startsWith('lp.'))) syncLp();
    const active=new Set(getSettings().campaigns.filter(c=>c.active).map(c=>c.id));
    const direct = [];
    for (const a of picked) {
      const requested = toParts(SCOPE_OK.test(a.scope) ? a.scope : 'all');
      a.status = 'running'; a.startedAt = now; a.runScope = scope;
      a.browserParts=browserFor(a);
      const targets=mcpTargets(requested).filter(k=>a.scope!=='all'||(active.has(k)&&!(k==='capcut'&&ccPaused())));
      a.waitingFor=targets.map(k=>'mcp.'+k);
      if(a.browserParts.length) a.waitingFor.push('browser');
      if(targets.length) direct.push(a);
      if (!a.waitingFor.length) {
        a.status = lpMcp.enabled() ? 'done' : 'failed';
        a.finishedAt = now;
        a.detail = lpMcp.enabled() ? 'Refresh requested via Launchpoint MCP' : 'Launchpoint MCP unavailable';
      }
    }
    // Start after the claim is persisted. A fast failure must not be overwritten.
    if(direct.length) queueMicrotask(()=>startMessageChecks(direct));
    picked = picked.filter(a=>a.waitingFor.includes('browser'));
    send = !rest.length ? null : rest.length === 1 && ['slack','coaches'].includes(rest[0]) ? rest[0] : 'parts:' + rest.join(',');
  }
  if (scope === 'all' && slot) rn.lastSlot = slot; // a manual full scan in the slot window counts as the scheduled one
  writeJson(QUEUE, q); writeJson(RUNNER, rn);
  res.json({ scope: send, ids: picked.map(a => a.id) });
});
function startMessageChecks(jobs) {
  return refreshMessages(jobs,async id=>{
    if(!lpMcp.enabled()) return false;
    if(id==='capcut') videos.poll();
    if(!await messages.poll(id)) return false;
    const state=messages.view(getState());
    return state.messageSync?.[id]==='ok';
  },(ids,part,ok)=>{
    const queue=getQueue(), at=new Date().toISOString();
    for(const job of queue) if(ids.includes(job.id))
      finishPart(job,part,ok,ok?'Checked via Launchpoint MCP':part.slice(4)+' MCP check failed, disabled or mismatched',at);
    writeJson(QUEUE,queue);
  }).catch(()=>console.error('Unable to finish MCP scan'));
}
app.post('/api/runner/finish', runnerAuth, (req, res) => {
  const b = req.body || {}, ids = new Set(Array.isArray(b.ids) ? b.ids : []), q = getQueue(), now = new Date().toISOString();
  const status = b.status === 'failed' ? 'failed' : 'done'; let n = 0;
  const slack = q.find(a=>ids.has(a.id) && a.status==='running' && a.slackSlot);
  if (slack) retryMissingSlack(slack);
  q.forEach(a => { if (ids.has(a.id) && a.status === 'running') { finishPart(a,'browser',status==='done',String(b.detail || '').slice(0,300),now); n++; } });
  writeJson(QUEUE, q); res.json({ ok: true, updated: n });
});
function retryMissingSlack(slack) {
    const rn = readJson(RUNNER, {});
    const scan = getState().scanStatus;
    const readAt = scan?.slack === 'ok' ? Date.parse(scan.slackAt) || 0 : 0;
    if (rn.lastSlackSlot===slack.slackSlot && rn.slackAttempts===1 && !rn.slackRetryAt && readAt<Date.parse(slack.startedAt)) {
      rn.slackRetryAt = Date.now()+5*60000;
      writeJson(RUNNER,rn);
    }
  }
// A run that died without reporting back (Mac Mini asleep, crash): free it so the next request can run.
// Scans get 40 minutes, sends 15. A send that times out may still have gone out, so check the channel before retrying.
setInterval(() => {
  const q = getQueue(), now = Date.now(); let n = 0;
  q.forEach(a => { const lim = (a.live ? 15 : a.type === 'slack_msg' ? 15 : a.type === 'tech_support' ? 25 : a.type === 'lp_stats' ? 16 : a.type === 'offboard' ? 20 : a.type === 'approve_videos' ? 30 : a.type === 'audit' ? 25 : a.type === 'brief' ? 30 : 40) * 60000; if (a.status === 'running' && a.startedAt && +new Date(a.startedAt) < now - lim) { if (a.slackSlot) retryMissingSlack(a); a.status = 'failed'; a.finishedAt = new Date().toISOString(); a.detail = a.type === 'offboard' ? 'No report after 20 minutes. Check Discord and Launchpoint manually before retrying.' : a.live ? 'no report from the Mac Mini after 15 minutes. Check the channel before sending again' : a.type === 'audit' ? 'no report from the Mac Mini after 25 minutes (asleep, restarted or offline?)' : 'no report from the Mac Mini after 40 minutes'; n++; } });
  if (n) writeJson(QUEUE, q);
}, 60000);
app.post('/api/runner/actions/:id', runnerAuth, (req, res) => {
  const q = getQueue(), a = q.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'not found' });
  a.status = req.body.status === 'failed' ? 'failed' : 'done'; a.detail = String(req.body.detail || '').slice(0, 300); a.finishedAt = new Date().toISOString();
  writeJson(QUEUE, q);
  // A reply went out: Ty spoke last in that channel now, so it leaves the waiting list right away instead of at the next scan.
  if (a.type === 'discord_send' && a.status === 'done' && a.channelId) {
    const st = readJson(STATE, null), c = st && (st.campaigns || []).find(x => x.id === a.campaign);
    // The visible queue can be cleared independently of the seven-day inbox.
    if (a.campaign==='coaches' && a.replyItem && st?.coaches?.source==='mcp') {
      (st.coaches.replied ||= {})[a.replyItem]=a.finishedAt;
      writeJson(STATE,st);
    }
    if (st && a.campaign === 'coaches' && st.coaches && st.coaches.source!=='mcp') { st.coaches.items = (st.coaches.items || []).filter(it => it.channelId !== a.channelId); writeJson(STATE, st); }
    if (c) { c.unanswered = (c.unanswered || []).filter(u => u.channelId !== a.channelId || (a.replyItem && u.messageId!==a.replyItem)); c.tagged = (c.tagged || []).filter(u => u.channelId !== a.channelId || (a.replyItem && u.messageId!==a.replyItem));
      const ch = c.discord && c.discord.channels && c.discord.channels[a.channelId]; if (ch&&!a.replyItem) ch.lastStaffMsgAt = a.finishedAt;
      writeJson(STATE, st); }
  }
  res.json(a);
});
// Full scan replaces state; partial scan ({campaigns:[one]}, {slack:[...]}) merges by campaign id.
app.post('/api/runner/ingest', runnerAuth, (req, res) => {
  const inc = req.body || {}, cur = readJson(STATE, { campaigns: [], slack: [], audits: [] });
  if (inc.full) { delete inc.full; writeJson(STATE, { ...inc, sample: false }); return res.json({ ok: true }); }
  for (const c of inc.campaigns || []) {
    const i = cur.campaigns.findIndex(x => x.id === c.id);
    if (i >= 0) cur.campaigns[i] = c; else cur.campaigns.push(c);
  }
  if (inc.slack) cur.slack = inc.slack;
  if (inc.audits) cur.audits = inc.audits;
  cur.generatedAt = inc.generatedAt || new Date().toISOString(); cur.sample = false;
  writeJson(STATE, cur); res.json({ ok: true });
});

// --- campaign audit (Mac Mini, every 2 days) ---
// Last calendar week (Monday to Sunday, Chicago) as dates and as [start, end) times.
const chiDate = t => new Date(t).toLocaleDateString('en-CA', { timeZone: SCHEDULE.tz });
const addDay = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const chiMidnight = d => { const h = +new Intl.DateTimeFormat('en-US', { timeZone: SCHEDULE.tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date(d + 'T12:00:00Z')); return Date.parse(d + 'T00:00:00Z') + (12 - h) * 36e5; };
function lastWeek(now = Date.now()) {
  const today = chiDate(now), end = addDay(today, -(((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1)), from = addDay(end, -6);
  return { from, to: end, t0: chiMidnight(from), t1: chiMidnight(addDay(end, 1)) };
}
const med = a => { a = a.slice().sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
// The audit period: last week (default), the last 7 days, or custom dates (within the last 31 days, Chicago dates).
function auditPeriod(r) {
  const now = Date.now(), today = chiDate(now), kind = r && ['7d', 'custom'].includes(r.kind) ? r.kind : 'lw', ok = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  if (kind === '7d') return { kind, from: chiDate(now - 7 * 864e5), to: today, t0: now - 7 * 864e5, t1: now, label: 'Last 7 days' };
  if (kind === 'custom' && ok(r.from) && ok(r.to)) {
    let [from, to] = r.from <= r.to ? [r.from, r.to] : [r.to, r.from]; if (from < addDay(today, -31)) from = addDay(today, -31); if (to > today) to = today;
    return { kind, from, to, t0: chiMidnight(from), t1: Math.min(now, chiMidnight(addDay(to, 1))), label: `${from} to ${to}` };
  }
  const w = lastWeek(now); return { kind: 'lw', ...w, label: 'Last week' };
}
const cleanRange = r => { const p = auditPeriod(r); return p.kind === 'custom' ? { kind: 'custom', from: p.from, to: p.to } : { kind: p.kind }; };
// What the audit writer reads: one compact block per campaign, last week's numbers and coach stats.
function auditDigest(range) {
  const st = messages.view(readJson(STATE, { campaigns: [] })), w = auditPeriod(range), m0 = w.t0 / 6e4, m1 = w.t1 / 6e4, today = chiDate(Date.now());
  const days = []; for (let d = w.from; d <= w.to && d < today; d = addDay(d, 1)) days.push(d); // whole days only, for check-ins and daily posts
  // Per-creator numbers for the period: last week and the last 7 days come straight from LaunchPoint; custom dates add up the 30-day daily posts.
  const inP = (c, x) => { if (w.kind === 'lw') return x.rng && x.rng.w ? { posts: x.rng.w.posts, views: x.rng.w.v, cpm: x.rng.w.cpm } : { posts: null, views: null, cpm: null };
    if (w.kind === '7d') return { posts: x.posts7d ?? null, views: x.views7d ?? null, cpm: x.cpm ?? null };
    const d = x.d30, ds = c.days30 && d && c.days30.length === d.length ? c.days30 : null; return { posts: ds ? d.reduce((a, n, i) => a + (days.includes(ds[i]) ? n || 0 : 0), 0) : null, views: null, cpm: null }; };
  return { period: { kind: w.kind, label: w.label, from: w.from, to: w.to }, week: { from: w.from, to: w.to }, generatedAt: new Date().toISOString(), campaigns: (st.campaigns || []).map(c => {
    const browserAt=Date.parse(c.discordScannedAt);
    const browserFresh=browserAt<=Date.now()&&Date.now()-browserAt<=3*3600000;
    const measured=browserAt<=Date.now()&&browserAt>=w.t1-(w.kind==='7d'&&c.id==='yri'?3*3600000:0);
    const liveWait=c.id==='yri'?browserFresh:st.messageSync?.[c.id]==='ok';
    const chans = (c.discord || {}).channels || {}, stats = (c.discord || {}).coachStats || {}, coachOf = x => x.lpCoach || (chans[x.channelId] || {}).coach || 'Unassigned';
    const names = [...new Set([...(c.creators||[]).map(coachOf), ...Object.keys(stats), ...Object.values(chans).filter(v => !v.general).map(v => v.coach)])].filter(n => n && n !== 'Unassigned');
    const un = c.unanswered || [], cr = c.creators || [];
    return { id: c.id, name: c.name || c.id, yourRole: MINE.includes(c.id) ? 'Ty coaches these creators himself' : 'Ty oversees the coaches (Giga CM)', targetCpm: c.targetCpm || 4,
      totals: w.kind === 'lw' ? (c.lastWeek || null) : w.kind === '7d' ? { views: c.views7d ?? null, posts: (c.postsByDay || []).reduce((a, d) => a + (d.posts || 0), 0) || null, cpm: c.cpm ?? null, note: 'last 7 days; no comparison week' }
        : { posts: (c.creators || []).reduce((a, x) => a + (inP(c, x).posts || 0), 0) || null, views: null, cpm: null, note: 'custom dates: LaunchPoint views and CPM are not collected for custom ranges' },
      cpm7d: c.cpm ?? null, cpmAllTime: c.cpmAllTime ?? null, analyticsScannedAt: c.scannedAt || null, discordScannedAt: c.discordScannedAt || null,
      discordCoverage:measured?'Browser audit':'Historical replies and check-ins not measured since '+(c.discordScannedAt||'no browser audit')+'. Do not score missing data.',
      messageCheckedAt:c.messageCheckedAt||null, waitingCount:liveWait?un.length:null,
      coaches: names.map(n => { const cs = stats[n] || {}, repliesKnown=measured&&Array.isArray(cs.resp), checksKnown=measured&&Array.isArray(cs.checkins), r = (cs.resp || []).filter(e => e[0] >= m0 && e[0] < m1).map(e => e[1]), ck = new Set(cs.checkins || []);
        const mine = cr.filter(x => coachOf(x) === n), wait = un.filter(u => u.coach === n);
        return { name: n, creators: mine.length || Object.values(chans).filter(v => v.coach === n && !v.general).length, repliesLastWeek: !repliesKnown?null:r.length, medianReplyMinutes: !repliesKnown?null:med(r), repliesOver15h: !repliesKnown?null:r.filter(x => x > 900).length,
          acknowledgmentsNeedingNoReply: !measured||!Array.isArray(cs.acks)?null:(cs.acks || []).filter(x => x >= m0 && x < m1).length, checkinsHit: !checksKnown?null:days.reduce((a, d) => a + ['a', 'b', 'c'].filter(k => ck.has(d + ':' + k)).length, 0),
          waitingNow: !liveWait?null:wait.length, waitingOver15hNow: !liveWait?null:wait.filter(u => u.waitingMin >= 900).length,
          checkinsPossible: !checksKnown?null:days.length * 3, postsInPeriod: mine.reduce((a, x) => a + (inP(c, x).posts || 0), 0), viewsInPeriod: w.kind === 'custom' ? null : mine.reduce((a, x) => a + (inP(c, x).views || 0), 0) }; }),
      creators: cr.slice(0, 200).map(x => ({ name: x.name, coach: coachOf(x), daysOnCampaign: x.daysOnCampaign, everPosted: x.everPosted, lastPostAt: x.lastPostAt, expectedPerDay: x.expectedPerDay,
        postsInPeriod: inP(c, x).posts, viewsInPeriod: inP(c, x).views, cpmInPeriod: inP(c, x).cpm,
        posts7d: x.posts7d, last7Days: x.daily, cpm7d: x.cpm, cpmAllTime: x.cpmAllTime, inDiscord: x.inDiscord })),
      waitingOldest: !liveWait?null:un.slice().sort((a, b) => b.waitingMin - a.waitingMin).slice(0, 15).map(u => ({ channel: u.channel, coach: u.coach, hoursWaiting: Math.round(u.waitingMin / 60), message: String(u.message || '').slice(0, 160) })) };
  }) };
}
// The Mac Mini reports where a job is (and a heartbeat every 30s while Claude writes), for the portal's progress panel.
app.post('/api/runner/progress/:id', runnerAuth, (req, res) => {
  const q = getQueue(), a = q.find(x => x.id === req.params.id), now = new Date().toISOString(), ph = String((req.body || {}).phase || '').slice(0, 40);
  if (!a) return res.status(404).json({ error: 'not found' });
  a.beatAt = now; if (ph) { a.phase = ph; a.steps = a.steps || {}; if (!a.steps[ph]) a.steps[ph] = now; }
  writeJson(QUEUE, q); res.json({ ok: true, status: a.status });
});
// Everything the portal knows, compact: for the daily brief and the chat.
function portalDigest() {
  const st = getState(), d = auditDigest({ kind: '7d' }), set = getSettings();
  const fm = readJson(FORMATS, null), apq = readJson(APPS, null);
  return { now: new Date().toISOString(), calendar: readJson(CAL, null),
    applicationQueues: apq ? Object.fromEntries(Object.entries(apq).map(([k, v]) => [k, { pending: v.pending, pendingAllApplicants: v.pendingAll, oldestPendingAt: v.oldestPendingAt, lastAccepted: v.lastApproved && { name: v.lastApproved.name, at: v.lastApproved.decidedAt }, lastRejected: v.lastRejected && { name: v.lastRejected.name, at: v.lastRejected.decidedAt }, historyStale: !!v.historyStale, decisionsAt: v.decisionsAt, inboxOnly: !!v.inboxOnly, pendingIncomplete: !!v.pendingIncomplete, accepted7d: v.historyStale?null:v.approved7d, rejected7d: v.historyStale?null:v.rejected7d, error: v.error || null }])) : null,
    relayFormats: fm ? Object.fromEntries(Object.entries(fm.campaigns || {}).map(([k, v]) => [k, v.error ? { error: v.error } : (v.formats || []).map(f => ({ name: f.name, status: f.status, shownInApp: f.shownInApp, setupComplete: f.setupComplete, setupIssues: f.setupIssues, delivered: f.delivered, verified: f.verified, editedAt: f.editedAt, clips: f.clips.length }))])) : null, campaignsIOversee: set.campaigns, lastWeekAudits: readJson(AUDITS, {}), latestBrief: readJson(BRIEF, null),
    campaigns: d.campaigns.map(c => { const cur = (st.campaigns || []).find(x => x.id === c.id) || {};
      return { ...c, analyticsUpdatedAt: cur.scannedAt || null, lastWeekTotals: cur.lastWeek || null, waitingOnReplyNow: c.waitingCount, taggedTy: c.id==='yri'&&c.waitingCount!=null?(cur.tagged || []).length:null }; }),
    coachesServer: st.coaches ? { scannedAt: st.coaches.scannedAt, campaignSummaries:st.coaches.summaries, needsTy: (st.coaches.items || []).filter(i=>i.watch===undefined||i.kind==="mention").map(i => ({ channel: i.channel, category: i.category, kind: i.kind, from: i.from, hoursWaiting: Math.round((i.waitingMin??(Date.now()-Date.parse(i.lastAt))/60000) / 60), text: String(i.text || '').slice(0, 300) })),
      tyRequests: (st.coaches.asks || []).map(a => ({ to: a.to, channel: a.channel, askedAt: a.at, ask: String(a.text || '').slice(0, 300), status: a.status, note: a.note || null, reply: a.reply ? String(a.reply).slice(0, 200) : null })),
      tyEodReportSamples: (st.coaches.eodSamples || []).slice(0, 3) } : null,
    slack: (st.slack || []).map(m => ({ channel: m.channel, from: m.from, hoursWaiting: Math.round((m.waitingMin || 0) / 60), text: String(m.text || '').slice(0, 300) })),
    discordDms: (st.dms || []).map(m => ({ from: m.from, hoursWaiting: Math.round((m.waitingMin || 0) / 60), text: String(m.text || '').slice(0, 200) })) };
}
app.get('/api/runner/brief-input', runnerAuth, async (req, res) => { await syncCal(); const coachReports=eod.view().rows.filter(r=>Date.parse(r.at)>Date.now()-7*86400000).slice(0,60)
    .map(r=>({campaign:r.campaign,coach:r.coach,at:r.at,notes:r.notes,
      url:'https://discord.com/channels/'+require('./coaches-messages').GUILD+'/'+r.channelId+'/'+r.id}));
  const previousOutcomes=Object.fromEntries(Object.entries(detailEngine.mergeHistory(readJson(reviewFile,{}),{},reviewIds()))
    .map(([id,r])=>[id,r.events.map(({owner,agreement,basis})=>({owner,agreement,basis}))]));
  res.json({...portalDigest(),coachReports,previousOutcomes}); }); // fresh calendar for the brief
app.post('/api/runner/brief', runnerAuth, (req, res) => {
  const b = req.body || {}, q = getQueue(), a = q.find(x => x.id === b.id && x.type === 'brief'), now = new Date().toISOString();
  if (!b.brief || typeof b.brief !== 'object' || Array.isArray(b.brief)) return res.status(400).json({ error: 'brief must be an object' });
  const clip = (v, n) => typeof v === 'string' ? v.slice(0, n) : Array.isArray(v) ? v.slice(0, 40).map(x => clip(x, n)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).slice(0, 40).map(([k, x]) => [k, clip(x, n)])) : v;
  const prev = readJson(BRIEF, null), nb = { ...clip(b.brief, 4000), generatedAt: now, mode: (a && a.mode) || b.mode || null };
  // a daytime refresh has no EOD report: keep the one written earlier today
  if (!nb.eod && prev && prev.eod && Date.now() - Date.parse(prev.generatedAt) < 16 * 36e5) { nb.eod = prev.eod; nb.eodAt = prev.eodAt || prev.generatedAt; }
  if(nb.campaignReview){
    writeJson(reviewFile,detailEngine.mergeHistory(readJson(reviewFile,{}),nb.campaignReview,reviewIds()));
    delete nb.campaignReview;
  }
  writeJson(BRIEF, nb);
  if (a) { a.status = 'done'; a.finishedAt = now; writeJson(QUEUE, q); }
  res.json({ ok: true });
});
// The Mac Mini reports the Discord steps of an offboarding; then the creator is removed from the program in LaunchPoint.
app.post('/api/runner/offboard/:id', runnerAuth, async (req, res) => {
  const q = getQueue(), a = q.find(x => x.id === req.params.id && x.type === 'offboard');
  if (!a) return res.status(404).json({ error: 'not found' });
  if (a.status !== 'running' || a.steps?.kick || !a.removalPreview) return res.status(409).json({error:'Invalid or repeated offboard report'});
  const inS = (req.body || {}).steps || {}, cl = v => String(v || 'no report').slice(0, 200);
  a.steps = { message: a.text ? cl(inS.message) : 'skipped (no message)', kick: cl(inS.kick) };
  writeJson(QUEUE, q); res.json({ ok: true });
  let lp;
  try { if (!lpMcp.writes() || !/^done(?: - already not in the server)?$/.test(a.steps.kick)) throw new Error('Removal disabled or Discord kick not verified'); if (!a.programId) throw new Error('no LaunchPoint program id for CapCut');
    const current=getState().campaigns.find(c=>c.id===a.campaign&&c.lpId===a.programId);
    if(restricted(current,current?.creators?.find(x=>x.id===a.creatorId)))throw Error('Campaign or recipient no longer eligible');
    await lpMcp.removeCreator(a.programId, a.creatorId, 'No posts in 2+ days. Offboarded from the GigaCM Portal', a.removalPreview); lp = 'done'; }
  catch (e) { lp = 'failed: ' + String(e.message || e).slice(0, 180); }
  const q2 = getQueue(), b = q2.find(x => x.id === a.id); if (!b) return;
  b.steps = { ...a.steps, launchpoint: lp };
  const bad = Object.entries(b.steps).filter(([, v]) => !/^(done|skipped)/.test(v));
  b.status = bad.length ? 'failed' : 'done'; b.finishedAt = new Date().toISOString(); b.detail = bad.length ? bad.map(([k, v]) => k + ': ' + v).join('; ').slice(0, 300) : '';
  writeJson(QUEUE, q2);
  if (/^done/.test(lp)) { const st = readJson(STATE, null), c = st && (st.campaigns || []).find(x => x.id === a.campaign);
    if (c) { c.creators = (c.creators || []).filter(x => x.id !== a.creatorId); c.unanswered = (c.unanswered || []).filter(u => u.channelId !== a.channelId); c.tagged = (c.tagged || []).filter(u => u.channelId !== a.channelId); writeJson(STATE, st); } }
});
// What LaunchPoint would remove (shown in the confirm popup before offboarding). Changes nothing.
app.post('/api/videos/approve-now', (req, res) => { const r = queueVideoApprovals('pressed Approve now'); res.status(r && r.error ? 400 : 200).json(r); });
app.post('/api/runner/slackmsg/:id', runnerAuth, (req, res) => {
  const q = getQueue(), a = q.find(x => x.id === req.params.id && x.type === 'slack_msg'); if (!a) return res.status(404).json({ error: 'not found' });
  const b = req.body || {}, now = new Date().toISOString(); a.status = b.ok ? 'done' : 'failed'; a.detail = b.ok ? '' : String(b.detail || 'not sent').slice(0, 300); a.via = b.ok ? (b.via === 'connector' ? 'Slack connector' : b.via === 'chrome' ? 'Chrome' : '') : ''; a.finishedAt = now; writeJson(QUEUE, q);
  const log = readJson(SLACKLOG, { items: [] }); log.items = [{ at: now, to: a.to, source: a.source, ok: !!b.ok, detail: a.detail, via: a.via }].concat(log.items || []).slice(0, 60); writeJson(SLACKLOG, log);
  res.json({ ok: true });
});
// LaunchPoint dashboard numbers read in Chrome on the Mac Mini (views, posts, total spend, CPM per window).
const LPDASH = path.join(DATA_DIR, 'lp-dashboard.json');
app.post('/api/runner/lpstats/:id', runnerAuth, (req, res) => {
  const q = getQueue(), a = q.find(x => x.id === req.params.id && x.type === 'lp_stats'); if (!a) return res.status(404).json({ error: 'not found' });
  const b = req.body || {}, now = new Date().toISOString(), n = x => (x == null || x === '' || isNaN(+x) ? null : +x);
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 20).map(it => ({ cid: String(it.cid || '').slice(0, 30), name: String(it.name || '').slice(0, 60),
    windows: Object.fromEntries(Object.entries(it.windows || {}).filter(([k]) => ['lifetime', 'd30', 'd7', 'yesterday'].includes(k)).map(([k, w]) => [k, w.error ? { start: w.start, end: w.end, error: String(w.error).slice(0, 160) } :
      { start: String(w.start || '').slice(0, 10), end: String(w.end || '').slice(0, 10), views: n(w.views), posts: n(w.posts), spendCents: n(w.spendCents), cpm: n(w.cpm), creators: n(w.creators), prevViews: n(w.prevViews), prevSpendCents: n(w.prevSpendCents), prevCpm: n(w.prevCpm) }])) }));
  const errors = (Array.isArray(b.errors) ? b.errors : []).slice(0, 20).map(e => String(e).slice(0, 200));
  const ok = !b.failed && items.length > 0;
  a.status = ok ? 'done' : 'failed'; a.detail = ok ? (errors.length ? errors.length + ' window(s) failed' : '') : (errors[0] || 'no numbers came back'); a.finishedAt = now; writeJson(QUEUE, q);
  if (ok) writeJson(LPDASH, { at: now, items, errors });
  res.json({ ok: true });
});
app.post('/api/runner/devin/:id',runnerAuth,(req,res)=>{
  const state=readJson(SUPPORT,{});
  if(!devin.report(state,req.params.id,req.body?.results,new Date().toISOString())) return res.sendStatus(409);
  writeJson(SUPPORT,state);
  res.json({ok:true});
});
app.post('/api/runner/support/:id', runnerAuth, (req, res) => {
  const q = getQueue(), a = q.find(x => x.id === req.params.id && x.type === 'tech_support'); if (!a) return res.status(404).json({ error: 'not found' });
  const b = req.body || {}, now = new Date().toISOString(), S = readJson(SUPPORT, {}) || {}; S.seen = S.seen || {};
  const results = (Array.isArray(b.results) ? b.results : []).slice(0, 20).map(r => ({ id: String(r.id || '').slice(0, 80), status: ['sent', 'skipped', 'failed'].includes(r.status) ? r.status : 'failed', why: String(r.why || '').slice(0, 300), via: r.via === 'connector' ? 'Slack connector' : r.via === 'chrome' ? 'Chrome' : '', shot: !!r.shot }));
  const byId = Object.fromEntries((a.items || []).map(i => [i.id, i]));
  for (const r of results) { const it = byId[r.id] || (b.found || []).find(f => f.id === r.id) || {};
    S.log = [{ at: now, ...r, test: !!a.test, author: String(it.author || '').slice(0, 80), channel: String(it.channel || '').slice(0, 80), category: String(it.category || '').slice(0, 80), text: String(it.text || '').slice(0, 300), url: it.url || null }].concat(S.log || []).slice(0, 80);
    if (S.seen[r.id]) S.seen[r.id].status = r.status;
  } // Never retry an ambiguous public post automatically.
  devin.finish(S,a,Array.isArray(b.results)?b.results.filter(r=>r&&byId[r.id]):[],now,q,b.preflight===true);
  if (a.test) S.lastTest = { at: now, channel: a.test.channel, category: a.test.category, found: (Array.isArray(b.found) ? b.found : []).slice(0, 40).map(f => ({ author: String(f.author || '').slice(0, 80), at: String(f.at || ''), text: String(f.text || '').slice(0, 400), url: /^https:\/\/discord\.com\//.test(String(f.url || '')) ? f.url : null, platform: !!f.platform, why: String(f.why || '').slice(0, 200) })) };
  if (typeof b.connector === 'boolean') S.connector = { at: now, ok: b.connector };
  writeJson(SUPPORT, S);
  const failed = results.filter(r => r.status === 'failed').length;
  a.status = b.ok && !failed ? 'done' : 'failed'; a.finishedAt = now; const ns = results.filter(r => r.status === 'sent').length;
  a.detail = b.ok ? `${ns} sent to ${a.to}, ${results.filter(r => r.status === 'skipped').length} skipped, ${failed} failed` : String(b.detail || 'failed').slice(0, 300); writeJson(QUEUE, q);
  res.json({ ok: true });
});
app.post('/api/reminders/send-now', (req, res) => { const r = queueSlackReminder('pressed Send now'); res.status(r.error ? 400 : 200).json(r); });
// The Mac Mini reports which reviews it approved in Discord.
app.post('/api/runner/approvals/:id', runnerAuth, (req, res) => {
  const q = getQueue(), a = q.find(x => x.id === req.params.id && x.type === 'approve_videos'); if (!a) return res.status(404).json({ error: 'not found' });
  const b = req.body || {}, now = new Date().toISOString(), log = readJson(VAPPR, { runs: [], items: [] });
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 200).map(x => ({ channelId: String(x.channelId || ''), creator: String(x.channel || '').replace(/^#/, '').slice(0, 80), ok: !!x.ok, error: x.ok ? null : String(x.detail || 'not approved').slice(0, 160), at: now, kind: 'video' }));
  const errs = (Array.isArray(b.errors) ? b.errors : []).map(e => String(e).slice(0, 160)).slice(0, 10), fail = b.error ? String(b.error).slice(0, 280) : null;
  log.runs = [{ at: now, source: a.source || '', via: 'discord', channels: (a.channels || []).length, scanned: +b.scanned || 0, approved: items.filter(x => x.ok).length, failed: items.filter(x => !x.ok).length, errors: errs, error: fail }].concat(log.runs || []).slice(0, 60);
  log.items = items.concat(log.items || []).slice(0, 500); log.error = fail; writeJson(VAPPR, log);
  a.status = fail ? 'failed' : 'done'; a.detail = fail || `${log.runs[0].approved} approved in ${log.runs[0].scanned} channels`; a.finishedAt = now; writeJson(QUEUE, q);
  res.json({ ok: true });
});
app.post('/api/formats/refresh', async (req, res) => { if (!lpMcp.enabled()) return res.status(400).json({ error: 'Launchpoint MCP is not set on the server' }); const r = await syncFormats(); res.json(r || { error: 'could not load Relay formats' }); });
const removalPreviews = new Map();
app.get('/api/offboard/preview', async (req, res) => {
  const st = readJson(STATE, null), c = st && (st.campaigns || []).find(x => x.id === req.query.campaign), x = c && (c.creators || []).find(y => y.id === req.query.creatorId);
  if (restricted(c,x)) return res.status(404).json({ error: 'Creator unavailable or protected' });
  if (!lpMcp.writes() || !c.lpId) return res.json({ ok: false, error: 'MCP removals disabled' });
  try { const p = await lpMcp.previewRemoval(c.lpId, x.id);
    if (c.id !== 'capcut' || !x.channelLinked || p.creatorName !== x.name)
      return res.json({ok:false,error:'Verify the creator and linked Discord channel in Launchpoint'});
    res.set('Cache-Control','no-store');
    const previewId = crypto.randomUUID();
    removalPreviews.set(x.id,{previewId,creatorName:p.creatorName,programName:p.programName,
      channelId:x.channelId,programId:c.lpId,expires:Date.now()+300000});
    res.json({ ok: true, previewId, creatorName: p.creatorName, programName: p.programName, handles: (p.handles || []).map(h => h.platform + ' @' + h.handle), sameName: (p.sameNameCreators || []).length }); }
  catch (e) { res.json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
});
// The Mac Mini asks every 30s (before anything else): is a check-in text due in the next ~75 seconds? Handed out once per slot.
app.get('/api/runner/ping', runnerAuth, (req, res) => {
  if (twOn()) return res.json({}); // Twilio sends check-in texts from the server
  const P = getPings(), rn = readJson(RUNNER, {}), now = Date.now(); rn.pings = rn.pings || [];
  const due = [];
  if (P.enabled) P.times.forEach((t, i) => { const at = chiAt(t, now); due.push({ key: new Date(at).toISOString(), at, label: PLABEL(i) }); });
  if (rn.pingTest && now - Date.parse(rn.pingTest) < 10 * 60000) due.push({ key: 'test-' + rn.pingTest, at: now, label: 'test' });
  const d = due.find(x => now >= x.at - 75000 && now <= x.at + 20 * 60000 && !rn.pings.some(p => p.key === x.key));
  if (!d) return res.json({});
  const body = pingBody(d.label);
  rn.pings.unshift({ key: d.key, at: new Date(d.at).toISOString(), label: d.label, claimedAt: new Date().toISOString(), status: body ? 'sending' : 'skipped (all clear)' }); rn.pings = rn.pings.slice(0, 20);
  if (d.label === 'test') delete rn.pingTest;
  writeJson(RUNNER, rn);
  res.json(body ? { key: d.key, at: Math.max(d.at, now), body } : {});
});
app.post('/api/runner/ping', runnerAuth, (req, res) => {
  const rn = readJson(RUNNER, {}), p = (rn.pings || []).find(x => x.key === String((req.body || {}).key || ''));
  if (p) { p.status = req.body.ok ? 'sent' : 'failed'; p.detail = String(req.body.detail || '').slice(0, 200); p.sentAt = new Date().toISOString(); writeJson(RUNNER, rn); }
  res.json({ ok: true });
});
app.post('/api/pings/test', (req, res) => { const rn = readJson(RUNNER, {}); rn.pingTest = new Date().toISOString(); writeJson(RUNNER, rn); res.json({ ok: true, preview: pingBody('test') }); });
app.get('/api/pings/preview', (req, res) => res.json({ preview: pingBody('next') }));
app.get('/api/runner/audit-input', runnerAuth, (req, res) => { const a = getQueue().find(x => x.id === req.query.id && x.type === 'audit'); res.json(auditDigest(a && a.range)); });
app.post('/api/runner/audit', runnerAuth, (req, res) => {
  const b = req.body || {}, q = getQueue(), a = q.find(x => x.id === b.id && x.type === 'audit'), now = new Date().toISOString();
  if (!b.audits || typeof b.audits !== 'object' || Array.isArray(b.audits)) return res.status(400).json({ error: 'audits must be an object keyed by campaign id' });
  const cur = readJson(AUDITS, {}), w = auditPeriod(a && a.range), clip = (v, n) => typeof v === 'string' ? v.slice(0, n) : Array.isArray(v) ? v.slice(0, 30).map(x => clip(x, n)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).slice(0, 30).map(([k, x]) => [k, clip(x, n)])) : v;
  let n = 0; for (const [cid, au] of Object.entries(b.audits)) if (CAMPS.includes(cid) && au && typeof au === 'object') { cur[cid] = { ...clip(au, 1500), week: `${w.from} to ${w.to}`, period: { kind: w.kind, from: w.from, to: w.to }, generatedAt: now }; n++; }
  writeJson(AUDITS, cur);
  if (a) { a.status = n ? 'done' : 'failed'; a.finishedAt = now; a.detail = n ? `${n} campaigns` : 'no campaigns in the audit'; writeJson(QUEUE, q); }
  if (n) { const rn = readJson(RUNNER, {}); rn.lastAuditAt = now; writeJson(RUNNER, rn); }
  res.json({ ok: !!n, saved: n });
});

// Browser-tab ingest: Claude in Chrome submits a plain form from the LaunchPoint/Discord/Slack tab
// (cross-origin form posts need no CORS). Fields: token, payload (JSON). Merges into current state.
const {retainFailedChannels} = require('./discord-recovery');
function mergeState(inc) {
  let cur = readJson(STATE, null);
  if (!cur || cur.sample) cur = { campaigns: [], slack: [], dms: [], audits: [] };
  retainFailedChannels(cur,inc);
  for (const c of inc.campaigns || []) {
    const i = cur.campaigns.findIndex(x => x.id === c.id);
    if (i >= 0) cur.campaigns[i] = { ...cur.campaigns[i], ...c }; else cur.campaigns.push(c);
  }
  for (const k of ['slack', 'dms', 'coaches', 'audits', 'eod', 'accountsCheckedAt']) if (inc[k] !== undefined) cur[k] = inc[k];
  for (const u of inc.channelUpdates || []) { // one channel rechecked: replace just that channel's waiting item
    const c = cur.campaigns.find(x => x.id === u.campaign); if (!c) continue;
    const known = ((c.discord || {}).channels || {})[u.channelId] || {};
    if (u.guildId && !c.guildId) c.guildId = u.guildId;
    c.unanswered = (c.unanswered || []).filter(x => x.channelId !== u.channelId);
    if (u.tagged !== undefined) { c.tagged = (c.tagged || []).filter(x => x.channelId !== u.channelId); if (u.tagged) c.tagged.push({ ...u.tagged, coach: known.coach || u.tagged.coach || '', channel: known.name ? '#' + known.name : u.tagged.channel }); }
    if (u.item) c.unanswered.push({ ...u.item, coach: known.coach || u.item.coach || '', channel: known.name ? '#' + known.name : u.item.channel });
    if (u.info && c.discord && c.discord.channels) c.discord.channels[u.channelId] = { ...known, ...u.info, name: known.name || u.info.name, cat: known.cat || u.info.cat, coach: known.coach || u.info.coach };
  }
  if (inc.scanStatus) cur.scanStatus = { ...(cur.scanStatus || {}), ...inc.scanStatus };
  if (inc.completeRescans) cur.scanStatus = { ...(cur.scanStatus || {}), running: false, finishedAt: new Date().toISOString() };
  cur.generatedAt = inc.generatedAt || new Date().toISOString(); cur.sample = false;
  writeJson(STATE, cur); return cur;
}
// Slack scan done with the Slack connector (MCP) on the Mac Mini: Claude Code returns the conversations waiting on Ty,
// poll.sh posts them here. Same item shape the Chrome scan (scan/slack.js) produces; waiting time is worked out here.
app.post('/api/runner/ingest-slack', runnerAuth, (req, res) => {
  const b = req.body || {}, raw = Array.isArray(b.items) ? b.items.slice(0, 80) : null; if (!raw) return res.status(400).json({ error: 'items missing' });
  const ms = v => { if (v == null || v === '') return NaN; if (/^\d+(\.\d+)?$/.test(String(v))) { const n = parseFloat(v); return n < 1e11 ? Math.round(n * 1000) : n; } return Date.parse(v); };
  const now = Date.now(), items = [];
  for (const x of raw) { const name = String(x.name || '').replace(/^#/, '').trim().slice(0, 80); const first = ms(x.firstAt), last = ms(x.lastAt ?? x.firstAt); if (!name || isNaN(first)) continue;
    const w = Math.max(0, Math.round((now - first) / 6e4)); if (w > 7 * 1440) continue;
    const url = /^https:\/\/[\w.-]*slack\.com\//.test(String(x.url || '')) ? String(x.url) : null;
    items.push({ id: 's-' + name + '-' + first, channel: x.dm ? 'Slack DM: ' + name : '#' + name, from: String(x.from || name).slice(0, 80), lastAt: new Date(isNaN(last) ? first : last).toISOString(), text: String(x.text || '').slice(0, 500), waitingMin: w, url }); }
  mergeState({ slack: items, scanStatus: { slack: 'ok', slackVia: 'Slack connector', slackAt: new Date().toISOString() } });
  res.json({ ok: true, n: items.length });
});
app.post('/api/runner/ingest-form', express.urlencoded({ extended: false, limit: '10mb' }), (req, res) => {
  if (!TOKEN || !same(String(req.body.token || ''), TOKEN)) return res.status(401).send('bad token');
  let inc; try { inc = JSON.parse(req.body.payload); } catch { return res.status(400).send('bad payload'); }
  // Ignore in-flight uploads from older Chrome readers.
  delete inc.coaches;
  const cur = mergeState(inc);
  if (inc.coachMap?.guildId==='1552479657566142566' && inc.coachMap.parents &&
      Object.entries(inc.coachMap.parents).every(pair=>pair.every(id=>/^\d{15,22}$/.test(id)))) {
    writeJson(COACH_MAP,{...inc.coachMap,at:new Date().toISOString()});
    coachesStatus.sidebarAt=readJson(COACH_MAP,null)?.at;
  }
  try { autoWelcome(); } catch (e) { console.error('auto welcome', e); }
  try { checkinNudges(); } catch (e) { console.error('nudges', e); }
  res.send('ingest ok: ' + cur.campaigns.map(c => c.name + ' ' + (c.creators || []).length).join(', '));
});

// --- user API ---
const workLink=require('./ops-work');
const workFile=path.join(DATA_DIR,'ops-work-link.json');
const workConfig={enabled:()=>!!PASS,load:()=>readJson(workFile,{}),save:value=>writeJson(workFile,value),
  read:()=>{
    startPortfolio();
    const view=portfolio.view(),queue=opsQueue.view();
    const priorities=impactEngine.impact(view,queue).ideas.map(({category,title})=>({category,title}));
    const observed=campaignDetails();
    const coverage=view.rows.map(r=>{
      const d=observed[r.cid];
      return {team:!!d?.pay?.people.length,formats:!!d?.formats,notion:!!d?.links?.length,audits:!!d?.calls?.length,sentiment:!!d?.sentiment?.label,cpm:Number.isFinite(d?.finance?.periods?.today),cpmWindows:['today','yesterday','week','month'].map(k=>Number.isFinite(d?.finance?.periods?.[k])),budget:!!d?.finance?.monthly,spend:Number.isFinite(d?.finance?.spend)};
    });
    return {...workLink.summary(view,queue.items),priorities,coverage};
  }};
const answerFile=path.join(DATA_DIR,'ops-work-answers.json');
const discordReply=require('./discord-reply');
function replyTarget(a){
  const state=messages.view(getState());
  return discordReply.target({...state,coaches:humanInbox(state.coaches)},a);
}
const opsAsk=require('./ask-opswork').create({enabled:()=>!!PASS,resolveReply:replyTarget,
  load:()=>readJson(answerFile,{}),save:cfg=>writeJson(answerFile,cfg)});
opsAsk.worker(app);
workLink.routes(app,workConfig);

const operationsTotal=require('./operations-total').operationsTotal(transport.call);
app.get('/api/operations-total',async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  if(!PASS||!transport.direct())return res.sendStatus(503);
  try{res.json(await operationsTotal())}catch{res.sendStatus(503)}
});
const campaignRanks = require('./campaign-ranks').rankings({call:transport.call, programs:lpMcp.programs()});
app.get('/api/campaign-ranks', (req,res) => {
  res.set('Cache-Control','private, no-store');
  if (!PASS || !transport.enabled() || (transport.mini && !transport.direct()))
    return res.status(503).json({status:'disconnected'});
  try{res.json(campaignRanks(req.query))}catch(e){
    if(e instanceof RangeError)return res.status(400).json({status:'invalid'});
    throw e;
  }
});

workLink.manage(app,workConfig);
app.post('/api/ask',(req,res,next)=>req.body?.discord?res.status(410).json({error:'Use Discord reply review.'}):next());
opsAsk.portal(app);
const receipts=require('./reply-ledger').ledger(DATA_DIR);
const mcpReplies=require('./mcp-replies');
const replyApi=mcpReplies.service({
  enabled:()=>!!PASS&&transport.direct()&&!getState().sample,
  resolve:a=>{
    if(!allowedPending(a)||discordReply.conflict(getQueue(),a))return null;
    if(a.portfolio){
      const inbox=getState().coaches,m=inbox?.items?.find(x=>x.messageId===a.replyItem);
      if(!m?.watch||!inbox.authorIds?.[a.replyItem]||!auditCampaigns().some(c=>c.name===m.category))return null;
    }
    if(a.campaign!=='coaches'){
      const c=getState().campaigns.find(c=>c.id===a.campaign);
      if(c?.creators?.filter(x=>x.channelId===a.channelId).length!==1)return null;
    }
    return replyTarget(a);
  },
  read:transport.readReplyChannel,send:transport.sendReviewedReply,reserve:receipts.reserve,releasePreview:receipts.releasePreview,
  finish(a,h,args,messageId){
    const at=new Date().toISOString();
    const row={id:args.operationId,type:'discord_send',source:'Discord MCP',live:true,status:'done',
      campaign:a.campaign,channelId:a.channelId,guildId:a.guildId,replyItem:a.replyItem,channel:h.channel,
      creator:h.last.sender,text:args.text,createdAt:at,finishedAt:at,messageId};
    writeJson(QUEUE,[...getQueue(),row]);
    personal.answered(a.guildId,a.channelId,a.replyItem);
    const state=readJson(STATE,null);
    if(state?.coaches&&a.campaign==='coaches'){
      (state.coaches.replied||={})[a.replyItem]=at;
      writeJson(STATE,state);
    }
  }
});
mcpReplies.routes(app,replyApi);
app.post('/api/lpstats/run', (req, res) => { const q = getQueue();
  if (q.some(a => a.type === 'lp_stats' && ['pending', 'running'].includes(a.status))) return res.status(409).json({ error: 'already waiting for the Mac Mini' });
  const id = crypto.randomUUID(); q.push({ id, type: 'lp_stats', source: String((req.body || {}).source || 'Ops POC').slice(0, 40), status: 'pending', createdAt: new Date().toISOString() }); writeJson(QUEUE, q); res.json({ queued: true, id }); });
app.get('/api/lpstats', (req, res) => res.json({ ...readJson(LPDASH, { items: [] }), job: getQueue().filter(a => a.type === 'lp_stats').slice(-1)[0] || null }));

// Messages you marked as read. The key names the exact message (channel + its latest message time + a hash of the text),
// so a new message from the same person gets a new key and shows up as unread again.
const READ = path.join(DATA_DIR, 'read.json');
const AUDITS = path.join(DATA_DIR, 'campaign-audits.json'); // in-depth weekly campaign audits written by the Mac Mini
const BRIEF = path.join(DATA_DIR, 'brief.json'); // daily brief: calendar, Granola, Slack, bottlenecks, end-of-day report
const SETTINGS = path.join(DATA_DIR, 'settings.json');
// CapCut pause (the play/pause button): stops the automatic CapCut channel scans and every automated CapCut action
// (auto welcome, check-in nudges, nightly video approvals, warm-up auto-approve). Ty's own sends and scans still work.
const ccPause = () => { const p = (readJson(SETTINGS, {}) || {}).capcutPause || {}; return { paused: !!p.paused, at: p.at || null }; };
const ccPaused = () => ccPause().paused;
const CAL = path.join(DATA_DIR, 'calendar.json');
const FORMATS = path.join(DATA_DIR, 'formats.json');
// Relay formats from the LaunchPoint MCP: every hour, and when Ty presses Refresh on the Relay formats page.
let fmtBusy = null;
function syncFormats() {
  if (!lpMcp.enabled()) return Promise.resolve(null);
  if (fmtBusy) return fmtBusy;
  const st = readJson(STATE, null) || {}, progs = (st.campaigns || []).map(c => ({ cid: c.id, name: c.name, programId: c.lpId || null }));
  fmtBusy = lpMcp.relayFormats(progs).then(r => { writeJson(FORMATS, r); return r; }).catch(e => { console.error('relay formats', e); return null; }).finally(() => { fmtBusy = null; });
  return fmtBusy;
}
setTimeout(syncFormats, 60000); setInterval(syncFormats, 60 * 60000);
// Today's and tomorrow's Google Calendar events, refreshed every 15 minutes (and when the day changes).
async function syncCal() {
  if (!gcal.enabled()) return;
  try { writeJson(CAL, await gcal.fetchCalendar()); }
  catch (e) { const cur = readJson(CAL, {}) || {}; writeJson(CAL, { ...cur, ok: false, error: String(e.message || e).slice(0, 200), errorAt: new Date().toISOString() }); }
}
setTimeout(syncCal, 3000); setInterval(syncCal, 15 * 60000);
// The campaigns Ty works on and his role on each. Inactive ones are listed but not scanned.
const DEFAULT_CAMPAIGNS = [
  { id: 'capcut', name: 'CapCut', role: 'CM', active: true }, { id: 'yri', name: 'YRI', role: 'Coach', active: true },
  { id: 'artlist', name: 'Artlist', role: 'GigaCM', active: true }, { id: 'creatify', name: 'Creatify', role: 'GigaCM', active: true },
  { id: 'melius', name: 'Melius', role: 'GigaCM', active: true }, { id: 'stash', name: 'Stash', role: 'GigaCM', active: true }, { id: 'atria', name: 'Atria', role: 'GigaCM', active: true }, { id: 'weave', name: 'Weave (Figma)', role: 'GigaCM', active: false },
  { id: 'astrocade', name: 'Astrocade', role: 'GigaCM', active: true }];
// One-time: Ty now oversees Astrocade, so a saved "not active" from before is switched on (once; he can turn it off again).
{ const s0 = readJson(SETTINGS, null); if (s0 && !s0.astrocadeOn) { (s0.campaigns || []).forEach(c => { if (c.id === 'astrocade') c.active = true; }); s0.astrocadeOn = true; writeJson(SETTINGS, s0); } }
const getSettings = () => { const s = readJson(SETTINGS, {}); const by = new Map((s.campaigns || []).map(c => [c.id, c]));
  return { ...s, campaigns: [...DEFAULT_CAMPAIGNS.map(d => ({ ...d, ...(by.get(d.id) || {}) })), ...(s.campaigns || []).filter(c => !DEFAULT_CAMPAIGNS.some(d => d.id === c.id))] }; };
const COACH_MAP=path.join(DATA_DIR,'coaches-sidebar.json');
const coachesStatus={sidebarAt:readJson(COACH_MAP,null)?.at,running:false,pages:0,readAt:readJson(STATE,null)?.coaches?.readAt||null,problem:null};
const coachProblems=new Map([
  ['OAuth required','Railway needs Launchpoint sign-in'],
  ['Sidebar needed','Waiting for a current Mini sidebar map'],
  ['Ops channel missing','MCP did not list #ops-general'],
  ['Invalid Coaches page','Unexpected Coaches response'],
  ['Invalid message','Unexpected Discord message data'],
  ['Incomplete Coaches page','Incomplete MCP page'],
  ['Scope changed','Channel map changed during sync']
]);
const {senderNames,markSection}=require('./coaches-inbox');
const coachNames=senderNames({call:transport.call,programs:lpMcp.programs(),rosters:()=>readJson(STATE,null)?.campaigns||[]});
const auditCampaigns=()=>getSettings().campaigns.filter(c=>c.active&&c.role==='GigaCM').map(({id,name})=>({id,name}));
const EOD_FILE=path.join(DATA_DIR,'coach-reports.json');
const eod=require('./eod').archive({
  load:()=>readJson(EOD_FILE,{}),save:s=>writeJson(EOD_FILE,s),call:transport.call,
  mapping:()=>readJson(COACH_MAP,null),campaigns:auditCampaigns,resolveNames:coachNames
});
const {incomplete,attendance,rosterSync}=require('./coach-attendance');
const STAFF_FILE=path.join(DATA_DIR,'report-staff.json');
const reportPrograms=lpMcp.programs();
const refreshStaff=rosterSync({call:transport.call,programs:reportPrograms,campaigns:auditCampaigns,
  read:transport.workspace(reportPrograms).read,pages:transport.pages,
  load:()=>readJson(STAFF_FILE,{}),save:s=>writeJson(STAFF_FILE,s)});
app.get('/api/coach-attendance',(req,res)=>{
  const inbox=readJson(STATE,null)?.coaches;
  const rosters=readJson(STAFF_FILE,{}),cards=portfolio.financials(),campaigns=auditCampaigns().filter(c=>cards[c.id]?.state!=='paused');
  const archive=eod.view(true);
  res.set('Cache-Control','no-store').json(attendance({archive,rosters,campaigns,
    missing:incomplete(campaigns,inbox,rosters.coverage,Date.now(),readJson(COACH_MAP,null),archive.mapped)}));
});
app.get('/api/coach-reports',(req,res)=>{
  const inbox=readJson(STATE,null)?.coaches;
  const reports=eod.view();
  const missing=inbox?.missingCategories?.filter(name=>reports.campaigns.includes(name));
  res.set('Cache-Control','no-store').json({...reports,unmapped:inbox?.unmapped,missing,problem:coachesStatus.problem});
});
const {coachesMessages,inboxCampaigns,humanInbox}=require('./coaches-messages');
const INBOX=path.join(DATA_DIR,'discord-inbox.json');
const personal=require('./discord-inbox').discordInbox({
  call:transport.call,load:()=>readJson(INBOX,null),save:s=>writeJson(INBOX,s)
});
const coachesSync=coachesMessages({
  onDirectory:personal.onDirectory,answered:personal.answered,
  resolveNames:coachNames,
  onRead:at=>{coachesStatus.readAt=at; coachesStatus.pages++;},
  call:async(name,args)=>{
    try { return await transport.call(name,args); }
    catch (error) {
      // One delayed retry at the same offset. Keep earlier pages in memory.
      if(!coachesStatus.pages || coachesStatus.retried || [400,401,403,404].includes(error.status)) throw error;
      coachesStatus.retried=true;
      coachesStatus.retryAt=new Date(Date.now()+65000).toISOString();
      await new Promise(resolve=>setTimeout(resolve,65000));
      coachesStatus.retryAt=null;
      return transport.call(name,args);
    }
  }, mapping:()=>readJson(COACH_MAP,null),
  load:()=>readJson(STATE,null)?.coaches,
  campaigns:()=>inboxCampaigns(getSettings().campaigns),
  save:(snapshot,support,reportChannels)=>{
    const old=readJson(STATE,null)?.coaches||{};
    const replied=Object.fromEntries(Object.entries(old.replied||{}).filter(([,at])=>Date.parse(at)>Date.now()-8*86400000));
    mergeState({coaches:{...old,...snapshot,replied,activity:[],support:[],
      historyAt:old.historyAt||old.scannedAt||null,generals:{...old.generals,...snapshot.generals}}});
    try { eod.live(snapshot,reportChannels); } catch { console.error('Could not save coach reports'); }
    try { queueSupport(support); } catch { console.error('Coaches support queue failed'); }
  }
});
async function tickCoaches(until){
  if(coachesStatus.running) return;
  Object.assign(coachesStatus,{running:true,pages:0,retried:false,retryAt:null,problem:null,startedAt:new Date().toISOString()});
  try {
    if(!transport.direct()) throw Error('OAuth required');
    await coachesSync.poll(until);
  } catch (e) {
    // Expose only fixed labels, never MCP error bodies or channel content.
    coachesStatus.problem=coachProblems.get(e.message) ||
      (e.status===429?'Launchpoint rate limit reached':[401,403].includes(e.status)?'Launchpoint denied access':
        coachesStatus.pages?'Could not finish syncing messages':'Coaches MCP read failed');
    console.error('Coaches sync',coachesStatus.problem);
  } finally {
    coachesStatus.running=false;
  }
}
// A manual MCP refresh never creates a runner job or changes the sidebar.
app.post('/api/coaches/refresh', (req,res)=>{
  if(!req.is('application/json')) return res.sendStatus(415);
  if(!transport.direct()) return res.status(503).json({error:'Railway needs Launchpoint sign-in'});
  if(!(Date.parse(coachesStatus.sidebarAt)>Date.now()-86400000))
    return res.status(409).json({error:'Refresh the sidebar first. The saved map is missing or over a day old.'});
  if(!coachesStatus.running) {
    if(Date.now()-Date.parse(coachesStatus.startedAt)<30000)
      return res.status(429).json({error:'Please wait 30 seconds between MCP refreshes.'});
    tickCoaches();
  }
  return res.status(202).json({startedAt:coachesStatus.startedAt});
});
const messages = campaignMessages({
  batch:transport.direct,answered:personal.answered,
  call: require('./launchpoint-mcp').call, programs: lpMcp.programs(), pageSize:mini ? 40 : 100,
  auditAt: id => Date.parse(readJson(STATE,null)?.campaigns?.find(c=>c.id===id)?.discordScannedAt) || 0,
  active: id => !(id === 'capcut' && ccPaused()) && getSettings().campaigns.some(c => c.id === id && c.active)
});
const videos=require('./capcut-videos').videoInbox({
  call:transport.call,
  active:()=>transport.direct() && !ccPaused() && getSettings().campaigns.some(c=>c.id==='capcut'&&c.active)
});
const syncClock={};
if (lpMcp.enabled()) {
  const tick = () => {
    const until=Date.now();
    syncClock.messages=new Date(until).toISOString();
    tickCoaches(until);
    messages.poll(undefined,until).catch(()=>console.error('Campaign message sync failed'));
  };
  const mentions=()=>{if(transport.direct()){syncClock.mentions=new Date().toISOString();personal.poll()}};
  setTimeout(()=>{mentions();setInterval(mentions,60000)},12000);
  const pollVideos=()=>{syncClock.video=new Date().toISOString();videos.poll()};
  setTimeout(()=>{pollVideos();setInterval(pollVideos,INTERVAL)},22000);
  const staffTick=()=>{if(transport.direct())refreshStaff().catch(()=>console.error('Staff sync delayed'))};
  setTimeout(staffTick,30000);
  setInterval(staffTick,INTERVAL);

  setInterval(()=>{
    if(transport.direct()&&!coachesStatus.running&&!coachesStatus.problem)
      eod.step().catch(()=>console.error('Coach report history delayed'));
  },15000);
  setTimeout(()=>{tick();setInterval(tick,INTERVAL)},1000);
}
const policy=require('./campaign-policy');
function suspended(c,card){
  return !c||c.paused===true||c.lifecycleState==='paused'||(card||portfolio.financials()[c.id])?.state==='paused';
}
function capcutStopped(source){
  return policy.stopped(suspended(getState().campaigns?.find(c=>c.id==='capcut')),ccPaused(),source);
}
function recipientCheck(c){
  if(suspended(c))return ()=>true;
  const settings=getSettings();
  const {staff}=policy.people(c,readJson(STAFF_FILE,{})[c.id],settings.people,settings.cms?.[c.id]);
  return x=>!x||staff(x);
}
function restricted(c,x){return recipientCheck(c)(x)}
function allowedPending(a){
  if(a.campaign==='coaches')return true;
  if(!MINE.includes(a.campaign))return false;
  const c=getState().campaigns.find(x=>x.id===a.campaign);
  if(suspended(c)||a.campaign==='capcut'&&ccPaused()&&/^(check-in:|auto welcome)/.test(a.source||''))return false;
  return !(c.creators||[]).some(x=>x.channelId===a.channelId&&restricted(c,x));
}
function portalState(){
  const raw=messages.view(getState());
  const state=personal.view({...raw,coaches:humanInbox(raw.coaches)});
  const archive=eod.view();
  const cards=portfolio.financials(),prefs=getSettings(),rosters=readJson(STAFF_FILE,{});
  for(const c of state.campaigns||[]){
    policy.prepare(c,cards[c.id],prefs.rules?.[c.id],rosters[c.id],prefs.people,prefs.cms?.[c.id]);
    c.bottlenecks=require('./bottlenecks').signals(c,raw.coaches,archive);
  }
  if(state.coaches) delete state.coaches.authorIds;
  return state;
}
function stateForView(campaign){return { ...portalState(), syncClock, capcutVideos:videos.view(), coachesStatus, coachesError:!!coachesStatus.problem, mcpConfigured:lpMcp.enabled(), mcpOAuth:oauth?.status(), mcpMini:mini && !transport.direct() && oauth?.status()!=='reauthorize' ? {online:mini.online()} : null, mcpWrites:lpMcp.writes(), queue: getQueue().slice(-200), live: true, runner: readJson(RUNNER, {}), read: readJson(READ, {}), schedule: SCHEDULE, campaignAudits: readJson(AUDITS, {}), brief: readJson(BRIEF, null), calendar: readJson(CAL, null), formats: readJson(FORMATS, null), approvals: readJson(APPROVALS, null), autoWelcome: { enabled: (readJson(SETTINGS, {}) || {}).autoWelcome !== false, status: welcomeStatus(), sent: Object.entries(readJson(WELCOMES, {})).slice(-20).map(([id, v]) => ({ channelId: id, ...v })) }, mineCheck: mineCfg(), devinReminder: { cfg: remindCfg(), log: (readJson(SLACKLOG, { items: [] }).items || []).slice(0, 10), job: getQueue().filter(a => a.type === 'slack_msg').slice(-1)[0] || null }, videoApprovals: { ...readJson(VAPPR, { runs: [], items: [] }), cfg: vapprCfg(), job: getQueue().filter(a => a.type === 'approve_videos').slice(-1)[0] || null }, applications: readJson(APPS, null), ops: decisions.visibleOps(readJson(OPS, {}),campaign), texts: textsInfo(), capcutPause: ccPause(), lpDash: readJson(LPDASH, null), support: supportInfo(), nudges: { cfg: nudgeCfg(), slots: Object.entries((readJson(NUDGES, {}) || {}).slots || {}).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 6).map(([k, v]) => ({ key: k, ...v })) }, settings: getSettings(), pings: getPings(), chat: opsAsk.status() }}
const notionEvidence=require('./notion-evidence').lookup(transport.call);
app.get('/api/format-evidence/:campaign',async(req,res)=>{
  if(!CAMPS.includes(req.params.campaign))return res.sendStatus(404);
  if(!PASS||!transport.direct())return res.sendStatus(503);
  try{res.json(await notionEvidence(req.params.campaign))}
  catch{res.sendStatus(503)}
});
const decisions=require('./decision-history');
function decisionData(file,empty){
  if(!fs.existsSync(file))return empty;
  const data=readJson(file,null);
  if(!data||typeof data!=='object'||Array.isArray(data)!==Array.isArray(empty))return null;
  if(file===OPS&&data.decisionHistory!==undefined&&!Array.isArray(data.decisionHistory))return null;
  return data;
}
app.get('/api/decisions',(req,res)=>{
  const ops=decisionData(OPS,{}),policyEvents=decisionData(policyFile,[]),jobs=decisionData(QUEUE,[]);
  if(!ops||!policyEvents||!jobs)return res.sendStatus(503);
  res.json(decisions.page(ops,policyEvents,jobs,req.query));
});
const policyFile=path.join(DATA_DIR,'policy-events.json');
const {policyEvent}=require('./policy-events');
app.post('/api/policy-events',(req,res)=>{
  const event=policyEvent(req.body,CAMPS);
  if(!event)return res.status(400).json({error:'Check the dates, values, source and review note.'});
  const events=decisionData(policyFile,[]);
  if(!events)return res.status(503).json({error:'Rule history unavailable.'});
  if(req.body.version!==events.length)return res.status(409).json({error:'Records changed. Refresh before saving.'});
  writeJson(policyFile,[...events,event]);
  res.status(201).json({event});
});
const viewState=require('./view-state');
app.get('/api/state',(req,res)=>viewState.sendView(req,res,stateForView()));
app.get('/api/views/:view',(req,res)=>{
  const view=req.params.view;
  if(![...CAMPS,'today','inbox','campaigns','coaches','slack','creators','calendar','ops','formats','brief','audits','reports','health','settings','portfolio','ops-queue'].includes(view))return res.sendStatus(404);
  const state=stateForView(CAMPS.includes(view)?view:null),data=viewState.project(state,view,hh36);
  if(view==='today'){
    const now=Date.now();
    data.today.alerts=require('./smart-alerts').smartAlerts(state,{now,today:etDay(now),due:slaDue2,hash:hh36});
  }
  if([...CAMPS,'formats','settings','audits'].includes(view))data.policyEvents=readJson(policyFile,[]);
  viewState.sendView(req,res,data);
});
// Ops POC tab: one JSON doc (checklists, clients, strikes, payouts, approvals, EOD). Each save replaces one top-level key.
const detailEngine=require('./campaign-detail');
const detailFile=path.join(DATA_DIR,'campaign-observations.json');
const reviewFile=path.join(DATA_DIR,'campaign-review.json');
const reviewIds=()=>getSettings().campaigns.map(c=>c.id).filter(id=>/^[a-z0-9_-]+$/.test(id));
const sentimentFile=path.join(DATA_DIR,'client-sentiment-days.json');
const sentiment=require('./sentiment').tracker({call:transport.call,
  load:()=>readJson(sentimentFile,{}),save:x=>writeJson(sentimentFile,x)});
const intelligence=detailEngine.details({call:transport.call,programs:reportPrograms,
  load:()=>readJson(detailFile,{}),save:x=>writeJson(detailFile,x)});
function campaignDetails(){
  const result=intelligence.view();
  const cards=portfolio.financials(),meetings=portfolio.meetingHistory();
  for(const [cid,row] of Object.entries(result)){
    row.sentiment=sentiment.view(cid);
    row.finance=cards[cid];
    const override=getSettings().rules?.[cid]?.target;
    if(override&&row.finance)row.finance={...row.finance,target:Math.round(override*100)};
    row.meetings=meetings[cid];
  }
  const history=detailEngine.mergeHistory(readJson(reviewFile,{}),{},reviewIds());
  for(const [cid,h] of Object.entries(history))result[cid]={...result[cid],...h};
  return result;
}
const portfolio=require('./portfolio-sync').portfolio({
  programs:()=>reportPrograms,
  extraSync:async context=>{
    await intelligence.sync();
    await sentiment.sync({...context,programs:reportPrograms});
  },
  call:transport.call,enabled:()=>!!PASS&&transport.enabled()&&(!mini||transport.direct()),
  audits:()=>auditCampaigns().map(c=>({cid:c.id,id:reportPrograms.find(p=>p.cid===c.id)?.id||null,name:c.name})),
  signalsInput:()=>{
    const s=readJson(STATE,{});
    return {reports:eod.view(),inbox:humanInbox(s.coaches),slack:s.slack||[],slackAt:s.scanStatus?.slackAt,slackStatus:s.scanStatus?.slack,
      personal:readJson(INBOX,{}),issues:opsQueue.view().items,sends:getQueue()};
  }
});
function startPortfolio(){
  if(!portfolio.started()){portfolio.refresh();scanOpsQueue()}
}
setInterval(()=>{if(portfolio.started()||workConfig.load()?.at){portfolio.refresh();scanOpsQueue()}},60000).unref();
const requestFile=path.join(DATA_DIR,'client-request-status.json');
const impactFile=path.join(DATA_DIR,'impact-baselines.json');
const impactEngine=require('./impact');
function impactView(data,records){
  return impactEngine.impact(data,opsQueue.view(),records);
}
app.post('/api/portfolio/impact',(req,res)=>{
  if(!PASS||!req.is('application/json'))return res.sendStatus(403);
  const {key,action}=req.body||{};
  if(typeof key!=='string'||!/^[a-f0-9]{24}$/.test(key))return res.sendStatus(400);
  const records=readJson(impactFile,{});
  if(!impactEngine.record(impactView(portfolio.view(),records),records,key,action))return res.sendStatus(409);
  writeJson(impactFile,records);
  res.sendStatus(204);
});
app.post('/api/campaign-details/evidence',(req,res)=>{
  if(!PASS||!req.is('application/json'))return res.sendStatus(403);
  const {key,excluded}=req.body||{};
  if(typeof excluded!=='boolean'||typeof key!=='string'||!/^[a-f0-9]{24}$/.test(key))return res.sendStatus(400);
  const reviews=readJson(reviewFile,{});
  const event=Object.values(reviews).flatMap(r=>r.events).find(e=>e.key===key);
  if(!event)return res.sendStatus(404);
  event.excluded=excluded;
  writeJson(reviewFile,reviews);
  res.sendStatus(204);
});
app.get('/api/campaign-details',(req,res)=>{
  if(!PASS&&process.env.PORTAL_URL?.startsWith('http://127.0.0.1:')!==true)return res.sendStatus(403);
  startPortfolio();
  res.set('Cache-Control','no-store').json(campaignDetails());
});
app.get('/api/portfolio',(req,res)=>{
  if(!PASS&&process.env.PORTAL_URL?.startsWith('http://127.0.0.1:')!==true)return res.sendStatus(403);
  startPortfolio();
  const view=portfolio.view(),impact=impactView(view,readJson(impactFile,{}));
  const {gaps,clients,...display}=view;
  res.set('Cache-Control','no-store').json({...display,impact,details:campaignDetails(),tracking:readJson(requestFile,{})});
});
app.post('/api/portfolio/track',(req,res)=>{
  if(!PASS||!req.is('application/json'))return res.sendStatus(403);
  const {key,status,metric,goal,campaign,label}=req.body||{};
  if(!auditCampaigns().some(c=>c.id===campaign)||typeof label!=='string'||label.length>120||
      /[@$€£]|\d{7}/.test(label))return res.sendStatus(400);
  if(!/^[a-f0-9]{24}$/.test(key)||!['Review','Open','In progress','Met','Not a request'].includes(status)||
    !['','posts','views','cpm'].includes(metric)||(metric&&(!Number.isFinite(goal)||goal<=0)))return res.sendStatus(400);
  const store=readJson(requestFile,{});
  store[key]={campaign,label,status,metric,goal:metric?goal:null,at:Date.now()};
  writeJson(requestFile,store);
  res.sendStatus(204);
});
const OPS = path.join(DATA_DIR, 'ops.json');
const opsQueueFile=path.join(DATA_DIR,'ops-queue.json');
const opsQueue=require('./ops-queue').queue({
  call:transport.call, programs:lpMcp.programs(), applications:()=>readJson(APPS,null),
  enabled:()=>transport.enabled() && (!mini || transport.direct()),
  load:()=>fs.existsSync(opsQueueFile)?JSON.parse(fs.readFileSync(opsQueueFile,'utf8')):null,
  save:data=>writeJson(opsQueueFile,data)
});
let queueScanAt=0;
function scanOpsQueue(force=false){
  const now=Date.now();
  if(now-queueScanAt<(force?60000:15*60000) || !transport.enabled() || (mini && !transport.direct()))return;
  queueScanAt=now;
  opsQueue.refresh().catch(()=>console.error('Ops Queue storage unavailable'));
}
// Start continuous checks after first use. Resume after a restart if tracking already exists.
setInterval(()=>{if(queueScanAt || fs.existsSync(opsQueueFile))scanOpsQueue()},60000).unref();
app.get('/api/ops-queue',(req,res)=>{
  scanOpsQueue(req.query.refresh==='1');
  res.set('Cache-Control','no-store').json({...opsQueue.view(),refreshAfter:queueScanAt+60000});
});
app.post('/api/ops-queue',(req,res)=>{
  if(!req.is('application/json') || !req.body) return res.sendStatus(400);
  res.sendStatus(opsQueue.update(req.body));
});
const OPS_KEYS = ['triage','eventTypes','reviewNotes','holidayDates','checks', 'clients', 'cmsgs', 'strikes', 'actions', 'bottle', 'gated', 'devin', 'pay', 'fraud', 'eod', 'facts', 'meet', 'setup', 'dir', 'visits'];
app.post('/api/follow-up',(req,res)=>{
  const {owner,task,source,due,camp}=req.body||{};
  if(![owner,task,source,due,camp].every(x=>typeof x==='string')||!owner.trim()||!task.trim()||
    owner.length>80||task.length>500||source.length>1000||camp&&!CAMPS.includes(camp)||
    !require('./public/follow-suggestions').source(source)||
    !/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isFinite(Date.parse(due))||new Date(due).toISOString().slice(0,10)!==due)return res.sendStatus(400);
  const ops=decisionData(OPS,{});
  if(!ops)return res.status(503).json({error:'Operations records unavailable.'});
  const actions=ops.actions||=[];
  if(actions.some(a=>a.source===source&&a.task===task&&a.owner===owner&&a.due===due&&(a.camp||'')===camp))return res.sendStatus(204);
  ops.updatedAt=new Date().toISOString();
  actions.push({id:crypto.randomUUID(),task,owner,due,camp,source,done:false,approvedAt:ops.updatedAt});
  if(JSON.stringify(actions).length>400000)return res.sendStatus(413);
  (ops.decisionHistory||=[]).push(decisions.approvedTask(actions.at(-1)));
  writeJson(OPS,ops);res.sendStatus(201);
});
app.post('/api/ops', (req, res) => { const { key, value } = req.body || {};
  if (!OPS_KEYS.includes(key)) return res.status(400).json({ error: 'unknown key' });
  if (JSON.stringify(value ?? null).length > 400000) return res.status(413).json({ error: 'too big' });
  const o=decisionData(OPS,{});
  if(!o)return res.status(503).json({error:'Operations records unavailable.'});
  o.updatedAt = new Date().toISOString();
  decisions.record(o,key,value,o.updatedAt);
  o[key] = value; writeJson(OPS, o); res.json({ ok: true }); });
// ---------- Text alerts through Twilio (sent from Railway, no Mac Mini needed) ----------
// Railway variables: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (a Twilio number) or TWILIO_MESSAGING_SERVICE_SID,
// and TEXT_TO (Ty's phone, +1…). Keys and the number live only in Railway variables, never in the portal's data files.
const TEXTLOG = path.join(DATA_DIR, 'texts.json');
const TW = () => ({ sid: process.env.TWILIO_ACCOUNT_SID || '', tok: process.env.TWILIO_AUTH_TOKEN || '', from: process.env.TWILIO_FROM || '', msvc: process.env.TWILIO_MESSAGING_SERVICE_SID || '', to: (process.env.TEXT_TO || '').replace(/[^0-9+]/g, '') });
const twMissing = () => { const t = TW(), m = []; if (!t.sid) m.push('TWILIO_ACCOUNT_SID'); if (!t.tok) m.push('TWILIO_AUTH_TOKEN'); if (!t.from && !t.msvc) m.push('TWILIO_FROM'); if (!t.to) m.push('TEXT_TO'); return m; };
const twOn = () => !twMissing().length;
const ALERT_DEFAULT = { client: true, devin: true, payout: true, strike3: true, eod: true };
const textCfg = () => { const s = (readJson(SETTINGS, {}) || {}).texts || {}; return { alerts: { ...ALERT_DEFAULT, ...(s.alerts || {}) } }; };
const PORTAL_URL = (process.env.PORTAL_URL || 'https://gigca-cm-portal-production.up.railway.app').replace(/\/$/, '');
async function sendText(body, kind, key) {
  const log = readJson(TEXTLOG, { items: [], sent: {} }); log.sent = log.sent || {};
  if (key && log.sent[key]) return { skipped: true };
  if (!twOn()) return { error: 'Twilio is not set up: ' + twMissing().join(', ') };
  const t = TW(), form = new URLSearchParams({ To: t.to, Body: String(body).slice(0, 1500) }); if (t.msvc) form.set('MessagingServiceSid', t.msvc); else form.set('From', t.from);
  if (key) { log.sent[key] = new Date().toISOString(); writeJson(TEXTLOG, log); } // claim first so two ticks never double-send
  let ok = false, detail = '';
  try { const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(t.sid)}/Messages.json`, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(t.sid + ':' + t.tok).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
    const j = await r.json().catch(() => ({})); ok = r.ok; detail = ok ? '' : (j.message || ('HTTP ' + r.status)) + (j.code ? ' (code ' + j.code + ')' : ''); }
  catch (e) { detail = String(e.message || e); }
  const L = readJson(TEXTLOG, { items: [], sent: {} }); L.sent = L.sent || {}; if (key && log.sent[key]) L.sent[key] = log.sent[key];
  if (key && !ok) { L.fails = L.fails || {}; L.fails[key] = (L.fails[key] || 0) + 1; if (L.fails[key] < 3) delete L.sent[key]; } // try a failed alert again next minute, up to 3 times
  L.items = [{ at: new Date().toISOString(), kind, ok, detail: String(detail).slice(0, 200), preview: String(body).slice(0, 120) }].concat(L.items || []).slice(0, 60);
  const cut = Date.now() - 40 * 864e5; for (const k of Object.keys(L.sent)) if (Date.parse(L.sent[k]) < cut) delete L.sent[k];
  writeJson(TEXTLOG, L); return ok ? { ok: true } : { error: detail };
}
// Eastern time helpers (the Ops POC SOP runs on ET)
const etParts2 = t => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
const etDay = t => { const p = etParts2(t); return `${p.year}-${p.month}-${p.day}`; };
function etAt2(d, h, m) { const want = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), h, m); let g = want; for (let i = 0; i < 3; i++) { const p = etParts2(g); g += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); } return g; }
const dayAdd = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const slaDue2 = at => { const h = +etParts2(at).hour; if (h >= 10 && h < 22) return at + 36e5; const d = etDay(at); return etAt2(h < 10 ? d : dayAdd(d, 1), 11, 0); };
const DEFSTART2 = { capcut: '2026-11-10', artlist: '2026-11-09', creatify: '2026-10-20', melius: '2026-10-17', stash: '2026-11-10', atria: '2026-11-19', astrocade: '2026-12-10' };
const {capDate}=require('./public/payout-date');
function nextPayout2(p, today) {
  if (p.mode === 'dates') { const y = +today.slice(0, 4), m = +today.slice(5, 7), d = +today.slice(8, 10), e30 = Math.min(30, new Date(Date.UTC(y, m, 0)).getUTCDate()); if (d <= 15) return today.slice(0, 8) + '15'; if (d <= e30) return today.slice(0, 8) + String(e30).padStart(2, '0'); return new Date(Date.UTC(y, m, 15)).toISOString().slice(0, 10); }
  if (!p.start) return null; const days = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(p.start + 'T12:00:00Z')) / 864e5); if (days <= 0) return dayAdd(p.start, 14); return dayAdd(p.start, Math.ceil(days / 14) * 14);
}
const fmtWait = m => m < 60 ? Math.round(m) + 'm' : Math.floor(m / 60) + 'h ' + Math.round(m % 60) + 'm';
async function opsAlerts() {
  if (!twOn()) return; const A = textCfg().alerts, o = readJson(OPS, {}), now = Date.now(), today = etDay(now), hm = (() => { const p = etParts2(now); return +p.hour * 60 + +p.minute; })();
  const clients = Array.isArray(o.clients) ? o.clients : [], cl = id => clients.find(c => c.id === id) || {}, names = { capcut: 'CapCut', artlist: 'Artlist', creatify: 'Creatify', melius: 'Melius', stash: 'Stash', atria: 'Atria', astrocade: 'Astrocade', yri: 'YRI' };
  if (A.client) {
    const msgs = (Array.isArray(o.cmsgs) ? o.cmsgs : []).filter(m => !m.repliedAt).map(m => ({ id: m.id, client: m.client, at: Date.parse(m.at), text: m.text }));
    const st = readJson(STATE, {}) || {};
    clients.forEach(c => { const keys = String(c.match || '').split(',').map(s => s.trim().toLowerCase().replace(/^#/, '')).filter(Boolean); if (!keys.length) return;
      (st.slack || []).forEach(m => { const ch = String(m.channel || '').toLowerCase().replace(/^#/, ''), fr = String(m.from || '').toLowerCase(); if (keys.some(k => ch.includes(k) || fr.includes(k))) msgs.push({ id: 'sl:' + m.id, client: c.id, at: Date.parse(m.lastAt) || now - (m.waitingMin || 0) * 6e4, text: m.text }); }); });
    for (const m of msgs) { const c = cl(m.client); if (c.cm || isNaN(m.at)) continue; const left = slaDue2(m.at) - now;
      if (left <= 15 * 6e4 && left > -60 * 6e4) await sendText(`⏰ ${c.name || 'A client'} is waiting${left < 0 ? ' and is past the 1-hour reply' : ': ' + Math.max(0, Math.round(left / 6e4)) + ' min left on the 1-hour reply'}.${m.text ? '\n"' + String(m.text).slice(0, 140) + '"' : ''}\n${PORTAL_URL}/#ops/clients`, 'client', 'client:' + m.id); } }
  if (A.devin) for (const x of (Array.isArray(o.devin) ? o.devin : [])) if (!x.doneAt && !x.richAt && now - Date.parse(x.at) >= 30 * 6e4 && now - Date.parse(x.at) < 6 * 36e5)
    await sendText(`🧱 Still stuck after 30 min in #devin-questions: ${String(x.issue).slice(0, 140)}${x.camp ? ' (' + (names[x.camp] || x.camp) + ')' : ''}. Time to DM Rich Lin.\n${PORTAL_URL}/#ops/approvals`, 'devin', 'devin:' + x.id);
  if (A.payout && hm >= 540 && hm < 660) { const camps = (getSettings().campaigns || []).filter(c => c.active), P = o.pay || {};
    const due = camps.filter(c => { const p = { start: DEFSTART2[c.id] || '', mode: 'manual', ...(P[c.id] || {}) }; return p.mode === 'manual' && (c.id==='capcut'?capDate(today):nextPayout2(p, today)) === today; });
    if (due.length) await sendText(`💸 Payout day: ${due.map(c => c.name).join(', ')}. Run the 4 checks (matured, fraud flags, platform pause), then release. Runs at 11 AM and 3 PM ET.\n${PORTAL_URL}/#ops/money`, 'payout', 'payout:' + today); }
  if (A.strike3) { const mo = today.slice(0, 7), by = {}; (Array.isArray(o.strikes) ? o.strikes : []).filter(s => !s.void && String(s.date || '').startsWith(mo)).forEach(s => { const k = String(s.who || '').toLowerCase(); (by[k] = by[k] || []).push(s); });
    for (const [k, l] of Object.entries(by)) if (l.length >= 3) await sendText(`🚩 ${l[0].who} has ${l.length} strikes this month. Third strike goes to Rich Lin for the termination decision.\n${PORTAL_URL}/#ops/team`, 'strike3', 'strike3:' + mo + ':' + k); }
  if (A.eod && hm >= 1350) { const e = (o.eod || {})[today] || {}; if (!e.sentAt) await sendText(`📝 EOD report not sent yet. One DM to Operations Bot starting with EOD.\n${PORTAL_URL}/#ops/eod`, 'eod', 'eod:' + today); }
}
setInterval(() => { opsAlerts().catch(e => console.error('ops alerts', e)); }, 60000);
// Check-in texts go through Twilio when it's set up (the Mac Mini's iMessage is then skipped).
setInterval(async () => { if (!twOn()) return; const P = getPings(), rn = readJson(RUNNER, {}), now = Date.now(); rn.pings = rn.pings || [];
  const due = []; if (P.enabled) P.times.forEach((t, i) => { const at = chiAt(t, now); due.push({ key: new Date(at).toISOString(), at, label: PLABEL(i) }); });
  if (rn.pingTest && now - Date.parse(rn.pingTest) < 10 * 60000) due.push({ key: 'test-' + rn.pingTest, at: now, label: 'test' });
  const d = due.find(x => now >= x.at && now <= x.at + 20 * 60000 && !rn.pings.some(p => p.key === x.key)); if (!d) return;
  const body = pingBody(d.label); rn.pings.unshift({ key: d.key, at: new Date(d.at).toISOString(), label: d.label, claimedAt: new Date().toISOString(), status: body ? 'sending' : 'skipped (all clear)', via: 'twilio' }); rn.pings = rn.pings.slice(0, 20); if (d.label === 'test') delete rn.pingTest; writeJson(RUNNER, rn);
  if (!body) return; const r = await sendText(body, 'check-in ' + d.label);
  const rn2 = readJson(RUNNER, {}), p = (rn2.pings || []).find(x => x.key === d.key); if (p) { p.status = r.ok ? 'sent' : 'failed'; p.detail = r.error || ''; p.sentAt = new Date().toISOString(); writeJson(RUNNER, rn2); } }, 15000);
app.post('/api/texts/test', async (req, res) => { const r = await sendText('✅ GigaCM portal: Twilio texts are working.', 'test'); res.status(r.error ? 400 : 200).json(r); });
const textsInfo = () => ({ twilio: twOn(), missing: twMissing(), toEnd: TW().to ? TW().to.slice(-4) : '', cfg: textCfg(), log: (readJson(TEXTLOG, { items: [] }).items || []).slice(0, 12) });
// Send a Slack DM from the Ops POC tab (EOD to Operations Bot, a question to Rich Lin). Same Mac Mini job as the Devin reminder.
app.post('/api/ops/slack', (req, res) => { const to = String((req.body || {}).to || '').trim().slice(0, 60), text = String((req.body || {}).text || '').trim().slice(0, 4000);
  if (!to || !text) return res.status(400).json({ error: 'who to send to and the message are both needed' });
  const q = getQueue(); if (q.some(a => a.type === 'slack_msg' && ['pending', 'running'].includes(a.status))) return res.status(409).json({ error: 'another Slack message is still going out' });
  const id = crypto.randomUUID(); q.push({ id, type: 'slack_msg', source: String((req.body || {}).source || 'Ops POC').slice(0, 40), to, text, status: 'pending', createdAt: new Date().toISOString() }); writeJson(QUEUE, q); res.json({ queued: true, id }); });
app.post('/api/settings', (req, res) => {
  const b = req.body || {}, cur = readJson(SETTINGS, {}), list = getSettings().campaigns;
  if(b.rules)try{cur.rules=policy.settings(b.rules,CAMPS)}catch{return res.status(400).json({error:'Check time zone, targets, cutoff and coverage.'})}
  if(b.people){
    if(!Array.isArray(b.people)||b.people.length>200)return res.sendStatus(400);
    const used=new Set();
    for(const p of b.people){
      if(!p||!Array.isArray(p.aliases)||p.aliases.length>30||p.discordId&&!/^\d{15,22}$/.test(p.discordId)||p.lpId&&!/^[\w-]{1,100}$/.test(p.lpId))return res.sendStatus(400);
      for(const name of [p.name,...p.aliases,p.discordId,p.lpId].filter(n=>n!=='')){
        if(typeof name!=='string'||!name.trim()||name.length>100||used.has(policy.key(name)))return res.status(400).json({error:'Duplicate or invalid identity'});
        used.add(policy.key(name));
      }
      if(!p.name?.trim())return res.sendStatus(400);
    }
    cur.people=b.people.map(({name,aliases,lpId,discordId})=>({name,aliases,lpId,discordId}));
  }
  if (Array.isArray(b.campaigns)) cur.campaigns = list.map(c => { const u = b.campaigns.find(x => x && x.id === c.id) || {};
    return { id: c.id, name: String(u.name || c.name).slice(0, 60), role: ['CM', 'Coach', 'GigaCM'].includes(u.role) ? u.role : c.role, active: typeof u.active === 'boolean' ? u.active : c.active }; });
  // estimated pay: $ per ACU for each role, and who is a CM on each campaign (the API only knows coaches)
  if (b.rates && typeof b.rates === 'object') cur.rates = { cm: Math.max(0, Math.min(10000, +b.rates.cm || 0)), coach: Math.max(0, Math.min(10000, +b.rates.coach || 0)) };
  if (b.cms && typeof b.cms === 'object') { cur.cms = cur.cms || {};
    for (const [k, v] of Object.entries(b.cms).slice(0, 20)) if (/^[a-z0-9-]{1,30}$/.test(k)) cur.cms[k] = (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim().slice(0, 80)).filter(Boolean).slice(0, 10); }
  if (typeof b.autoApproveWarmups === 'boolean') cur.autoApproveWarmups = b.autoApproveWarmups;
  if (typeof b.autoApproveVideos === 'boolean') cur.autoApproveVideos = b.autoApproveVideos;
  if (typeof b.autoWelcome === 'boolean') cur.autoWelcome = b.autoWelcome;
  if (b.nudges && typeof b.nudges === 'object') cur.nudges = { enabled: b.nudges.enabled !== false, exclude: Array.isArray(b.nudges.exclude) ? b.nudges.exclude.map(s => String(s).trim().slice(0, 60)).filter(Boolean).slice(0, 50) : nudgeCfg().exclude };
  if (b.techSupport && typeof b.techSupport === 'object') cur.techSupport = supportRouting.config(b.techSupport);
  if (b.mineCheck && typeof b.mineCheck === 'object') { const f = +b.mineCheck.from, t = +b.mineCheck.to;
    cur.mineCheck = { enabled: b.mineCheck.enabled !== false, from: Number.isInteger(f) && f >= 0 && f <= 23 ? f : 8, to: Number.isInteger(t) && t >= 1 && t <= 24 ? t : 24 }; }
  if (b.devinReminder && typeof b.devinReminder === 'object') { const d = b.devinReminder; cur.devinReminder = { enabled: d.enabled !== false, to: String(d.to || 'Devin').trim().slice(0, 60) || 'Devin',
    text: String(d.text || '').trim().slice(0, 1000) || "Move anyone who's no longer in the CapCut campaign. Move their CapCut channels to archive.", times: (Array.isArray(d.times) ? d.times : []).map(String).filter(t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)).slice(0, 6) }; }
  if (typeof b.videoApproveTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.videoApproveTime)) cur.videoApproveTime = b.videoApproveTime;
  if (b.pings && typeof b.pings === 'object') { const t = (Array.isArray(b.pings.times) ? b.pings.times : []).map(String).filter(x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x)).slice(0, 6);
    cur.pings = { enabled: b.pings.enabled !== false, times: t.length ? t : PING_DEFAULT.times, allClear: b.pings.allClear !== false }; }
  if (b.texts && typeof b.texts === 'object' && b.texts.alerts && typeof b.texts.alerts === 'object') { cur.texts = { alerts: Object.fromEntries(Object.keys(ALERT_DEFAULT).map(k => [k, b.texts.alerts[k] !== false])) }; }
  // message templates Ty edits on the Calendar page ({campaign} becomes the campaign name)
  if (b.templates && typeof b.templates === 'object') { cur.templates = cur.templates || {};
    for (const k of ['clientCheck', 'weekly']) if (typeof b.templates[k] === 'string') cur.templates[k] = b.templates[k].slice(0, 2000); }
  // which calendar event is each campaign's weekly client call (title text to match), when Ty picks it himself
  if (b.clientCallMatch && typeof b.clientCallMatch === 'object') { cur.clientCallMatch = cur.clientCallMatch || {};
    for (const [k, v] of Object.entries(b.clientCallMatch).slice(0, 20)) if (/^[a-z0-9-]{1,30}$/.test(k)) cur.clientCallMatch[k] = String(v || '').slice(0, 120); }
  writeJson(SETTINGS, cur); res.json(getSettings());
});
app.post('/api/coaches/read', (req,res)=>{
  const {section,ids}=req.body||{}, read=readJson(READ,{});
  const count=markSection(readJson(STATE,null)?.coaches,read,section,ids,new Date().toISOString());
  if(count===null) return res.status(409).json({error:'Messages changed. Refresh and try again.'});
  if(count) writeJson(READ,read);
  res.json({count});
});
app.post('/api/read', (req, res) => {
  const b = req.body || {}, key = String(b.key || '');
  if (!key || key.length > 300) return res.status(400).json({ error: 'key required' });
  const r = readJson(READ, {}), cut = Date.now() - 45 * 864e5;
  for (const k of Object.keys(r)) if (+new Date(r[k].at) < cut) delete r[k]; // forget marks after 45 days
  if (b.read === false) delete r[key];
  else {
    r[key] = { at: new Date().toISOString(), label: String(b.label || '').slice(0, 120) };
    // For a creator waiting in a channel, the click counts as the reply: the portal times the response from the
    // creator's message (start) to this click, unless a coach answered sooner. last = their latest message at the time.
    const iso = v => { const t = Date.parse(v); return isNaN(t) ? null : new Date(t).toISOString(); };
    if (CAMPS.includes(b.c) && /^\d{15,22}$/.test(String(b.ch || '')) && iso(b.start))
      Object.assign(r[key], { c: b.c, ch: String(b.ch), coach: String(b.coach || '').slice(0, 80), start: iso(b.start), last: iso(b.last) });
  }
  writeJson(READ, r); res.json({ ok: true, read: r });
});
app.post('/api/actions', async (req, res) => {
  const list = Array.isArray(req.body) ? req.body : [req.body], q = getQueue(), out = [];
  for (const a of list) {
    if (!['discord_send', 'rescan', 'audit', 'brief', 'offboard'].includes(a.type)) return res.status(400).json({ error: 'unknown action type' });
    if (a.type === 'offboard') { // "Offboarded <date>" note in their channel, kick from Discord, remove from LaunchPoint (CapCut only; Devin archives channels)
      const st = readJson(STATE, null), c = st && (st.campaigns || []).find(x => x.id === a.campaign), x = c && (c.creators || []).find(y => y.id === a.creatorId);
      const preview = removalPreviews.get(a.creatorId);
      if (restricted(c,x) || list.length !== 1 || !lpMcp.writes() || !preview || preview.previewId !== a.previewId ||
          preview.expires <= Date.now() || preview.programId !== c?.lpId || preview.channelId !== x?.channelId ||
          !x?.channelLinked || preview.creatorName !== x.name)
        return res.status(400).json({error:'Refresh the MCP removal preview'});
      if (a.campaign !== 'capcut' || !x) return res.status(400).json({ error: 'offboarding needs a CapCut creator the portal knows' });
      if (!/^\d{15,22}$/.test(String(x.channelId || '')) || !/^\d{15,22}$/.test(String(c.guildId || '1569756845319520387'))) return res.status(400).json({ error: 'no Discord channel on file for this creator; rescan CapCut first' });
      if (a.text && String(a.text).length > 2000) return res.status(400).json({ error: 'the message is over 2000 characters' });
      if (q.some(y => y.type === 'offboard' && y.creatorId === x.id && ['pending', 'running'].includes(y.status))) return res.status(400).json({ error: x.name + ' is already being offboarded' });
      const chn = (c.discord && c.discord.channels && c.discord.channels[x.channelId]) || {};
      out.push({ id: crypto.randomUUID(), type: 'offboard', removalPreview:{creatorName:x.name,programName:preview.programName}, campaign: 'capcut', creator: x.name, creatorId: x.id, programId: c.lpId || null, channel: x.channel || ('#' + (chn.name || '')), channelId: String(x.channelId), guildId: String(c.guildId || '1569756845319520387'),
        discordName: chn.creatorName || null, discordHandle: x.discordHandle || null, text: String(a.text || '').trim() || null, steps: {}, status: 'pending', createdAt: new Date().toISOString() });
      continue;
    }
    // Sending is only for Ty's own campaigns (CapCut, YRI); every other campaign is oversight.
    if (a.type === 'discord_send' && (!SENDABLE.includes(a.campaign) || (!MINE.includes(a.campaign) && a.live !== true) || !a.channel || !String(a.text || '').trim()))
      return res.status(400).json({ error: 'discord_send needs campaign capcut, yri or coaches, a channel and text' });
    // live = really sent by the Mac Mini (replies). Without it the message only waits in the queue, as bulk messages always have.
    if(a.type==='discord_send'&&MINE.includes(a.campaign)){
      const c=getState().campaigns.find(c=>c.id===a.campaign);
      const matches=c?.creators?.filter(x=>a.channelId?x.channelId===a.channelId:x.channel===a.channel)||[];
      if(suspended(c)||matches.some(x=>restricted(c,x))||(!a.live&&matches.length!==1))return res.status(409).json({error:'Check recipient, role and campaign status.'});
    }
    const live = a.type === 'discord_send' && a.live === true;
    if (live && (!/^\d{15,22}$/.test(String(a.channelId || '')) || !/^\d{15,22}$/.test(String(a.guildId || ''))))
      return res.status(400).json({ error: 'sending needs the Discord server and channel ids; rescan the campaign first' });
    if(live&&a.replyItem!=null){
      const t=replyTarget(a);
      if(list.length!==1||!t||receipts.reserved(a.replyItem)||discordReply.conflict(q,a))
        return res.status(409).json({error:'This conversation changed, is already queued or cannot be verified. Refresh before replying.'});
    }
    if (a.portfolioReply) {
      if(!PASS || !live || list.length!==1 || a.campaign!=='coaches' ||
          !require('./portfolio-sync').verifiedReply(a,readJson(STATE,null)?.coaches,auditCampaigns()))
        return res.status(409).json({error:'Check the current author and channel before replying.'});
    }
    if (live && a.campaign==='coaches' && a.replyItem!=null) {
      if (typeof a.replyItem!=='string' || !/^\d{15,22}$/.test(a.replyItem))
        return res.status(400).json({error:'Invalid Coaches message'});
      if (readJson(STATE,null)?.coaches?.replied?.[a.replyItem] ||
          [...q,...out].some(x=>x.campaign==='coaches' && x.replyItem===a.replyItem &&
          !['cancelled','failed'].includes(x.status)))
        return res.status(409).json({error:'A reply is already queued or sent for this message'});
    }
    if (live && String(a.text).length > 2000) return res.status(400).json({ error: 'Discord messages are limited to 2000 characters' });
    out.push({ id: crypto.randomUUID(), type: a.type, campaign: a.campaign || null, creator: a.creator || null,
      ...(live && /^\d{15,22}$/.test(a.replyItem) ? {replyItem:a.replyItem} : {}),
      channel: a.channel || null, channelId: a.channelId || null, guildId: live ? String(a.guildId) : null, live: live || undefined,
      text: a.text || null, scope: a.scope || null, ...(a.type === 'audit' ? { range: cleanRange(a.range) } : {}), ...(a.type === 'brief' && ['morning', 'evening'].includes(a.mode) ? { mode: a.mode } : {}), status: 'pending', createdAt: new Date().toISOString() });
  }
  // Only fixed scope formats are accepted,
  // and a scope that is already waiting is not queued twice.
  out.forEach(a => { if (a.type === 'rescan' && SCOPE_OK.test(String(a.scope || 'all'))) a.scope = normScope(String(a.scope || 'all')); });
  out.forEach(a => { const w = a.type === 'audit' && q.find(x => x.type === 'audit' && x.status === 'pending'); if (w) w.range = a.range; }); // a waiting audit takes the newest period asked for
  const keep = out.filter(a => a.type === 'offboard' ? true : a.type === 'audit' || a.type === 'brief' ? !q.some(x => x.type === a.type && (x.status === 'pending' || x.status === 'running')) : a.type !== 'rescan' || (SCOPE_OK.test(a.scope || 'all') && !q.some(x => x.type === 'rescan' && ['pending','running'].includes(x.status) && x.scope === (a.scope || 'all'))));
  keep.forEach(a => { if (a.type === 'rescan') a.scope = a.scope || 'all'; });
  // A campaign-only refresh does not need a Mini heartbeat.
  const direct=keep.filter(a=>a.type==='rescan'&&mcpTargets(toParts(a.scope)).length&&!browserParts(toParts(a.scope),true).length);
  for(const a of direct) {
    a.status='running'; a.startedAt=new Date().toISOString();
    a.waitingFor=mcpTargets(toParts(a.scope)).map(k=>'mcp.'+k);
    a.browserParts=[];
  }
  writeJson(QUEUE, q.concat(keep));
  if(direct.length) startMessageChecks(direct);
  for (const a of keep) if (a.type === 'offboard') removalPreviews.delete(a.creatorId);
  if (keep.some(a => a.type === 'rescan' && toParts(a.scope || 'all').some(p => p.startsWith('lp.')))) syncLp();
  res.json({ queued: keep, runner: readJson(RUNNER, {}) });
});
// Clear queue. kind=messages: cancel every waiting message (optionally one campaign's) and drop finished ones from the list.
// kind=scans: cancel waiting rescans (finished scans stay, since they date the data). Anything running is left alone.
app.post('/api/actions/clear', (req, res) => {
  const b = req.body || {}, kind = b.kind === 'scans' ? 'scans' : 'messages', camp = b.campaign ? String(b.campaign) : null, now = new Date().toISOString();
  const mine = a => kind === 'scans' ? a.type === 'rescan' : a.type === 'discord_send' && (!camp || a.campaign === camp);
  let cancelled = 0, removed = 0;
  const q = getQueue().filter(a => {
    if (!mine(a) || a.status === 'running') return true;
    if (a.status === 'pending') { a.status = 'cancelled'; a.finishedAt = now; a.detail = 'cleared'; cancelled++; return kind === 'scans'; }
    if (kind === 'messages') { removed++; return false; }
    return true;
  });
  writeJson(QUEUE, q); res.json({ ok: true, cancelled, removed });
});
// Clear failure alerts from the sidebar (the jobs stay in the history; they just stop being flagged).
app.post('/api/actions/dismiss', (req, res) => {
  const ids = new Set(Array.isArray((req.body || {}).ids) ? req.body.ids.map(String) : []), q = getQueue(); let n = 0;
  q.forEach(a => { if (ids.has(a.id) && a.status === 'failed' && !a.dismissed) { a.dismissed = true; n++; } });
  writeJson(QUEUE, q); res.json({ ok: true, dismissed: n });
});
app.delete('/api/actions/:id', (req, res) => {
  const q = getQueue(), a = q.find(x => x.id === req.params.id);
  if (!a || !(a.status === 'pending' || (a.status === 'running' && a.type === 'audit'))) return res.status(409).json({ error: 'not pending' });
  if (a.status === 'running') { a.detail = 'stopped from the portal'; a.finishedAt = new Date().toISOString(); } // frees the Mac Mini for the next job
  if(a.type==='offboard'){a.finishedAt=new Date().toISOString();a.detail='Cancelled before execution from the portal'}
  a.status = 'cancelled'; writeJson(QUEUE, q); res.json(a);
});
app.use(express.static(path.join(__dirname, 'public')));
// LaunchPoint MCP: pull every 15 minutes (and shortly after start) when a key is set.
async function syncLp() {
  if (!lpMcp.enabled()) return {ok:false};
  try {
    const result = await lpMcp.sync({ dataDir: DATA_DIR, readState: () => readJson(STATE, null), mergeState });
    if (result.errs && !result.errs.capcut) await autoApproveWarmups();
    return result;
  } catch {
    console.error('Launchpoint MCP sync failed');
    return {ok:false};
  } finally {
    await appSync.refresh().catch(()=>console.error('Application cache sync failed'));
  }
}
// Every CapCut sync: approve all warm-up proofs waiting in LaunchPoint's Onboarding tasks (Ty's standing instruction). Logged for the portal.
const APPROVALS = path.join(DATA_DIR, 'approvals.json');
// End of day (default 11:00 PM Chicago): the Mac Mini opens Discord in Chrome and clicks Approve on every video review Ty
// hasn't decided yet in his own CapCut creator channels (his coach category). Never through the LaunchPoint MCP.
// If the Mac Mini is offline at 11, the job waits and runs as soon as it checks in.
const mineCfg = () => { const s = (readJson(SETTINGS, {}) || {}).mineCheck || {}; const from = Number.isInteger(s.from) ? s.from : 0, to = Number.isInteger(s.to) ? s.to : 23;
  const hours = []; for (let h = from; h <= to; h++) hours.push(h % 24); return { enabled: s.enabled !== false, from, to, minute: 13, hours }; };
// Auto welcome: after every scan, Ty's new CapCut creators (channel made in the last 3 days, only the LaunchPoint welcome in it,
// nobody else has said anything) get Ty's welcome, tagged, sent from the Mac Mini. Once per channel.
const WELCOMES = path.join(DATA_DIR, 'welcomes.json');
const WELCOME_TEXT = "Yooo pumped to have you here {tag}\n\nMake sure to check out start here^ and then get your onboarding call booked with me below\n\nhttps://docs.google.com/spreadsheets/d/1krglVJD3PJPJg8gQjrxlkdjdX2rv4HnrpiPG67KPCrU/edit?usp=sharing\n\nlmk if you have any questions 🤝";
const bornAt = id => { try { return Number((BigInt(id) >> 22n) + 1420070400000n); } catch (e) { return 0; } };
// The tag: the creator's Discord mention (their Discord ID from LaunchPoint); without one, their first name (from the
// LaunchPoint name, or from the channel name like #brody-nguyen -> Brody). Never blank.
const chanFirst = v => { const w = String((v && v.name) || '').replace(/^[^a-z0-9]+/i, '').split(/[-_]/)[0]; return w ? w[0].toUpperCase() + w.slice(1) : ''; };
function welcomeText(x, v) { const uid = x && x.discordUserId && /^\d{15,22}$/.test(String(x.discordUserId)) ? String(x.discordUserId) : null;
  return WELCOME_TEXT.replace('{tag}', uid ? `<@${uid}>` : (x && x.name ? String(x.name).split(' ')[0] : chanFirst(v))).replace(/ \n/, '\n'); }
const slugName = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-');
// Find the LaunchPoint creator for a channel: the linked channel first, else the channel name matching their name.
const creatorFor = (c, id, v) => (c.creators || []).find(x => String(x.channelId) === String(id)) || (c.creators || []).find(x => { const s = slugName(x.name), n = String((v && v.name) || ''); return s && (n === s || n.startsWith(s + '-') || n === s.split('-').reverse().join('-')); }) || null;
// ---------- Check-in nudges: after the CapCut scan around each check-in time, Ty's CapCut creators get one nudge each ----------
// No post yesterday (or none in 24h) -> "didn't post yesterday" message. Otherwise, nothing from them in 24h -> "what formats".
// The "didn't post" one takes priority: while it applies, the formats one isn't sent. Neither goes twice within 24 hours
// (counting ones Ty typed himself, which the scan picks up). New creators (in the campaign under 2 days) are left alone.
const NUDGES = path.join(DATA_DIR, 'nudges.json');
const nudgeCfg = () => { const n = (readJson(SETTINGS, {}) || {}).nudges || {};
  return { enabled: n.enabled !== false, exclude: Array.isArray(n.exclude) ? n.exclude : ['Haddie Enderby'] }; }; // Ty: no automated messages to Haddie
// Creators Ty never wants automated messages for (nudges, auto welcome). Matched on name, ignoring case and spaces.
const nkey = t => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const noAuto = (...names) => { const ex = nudgeCfg().exclude.map(nkey).filter(Boolean); return names.some(n => n && ex.some(e => nkey(n) === e || nkey(n).startsWith(e))); };
const NUDGE_TEXT = { nopost: "{tag}, It's showing on my end that you didn't post yesterday. Is this true, or is this a glitch?", formats: 'Hey {tag}, what formats are you going to send over to me today?' };
function checkinNudges(force) {
  if (!nudgeCfg().enabled || capcutStopped()) return 0;
  const st = readJson(STATE, null), c = st && (st.campaigns || []).find(x => x.id === 'capcut'); if (!c) return 0;
  const now = Date.now(); if (!c.discordScannedAt || now - Date.parse(c.discordScannedAt) > 15 * 60000) return 0; // only right after a fresh CapCut scan
  const P = getPings(), slot = force ? 'manual ' + new Date(now).toISOString() : (P.times.map(t => chiAt(t, now)).find(at => now >= at - 30 * 60000 && now < at + 45 * 60000));
  if (!slot) return 0;
  const key = force ? slot : new Date(slot).toISOString(), N = readJson(NUDGES, {}) || {}; N.slots = N.slots || {}; N.sent = N.sent || {};
  if (N.slots[key]) return 0;
  const ch = (c.discord && c.discord.channels) || {}, q = getQueue(), H24 = 864e5, recent = (...ts) => ts.some(t => t && now - Date.parse(t) < H24);
  const sent = [];
  const skip=recipientCheck(c);
  for (const x of (c.creators || [])) {
    if(skip(x))continue;
    if (!/^Ty\b/i.test(x.coach || '') || !x.channelId) continue;
    const id = String(x.channelId), v = ch[id]; if (!v || v.general) continue;
    if (noAuto(x.name, v.name, v.creatorName)) continue;
    // Never a third message in a row: if Ty has already sent 2 since they last wrote or submitted, leave them alone.
    if ((v.staffStreak || 0) >= 2) continue;
    if ((x.joinedAt && now - +new Date(x.joinedAt) < 2 * H24) || now - bornAt(id) < 2 * H24) continue; // brand new: the welcome covers them
    if (q.some(a => a.channelId === id && ['pending', 'running'].includes(a.status) && (a.type === 'discord_send' || a.type === 'offboard'))) continue;
    const S = N.sent[id] || {};
    // Only for creators who have made their first post: someone who hasn't posted yet gets the formats nudge instead.
    const hasPosted = !!(x.everPosted || x.lastPostAt || x.firstPostAt || x.postsAllTime > 0);
    const noPost = hasPosted && x.postsYesterday === 0; // the message says "yesterday", so only when LaunchPoint shows 0 posts yesterday
    // "What formats" only if they haven't messaged Ty or submitted a draft yet today (Chicago day)
    const dayStart = chiAt('00:00', now), active = [v.lastCreatorMsgAt, v.lastSubmitAt].some(t => t && Date.parse(t) >= dayStart);
    const quiet = !active;
    let kind = null;
    if (noPost) { if (!recent(S.nopost, v.tyNoPostAt)) kind = 'nopost'; } // while it applies, it replaces the formats nudge
    else if (quiet && !recent(S.formats, v.tyFormatsAt)) kind = 'formats';
    if (!kind) continue;
    const uid = x.discordUserId && /^\d{15,22}$/.test(String(x.discordUserId)) ? String(x.discordUserId) : null;
    const tag = uid ? `<@${uid}>` : '@' + String(x.name || v.name).split(' ')[0];
    q.push({ id: crypto.randomUUID(), type: 'discord_send', campaign: 'capcut', creator: x.name, channel: '#' + v.name, channelId: id, guildId: String(c.guildId || '1569756845319520387'), live: true,
      text: NUDGE_TEXT[kind].replace('{tag}', tag), source: kind === 'nopost' ? "check-in: didn't post" : 'check-in: formats', status: 'pending', createdAt: new Date().toISOString() });
    N.sent[id] = { ...S, [kind]: new Date().toISOString() }; sent.push({ creator: x.name, kind, channelId: id });
  }
  N.slots[key] = { at: new Date().toISOString(), sent };
  for (const k of Object.keys(N.slots)) if (now - Date.parse(N.slots[k].at) > 7 * H24) delete N.slots[k];
  if (sent.length) writeJson(QUEUE, q);
  writeJson(NUDGES, N); console.log(`check-in nudges: ${sent.length}`); return sent.length;
}
function nudgeSummary(within = 2 * 36e5) { const N = readJson(NUDGES, {}) || {}, L = Object.values(N.slots || {}).filter(s => Date.now() - Date.parse(s.at) < within).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  if (!L || !L.sent.length) return ''; const np = L.sent.filter(s => s.kind === 'nopost').map(s => s.creator), fm = L.sent.filter(s => s.kind === 'formats').map(s => s.creator);
  return `\nNudged ${L.sent.length} creator${L.sent.length > 1 ? 's' : ''} in Discord:` + (np.length ? `\n• Didn't post (${np.length}): ${np.join(', ')}` : '') + (fm.length ? `\n• Formats today (${fm.length}): ${fm.join(', ')}` : '') + '\nReplies will show up on the portal.'; }
function autoWelcome() {
  const set = readJson(SETTINGS, {}) || {}; if (set.autoWelcome === false || capcutStopped()) return 0;
  const st = readJson(STATE, null), c = st && (st.campaigns || []).find(x => x.id === 'capcut'), ch = (c && c.discord && c.discord.channels) || {}; if (!c) return 0;
  const sent = readJson(WELCOMES, {}), q = getQueue(), now = Date.now(), byCh = Object.fromEntries((c.creators || []).filter(x => x.channelId).map(x => [String(x.channelId), x]));
  let n = 0;
  for (const [id, v] of Object.entries(ch)) {
    if (n >= 10 || v.general || !/^Ty\b/i.test(v.coach || '')) continue;
    if (now - bornAt(id) > 3 * 864e5 || !v.firstMsgAt || v.lastCreatorMsgAt || v.lastStaffMsgAt) continue; // new, the welcome is there, nobody has spoken
    // "could not type the message" was a bug in the send script (a tagged name broke the check), so those don't count as tries
    const prev = q.filter(a => a.type === 'discord_send' && a.channelId === id && a.status !== 'cancelled' && !(a.status === 'failed' && /could not type the message/.test(a.detail || '')));
    // a welcome that failed on the Mac Mini is tried again on the next scan (up to 3 tries) while the channel is still quiet
    const typo = q.some(a => a.type === 'discord_send' && a.channelId === id && a.status === 'failed' && /could not type the message/.test(a.detail || ''));
    if (prev.some(a => a.status !== 'failed') || prev.length >= 3 || (sent[id] && !prev.length && !typo)) continue;
    const x = byCh[id] || creatorFor(c, id, v);
    if(x&&restricted(c,x))continue;
    if (noAuto(x && x.name, v.name)) continue;
    q.push({ id: crypto.randomUUID(), type: 'discord_send', campaign: 'capcut', creator: x ? x.name : v.name, channel: '#' + v.name, channelId: id, guildId: String(c.guildId || '1569756845319520387'), live: true,
      text: welcomeText(x, v), source: 'auto welcome', status: 'pending', createdAt: new Date().toISOString() });
    sent[id] = { at: new Date().toISOString(), creator: x ? x.name : v.name, tagged: !!(x && x.discordUserId), tries: prev.length + 1 }; n++;
  }
  if (n) { writeJson(QUEUE, q); writeJson(WELCOMES, sent); console.log(`auto welcome: queued ${n}`); }
  return n;
}
// Why each CapCut channel made in the last 3 days did or didn't get the auto welcome (shown in the portal).
function welcomeStatus() {
  const st = readJson(STATE, null), c = st && (st.campaigns || []).find(x => x.id === 'capcut'); if (!c) return [];
  const ch = (c.discord && c.discord.channels) || {}, q = getQueue(), sent = readJson(WELCOMES, {}), off = (readJson(SETTINGS, {}) || {}).autoWelcome === false, now = Date.now();
  return Object.entries(ch).filter(([id, v]) => !v.general && /^\d{15,22}$/.test(id) && now - bornAt(id) <= 3 * 864e5).map(([id, v]) => {
    const s = q.filter(a => a.type === 'discord_send' && a.channelId === id && a.source === 'auto welcome').slice(-1)[0], mine = /^Ty\b/i.test(v.coach || '');
    let k, why;
    if (s && s.status === 'done') { k = 'ok'; why = 'Welcome sent ' + new Date(s.finishedAt || s.createdAt).toISOString(); }
    else if (s && (s.status === 'pending' || s.status === 'running')) { k = 'busy'; why = s.status === 'running' ? 'Sending now on the Mac Mini' : 'Queued: goes out when the Mac Mini is free'; }
    else if (s && s.status === 'failed') { k = 'bad'; why = 'Send failed on the Mac Mini: ' + String(s.detail || '').slice(0, 140) + (q.filter(a => a.type === 'discord_send' && a.channelId === id).length < 3 ? ' (tries again after the next scan)' : ' (gave up after 3 tries)'); }
    else if (off) { k = 'skip'; why = 'Auto welcome is turned off in Settings'; }
    else if (!mine) { k = 'skip'; why = 'Not in your category' + (v.coach ? ' (coach: ' + v.coach + ')' : ''); }
    else if (v.lastCreatorMsgAt || v.lastStaffMsgAt) { k = 'skip'; why = v.lastStaffMsgAt ? 'Skipped: ' + (v.lastStaffBy || 'staff') + ' already wrote in the channel' : 'Skipped: the creator already wrote in the channel'; }
    else if (!v.firstMsgAt) { k = 'bad'; why = "Scan didn't read any messages in this channel yet"; }
    else if (sent[id]) { k = 'bad'; why = 'Queued earlier but the send is no longer in the queue'; }
    else { k = 'busy'; why = 'Due on the next scan'; }
    return { channelId: id, name: v.name, coach: v.coach || '', born: new Date(bornAt(id)).toISOString(), k, why };
  }).sort((a, b) => Date.parse(b.born) - Date.parse(a.born)).slice(0, 40);
}
const VAPPR = path.join(DATA_DIR, 'video-approvals.json');
// Slack reminders (default: DM Devin at 12 PM, 6 PM and midnight Chicago to archive channels of people no longer on the campaign).
// Sent by the Mac Mini in Slack in Chrome. Each time slot is queued once; if the Mac Mini is busy it goes out as soon as it's free.
const SLACKLOG = path.join(DATA_DIR, 'slack-reminders.json');
const remindCfg = () => { const s = (readJson(SETTINGS, {}) || {}).devinReminder || {};
  if (s.text === "Move anyone who's no longer in the campaign. Move their channels to archive.") s.text = '';
  return { enabled: s.enabled !== false, to: String(s.to || 'Devin').slice(0, 60), text: String(s.text || "Move anyone who's no longer in the CapCut campaign. Move their CapCut channels to archive.").slice(0, 1000),
    times: (Array.isArray(s.times) ? s.times : ['12:00', '18:00', '00:00']).filter(t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)).slice(0, 6) }; };
// Support always goes to the public channel, including jobs queued before the change.
const SUPPORT = path.join(DATA_DIR, 'support.json');
const supportCfg = () => supportRouting.config(readJson(SETTINGS, {})?.techSupport);
const supItem = x => ({ id: String(x.id).slice(0, 80), channelId: String(x.channelId || '').slice(0, 25), messageId: x.messageId ? String(x.messageId).slice(0, 25) : null, channel: String(x.channel || '').slice(0, 80),
  category: String(x.category || '').slice(0, 80), author: String(x.author || '').slice(0, 80), at: String(x.at || ''), text: String(x.text || '').slice(0, 800), url: /^https:\/\/discord\.com\/channels\/[\d/]+$/.test(String(x.url || '')) ? String(x.url) : null });
function queueSupport(list) {
  const C = supportCfg(); if (!C.enabled || !Array.isArray(list)) return 0;
  const S = readJson(SUPPORT, {}) || {}; S.seen = S.seen || {}; const now = Date.now();
  if (!S.since) S.since = new Date(now - 2 * 36e5).toISOString(); // first run: nothing older than 2 hours (no backlog dump on Devin)
  const q = getQueue(), open = q.find(a => a.type === 'tech_support' && a.status === 'pending' && !a.test && a.source!=='manual' && (a.items || []).length < 10);
  const fresh = list.filter(x => x && x.id && x.url && !S.seen[x.id] && Date.parse(x.at) >= Date.parse(S.since) && now - Date.parse(x.at) < 24 * 36e5).slice(0, Math.min(8, 10 - (open?.items?.length || 0))).map(supItem);
  if (fresh.length) {
    if (open) { open.to = C.to; open.items = (open.items || []).concat(fresh).slice(0, 10); }
    else q.push({ id: crypto.randomUUID(), type: 'tech_support', source: 'scan', to: C.to, items: fresh, status: 'pending', createdAt: new Date().toISOString() });
    fresh.forEach(x => { S.seen[x.id] = { at: new Date().toISOString(), status: 'queued', tries: ((S.seen[x.id] || {}).tries || 0) + 1 }; });
    writeJson(QUEUE, q);
  }
  for (const [k, v] of Object.entries(S.seen)) if (now - Date.parse(v.at) > 14 * 864e5) delete S.seen[k];
  writeJson(SUPPORT, S); return fresh.length;
}
function supportInfo() { const S = readJson(SUPPORT, {}) || {}, q = getQueue().filter(a => a.type === 'tech_support');
  return { devin:S.devin||{}, cfg: supportCfg(), log: (S.log || []).slice(0, 25), lastTest: S.lastTest || null, connector: S.connector || null, job: q.slice(-1)[0] || null }; }
app.post('/api/capcut/pause', (req, res) => {
  const paused = !!(req.body || {}).paused, cur = readJson(SETTINGS, {}) || {}; cur.capcutPause = { paused, at: new Date().toISOString() }; writeJson(SETTINGS, cur);
  let cancelled = 0;
  if (paused) { // anything automated that hasn't gone out yet is cancelled (and can go again after you press play)
    const q = getQueue(), W = readJson(WELCOMES, {}), N = readJson(NUDGES, {}) || {}; N.sent = N.sent || {};
    for (const a of q) { if (a.status !== 'pending') continue;
      const welcome = a.type === 'discord_send' && a.source === 'auto welcome', nudge = a.type === 'discord_send' && /^check-in:/.test(a.source || ''), appr = a.type === 'approve_videos' && a.source !== 'pressed Approve now';
      if (!welcome && !nudge && !appr) continue;
      a.status = 'cancelled'; a.detail = 'CapCut automations paused'; a.finishedAt = new Date().toISOString(); cancelled++;
      if (welcome) delete W[a.channelId];
      if (nudge && N.sent[a.channelId]) delete N.sent[a.channelId][/didn't post/.test(a.source) ? 'nopost' : 'formats']; }
    writeJson(QUEUE, q); writeJson(WELCOMES, W); writeJson(NUDGES, N); }
  console.log(`capcut automations ${paused ? 'paused' : 'resumed'}${cancelled ? ', cancelled ' + cancelled : ''}`);
  res.json({ ok: true, paused, cancelled });
});
app.post('/api/coaches/devin',(req,res)=>{
  if(!req.is('application/json')||req.body?.confirm!==true) return res.sendStatus(400);
  const state=readJson(SUPPORT,{}),queue=getQueue();
  const status=devin.request(readJson(STATE,null)?.coaches,req.body.messageId,queue,state,new Date().toISOString());
  if(!status)return res.status(404).json({error:'Coaches message no longer available'});
  writeJson(QUEUE,queue);
  writeJson(SUPPORT,state);
  res.json({status});
});
app.post('/api/support/test', (req, res) => {
  const q = getQueue(); if (q.some(a => a.type === 'tech_support' && ['pending', 'running'].includes(a.status))) return res.status(409).json({ error: 'a tech support run is already waiting or running' });
  const b = req.body || {}, test = { category: String(b.category || 'Astrocade').slice(0, 60), channel: String(b.channel || 'general').replace(/^#/, '').slice(0, 60), days: 7 };
  q.push({ id: crypto.randomUUID(), type: 'tech_support', source: 'test', to: supportCfg().to, items: [], test, status: 'pending', createdAt: new Date().toISOString() }); writeJson(QUEUE, q); res.json({ queued: true });
});
function queueSlackReminder(source) { const C = remindCfg(), q = getQueue();
  if (q.some(a => a.type === 'slack_msg' && ['pending', 'running'].includes(a.status))) return { error: 'one is already waiting to go out' };
  q.push({ id: crypto.randomUUID(), type: 'slack_msg', source, to: C.to, text: C.text, status: 'pending', createdAt: new Date().toISOString() }); writeJson(QUEUE, q); return { queued: true }; }
setInterval(() => { const C = remindCfg(); if (!C.enabled) return; const rn = readJson(RUNNER, {}), now = Date.now(); rn.remindSlots = rn.remindSlots || {}; let changed = false;
  for (const t of C.times) { let at = chiAt(t, now); if (at > now) at = chiAt(t, now - 864e5); const key = t + '@' + new Date(at).toISOString();
    if (now - at < 2 * 36e5 && !rn.remindSlots[key]) { rn.remindSlots[key] = new Date().toISOString(); changed = true; queueSlackReminder(t === '00:00' ? 'midnight' : t); } }
  for (const k of Object.keys(rn.remindSlots)) if (now - Date.parse(rn.remindSlots[k]) > 3 * 864e5) { delete rn.remindSlots[k]; changed = true; }
  if (changed) writeJson(RUNNER, rn); }, 60000);
const vapprCfg = () => { const s = readJson(SETTINGS, {}) || {}; return { enabled: s.autoApproveVideos !== false, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(s.videoApproveTime || '') ? s.videoApproveTime : '23:00' }; };
function tyChannels() {
  const st = readJson(STATE, null), c = st && (st.campaigns || []).find(x => x.id === 'capcut'), ch = (c && c.discord && c.discord.channels) || {};
  return { guildId: String((c && c.guildId) || '1569756845319520387'), channels: Object.entries(ch).filter(([id, v]) => !v.general && /^Ty\b/i.test(v.coach || '') && /^\d{15,22}$/.test(id)).map(([id, v]) => ({ id, name: v.name })) };
}
function queueVideoApprovals(source) {
  if(capcutStopped(source))return {error:'CapCut is paused or unavailable'};
  const q = getQueue();
  if (q.some(a => a.type === 'approve_videos' && ['pending', 'running'].includes(a.status))) return { error: 'already queued' };
  const t = tyChannels(); if (!t.channels.length) return { error: 'no channels for your creators yet: run a CapCut Discord scan first' };
  q.push({ id: crypto.randomUUID(), type: 'approve_videos', source, guildId: t.guildId, channels: t.channels, status: 'pending', createdAt: new Date().toISOString() });
  writeJson(QUEUE, q); return { queued: true, channels: t.channels.length };
}
setInterval(() => { const cfg = vapprCfg(); if (!cfg.enabled || ccPaused()) return; const rn = readJson(RUNNER, {}), at = chiAt(cfg.time), now = Date.now();
  // the "day" the run belongs to: today's slot, or yesterday's slot while still before 2 AM
  const slot = now >= at ? at : chiAt(cfg.time, now - 864e5), key = new Date(slot).toISOString();
  if (now >= slot && now - slot < Math.max(0, (chiAt('23:59', slot) + 2 * 36e5 + 60000) - slot) && rn.lastVideoApprove !== key) { rn.lastVideoApprove = key; writeJson(RUNNER, rn); queueVideoApprovals('11 PM run'); } }, 60000);
// Application queues for every campaign, after each LaunchPoint sync (every 15 minutes).
const APPS = path.join(DATA_DIR, 'applications.json');
const appSync=require('./application-sync').applicationSync({
  lp:lpMcp,load:()=>readJson(APPS,{})||{},save:data=>writeJson(APPS,data),
  programs:()=>{
    const campaigns=readJson(STATE,null)?.campaigns||[];
    return lpMcp.programs().filter(p=>campaigns.some(c=>c.id===p.cid && c.lpId===p.id));
  }
});
// Mini mode refreshes after analytics. Avoid extra CLI calls every 30 seconds.
if(!mini)setInterval(()=>appSync.counts().catch(()=>console.error('Application counts unavailable')),30000);
let apBusy = false;
async function autoApproveWarmups() {
  const set = readJson(SETTINGS, {}) || {}; if (!lpMcp.writes() || set.autoApproveWarmups === false || apBusy || capcutStopped()) return;
  const st = readJson(STATE, null), c = st && (st.campaigns || []).find(x => x.id === 'capcut'); if (!c || !c.lpId) return;
  apBusy = true;
  try {
    const res = await lpMcp.approveWarmups(c.lpId), log = readJson(APPROVALS, { items: [] }), byId = Object.fromEntries((c.creators || []).map(x => [x.id, x.name]));
    log.checkedAt = new Date().toISOString(); log.error = null;
    if (res.length) { log.items = res.map(r => ({ ...r, creator: byId[r.creatorId] || r.username || 'Unknown', at: log.checkedAt })).concat(log.items || []).slice(0, 200);
      console.log(`warm-ups: approved ${res.filter(r => r.ok).length} of ${res.length} on CapCut`); }
    writeJson(APPROVALS, log);
  } catch (e) { const log = readJson(APPROVALS, { items: [] }); log.checkedAt = new Date().toISOString(); log.error = String(e.message || e).slice(0, 200); writeJson(APPROVALS, log); }
  finally { apBusy = false; }
}
setTimeout(syncLp, 5000); setInterval(syncLp, 15 * 60000); console.log(lpMcp.enabled() ? 'LaunchPoint MCP sync on' : 'Launchpoint MCP not configured');
app.post('/api/lp-sync', async (req, res) => { if (!lpMcp.enabled()) return res.status(400).json({ error: 'Launchpoint MCP is not set on the server' }); res.json(await syncLp()); });
app.listen(process.env.PORT || 3000, () => console.log('gigacm-portal up'));
