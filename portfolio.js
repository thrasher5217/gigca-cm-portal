'use strict';
const crypto=require('node:crypto');
const day=86400000;
const date=t=>new Date(t).toLocaleDateString('en-CA',{timeZone:'America/New_York'});
const shift=(s,n)=>new Date(Date.parse(s+'T12:00:00Z')+n*day).toISOString().slice(0,10);
const num=Number.isFinite;
const ok=x=>{if(!x)throw Error('Portfolio coverage incomplete')};
const total=(rows,key)=>rows.length&&rows.every(r=>num(r[key]))?rows.reduce((s,r)=>s+r[key],0):null;
const issued=new WeakMap();
const permit=(name,args)=>!!args&&issued.get(args)===name;
function reader(call){
  return async (suffix,args)=>{
    const name='internal_dashboard_'+suffix;
    issued.set(args,name);
    const r=await call(name,args);
    ok(r&&!r.error&&!r.partial&&!r.answerLimit&&!r.truncated&&!r.unavailable?.length&&!r.next&&!r.nextResultCursor);
    return r;
  };
}
function target(contract){
  if(!contract)return {};
  const start=contract.startsOn||contract.signedOn,end=contract.endsOn;
  const days=(Date.parse(end)-Date.parse(start))/day+1;
  const drain=end===null;
  let months=drain?1:null;
  if(!drain&&days>0){
    const a=new Date(start),b=new Date(Date.parse(end)+day);
    const whole=(b.getUTCFullYear()-a.getUTCFullYear())*12+b.getUTCMonth()-a.getUTCMonth();
    months=whole>0&&b.getUTCDate()===a.getUTCDate()?whole:Math.max(1,days/30);
  }
  return {start,end,drain,months,
    monthly:months&&contract.committedCents>0?Math.round(contract.committedCents/months):null,
    target:contract.targetCpmStatus==='fixed'&&contract.targetCpmCents>0?contract.targetCpmCents:null};
}
function windowStats(rows){
  const views=total(rows,'views'),posts=total(rows,'posts'),spend=total(rows,'spendCents');
  return {views,posts,spend,cpm:views>0&&num(spend)?1000*spend/views:null};
}
// Launchpoint's cpmTotals are cumulative snapshots. Only daily spend and gains are additive.
async function cpmPeriods(read,campaignId,day){
  const startDate=shift(day,-60);
  const {stats}=await read('get_campaign_performance',{campaignId,startDate,endDate:day,includeCpm:true,
    fields:['stats.series.date','stats.series.posts','stats.series.views','stats.series.spendCents','stats.series.cpmTotals']});
  const rows=stats?.series;
  ok(rows?.length===61&&rows.every((r,i)=>r.date===shift(startDate,i)&&num(r.posts)&&num(r.views)));
  const lifetime=r=>r?.views>0&&num(r.views)&&num(r.spendCents)?1000*r.spendCents/r.views:null;
  const today=lifetime(rows.at(-1).cpmTotals),yesterday=lifetime(rows.at(-2).cpmTotals);
  const monthSpend=total(rows.filter(r=>r.date.slice(0,7)===day.slice(0,7)),'spendCents');
  return {periods:{day,monthSpend,today,yesterday,week:windowStats(rows.slice(-7)).cpm,previousWeek:windowStats(rows.slice(-8,-1)).cpm,month:windowStats(rows.slice(-30)).cpm},data:trends(rows.slice(0,-1))};
}
function trends(series){
  const out={};
  for(const n of [1,7,30])out[n]={current:windowStats(series.slice(-n)),previous:windowStats(series.slice(-2*n,-n))};
  return out;
}
function ranks(list,stats){
  const kinds=new Map(),byOwner=new Map();
  for(const c of list){
    const owner=c['opsOwner.clientUserId'],kind=c.campaignKind;
    if(!owner)continue;
    const key=kind+':'+owner;
    const r=byOwner.get(key)||{name:c['opsOwner.name']||'Unnamed',kind,count:0,posts:0,creators:0};
    const s=stats.get(c.id);
    if(!s){kinds.set(kind,false);continue}
    r.count++;r.posts+=s.posts;r.creators+=s.creators;
    byOwner.set(key,r);
  }
  const rows=[...byOwner.values()];
  for(const r of rows){
    const peers=rows.filter(x=>x.kind===r.kind);
    if(kinds.get(r.kind)===false||!peers.some(x=>x.posts))continue;
    r.score=peers.reduce((n,x)=>n+3*Math.sign(r.posts-x.posts)+2*Math.sign(r.creators-x.creators),0);
  }
  for(const r of rows)if(num(r.score))r.rank=1+rows.filter(x=>x.kind===r.kind&&x.score>r.score).length;
  return {rows:rows.filter(r=>r.rank).sort((a,b)=>a.kind.localeCompare(b.kind)||a.rank-b.rank),
    incomplete:[...kinds.keys()],unassigned:list.filter(c=>!c['opsOwner.clientUserId']).length};
}
async function directory(read){
  const maps=[];
  for(const fields of [['id','name','campaignKind','clientId','opsOwner.name','opsOwner.clientUserId'],
    ['id','numbers.money.cpmCents','numbers.money.contractedCpm','numbers.money.views','numbers.money.payCents']]){
    const data=await read('list_campaigns',{status:'active',limit:100,query:{pages:10,limit:500,fields}});
    const map=new Map(data.rows.map(c=>[c.id,c]));
    ok(map.size&&map.size===data.totalRows&&map.size===data.rows.length&&!map.has(undefined));
    maps.push(map);
  }
  ok(maps[0].size===maps[1].size);
  return [...maps[0].values()].map(c=>{ok(maps[1].has(c.id));return {...c,...maps[1].get(c.id)}});
}
async function performance(read,campaignId,endDate,n){
  const fields=['stats.series.date','stats.series.posts','stats.series.views','stats.uniqueCreators.current'];
  if(n===60)fields.push('stats.series.spendCents','stats.series.cpmTotals');
  const startDate=shift(endDate,1-n);
  const {stats}=await read('get_campaign_performance',{campaignId,startDate,endDate,includeCpm:n===60,fields});
  ok(stats?.series?.length===n&&stats.series.every((s,i)=>s.date===shift(startDate,i)&&num(s.posts)&&num(s.views)));
  if(n===60)return trends(stats.series);
  ok(Number.isSafeInteger(stats.uniqueCreators?.current)&&stats.uniqueCreators.current>=0);
  return {posts:total(stats.series,'posts'),creators:stats.uniqueCreators.current};
}
async function finance(read,month){
  const query={from:month,to:month};
  const keys=['deliveredChargedCents','creatorPayCents','coachPayCents','deliveredGrossProfitCents'];
  const summary=await read('read_crm',{read:'accounting_summary',...query,fields:[...keys,'deliveryRefreshedAt']});
  ok(num(summary.deliveredGrossProfitCents));
  const {clients}=await read('read_crm',{read:'accounting_clients',...query,fields:['clients.clientId','clients.clientName',...keys.map(k=>'clients.'+k)]});
  ok(Array.isArray(clients)&&clients.length&&clients.every(x=>x.clientId)&&new Set(clients.map(x=>x.clientId)).size===clients.length);
  const sum=total(clients,'deliveredGrossProfitCents');
  ok(num(sum)&&Math.abs(sum-summary.deliveredGrossProfitCents)<=clients.length);
  return {summary,clients,month};
}
const crmFields=['clientId','slackChannel','campaignsHasMore','campaigns.campaignId','campaigns.state','campaigns.contractId',
  ...['contractId','startsOn','endsOn','signedOn','committedCents','targetCpmCents','targetCpmStatus'].map(k=>'contracts.'+k)];
