function vToday(){
  const t=S.today||{},actions=[];
  const add=(href,name,n,detail,order)=>actions.push({href,name,n,detail,order});
  const age=t=>t?ago(t):'Not verified';
  for(const c of S.campaigns){
    const mine=MINE.includes(c.id);
    if(mine&&c.open)add(c.id+'/reply',c.name+' replies',c.open,'Oldest '+age(c.oldest)+' · Discord '+age(c.messageCheckedAt||c.discordScannedAt),Date.parse(c.oldest)||0);
    if(!c.paused&&c.blockers)add(c.id+'/insights',c.name+' bottlenecks',c.blockers,'Coach EOD and scan evidence',9e12);
  }
  if(t.coaches||!S.coaches?.scannedAt)add('coaches','Coaches server',S.coaches?.scannedAt?t.coaches:null,(t.mentions||0)+' unread mentions · '+age(S.coaches?.scannedAt),t.mentions?1:4e12);
  if(t.reviews||!S.capcutVideos?.at)add('capcut/videos','CapCut video reviews',S.capcutVideos?.at?t.reviews:null,'Launchpoint · '+age(S.capcutVideos?.at),3e12);
  if(t.slack+t.dms)add('slack','Slack and direct messages',t.slack+t.dms,'Slack · '+age(S.scanStatus?.slackAt),2e12);
  const rows=actions.sort((a,b)=>a.order-b.order);
  const urgent=[],a=t.alerts||{};
  const alert=(href,name,n,detail)=>urgent.push({href,name,n,detail});
  if(a.clients)alert('ops/clients?review=urgent','Client reply deadline',a.clients,'Earliest '+cdTxt(a.earliest-Date.now())+' · Client log and Slack');
  if(a.failed?.length)alert('health','Source checks failed',a.failed.length,a.failed.join(' · '));
  for(const id of a.crossings||[]){
    const c=S.campaigns.find(c=>c.id===id);
    if(c)alert(id+'/insights',c.name+' crossed target',money(c.cpm),'7-day CPM vs '+money(c.targetCpm)+' · At or below target yesterday · Launchpoint '+age(c.cpmAt));
  }
  if(a.late)alert('ops/team?review=overdue','Overdue commitments',a.late,'Oldest due '+a.oldest+' ET · Team log '+age(a.updated));
  if(a.strikes)alert('ops/team?review=strikes','People at 3+ strikes',a.strikes,'Current month · Team log '+age(a.updated));
  const links=list=>list.map(a=>`<a class="priorityLink" href="#${esc(a.href)}"><span><b>${esc(a.name)}</b><small>${esc(a.detail)}</small></span><strong>${esc(String(a.n??'—'))}</strong><span>→</span></a>`).join('');
  const open=$('#routineSummary')?.open||(!$('#routineSummary')&&!urgent.length);
  return `<section class="todayFocus"><div class="glowHead"><h1>Today</h1><span>${esc($('#pdate').textContent)}</span></div>
    <div class="bar"><strong>Priority alerts</strong><span class="sp"></span><a class="lk" href="#ops/highlights">Checklist →</a></div>
    ${urgent.length?'<div class="card" role="status">'+links(urgent)+'</div>':'<p class="hint">'+(t.alerts?'No priority alerts in the available data.':'Priority checks unavailable.')+'</p>'}
    <details class="card" id="routineSummary" ${open?'open':''}><summary>${+etP(Date.now()).hour<12?'Morning':'Afternoon & evening'} summary · ${plural(rows.length,'queue')}</summary>
      ${links(rows)||'<p>No routine items in the available data.</p>'}</details>
    <div class="bar"><a class="lk" href="#campaigns">All campaigns →</a><span class="sp"></span><a class="lk" href="#calendar">Calendar →</a><a class="lk" href="#creators">Creator progress →</a></div><details><summary>Campaign pulse · 7-day CPM, change vs prior week, budget and queue</summary><div class="miniStrip">${S.campaigns.map(c=>`<a href="#${esc(c.id)}"><b>${esc(c.name)} ${coachFlag(c.id)}</b><small>${c.cpm==null?'Unavailable':money(c.cpm)} / ${c.targetCpm?money(c.targetCpm):'No target'}</small><small>WoW ${c.trend==null?'unknown':(c.trend>0?'+':'')+c.trend+'%'} · Budget ${c.budgetUsed==null?'unknown':c.budgetUsed+'%'}</small><small>${c.open} waiting · ${age(c.cpmAt||c.scannedAt)}</small></a>`).join('')}</div></details></section>`;
}
