'use strict';
const {date,reader,hash}=require('./portfolio');
const DAY=86400000;
const finite=Number.isFinite;
const short=(s,n=250)=>typeof s==='string'?s.trim().slice(0,n):'';
const array=x=>Array.isArray(x)?x:[];
function team(p,sc,id,month){
  if(p?.viewerMode!=='team'||!Array.isArray(p.statements))throw Error('No team coverage');
  const rows=new Map();
  // Pay reports fractional units directly. Scorecard reports a fraction of the pod.
  for(const s of p.statements){
    if(s.offerId!==id||!s.uid||s.cycleStartsAt?.slice(0,7)!==month||rows.has(s.uid))throw Error('Ambiguous statement');
    rows.set(s.uid,{name:s.personName,role:s.roleTitle,mode:s.payMode,at:s.computedAt,
      projected:s.projectedCents,acu:s.details?.activeCreatorRatio});
  }
  for(const c of array(sc?.coaches)){
    const seats=array(c.seats).filter(s=>s.offerId===id);
    if(!c.coachUid||seats.length!==1)continue;
    const s=seats[0],row=rows.get(c.coachUid)||{name:c.coachLabel,role:s.roleTitle};
    if(!finite(row.acu)&&finite(s.activeCreatorRatio)&&finite(s.podSize)){
      row.acu=s.activeCreatorRatio*s.podSize;
      row.derived=true;
    }
    rows.set(c.coachUid,row);
  }
  const people=[...rows.values()];
  const sum=k=>people.length&&people.every(r=>finite(r[k]))?people.reduce((n,r)=>n+r[k],0):null;
  return {month,people,acu:sum('acu'),projected:sum('projected'),mixed:people.some(r=>r.derived)};
}
async function getTeam(read,id,month){
  const p=await read('get_coach_pay',{campaignId:id,month,fields:['viewerMode',...['offerId','uid','personName','roleTitle',
    'payMode','projectedCents','computedAt','details.activeCreatorRatio','cycleStartsAt'].map(k=>'statements.'+k)]});
  const sc=await read('get_coach_scorecard',{offerId:id,windowDays:30,fields:['coaches.coachUid','coaches.coachLabel',
    'coaches.seats.offerId','coaches.seats.activeCreatorRatio','coaches.seats.podSize','coaches.seats.roleTitle']}).catch(()=>null);
  return team(p,sc,id,month);
}
async function formats(read,id){
  const ids=new Set(),active=[];
  let offset=0;
  for(let page=0;page<20;page++){
    const r=await read('list_formats',{campaignId:id,compact:true,limit:100,offset});
    if(r.selectedCampaignId!==id||!Array.isArray(r.formats))throw Error('Wrong format scope');
    for(const f of r.formats){
      if(!f.id||ids.has(f.id)||!f.stage)throw Error('Incomplete formats');
      ids.add(f.id);
      if(f.stage==='active')active.push(f.id);
    }
    if(r.nextOffset===null)return active;
    if(!Number.isInteger(r.nextOffset)||r.nextOffset<=offset)throw Error('Bad cursor');
    offset=r.nextOffset;
  }
  throw Error('Incomplete pages');
}
function observe(prev,active,at){
  if(!prev||at-prev.at>2*3600000)return {start:at,at,active,added:[]};
  const seen=new Set(prev.active),added=prev.added.filter(x=>x.at>at-7*DAY);
  for(const id of active)if(!seen.has(id))added.push({id,at});
  return {start:prev.start,at,active,added};
}
function notion(rows,name){
  const links=[];
  for(const r of rows){
    for(const [url] of String(r.content).matchAll(/https:\/\/[\w.-]+\/[\w%./-]+/gi)){
      const u=new URL(url);
      if(!/^(?:[\w-]+\.)?notion\.(?:so|site|com)$/.test(u.hostname))continue;
      const m=u.pathname.match(/\/([^/]*?)([a-f0-9]{32})\/?$/i);
      if(!m)continue;
      const title=m[1].replace(/[-_]+/g,' ').trim();
      const branded=title.toLowerCase().includes(name.toLowerCase());
      if(!branded&&!/announcement|resource|guideline|start.here|brief/i.test(r.channelName))continue;
      links.push({id:m[2].toLowerCase(),url:u.href,title:title||'Notion page',at:r.sentAt,branded});
    }
  }
  return links;
}
function details({call,programs,load,save,clock=Date.now}){
  const read=reader(call),cache=load(),pay={},failed={};
  async function sync(){
    const now=clock(),month=date(now).slice(0,7);
    for(const {id,name,cid} of programs){
      const x=cache[id]??={};
      if(pay[id]?.month!==month||now-pay[id].readAt>=30*60000){
        try{pay[id]={...await getTeam(read,id,month),readAt:now};failed[id]=false}catch{failed[id]=true}
      }
      if(!x.f||now-x.f.at>=30*60000){
        try{x.f=observe(x.f,await formats(read,id),clock());x.formatError=false}catch{x.formatError=true}
      }
      if(!x.latest||now-x.latest>6*3600000||(!x.finished&&now-(x.tryAt||0)>4*60000)){
        const recent=!x.latest||now-x.latest>6*3600000;
        const end=recent?now:x.before;
        const span=Math.min(recent?2*DAY:14*DAY,x.span||2*DAY);
        x.tryAt=now;
        try{
          const r=await read('list_discord_activity',{campaignId:id,activity:'messages',limit:100,
            from:new Date(end-span).toISOString(),to:new Date(end).toISOString(),
            query:{pages:50,limit:40,contains:{content:'notion.'},fields:['channelName','messageId','content','sentAt']}});
          const links=notion(r.rows,name).concat(x.links||[]).sort((a,b)=>Number(b.branded)-Number(a.branded)||Date.parse(b.at)-Date.parse(a.at));
          x.links=links.filter((l,i)=>links.findIndex(v=>v.id===l.id)===i).slice(0,10);
          if(recent)x.latest=now;
          if(!x.before||!recent)x.before=end-span;
          x.finished=x.links.some(l=>l.branded)||now-x.before>=90*DAY;
          x.span=r.scanned<1200?Math.min(14*DAY,span*2):span;x.error=false;
        }catch{x.span=Math.max(3600000,span/2);x.error=true}
      }
      save(cache);
    }
  }
  function view(){
    const output={};
    for(const {id,cid} of programs){
      const x=cache[id]||{},f=x.f;
      output[cid]={pay:pay[id]?.month===date(clock()).slice(0,7)?pay[id]:null,payError:failed[id],
        links:x.links||[],searching:!x.finished,discordError:x.error,formatError:x.formatError,
        formats:f&&{at:f.at,start:f.start,active:f.active.length,added:new Set(f.added.map(a=>a.id)).size}};
    }
    return output;
  }
  return {sync,view};
}
module.exports={team,formats,observe,notion,details};

