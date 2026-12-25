// MCP returns channel names without parents. Join them to the Mini's sidebar
// IDs before retaining anything. Never infer a category from a person's name.
const GUILD='1552479657566142566', TY='582823252120829958';
const DAY=86400000, TOOL='internal_dashboard_get_discord_server_audit';
const valid=id=>typeof id==='string' && /^\d{15,22}$/.test(id);
const excluded=s=>/polymarket|hotline/i.test(s);
const tag=new RegExp('<@!?'+TY+'>');
const iso=t=>new Date(t).toISOString();
  // Tech support: a platform word AND a problem/question word (see the tech support section of runner/support.md)
  const SUP_PLAT = /\b(dashboard|platform|portal|launch ?point|lp|app|site|website|link(s|ed|ing)?|log ?in|login|sign(ed)? ?in|password|access|invite|account|payouts?|payments?|paid|pay|stripe|invoice|views?|analytics|stats|leaderboard|track(ed|ing)?|sync(ed|ing)?|submi(t|ts|tted|ssions?)|upload(ed|ing)?|approv(e|al|als|ed)|relays?|formats?|brief|onboarding|bot|tiktok|instagram|ig|youtube|connect(ed|ing)?|button|tab|page|settings?|export|data|spend|cpm|feature|tool)\b/i;
  const SUP_PROB = /\?|\b((aren|isn|wasn|weren|don|doesn|didn|hasn|haven)'?t|what if|not work(ing)?|(is|was|does|did)n'?t work(ing)?|won'?t|can'?t|cannot|unable|error|errors|bug|bugged|glitch(ed|ing)?|broken|issues?|problem|stuck|missing|not (showing|loading|updating|tracking|syncing|counting|appearing|letting|going through)|blank|crash(ed|ing)?|wrong|help|how do (i|we|you)|anyone know|is there a way|keeps?)\b/i;

