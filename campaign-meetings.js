'use strict';
const {hash}=require('./portfolio');
const clean=s=>String(s||'').replace(/^[\s*#•-]+/,'').trim();
const safe=s=>s&&!/[@$€£]|https?:|\b(?:USD|dollars?|passwords?|tokens?|contracts?|compensation|banks?|salar(?:y|ies)|payouts?|phones?|emails?|pay|payments?|paying|pays|invoic\w*|wages?|rates?|CPM|margins?|budgets?|fees?|paid|costs?|pricing|revenue|spend|profit)\b|\d[\d,.]*\s*(?:per\s+|\/\s*)(?:videos?|posts?|clips?)\b|(?:\d[ .()-]*){7}/i.test(s.replace(/\b\d{4}-\d\d-\d\d\b/g,''));
const titleOf=e=>clean(e.title).replace(/^Granola note:\s*/i,'');
const lines=e=>String(e.body||'').split(/\n+/).map(clean).filter(safe);
const noteLink=/^https:\/\/notes\.granola\.ai\/d\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
function context(e){
  const points=[],actions=[];
  let tasks=false;
  for(const s of lines(e)){
    if(/^(?:next steps|action items|follow[- ]?ups?|to[- ]?do)(?: for [^:]+)?:?$/i.test(s)){tasks=true;continue}
    if(s.length<14)continue;
    const group=tasks||/\b(?:will|agreed to|needs? to|please|follow up|by (?:monday|tuesday|wednesday|thursday|friday))\b/i.test(s)?actions:points;
    if(group.length<4)group.push(s.length>240?s.slice(0,237)+'…':s);
  }
  return {points,actions};
}
function candidates(events,p,shared){
  const words=s=>String(s||'').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const name=words(p.name).join('');
  if(!name)return [];
  const mentions=s=>{
    const tokens=words(s);
    return tokens.filter((t,i)=>{
      let phrase=t;
      while(phrase.length<name.length&&i+1<tokens.length)phrase+=tokens[++i];
      return phrase===name;
    }).length;
  };
  return events.filter(e=>e.id&&Number.isFinite(Date.parse(e.occurredAt))&&titleOf(e)&&
    (mentions(titleOf(e))||mentions(e.body)>=(shared?3:2)));
}
// Timeline IDs are CRM events. Only company search supplies the actual document URL.
async function resolve(read,clientId,events,previous=new Map(),state={},now=Date.now()){
  const links=new Map(),pending=[];
  const conflicts=new Set(),retry=state.retry||new Map();
  state.retry=new Map();
  state.failed=false;
  for(const e of events){
    const url=previous.get(e.id);
    if(url)links.set(e.id,url);
    else if(retry.get(e.id)>now)state.retry.set(e.id,retry.get(e.id));
    else if(titleOf(e).length>=3)pending.push(e);
  }
  const queries=[...new Set(pending.map(titleOf))];
  const attempted=new Set();
  async function lookup(query,alternatives=[]){
    try{
      const r=await read('search_company',{query:query.slice(0,300),alternatives:alternatives.map(a=>a.slice(0,120)),includeSlack:false,
        fields:['results.source','results.title','results.at','results.link','results.open.arguments.clientId','partial']});
      for(const x of r.results){
        if(!['calls','notes'].includes(x.source)||x.open?.arguments?.clientId!==clientId||!noteLink.test(x.link))continue;
        const matches=pending.filter(e=>e.occurredAt===x.at&&x.title?.trim().endsWith(' / '+titleOf(e)));
        if(matches.length!==1)continue;
        const id=matches[0].id;
        if(links.has(id)&&links.get(id)!==x.link){conflicts.add(id);links.delete(id)}
        if(!conflicts.has(id))links.set(id,x.link);
      }
    }catch{state.failed=true}
  }
  for(let i=0;i<queries.length&&i<12;i+=4)await lookup(queries[i],queries.slice(i+1,i+4));
  for(const e of pending.filter(e=>!links.has(e.id)).slice(0,5)){
    attempted.add(e.id);
    if(queries.length>1)await lookup(titleOf(e));
    if(!links.has(e.id)){
      const heading=lines(e).find(s=>/^[a-zA-Z ]{18,45}$/.test(s));
      if(heading)await lookup(heading);
    }
  }
  for(const id of attempted)if(!links.has(id))state.retry.set(id,now+(state.failed?30:360)*60000);
  return links;
}
function cards(events,links){
  return events.map(e=>({key:hash(e.id),title:safe(titleOf(e))?titleOf(e).slice(0,150):'Campaign meeting',at:e.occurredAt,url:links.get(e.id),...context(e)}));
}
module.exports={candidates,resolve,cards};
