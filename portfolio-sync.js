'use strict';
const P=require('./portfolio');
const meetings=require('./campaign-meetings');
const {GUILD}=require('./coaches-messages');
const id=x=>typeof x==='string'&&/^\d{15,22}$/.test(x);
const trim=x=>String(x||'').slice(0,480);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const normal=s=>String(s||'').toLowerCase().replace(/^#/,'').trim();
function verifiedReply(a,inbox,audits){
  const author=inbox?.authorIds?.[a.replyItem],m=inbox?.items?.find(x=>x.messageId===a.replyItem);
  const prefix='<@'+author+'> ';
  return !!(m?.watch && id(author) && id(a.replyItem) && id(m.channelId) &&
    audits.some(c=>c.name===m.category) && !inbox.replied?.[a.replyItem] &&
    a.channelId===m.channelId && a.channel===m.channel && a.guildId===GUILD &&
    typeof a.text==='string' && a.text.startsWith(prefix) && a.text.slice(prefix.length).trim() &&
    !/@everyone|@here|<@/i.test(a.text.slice(prefix.length)));
}
function signals(rows,{reports,inbox,slack,issues,sends,personal,now}){
  const sent=new Set(sends.filter(a=>a.campaign==='coaches'&&!['failed','cancelled'].includes(a.status)).map(a=>a.replyItem));
  const answered=new Set(personal?.rows?.filter(r=>r.answered).map(r=>r.messageId));
  return rows.map(row=>{
    const recent=reports.rows.filter(r=>r.campaign===row.name&&Date.parse(r.at)>now-7*86400000);
    const highlights=recent.slice(0,12).flatMap(r=>[...r.notes.flags,...r.notes.actions].map(text=>({
      text:trim(text),at:r.at,url:'https://discord.com/channels/'+GUILD+'/'+r.channelId+'/'+r.id})));
    const questions=(inbox?.items||[]).filter(m=>m.category===row.name&&m.watch&&id(m.messageId)&&id(m.channelId)&&
      !sent.has(m.messageId)&&!answered.has(m.messageId)&&!inbox.replied?.[m.messageId]&&
      (m.kind==='mention'||/\?|\b(?:can you|could you|need help|please confirm|blocked|stuck|any update)\b/i.test(m.text))&&
      (!recent.some(r=>r.parts?.includes(m.messageId))||m.text.includes('?')||recent.some(r=>r.parts?.includes(m.messageId)&&r.notes.actions.length)))
      .map(m=>({messageId:m.messageId,channel:m.channel,channelId:m.channelId,from:m.from,text:trim(m.text),at:m.lastAt,
        author:id(inbox.authorIds?.[m.messageId])?inbox.authorIds[m.messageId]:null}));
    const waiting=slack.filter(m=>row.channel&&normal(m.channel)===normal(row.channel)).map(m=>({
      text:trim(m.text),url:m.url,at:m.lastAt,id:P.hash(m.url||m.text)}));
    const open=issues.filter(i=>i.id===row.id&&!i.cleared).sort((a,b)=>Number(b.high)-Number(a.high));
    return {...row,highlights,latestReport:recent[0]?.at,questions,waiting,
      work:open.map(i=>({title:i.title,count:i.ages?.[24]??i.count,action:i.action,owner:i.owner||i.role||i.level}))};
  });
}
async function slackRequests(read,channel,now){
  if(!/^[a-z0-9_-]+$/i.test(channel))return [];
  const query='in:'+channel+' after:'+P.shift(P.date(now),-14);
  const data=await read('read_slack',{request:{action:'search',query,limit:50}});
  okMessages(data.results?.messages);
  return data.results.messages.filter(m=>normal(m.channel_name)===normal(channel)&&
    /\?|\b(?:please|could you|we need|we want|can we|would like|deadline|request)\b/i.test(m.content))
    .map(m=>({id:P.hash(m.channel_id+':'+m.message_ts),text:trim(m.content),at:new Date(Number(m.message_ts)*1000).toISOString(),
      url:m.permalink,title:'Slack · #'+channel})).slice(0,16);
}
function okMessages(messages){if(!Array.isArray(messages))throw Error('No Slack results')}
function portfolio({call,extraSync,enabled,audits,programs=audits,signalsInput,clock=Date.now,sleep=pause}){
  const read=P.reader(call),extras=new Map(),crm=new Map(),notes=new Map(),series=new Map(),stats=new Map(),slack=new Map();
  const periods=new Map(),meetingCache=new Map();
  const health={},minute=60000;
  let list=[],accounts,ranking,busy,rankDay,started=false,rankCursor=0,rankRefresh=0;
  async function step(key,ttl,fn){
    const old=health[key];
    if(old?.at&&clock()-old.at<ttl&&!old.failed)return;
    try{await fn();health[key]={at:clock()}}
    catch{health[key]={at:old?.at,failed:true}}
  }
  async function sync(){
    const asOf=P.date(clock()),end=P.shift(asOf,-1),month=asOf.slice(0,7);
    await step('Accounting',accounts?.month===month?5*minute:0,async()=>{accounts=await P.finance(read,month)});
    await step('Campaigns',5*minute,async()=>{list=await P.directory(read)});
    const mine=audits(),clients=new Set(),lookups=[];
    for(const p of mine){
      if(!p.id)continue;
      if(list.some(c=>c.id===p.id)){extras.delete(p.id);delete health['Mapping · '+p.name]}
      else await step('Mapping · '+p.name,5*minute,async()=>{
        const result=await read('list_campaigns',{campaignId:p.id,status:'live',limit:1,
          query:{fields:['id','name','clientId','lifecycleState','numbers.money.contractedCpm','numbers.money.cpmCents']}});
        if(result.rows?.length!==1||result.rows[0].id!==p.id){extras.delete(p.id);throw Error('No current mapping')}
        extras.set(p.id,result.rows[0]);
      });
      const client=(list.find(c=>c.id===p.id)||extras.get(p.id))?.clientId;
      if(client)clients.add(client);
    }
    const auditedClients=new Set(clients);
    for(const p of programs()){
      const client=list.find(c=>c.id===p.id)?.clientId;
      if(client)clients.add(client);
    }
    for(const clientId of clients){
      const name=[...list,...extras.values()].find(x=>x.clientId===clientId).name;
      await step('CRM · '+name,30*minute,async()=>{
        const r=await read('get_crm_client_summary',{clientId,fields:P.crmFields});
        if(r.clientId!==clientId)throw Error('Wrong client');
        crm.set(clientId,P.clientTargets(r,asOf));
      });
      if(auditedClients.has(clientId)&&crm.get(clientId)?.channel)await step('Slack · '+name,5*minute,async()=>{
        slack.set(clientId,await slackRequests(read,normal(crm.get(clientId).channel),clock()));
      });
      await step('Granola · '+name,15*minute,async()=>{
        const events=[];
        let before,limited=false;
        for(let page=0;page<5;page++){
          const r=await read('get_crm_client_timeline',{clientId,limit:8,...(before?{before}:{}),
            fields:['events.id','events.kind','events.source','events.title','events.body','events.occurredAt','nextCursor']});
          events.push(...r.events.filter(e=>e.kind==='granola_note'||e.source==='granola'));
          if(!r.nextCursor)break;
          if(before===r.nextCursor){limited=true;break}
          before=r.nextCursor;limited=page===4;
        }
        const mapped=[...list,...extras.values()].filter(x=>x.clientId===clientId);
        const relevant=programs().filter(p=>p.id&&mapped.some(x=>x.id===p.id));
        const selected=relevant.map(p=>[p.cid,meetings.candidates(events,p,mapped.length>1||crm.get(clientId)?.related?.length>1)]);
        const unique=[...new Set(selected.flatMap(([,rows])=>rows))];
        const old=meetingCache.get(clientId);
        const update=links=>new Map(selected.map(([cid,rows])=>[cid,meetings.cards(rows,links)]));
        const cache={rows:update(old?.links||new Map()),limited,retry:old?.retry};
        meetingCache.set(clientId,cache);
        lookups.push(async()=>{
          cache.links=await meetings.resolve(read,clientId,unique,old?.links,cache,clock());
          cache.rows=update(cache.links);
        });
        notes.set(clientId,{at:events[0]?.occurredAt,requests:P.requests(events).slice(0,24)});
      });
    }
    for(const p of programs()){
      if(!p.id)continue;
      await step('CPM · '+p.name,periods.get(p.id)?.day===asOf?10*minute:0,async()=>{
        const result=await P.cpmPeriods(read,p.id,asOf);
        periods.set(p.id,result.periods);
        series.set(p.id,{end,data:result.data});
      });
    }
    if(extraSync)await step('Campaign details',0,()=>extraSync({list,extras,healthy:!!list.length&&!health.Campaigns.failed}));
    for(const lookup of lookups)await lookup();
    if(!list.length||health.Campaigns.failed){ranking=null;return}
    if(rankDay!==end){stats.clear();rankDay=end;ranking=null;rankRefresh=clock()}
    else if(clock()-rankRefresh>3600000){stats.clear();rankRefresh=clock()}
    const assigned=list.filter(c=>c['opsOwner.clientUserId']);
    const pending=assigned.filter(c=>!stats.has(c.id));
    const offset=rankCursor%Math.max(1,pending.length);
    rankCursor+=12;
    for(const c of pending.slice(offset).concat(pending.slice(0,offset)).slice(0,12)){
      try{stats.set(c.id,await P.performance(read,c.id,end,30))}catch{}
      await sleep(800);
    }
    const fresh={...P.ranks(list,stats),end,expected:assigned.length,loaded:assigned.filter(c=>stats.has(c.id)).length};
    if(!fresh.incomplete.length){ranking=fresh;health.Ranking={at:clock()}}
    else {
      if(!ranking||ranking.incomplete.length)ranking=fresh;
      health.Ranking={...health.Ranking,failed:true};
    }
  }
  function refresh(){
    started=true;
    if(enabled()&&!busy)busy=sync().catch(()=>{health.Sync={failed:true}}).finally(()=>{busy=null});
    return busy;
  }
  function crmHealth(clientId){
    const name=[...list,...extras.values()].find(c=>c.clientId===clientId)?.name;
    return health['CRM · '+name];
  }
  function view(){
    const input=signalsInput(),now=clock();
    const data=P.build({list,extras,audits:audits(),accounts,crm,series,notes,ranking,asOf:P.date(now)});
    return {...data,rows:signals(data.rows,{...input,now}).map(r=>({...r,slackRequests:slack.get(r.clientId)||[]})),health,enabled:enabled(),running:!!busy,
      slackStatus:input.slackStatus,clientMappingReady:data.rows.length>0&&data.rows.every(r=>r.id&&r.channel&&
        !health['Mapping · '+r.name]?.failed&&!crmHealth(r.clientId)?.failed&&now-crmHealth(r.clientId)?.at<40*minute),
      discordAt:input.inbox?.scannedAt,reportsAt:input.reports.through,slackAt:input.slackAt};
  }
  function financials(){
    const asOf=P.date(clock());
    const data=P.build({list,extras,audits:programs(),accounts,crm,series,notes,ranking,asOf});
    return Object.fromEntries(data.rows.map(r=>{
      const source=health['Mapping · '+r.name]||health.Campaigns;
      const h=health['CPM · '+r.name];
      const delayed=[health.Accounting,health.Campaigns,crmHealth(r.clientId),source,h].some(h=>h?.failed);
      const rates=periods.get(r.id);
      const current=rates?.day===asOf?rates:null;
      const card=financialCard(r,data.month,data.summary?.deliveryRefreshedAt,delayed,asOf,current?.monthSpend);
      return [r.cid,{...card,programId:r.id,trend:current?series.get(r.id)?.data?.[7]:null,periods:current,cpmAt:h?.at}];
    }));
  }
  function meetingHistory(){
    return Object.fromEntries(programs().map(p=>{
      const c=list.find(x=>x.id===p.id)||extras.get(p.id);
      if(!c?.clientId)return [p.cid,{unmapped:true}];
      const cache=meetingCache.get(c.clientId);
      const name=[...list,...extras.values()].find(x=>x.clientId===c.clientId).name;
      const state=health['Granola · '+name];
      return [p.cid,{rows:cache?.rows.get(p.cid),limited:cache?.limited,linkError:cache?.failed,at:state?.at,failed:state?.failed}];
    }));
  }
  return {refresh,view,financials,meetingHistory,started:()=>started};
}
// Performance spend is campaign-level. Accounting represents client charges.
function financialCard(r,month,at,delayed,asOf,spend){
  const t=r.terms;
  const expired=t.end&&t.end<asOf,upcoming=t.start&&t.start>asOf;
  const shared=!!(r.shared||t.shared||t.otherContracts);
  const monthly=!upcoming&&!expired&&t.monthly>0?t.monthly:null;
  const charged=r.account?.deliveredChargedCents;
  return {month,at,delayed,shared,budgetShared:!!t.shared,charged,monthly,drain:t.drain,state:r.state,
    cost:r.cost,target:upcoming||expired?null:t.target,spend:Number.isFinite(spend)?spend:null,
    note:upcoming?'Future contract':expired?'Contract ended':t.shared&&monthly?'Shared budget':shared&&monthly?'Client charges shared':
      shared?'Allocation unverified':!monthly?'Budget unavailable':!Number.isFinite(spend)?'Spend unavailable':null};
}
module.exports={portfolio,signals,verifiedReply,financialCard};
