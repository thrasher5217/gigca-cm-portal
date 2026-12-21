// A read-only view on top of the last Discord audit. Never feeds automation jobs.
const INTERVAL = 300000;
// A full scan can take 35 minutes. An individual channel may be read near its start.
const AUDIT_OVERLAP = 40*60000;
const acknowledgment = /^(?:ok(?:ay)?|okk+|k+|bet|thanks?(?: you)?|thank u|tysm|ty|got it|gotcha|sounds good|will do|no worries|noted|understood|appreciate it|perfect|awesome|cool|great|yep|yup|on it|👍|🙏|❤️|🔥|💪)[\s!.,👍🙏❤️🔥💪]*$/iu;
const validId = id => typeof id === 'string' && /^\d{15,22}$/.test(id);
// Coach mentions: a coach tags the owner with <@id> or <@!id>. Quoted lines and code are examples, not tags.
const MENTION_DAYS = 7;
function tagsOwner(text, owner) {
  if (!validId(owner)) return false;
  const plain = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ')
    .split('\n').filter(line => !/^\s*>/.test(line)).join('\n');
  return plain.includes('<@'+owner+'>') || plain.includes('<@!'+owner+'>');
}
// coaches: Map of Discord id -> name. Without a list, any non-creator with a Launchpoint account counts as staff.
function coachMentions({ messages, owner, coaches, creatorDiscord, channelName, campaignId, now }) {
  if (!validId(owner)) return null;
  const since = now - MENTION_DAYS*86400000, open = new Map(), out = [];
  const isCoach = m => validId(m.discord) && m.discord !== owner &&
    (coaches.size ? coaches.has(m.discord) : !!m.author && !creatorDiscord.has(m.discord));
  for (const m of [...messages].sort((a,b)=>a.t-b.t)) {
    if (m.discord === owner) {
      for (const x of open.get(m.channel) || []) { x.answered = true; x.answeredAt = new Date(m.t).toISOString(); }
      open.delete(m.channel);
      continue;
    }
    if (m.t < since || !isCoach(m) || !tagsOwner(m.text, owner)) continue;
    const x = { id:campaignId+'-cm-'+m.id, messageId:m.id, channelId:m.channel, channel:'#'+(channelName(m.channel)||m.channel),
      coach:coaches.get(m.discord) || 'Staff', coachDiscordId:m.discord, at:new Date(m.t).toISOString(),
      text:m.text.split('<@!'+owner+'>').join('@you').split('<@'+owner+'>').join('@you').slice(0, 600), answered:false, answeredAt:null };
    out.push(x);
    open.set(m.channel, [...(open.get(m.channel) || []), x]);
  }
  for (const x of out) x.waitingMin = x.answered ? 0 : Math.round((now-Date.parse(x.at))/60000);
  return out.reverse();
}

async function activity(call, campaignId, from, to, limit) {
  const messages = new Map();
  let guild, offset = 0;
  for (let page = 0; page < 300; page++) {
    const r = await call('internal_dashboard_list_discord_activity', {
      campaignId, activity:'messages', from:new Date(from).toISOString(),
      to:new Date(to).toISOString(), limit, offset
    });
    if (!r.connected || r.campaignId !== campaignId || !validId(r.guildId) ||
        (guild && guild !== r.guildId) || !Array.isArray(r.rows)) throw Error('Invalid campaign response');
    guild = r.guildId;
    for (const m of r.rows) {
      const t = Date.parse(m.sentAt);
      if (!validId(m.messageId) || !validId(m.channelId) || !Number.isFinite(t) || t < from || t > to)
        throw Error('Invalid Discord message');
      messages.set(m.messageId, { id:m.messageId, channel:m.channelId, t, author:m.authorUid,
        discord:m.discordUserId, text:m.deletedAt ? '' : String(m.content || '').slice(0, 2000) });
    }
    if (r.nextOffset === null) return { guild, messages };
    if (!Number.isInteger(r.nextOffset) || r.nextOffset <= offset) throw Error('Invalid Discord page');
    offset = r.nextOffset;
  }
  throw Error('Incomplete Discord window');
}