function source(value,meeting=false){
  try{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||u.port)return;
    const note=/^(?:[\w-]+\.)?granola\.(?:ai|so|com)$/.test(u.hostname)&&u.pathname.length>3;
    if(note||(!meeting&&(/^[\w-]+\.slack\.com$/.test(u.hostname)&&/^\/archives\/\w+\/p\d+/.test(u.pathname)||
      u.hostname==='discord.com'&&/^\/channels\/\d+\/\d+\/\d+$/.test(u.pathname))))
      return u.origin+u.pathname;
  }catch{}
}
function mergeHistory(old,updates,ids,now=Date.now()){
  const history={};
  for(const cid of ids){
    const prev=old[cid]||{},next=updates?.[cid];
    const calls=array(prev.calls).slice(),events=array(prev.events).slice();
    for(const c of array(next?.calls)){
      const url=source(c?.url,true),summary=short(c?.summary,600);
      if(!url||!summary||!valid(c.day,now))continue;
      const tasks=array(c.tasks).filter(t=>short(t?.task)).map(t=>({
        owner:short(t.owner,70),task:short(t.task),due:short(t.due,40),proof:short(t.proof),
        url:source(t.url),state:source(t.url)&&source(t.url)!==url&&short(t.proof)&&['done','missed'].includes(t.state)?t.state:'verify'
      }));
      const i=calls.findIndex(x=>x.url===url);
      if(i>=0)calls.splice(i,1);
      calls.push({url,day:c.day,summary,tasks});
    }
    for(const e of array(next?.events)){
      const url=source(e?.url),what=short(e?.what),owner=short(e?.owner,70);
      if(!url||!what||!valid(e.day,now)||!['win','miss','open'].includes(e.kind))continue;
      const agreement=source(e.agreement),basis=short(e.basis);
      // The same call can settle several commitments. Keep one outcome per original promise.
      const key=hash(JSON.stringify([cid,owner.toLowerCase(),agreement||url,(basis||what).toLowerCase().replace(/\s+/g,' ')]));
      const i=events.findIndex(x=>x.key===key),excluded=events[i]?.excluded||false;
      if(i>=0)events.splice(i,1);
      const kind=owner&&basis&&agreement&&agreement!==url?e.kind:'open';
      events.push({key,excluded,url,what,day:e.day,kind,owner,basis,agreement});
    }
    const byDate=(a,b)=>b.day.localeCompare(a.day);
    history[cid]={calls:calls.sort(byDate).slice(0,4),events:events.filter(e=>e.day>=central(now-29*DAY)).sort(byDate).slice(0,100)};
  }
  return history;
}
const central=t=>new Date(t).toLocaleDateString('en-CA',{timeZone:'America/Chicago'});
function valid(day,now){
  return /^\d{4}-\d\d-\d\d$/.test(day)&&day<=central(now)&&finite(Date.parse(day))&&new Date(day).toISOString().startsWith(day);
}
module.exports.mergeHistory=mergeHistory;
