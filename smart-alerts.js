// Today receives counts and timestamps only. Message bodies stay in the source views.
function smartAlerts(s,{now,today,due,hash}){
  const ops=s.ops||{}, list=value=>Array.isArray(value)?value:[];
  const seen=new Set(),clients=list(ops.clients),messages=list(ops.cmsgs);
  const replied=new Set(messages.filter(m=>m.repliedAt&&m.key).map(m=>m.key));
  const deadlines=[];
  function consider(key,at){
    if(!Number.isFinite(at)||seen.has(key)||replied.has(key))return;
    seen.add(key);
    const end=due(at);
    if(end<=now+15*60000)deadlines.push(end);
  }
  for(const m of messages){
    if(!m.repliedAt&&!clients.find(x=>x.id===m.client)?.cm)consider(m.key||m.id||m,Date.parse(m.at));
  }
  for(const client of clients){
    if(client.cm)continue;
    const terms=String(client.match||'').toLowerCase().split(',').map(t=>t.trim().replace(/^#/,'')).filter(Boolean);
    for(const m of list(s.slack)){
      if(terms.some(t=>[m.channel,m.from].some(v=>String(v||'').toLowerCase().includes(t))))
        consider('s:'+m.channel+':'+(m.lastAt||'')+':'+hash(m.text),Date.parse(m.lastAt));
    }
  }
  const strikes=new Map();
  for(const x of list(ops.strikes)){
    const name=String(x.who||'').trim().toLowerCase();
    if(!name||x.void||!/^\d{4}-\d\d-\d\d$/.test(x.date)||x.date>today||!x.date.startsWith(today.slice(0,7)))continue;
    strikes.set(name,(strikes.get(name)||0)+1);
  }
  const late=list(ops.actions).filter(a=>!a.done&&/^\d{4}-\d\d-\d\d$/.test(a.due)&&a.due<today);
  const failed=new Set();
  if(s.mcpConfigured){
    if(s.scanStatus?.lpFailures?.length||s.scanStatus?.lpError&&Date.parse(s.scanStatus.lpError)> (Date.parse(s.scanStatus.lpAt)||0))failed.add('Analytics');
    if(s.discordInbox?.failed)failed.add('Discord mentions');
    if(s.coachesStatus?.problem)failed.add('Coaches');
    if(s.capcutVideos?.failed&&!s.capcutPause?.paused)failed.add('Video reviews');
    if(s.campaigns.some(c=>!c.paused&&s.messageSync?.[c.id]&&s.messageSync[c.id]!=='ok'))failed.add('Campaign messages');
  }
  const crossings=s.campaigns.filter(c=>!c.paused&&c.targetCpm>0&&Number.isFinite(c.targetCpm)&&
    Number.isFinite(c.previousRollingCpm)&&c.previousRollingCpm<=c.targetCpm&&Number.isFinite(c.cpm)&&
    c.cpm>c.targetCpm&&!s.scanStatus?.lpFailures?.includes(c.id)).map(c=>c.id);
  return {clients:deadlines.length,earliest:deadlines.length?Math.min(...deadlines):null,
    strikes:[...strikes.values()].filter(n=>n>=3).length,late:late.length,oldest:late.map(x=>x.due).sort()[0],
    failed:[...failed],crossings,updated:ops.updatedAt};
}
module.exports={smartAlerts};