// Some Discord audit responses omit bot flags. Match only the structured
// weekly tracker, never the formats channel or a human question by itself.
function automated(m,author=m.authorId){
  if(m.authorIsBot===true||m.bot===true||m.author?.bot===true||m.webhookId||author==='1516872874512613446')return true;
  const body=String(m.content||m.text||'').replace(/[*_`]/g,'').replace(/\s+/g,' ');
  if(tag.test(body)||body.includes('@Ty')||m.kind==='mention')return false;
  return /\bweek of\b/i.test(body)&&/\b\d+ (?:of|\/) \d+ submitted\b/i.test(body)&&
    /\b\d+ approved\b/i.test(body)&&/\bdue\b/i.test(body)&&!body.includes('?');
}
function humanInbox(snapshot){
  if(snapshot?.source!=='mcp')return snapshot;
  const items=(snapshot.items||[]).filter(m=>!automated(m,snapshot.authorIds?.[m.messageId]));
  const cutoff=Date.parse(snapshot.scannedAt)-DAY;
  const summaries=(snapshot.summaries||[]).map(({name,channels,channelId})=>{
    const group=items.filter(m=>m.category===name&&Date.parse(m.lastAt)>=cutoff);
    const latest=group[0];
    return {name,channels,count:group.length,mentions:group.filter(m=>m.kind==='mention').length,
      latest:latest?.text?.slice(0,240),channel:latest?.channel,channelId:latest?.channelId||channelId,
      messageId:latest?.messageId,at:latest?.lastAt};
  });
  return {...snapshot,items,summaries};
}

function directory(channels, map, campaigns) {
  const parents=new Map(channels.filter(c=>c.type===4).map(c=>[c.id,c.name]));
  const known=new Set(channels.map(c=>c.id));
  const allowed=new Map(), generals={}, missing=new Set(Object.keys(map.parents).filter(id=>!known.has(id)));
  for(const c of channels) {
    if(!valid(c.id)||![0,5].includes(c.type)||!c.name) continue;
    const category=parents.get(map.parents[c.id]);
    if(c.id==='1555005292360630333'||excluded(c.name)||excluded(category)) continue;
    const ops=c.id==='1567923552735203449' && c.name.replace(/^[^a-z0-9]+/i,'')==='ops-general';
    if(!category&&!ops) { missing.add(c.id); continue; }
    const campaign=campaigns.find(p=>p.name.toLowerCase()===category?.toLowerCase());
    const info={channelId:c.id,channel:'#'+c.name,category:campaign?.name||(ops?'Ops':'Mentions')};
    if(campaign && c.name.endsWith('general-'+campaign.id)) generals[campaign.id]=info;
    allowed.set(c.id,{...info,watch:!!campaign||ops});
  }
  if(![...allowed.values()].some(c=>c.category==='Ops')) throw Error('Ops channel missing');
  return {allowed,generals,known,missing};
}

// The MCP size limit can cut both arrays without adjusting nextOffset.
// Obtain a complete directory once, then page messages independently.
async function readPage(call,args,channels){
  const base=['server','guildId','view'];
  const checked=async options=>{
    const p=await call(TOOL,options);
    if(p?.guildId!==GUILD||p.server!=='coaches'||p.view!=='messages')throw Error('Invalid Coaches page');
    return p;
  };
  if(!channels){
    const page=await checked(args);
    if(!page.answerLimit)return page;
    const list=await checked({...args,limit:1,fields:[...base,'channels.id','channels.type','channels.name']});
    if(list.answerLimit||!Array.isArray(list.channels))throw Error('Incomplete Coaches page');
    channels=list.channels;
  }
  for(let limit=args.limit;limit>=1;limit=Math.floor(limit/2)){
    const page=await checked({...args,limit,fields:[...base,'messages','nextOffset']});
    if(!page.answerLimit)return {...page,channels};
  }
  throw Error('Incomplete Coaches page');
}

// CapCut remains a CM campaign. Watching it does not opt it into audit jobs.
function inboxCampaigns(settings){
  return settings.filter(c=>c.active&&(c.role==='GigaCM'||c.id==='capcut'||c.id==='yri'))
    .map(({id,name,role})=>role==='GigaCM'?{id,name}:{id,name,notificationsOnly:true});
}

function coachesMessages({call,load,save,mapping,campaigns,resolveNames,answered=()=>{},onDirectory=()=>{},onRead=()=>{},now=Date.now}) {
  let running;
  async function sync(until) {
    const map=mapping(), end=until??now(), old=load()||{}, active=campaigns();
    if(map?.guildId!==GUILD||!map.parents||!(Date.parse(map.at)>end-DAY)) throw Error('Sidebar needed');
    const scope=JSON.stringify([active,map.parents]);
    const key=require('node:crypto').createHash('sha256').update(scope).digest('hex');
    const since=old.mapKey===key && (!resolveNames||old.authorIds)?Date.parse(old.scannedAt):0;
    const start=since?Math.max(end-7*DAY,since-(until?10000:15*60000)):end-DAY;
    const rows=new Map(), authorIds={}, replies=[];
    let dir,channels,readAt,offset=0;
    for(;;) {
      const page=await readPage(call,{server:'coaches',view:'messages',from:iso(start),to:iso(end),limit:50,offset},channels);
      channels=page.channels;
      if(page.guildId!==GUILD||page.server!=='coaches'||page.view!=='messages'||
        !Array.isArray(page.channels)||!Array.isArray(page.messages)) throw Error('Invalid Coaches page');
      readAt=iso(now());
      onRead(readAt);
      dir ||= directory(page.channels,map,active);
      for(const m of page.messages) {
        const time=Date.parse(m.sentAt);
        if(!valid(m.messageId)||!valid(m.channelId)||!valid(m.authorId)||!(time>=start&&time<end)) throw Error('Invalid message');
        if(!dir.known.has(m.channelId)) dir.missing.add(m.channelId);
        const c=dir.allowed.get(m.channelId);
        if(c&&m.authorId===TY&&m.replyToMessageId&&!m.deletedAt)replies.push(m);
        if(!c||m.authorId===TY||m.deletedAt||automated(m)) continue;
        const body=String(m.content||''), mention=tag.test(body);
        if(!c.watch&&!mention) continue;
        authorIds[m.messageId]=m.authorId;
        rows.set(m.messageId,{...c,id:'co-'+m.messageId,messageId:m.messageId,
          lastAt:iso(time),kind:mention?'mention':'update',from:'Discord · '+m.authorId.slice(-4),
          text:body.replace(new RegExp(tag.source,'g'),'@Ty')||'Open attachment in Discord'});
      }
      if(page.nextOffset==null) break;
      if(!page.messages.length||page.nextOffset!==offset+page.messages.length||page.nextOffset>10000) throw Error('Incomplete Coaches page');
      offset=page.nextOffset;
    }
    if(mapping()?.at!==map.at || JSON.stringify(campaigns())!==JSON.stringify(active)) throw Error('Scope changed');
    // Replace the overlap, including deletions, only after all pages succeed.
    for(const m of old.items||[]) {
      const t=Date.parse(m.lastAt);
      const current=dir.allowed.get(m.channelId);
      if(old.source==='mcp' && !automated(m,old.authorIds?.[m.messageId]) && t>=end-7*DAY && t<start && current && (current.watch||m.kind==='mention'))
        rows.set(m.messageId,{...m,...current});
    }
    for(const reply of replies){
      const original=rows.get(reply.replyToMessageId);
      if(original?.channelId===reply.channelId)original.answered=true;
    }
    const items=[...rows.values()].sort((a,b)=>Date.parse(b.lastAt)-Date.parse(a.lastAt));
    if(resolveNames){
      const prior=new Map((old.items||[]).map(m=>[m.messageId,m]));
      for(const m of items){
        const id=old.authorIds?.[m.messageId];
        if(valid(id)) {
          authorIds[m.messageId] ||= id;
          if(id===authorIds[m.messageId] && prior.has(m.messageId)) m.from=prior.get(m.messageId).from;
        }
      }
      await resolveNames(items,authorIds,active);
      if(mapping()?.at!==map.at || JSON.stringify(campaigns())!==JSON.stringify(active)) throw Error('Scope changed');
    }
    onDirectory(dir.allowed);
    for(const m of replies)answered(GUILD,m.channelId,m.replyToMessageId);
    const recent=items.filter(m=>Date.parse(m.lastAt)>=end-DAY);
    const summaries=[...active,{name:'Ops'}].map(p=>{
      const group=[...dir.allowed.values()].filter(c=>c.category===p.name);
      return {name:p.name,channels:group.length,channelId:dir.generals[p.id]?.channelId||group[0]?.channelId};
    });
    // Directory names are for the portal. Preserve the relay's original label.
    const relayLabel=m=>authorIds[m.messageId]?'Discord · '+authorIds[m.messageId].slice(-4):m.from;
    const auditNames=new Set(active.filter(c=>!c.notificationsOnly).map(c=>c.name));
    const support=recent.filter(m=>m.watch && (m.category==='Ops'||auditNames.has(m.category)) && end-Date.parse(m.lastAt)<10800000 &&
      m.text.length>=15 && SUP_PLAT.test(m.text)&&SUP_PROB.test(m.text)).map(m=>({
        ...m,id:m.messageId,from:relayLabel(m),author:relayLabel(m),at:m.lastAt,url:'https://discord.com/channels/'+GUILD+'/'+m.channelId+'/'+m.messageId}));
    save(humanInbox({windowStart:iso(start),guildId:GUILD,source:'mcp',mapKey:key,authorIds,mappedAt:map.at,scannedAt:iso(end),readAt,completedAt:iso(now()),items,summaries,
      generals:dir.generals,channels:dir.allowed.size,unmapped:dir.missing.size,
      missingCategories:summaries.filter(p=>!p.channels).map(p=>p.name)}),support,[...dir.allowed.values()].filter(c=>c.watch&&auditNames.has(c.category)).map(c=>c.channelId+':'+c.category).sort());
    return true;
  }
  return {poll:until=>running ||= sync(until).finally(()=>{running=null;})};
}
module.exports={automated,humanInbox,inboxCampaigns,coachesMessages,directory,GUILD,TY,readPage};
