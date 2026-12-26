// A read-only view on top of the last Discord audit. Never feeds automation jobs.
const activityCampaigns = new Set(['stash','atria','astrocade']);
const activityWindow = 24*3600000;
const INTERVAL = 300000;
// A full scan can take 35 minutes. An individual channel may be read near its start.
const AUDIT_OVERLAP = 40*60000;
const acknowledgment = /^(?:ok(?:ay)?|okk+|k+|bet|thanks?(?: you)?|thank u|tysm|ty|got it|gotcha|sounds good|will do|no worries|noted|understood|appreciate it|perfect|awesome|cool|great|yep|yup|on it|👍|🙏|❤️|🔥|💪)[\s!.,👍🙏❤️🔥💪]*$/iu;
const launchpointBot='1516872874512613446';
const tyDiscord='582823252120829958';
const validId = id => typeof id === 'string' && /^\d{15,22}$/.test(id);

async function activity(call, campaignId, from, to, limit, first) {
  const messages = new Map();
  let guild, offset = 0;
  for (let page = 0; page < 300; page++) {
    const r = page===0 && first ? first : await call('internal_dashboard_list_discord_activity', {
      campaignId, activity:'messages', from:new Date(from).toISOString(),
      to:new Date(to).toISOString(), limit, offset
    });
    if (r.answerLimit || !r.connected || r.campaignId !== campaignId || !validId(r.guildId) ||
        (guild && guild !== r.guildId) || !Array.isArray(r.rows)) throw Error('Invalid campaign response');
    guild = r.guildId;
    for (const m of r.rows) {
      const t = Date.parse(m.sentAt);
      if (!validId(m.messageId) || !validId(m.channelId) || !Number.isFinite(t) || t < from || t > to)
        throw Error('Invalid Discord message');
      messages.set(m.messageId, { id:m.messageId, channel:m.channelId, t, author:m.authorUid,
        discord:m.discordUserId, replyTo:m.replyToMessageId, bot:m.authorIsBot===true, deleted:!!m.deletedAt, text:m.deletedAt ? '' : String(m.content || '').slice(0, 2000) });
    }
    if (r.nextOffset == null) return { guild, messages };
    if (!Number.isInteger(r.nextOffset) || !r.rows.length || r.nextOffset !== offset+r.rows.length) throw Error('Invalid Discord page');
    offset = r.nextOffset;
  }
  throw Error('Incomplete Discord window');
}