function clientTargets(r,asOf){
  ok(Array.isArray(r.campaigns)&&!r.campaignsHasMore&&Array.isArray(r.contracts));
  const active=r.campaigns.filter(x=>!['draft','ended','completed','archived'].includes(x.state));
  return {channel:r.slackChannel,related:active.map(x=>x.campaignId),targets:active.map(c=>{
    const contract=r.contracts.find(t=>t.contractId&&t.contractId===c.contractId&&t.signedOn);
    const shared=active.filter(x=>x.contractId&&x.contractId===c.contractId).length>1;
    // A campaign closed this month can still contribute to the client's MTD total.
    const otherContracts=r.campaigns.some(x=>x.campaignId!==c.campaignId&&x.state!=='draft'&&
      !r.contracts.some(t=>t.contractId&&t.contractId===x.contractId&&t.endsOn&&t.endsOn<asOf.slice(0,7)+'-01'));
    return {id:c.campaignId,shared,otherContracts,expired:!!contract?.endsOn&&contract.endsOn<asOf,...target(contract)};
  })};
}
const hash=s=>crypto.createHash('sha256').update(s).digest('hex').slice(0,24);
function requests(events){
  const out=[];
  for(const e of events){
    if(e.kind!=='granola_note'&&e.source!=='granola')continue;
    const parts=String(e.body||'').split(/\n+|(?<=[.!?])\s+/);
    const lines=parts.filter(l=>/\b(request(?:ed|s)?|asks?|asked|want(?:s|ed)?|needs?|agreed|deliverables?|follow[ -]?up|action items?|please|deadline|by (?:monday|tuesday|wednesday|thursday|friday)|committed to)\b/i.test(l));
    for(const line of lines.slice(0,8)){
      const text=line.replace(/^[\s*#-]+/,'').trim().slice(0,450);
      if(text.length>12)out.push({id:hash(e.id+text),text,at:e.occurredAt,title:e.title||'Client call'});
    }
  }
  return out;
}
function build({list,extras=new Map(),audits,accounts,crm,series,notes,ranking,asOf}){
  const seen=new Set(),covered=[],month=asOf.slice(0,7);
  const finance=accounts?.month===month?accounts:null;
  const rows=audits.map(p=>{
    const c=list.find(x=>x.id===p.id)||extras.get(p.id),clientId=c?.clientId,client=crm.get(clientId);
    const t=client?.targets.find(x=>x.id===p.id);
    const account=finance?.clients.find(x=>x.clientId===clientId);
    const ids=new Set([...(client?.related||[]),...list.filter(x=>x.clientId===clientId).map(x=>x.id)]);
    const shared=!t||ids.size!==1;
    if(account&&num(account.deliveredGrossProfitCents)&&t&&[...ids].every(id=>audits.some(x=>x.id===id))&&!seen.has(clientId)){
      seen.add(clientId);covered.push(account);
    }
    const cp=c?.['numbers.money.contractedCpm'],cost=c?.['numbers.money.cpmCents'];
    const goal=t?.target??(cp?.cpmMinCents>0&&cp.cpmMinCents===cp.cpmMaxCents?cp.cpmMinCents:null);
    const current=series.get(p.id);
    const terms={...t,target:goal,source:t?.target?'CRM target':goal?'Contracted rate':'No fixed target'};
    const actions=[];
    if(!c)actions.push('Check campaign mapping and active status.');
    if(c?.lifecycleState==='paused')actions.push('Paused. Verify the plan with the campaign manager before any changes.');
    if(!t?.monthly)actions.push('Verify the signed budget and timeline in CRM.');
    if(t?.expired)actions.push('Check the renewal before planning more spend.');
    if(c?.lifecycleState!=='paused'&&goal&&cost>goal)actions.push('Review high-cost formats and compare them with lower-cost posts before scaling.');
    if(!shared&&account?.deliveredGrossProfitCents<0)actions.push('Reconcile delivered charges, creator costs and coach pay with finance.');
    const w=current?.data?.[7];
    if(w&&w.current.posts<w.previous.posts)actions.push('Check posting gaps and unblock creators waiting for review.');
    if(w&&w.current.posts>=w.previous.posts&&w.current.views<w.previous.views)actions.push('Review recent hooks and formats. Views fell despite steady output.');
    return {...p,inSubtotal:seen.has(clientId),state:c?.lifecycleState,account,shared,terms,cost,clientId,channel:client?.channel,series:current,actions,notes:notes.get(clientId)};
  });
  const movers=(finance?.clients||[]).filter(c=>num(c.deliveredGrossProfitCents)).sort((a,b)=>a.deliveredGrossProfitCents-b.deliveredGrossProfitCents);
  const gaps=list.flatMap(c=>{
    const rate=c['numbers.money.contractedCpm'],cost=c['numbers.money.cpmCents'],views=c['numbers.money.views'];
    if(!(rate?.cpmMaxCents>0&&num(cost)&&views>0))return [];
    return [{id:c.id,name:c.name,cost,excess:Math.round((cost-rate.cpmMaxCents)*views/1000)}];
  }).sort((a,b)=>b.excess-a.excess);
  return {rows,summary:finance?.summary,month,asOf,ranking,active:list.length,gaps,clients:finance?.clients||[],opportunities:gaps.filter(x=>x.excess>0).slice(0,6),
    loss:movers.filter(c=>c.deliveredGrossProfitCents<0).slice(0,6),wins:movers.filter(c=>c.deliveredGrossProfitCents>0).slice(-5).reverse(),
    covered:covered.length,auditProfit:total(covered,'deliveredGrossProfitCents')};
}
module.exports={cpmPeriods,date,shift,reader,permit,build,performance,directory,finance,ranks,requests,clientTargets,crmFields,target,trends,hash};