function campaignMessages({ call, programs, active, pageSize=100, auditAt = () => 0, now = Date.now, owner = null, coaches = new Map() }) {
  const cache = new Map(), failures = new Set();
  const running = new Map();
  async function poll(only) {
    let ok = false;
    for (const {cid,id} of programs) {
      if (only && cid !== only) continue;
      if (!active(cid)) { cache.delete(cid); failures.delete(cid); continue; }
      if (!running.has(cid)) running.set(cid, refresh(cid,id).finally(()=>running.delete(cid)));
      ok = await running.get(cid);
    }
    return only ? ok : undefined;
  }
  async function refresh(cid,id) {
    const to = now(), old = cache.get(cid);
    const audit = Math.max(0,auditAt(cid)-AUDIT_OVERLAP);
    const from = Math.max(audit || to-24*3600000, old ? old.to-INTERVAL : 0, to-30*86400000);
    try {
      const next = await activity(call, id, from, to, pageSize);
      if (old && old.guild !== next.guild) throw Error('Server changed');
      // Replace the overlap, including edits and deletions. Retain unanswered threads and staff replies until the next audit.
      for (const [k,m] of old?.messages || []) {
        if (m.t < from && m.t > Math.max(audit,to-30*86400000)) next.messages.set(k,m);
      }
      // Oldest time this cache fully covers: the new window, extended by retained messages down to the retention floor.
      const covered = old?.covered !== undefined ? Math.max(Math.min(from, old.covered), audit, to-30*86400000) : from;
      cache.set(cid, {...next, id, to, covered});
      failures.delete(cid);
    } catch { failures.add(cid); }
    return !failures.has(cid);
  }

  function view(state) {
    if (state.sample) return state;
    const status = {};
    const campaigns = state.campaigns.map(c => {
      const data = cache.get(c.id);
      if (!active(c.id)) return c;
      if (failures.has(c.id)) status[c.id] = 'failed';
      if (!data) return c;
      if (data.id !== c.lpId || (c.guildId && c.guildId !== data.guild)) {
        status[c.id] = 'stale or mismatched';
        return c;
      }
      status[c.id] ||= now()-data.to > 3*INTERVAL ? 'stale' : 'ok';
      const staff = new Set((c.creators||[]).map(x=>x.lpCoachId).filter(Boolean));
      // Messages carry Discord ids and account uids, not LaunchPoint coach ids. In a creator's own channel, anyone who is
      // not one of this campaign's creators (by Discord id) is Ty or a coach.
      const creatorDiscord = new Set((c.creators||[]).map(x=>x.discordUserId).filter(Boolean));
      const isStaff = (m, creator, x) => (m.author && staff.has(m.author)) || (!creator && x.discordUserId && validId(m.discord) && !creatorDiscord.has(m.discord));
      const byChannel = new Map(), channels = {...c.discord?.channels};
      for (const x of c.creators || []) {
        if (x.channelLinked && validId(x.channelId))
          byChannel.set(x.channelId, byChannel.has(x.channelId) ? null : x);
      }
      const pending = new Map((c.unanswered || []).map(u=>[u.channelId,u]));
      const baseline = Math.max(0,(Date.parse(c.discordScannedAt)||0)-AUDIT_OVERLAP);
      for (const m of [...data.messages.values()].sort((a,b)=>a.t-b.t)) {
        const x = byChannel.get(m.channel), ch = channels[m.channel] || {}, prior = pending.get(m.channel);
        if (!x || ch.general || !m.text.trim() ||
            m.t <= Math.max(baseline, Date.parse(ch.lastCreatorMsgAt)||0, Date.parse(ch.lastStaffMsgAt)||0, Date.parse(prior?.lastAt)||0)) continue;
        const creator = (m.author && m.author === x.id) || (m.discord && m.discord === x.discordUserId);
        if (creator && m.author && staff.has(m.author)) continue;
        if (creator) {
          if (acknowledgment.test(m.text.trim())) {
            channels[m.channel] = {...ch,coach:ch.coach||x.coach,lastCreatorMsgAt:new Date(m.t).toISOString()};
            continue;
          }
          const start = prior?.startAt || prior?.lastAt || new Date(m.t).toISOString();
          pending.set(m.channel, { id:m.channel+'-'+m.t, channelId:m.channel, messageId:m.id,
            creator:x.name, creatorId:x.id, coach:x.lpCoach||x.coach, channel:x.channel||'#'+(ch.name||m.channel),
            startAt:start, lastAt:new Date(m.t).toISOString(), waitingMin:Math.round((now()-Date.parse(start))/60000),
            message:[prior?.message,m.text].filter(Boolean).join('\n').slice(-2000),
            context:ch.lastStaffText||prior?.context||'', source:'mcp' });
          channels[m.channel] = {...ch,coach:ch.coach||x.coach,lastCreatorMsgAt:new Date(m.t).toISOString()};
        } else if (isStaff(m, creator, x)) {
          pending.delete(m.channel);
          channels[m.channel] = {...ch,coach:ch.coach||x.coach,lastStaffMsgAt:new Date(m.t).toISOString(),lastStaffText:m.text};
        }
      }
      const mentions = coachMentions({ messages:data.messages.values(), owner, coaches, creatorDiscord,
        channelName:id => channels[id]?.name || byChannel.get(id)?.channel?.replace(/^#/, ''), campaignId:c.id, now:now() });
      const mentionMeta = mentions ? {coachMentionsFrom:new Date(Math.max(data.covered ?? data.to, now()-MENTION_DAYS*86400000)).toISOString(),
        coachMentionsSync:status[c.id]} : {};
      return {...c, guildId:data.guild, messageCheckedAt:new Date(data.to).toISOString(),
        unanswered:[...pending.values()], discord:{...c.discord,channels}, ...(mentions ? {coachMentions:mentions, ...mentionMeta} : {})};
    });
    return {...state,campaigns,messageSync:status};
  }
  function current(c) {
    const data = cache.get(c.id);
    return !!(active(c.id) && data && !failures.has(c.id) && now()-data.to < 2*INTERVAL &&
      data.id === c.lpId && (!c.guildId || c.guildId === data.guild) &&
      c.creators?.some(x=>x.channelLinked && validId(x.channelId)));
  }
  return { poll, view, current };
}
module.exports = { campaignMessages, tagsOwner, INTERVAL };
