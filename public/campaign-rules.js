'use strict';
const campaignRules=(()=>{
 const defaults={fast:4,standard:10,review:15,minimum:1,runs:5,breakout:null};
 function validate(r){
  return r&&[r.fast,r.standard,r.review].every(x=>Number.isFinite(x)&&x>0&&x<1e5)&&
   r.fast<r.standard&&r.standard<r.review&&r.minimum===1&&
   Number.isInteger(r.runs)&&r.runs>=1&&r.runs<=1000&&
   (r.breakout===null||Number.isSafeInteger(r.breakout)&&r.breakout>0);
 }
 function active(list,id,date){
  const event=[...list].reverse().filter(x=>x.kind==='rules'&&x.campaign===id&&x.date<=date)
   .sort((a,b)=>b.date.localeCompare(a.date))[0];
  return event?.rules||(id==='capcut'?defaults:null);
 }
 function limits(r,x){
  if(!r||!Number.isFinite(x.cpm)||x.cpm<0)return null;
  return {max:x.cpm<r.fast?5:x.cpm<r.standard?3:1,min:r.minimum,review:x.cpm>r.review};
 }
 function evaluate(c,r){
  if(!r||c.paused)return [];
  return (c.creators||[]).filter(x=>!x.isStaff).map(x=>({name:x.name,cpm:x.cpm,...limits(r,x)}));
 }
 function stop(r,format){
  return !!r?.breakout&&format.videos>=r.runs&&Number.isFinite(format.peak)&&format.peak<r.breakout;
 }
 function preview(c,r,baseline){
  const rows=[],formats=[],unknown=[];
  const history=c.formatViews?.all?.formats;
  if(!c.paused&&r){
   for(const x of c.creators||[]){
    if(x.isStaff)continue;
    const before=limits(baseline,x),after=limits(r,x);
    const changed=!!after&&(!before||before.max!==after.max||before.review!==after.review);
    rows.push({name:x.name,coach:x.coach,cpm:x.cpm,before,changed,...after});
   }
   for(const f of history||[]){
    if(!r.breakout||!f.name||f.name==='(no format)'||!Number.isInteger(f.videos)||f.videos<r.runs)continue;
    if(!Number.isFinite(f.peak)||f.peak<0)unknown.push({...f,peak:null});
    else if(stop(r,f))formats.push(f);
   }
  }
  return {rows,formats,unknown,measured:Array.isArray(history)&&history.length>0};
 }
 function quota(events,id,week){
  return [...events].reverse().find(x=>x.campaign===id&&x.kind==='quota'&&x.date===week);
 }
 function quotaResult(events,c,week,today){
  const row=quota(events,c.id,week);
  const elapsed=1+(Date.parse(today)-Date.parse(week))/86400000;
  const closed=elapsed>7;
  const goal=Math.min(10,Math.ceil(elapsed*10/7));
  const recorded=row?.at&&Number.isFinite(Date.parse(row.at))?
   new Date(row.at).toLocaleDateString('en-CA',{timeZone:'America/New_York'}):'';
  const final=recorded&&Date.parse(recorded)>=Date.parse(week)+7*86400000;
  const count=Number.isInteger(row?.count)&&row.count>=0?row.count:null;
  const state=c.paused?'Paused':count==null?'Unverified':count>=10?'Goal met':
   closed?(final?'Miss · review with CM':'Final count needed'):count>=goal?'On pace':'Behind pace';
  return {row,state,count,goal,closed,recorded};
 }
 return {defaults,validate,active,limits,evaluate,stop,preview,quota,quotaResult};
})();
if(typeof module!=='undefined')module.exports=campaignRules;
