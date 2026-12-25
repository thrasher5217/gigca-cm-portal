const {notes,reports}=require('./eod');
const DAY=86400000;
function signals(c,inbox,archive,now=Date.now()){
  const fresh=(at,ms)=>Date.parse(at)<=now&&Date.parse(at)>=now-ms;
  const name=c.name.toLowerCase();
  const matches=s=>s?.toLowerCase()===name;
  const recent=reports((inbox?.items||[]).filter(m=>matches(m.category)&&m.lastAt&&m.text),inbox?.authorIds||{});
  const byCoach=new Map();
  for(const r of [...recent,...archive.rows.filter(r=>matches(r.campaign))].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))){
    const key=r.coach.trim().toLowerCase();
    if(byCoach.has(key)||!fresh(r.at,7*DAY))continue;
    byCoach.set(key,r);
  }
  const evidence=[];
  for(const row of byCoach.values()){
    const n=row.notes||notes(row.text);
    for(const text of new Set([...n.flags,...n.actions])){
      evidence.push({source:'Coach EOD',coach:row.coach,at:row.at,text:text.slice(0,300),channel:row.channelId,id:row.id,stale:!fresh(row.at,2*DAY)});
    }
  }
  const seen=new Set();
  for(const m of c.unanswered||[]){
    if(m.channelId&&Date.parse(m.lastAt)<=now-15*3600000)seen.add(m.channelId);
  }
  const checked=c.messageCheckedAt||c.discordScannedAt;
  if(seen.size&&checked)evidence.push({source:'Discord',at:checked,text:seen.size+' channels waiting over 15 hours',stale:!fresh(checked,30*60000)});
  if(!c.paused){
    const idle=(c.creators||[]).filter(x=>x.postsAllTime>0&&x.daily?.length>=7&&x.daily.slice(-4,-1).every(v=>v===0)).length;
    if(idle)evidence.push({source:'Launchpoint',at:c.scannedAt,text:idle+' previously active creators missed the last three completed days',stale:!fresh(c.scannedAt,3600000)});
    if(c.cpm!=null&&c.targetCpm>0&&c.cpm>c.targetCpm)evidence.push({source:'Launchpoint',at:c.scannedAt,text:'7-day CPM above target by '+Math.round(100*(c.cpm/c.targetCpm-1))+'%',stale:!fresh(c.scannedAt,3600000)});
  }
  return {lastReport:byCoach.values().next().value?.at,partial:!!(archive.delayed||archive.gap||inbox?.unmapped),
    evidence:evidence.sort((a,b)=>Number(a.stale)-Number(b.stale)||Date.parse(b.at)-Date.parse(a.at)).slice(0,10)};
}
module.exports={signals};
