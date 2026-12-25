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
  const rows=actions.sort((a,b)=>a.order-b.order).slice(0,7);
  return `<section class="todayFocus"><div class="glowHead"><h1>Today</h1><span>${esc($('#pdate').textContent)}</span></div>
    <div class="bar"><strong>Needs attention</strong><span class="sp"></span><a class="lk" href="#ops/highlights">Checklist →</a></div>
    <div class="card">${rows.map(a=>`<a class="priorityLink" href="#${esc(a.href)}"><span><b>${esc(a.name)}</b><small>${esc(a.detail)}</small></span><strong>${a.n??'—'}</strong><span>→</span></a>`).join('')||'<p>Nothing waiting in the available data.</p>'}</div>
    <div class="bar"><a class="lk" href="#campaigns">All campaigns →</a><span class="sp"></span><a class="lk" href="#calendar">Calendar →</a><a class="lk" href="#creators">Creator progress →</a></div></section>`;
}
