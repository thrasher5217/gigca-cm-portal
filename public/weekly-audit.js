'use strict';
const weeklyAudit=(()=>{
 const date=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
 const eastern=t=>t&&Number.isFinite(Date.parse(t))?new Date(t).toLocaleDateString('en-CA',{timeZone:'America/New_York'}):'';
 function proof(value){
  if(typeof value!=='string'||value.length>1500||/[\s\\<>"\u0000-\u001f]/.test(value))return '';
  try{
   const u=new URL(value);
   if(u.protocol!=='https:'||u.username||u.password||u.port||u.pathname==='/')return '';
   if(!/(^|\.)(notion\.so|notion\.site|notion\.com|slack\.com|discord\.com|launchpointhq\.com|docs\.google\.com|drive\.google\.com|tiktok\.com|instagram\.com|youtube\.com|youtu\.be)$/i.test(u.hostname))return '';
   return u.href;
  }catch{return ''}
 }
 function commitments(rows,originals,campaign,week,today,includeUpcoming=false){
  const initial=new Map(originals.filter(x=>x.camp===campaign).map(x=>[x.id,x]));
  const between=d=>date(d)&&d>=week.from&&d<=week.to;
  const result=[];
  for(const row of rows){
   if(row?.camp!==campaign)continue;
   const prior=initial.get(row.id);
   const original=date(prior?.due)?prior.due:'',due=date(row.due)?row.due:'';
   const doneAt=row.done?eastern(row.doneAt):'';
   const changed=original&&original!==due;
   if(row.done&&!between(doneAt)&&!between(original)&&!between(due)&&!between(eastern(row.approvedAt)))continue;
   if(!includeUpcoming&&!row.done&&due>week.to&&!between(original)&&!between(eastern(row.approvedAt)))continue;
   const evidence=proof(row.proof);
   const status=row.done?(evidence?'Marked done · proof attached':'Marked done · needs proof'):
    !due?'Needs deadline':due<today?'Overdue':due===today?'Due today':'Open';
   result.push({owner:row.owner||'Unassigned',task:row.task||'Missing task',status,
     deadline:(changed?'Originally '+original+' → ':'')+(due||'Undated'),doneAt,
     late:!!(doneAt&&(original||due)&&doneAt>(original||due)),due,done:!!row.done,
     proof:evidence,source:row.source,priority:row.done?(evidence?3:2):due&&due<today?0:1});
  }
  return result.sort((a,b)=>a.priority-b.priority||a.due.localeCompare(b.due));
 }
 function period(c,week){
  const w=c.lastWeek;
  return w?.start===week.from&&w?.end===week.to?w:null;
 }
 function change(current,previous,unit){
  if(!Number.isFinite(current)||!Number.isFinite(previous))return '';
  const delta=Math.round((current-previous)*100)/100;
  if(!delta)return 'unchanged';
  return (delta>0?'+':'−')+(unit==='$'?'$'+Math.abs(delta).toFixed(2):Math.abs(delta).toLocaleString('en-US'));
 }
 function teamReview(ops,today){
  const actions=Array.isArray(ops?.actions)?ops.actions:[];
  const overdue=[],due=[],proofNeeded=[],byPerson=new Map();
  actions.forEach((task,index)=>{
   if(!task)return;
   const entry={task,index};
   if(task.done){
    if(!proof(task.proof))proofNeeded.push(entry);
   }else if(date(task.due)){
    if(task.due<today)overdue.push(entry);
    if(task.due===today)due.push(entry);
   }
  });
  overdue.sort((a,b)=>a.task.due.localeCompare(b.task.due));
  for(const strike of Array.isArray(ops?.strikes)?ops.strikes:[]){
   const name=String(strike?.who||'').trim().replace(/\s+/g,' '),key=name.toLowerCase();
   if(!name||strike.void||!date(strike.date)||strike.date>today||strike.date.slice(0,7)!==today.slice(0,7))continue;
   if(!byPerson.has(key))byPerson.set(key,{name,records:[]});
   byPerson.get(key).records.push(strike);
  }
  const strikes=[...byPerson.values()].filter(x=>x.records.length>=3).sort((a,b)=>b.records.length-a.records.length);
  for(const x of strikes)x.records.sort((a,b)=>b.date.localeCompare(a.date));
  return {overdue,due,proofNeeded,strikes};
 }
 return {commitments,proof,period,change,teamReview};
})();
if(typeof module!=='undefined')module.exports=weeklyAudit;
