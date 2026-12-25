'use strict';
// Shared by Today and the client log. Only counts and the first deadline leave the server on Today.
function clientDeadlines(ops,slack,{now,due,hash}){
 const list=x=>Array.isArray(x)?x.filter(Boolean):[];
 const clients=list(ops?.clients),logged=list(ops?.cmsgs);
 const owners=new Map(clients.map(c=>[c.id,c]));
 const pending=new Map(),answered=new Set();
 const keyOf=m=>m.key||m.id||m;
 for(const m of logged)if(m.repliedAt)answered.add(keyOf(m));
 for(const m of logged){
  const key=keyOf(m);
  if(!answered.has(key)&&!pending.has(key))pending.set(key,{...m,at:Date.parse(m.at)});
 }
 const rules=clients.map(c=>({c,terms:String(c.match||'').toLowerCase().split(',')
  .map(t=>t.trim().replace(/^#/,'')).filter(Boolean)})).filter(x=>x.terms.length);
 for(const m of list(slack)){
  const key='s:'+m.channel+':'+(m.lastAt||'')+':'+hash(m.text);
  if(answered.has(key))continue;
  const existing=pending.get(key);
  if(existing){
   if(!existing.url)existing.url=m.url;
   if(!Number.isFinite(existing.at))existing.at=Date.parse(m.lastAt);
   continue;
  }
  const fields=[m.channel,m.from].map(x=>String(x||'').toLowerCase().replace(/^#/,''));
  // Prefer an exact channel/contact match when more than one account matches.
  const match=rules.find(x=>x.terms.some(t=>fields.includes(t)))||
   rules.find(x=>x.terms.some(t=>fields.some(f=>f.includes(t))));
  if(match)pending.set(key,{id:'sl:'+key,key,client:match.c.id,at:Date.parse(m.lastAt),text:m.text,url:m.url,src:'slack'});
 }
 const waiting=[],unknown=[];
 for(const m of pending.values()){
  m.delegated=!!owners.get(m.client)?.cm;
  if(!Number.isFinite(m.at)){unknown.push(m);continue}
  m.deadline=due(m.at);
  waiting.push(m);
 }
 waiting.sort((a,b)=>a.deadline-b.deadline||a.at-b.at);
 const mine=waiting.filter(m=>!m.delegated);
 const urgent=mine.filter(m=>m.deadline<=now+15*60000);
 return {waiting,unknown,mine,urgent};
}
if(typeof module!=='undefined')module.exports=clientDeadlines;