function campaignMessages({ call, programs, active, batch=()=>false, answered=()=>{}, pageSize=100, auditAt = () => 0, now = Date.now }) {
  const cache = new Map(), failures = new Set();
  const running = new Map();
  let scheduled;
  function poll(only,end=now()) {
    if(!only&&batch())return scheduled ||= grouped(end).finally(()=>{scheduled=null});
    return single(only);
  }
  async function grouped(to){
    const targets=programs.filter(({cid})=>{
      if(active(cid))return !running.has(cid);
      cache.delete(cid); failures.delete(cid); return false;
    });
    for(let i=0;i<targets.length;i+=20){
      const group=targets.slice(i,i+20);
      const from=Math.max(to-30*86400000,Math.min(...group.map(({cid})=>cache.has(cid)?cache.get(cid).to-10000:Math.min(to-activityWindow,(auditAt(cid)||to)-AUDIT_OVERLAP))));
      const args={campaignIds:group.map(p=>p.id),activity:'messages',from:new Date(from).toISOString(),to:new Date(to).toISOString(),limit:to-from>2*INTERVAL?4:Math.min(20,pageSize),offset:0};
      // Share the initial request. Each campaign owns its own pagination and checkpoint.
      const base=call('internal_dashboard_list_discord_activity',args).then(result=>{
        if(result.answerLimit&&args.limit>4)return call('internal_dashboard_list_discord_activity',{...args,limit:4});
        return result;
      }).catch(error=>{
        // Do not amplify a quota or access failure across the whole roster.
        if([401,403,429].includes(error.status))throw error;
        return {items:[]};
      });
      const tasks=group.map(({cid,id})=>{
        const task=(async()=>{
          try{
            const result=await base;
            const hits=result.items?.filter(x=>x.id===id);
            // A capped batch can omit one member. Retry only that campaign with
            // the same time window, never advance on a gap.
            const first=!result.answerLimit&&hits?.length===1&&hits[0].state==='available'&&hits[0].value;
            if(first&&!first.answerLimit)await refresh(cid,id,{to,from,first});
            else await refresh(cid,id,{to,from});
          }catch{failures.add(cid)}
          return !failures.has(cid);
        })();
        running.set(cid,task);
        return task.finally(()=>{if(running.get(cid)===task)running.delete(cid)});
      });
      await Promise.all(tasks);
    }
  }
  async function single(only) {
    let ok = false;
    for (const {cid,id} of programs) {
      if (only && cid !== only) continue;
      if (!active(cid)) { cache.delete(cid); failures.delete(cid); continue; }
      if (!running.has(cid)) running.set(cid, refresh(cid,id).finally(()=>running.delete(cid)));
      ok = await running.get(cid);
    }
    return only ? ok : undefined;
  }
  async function refresh(cid,id,window) {
    const to = window?.to??now(), old = cache.get(cid);
    const overlap = Math.max(0,auditAt(cid)-AUDIT_OVERLAP);
    const audit = activityCampaigns.has(cid) ? Math.min(overlap,to-activityWindow) : overlap;
    const from = window?.from??Math.max(audit || to-24*3600000, old ? old.to-INTERVAL : 0, to-30*86400000);
    try {
      const next = await activity(call, id, from, to, pageSize,window?.first);
      if(cache.get(cid)?.to>to||!active(cid))return false;
      if (old && old.guild !== next.guild) throw Error('Server changed');
      // Replace the overlap, including edits and deletions. Retain unanswered threads and staff replies until the next audit.
      for (const [k,m] of old?.messages || []) {
        if (m.t < from && m.t > Math.max(audit,to-30*86400000)) next.messages.set(k,m);
      }
      for(const m of next.messages.values())if(m.t>=from&&m.discord===tyDiscord&&!m.deleted&&m.replyTo)
        answered(next.guild,m.channel,m.replyTo);
      cache.set(cid, {...next, id, to});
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
      const isStaff = (m, creator, x) => (c.id==='capcut' && m.discord===tyDiscord) || (m.author && staff.has(m.author)) || (!creator && x.discordUserId && validId(m.discord) && !creatorDiscord.has(m.discord));
      const byChannel = new Map(), channels = {...c.discord?.channels};
      for (const x of c.creators || []) {
        if (x.channelLinked && validId(x.channelId))
          byChannel.set(x.channelId, byChannel.has(x.channelId) ? null : x);
      }
      // Include untagged messages and attachments even if staff have already replied.
      // Only surface channels linked to this roster or found by the campaign scan.
      if (activityCampaigns.has(c.id)) {
        for (const [id,ch] of Object.entries(channels)) {
          if (ch.activity && data.messages.get(ch.activity.messageId)?.deleted)
            channels[id] = {...ch,activity:undefined};
        }
        for (const m of data.messages.values()) {
          if (m.deleted || m.discord === '582823252120829958' || m.t <= now()-activityWindow) continue;
          const x = byChannel.get(m.channel), ch = channels[m.channel];
          if (!x && !ch) continue;
          if (ch?.activity && Date.parse(ch.activity.at) >= m.t) continue;
          channels[m.channel] = {...ch, name:ch?.name || String(x?.channel||'').replace(/^#/,'') || x?.name,
            activity:{messageId:m.id,at:new Date(m.t).toISOString(),text:m.text.slice(0,240)}};
        }
      }
      const replies=new Map();
      const pending = new Map((c.unanswered || []).map(u=>[u.channelId,u]));
      const baseline = Math.max(0,(Date.parse(c.discordScannedAt)||0)-AUDIT_OVERLAP);
      for (const m of [...data.messages.values()].sort((a,b)=>a.t-b.t)) {
        const x = byChannel.get(m.channel), ch = channels[m.channel] || {}, prior = pending.get(m.channel);
        // A bot submission or decision must never answer a creator's question.
        if (m.bot||m.discord===launchpointBot) continue;
        if (ch.general || m.deleted || !m.text.trim()) continue;
        const creator = x && ((m.author && m.author === x.id) || (m.discord && m.discord === x.discordUserId));
        // The stored creator clock may already be newer than the staff reply.
        // Record reply evidence first, without clearing a later question.
        if(!creator && (m.discord===tyDiscord || (x && isStaff(m,creator,x)))){
          replies.set(m.channel,m.t);
          if(Date.parse(prior?.lastAt)<m.t) pending.delete(m.channel);
        }
        if (!x || m.t <= Math.max(baseline, Date.parse(ch.lastCreatorMsgAt)||0, Date.parse(ch.lastStaffMsgAt)||0, Date.parse(prior?.lastAt)||0)) continue;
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
          channels[m.channel] = {...ch,coach:ch.coach||x.coach,lastStaffMsgAt:new Date(m.t).toISOString(),lastStaffId:m.id,lastStaffText:m.text};
        }
      }
      // Browser-era tags and waiting rows can outlive their reply. Reconcile
      // both with the channel after replay, even when the reply predates this poll.
      let tagged=c.tagged;
      {
        const answered=u=>Math.max(replies.get(u.channelId)||0,Date.parse(channels[u.channelId]?.lastStaffMsgAt)||0)>Date.parse(u.lastAt);
        tagged=(tagged||[]).filter(u=>!answered(u));
        for(const [id,u] of pending) if(answered(u)) pending.delete(id);
      }
      return {...c, tagged, guildId:data.guild, messageCheckedAt:new Date(data.to).toISOString(),
        unanswered:[...pending.values()].map(u=>u.startAt?{...u,waitingMin:Math.max(0,Math.round((now()-Date.parse(u.startAt))/60000))}:u), discord:{...c.discord,channels}};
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
module.exports = { campaignMessages, INTERVAL };
