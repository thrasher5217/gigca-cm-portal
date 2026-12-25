function syncRows(s,now=Date.now()){
  const list=[],ss=s.scanStatus||{},queue=s.queue||[],on=s.mcpConfigured;
  function add(name,success,attempt,interval,enabled,error,fix,schedule){
    const ms=typeof success==='number'?success:Date.parse(success);
    const late=interval&&Number.isFinite(ms)&&now-ms>interval*2;
    const issue=error||(late?'No recent successful check.':!ms?'No successful check recorded.':'');
    list.push({name,success,attempt,enabled,issue,fix,schedule,interval});
  }
  const m=60000;
  add('Mac Mini',s.runner?.lastPollAt,s.runner?.lastPollAt,30000,true,null,'settings');
  add('Discord mentions',s.discordInbox?.at,s.syncClock?.mentions,m,on,s.discordInbox?.failed?'Recent mentions may be missing.':'','slack');
  add('Coaches server',s.coaches?.scannedAt,s.coachesStatus?.startedAt,5*m,on,s.coachesStatus?.problem|| (s.coaches?.unmapped?'Some channels are missing from the sidebar map.':''),'coaches');
  add('Coaches sidebar',s.coachesStatus?.sidebarAt,null,12*60*m,s.mineCheck?.enabled,null,'coaches');
  add('Video queue',s.capcutVideos?.at,s.syncClock?.video,5*m,on&&!s.capcutPause?.paused,s.capcutVideos?.failed?'Video queue may be incomplete.':'','capcut/videos');
  for(const c of s.campaigns||[]){
    const enabled=s.settings?.campaigns?.find(x=>x.id===c.id)?.active!==false;
    if(c.id==='yri'){
      add('YRI · Mini',c.discordScannedAt,null,60*m,s.mineCheck?.enabled,null,'yri/responses');continue;
    }
    const failed=ss.lpFailures?.includes(c.id)||ss.lp?.includes(c.id+' ');
    const mapping=failed&&ss.lp?.includes('list_programs_across_brands');
    add(c.name+' · Analytics',c.scannedAt,ss.lpAttempt||ss.lpError||ss.lpAt,15*m,on,
      failed?(mapping?'Launchpoint could not match this program to a workspace. The last saved numbers remain visible.':'Analytics refresh failed. Showing the previous scan.'):'',c.id);
    add(c.name+' · Messages',c.messageCheckedAt,s.syncClock?.messages,5*m,on&&enabled&&!(c.id==='capcut'&&s.capcutPause?.paused),
      s.messageSync?.[c.id]&&s.messageSync[c.id]!=='ok'?'New replies may be missing. Check the program and Discord connection.':'',c.id+'/responses');
  }
  add('Slack',ss.slackAt,null,60*m,true,null,'slack','Hourly at :43 CT');
  add('Dashboard totals',s.lpDash?.at||s.lpDash?.scannedAt,null,null,null,null,'campaigns','On request');
  for(const [title,config,type,source,link] of [
    ['Check-in nudges',s.nudges?.cfg,'discord_send',/^check/i,'settings'],
    ['Auto welcome',s.autoWelcome,'discord_send',/^auto welcome/,'settings'],
    ['Video approvals',s.videoApprovals?.cfg,'approve_videos',null,'capcut/approvals'],
    ['Devin reminders',s.devinReminder?.cfg,'slack_msg',null,'settings']]){
    const jobs=queue.filter(a=>a.type===type&&(!source||source.test(a.source))).reverse();
    const j=jobs[0];
    add(title,jobs.find(a=>a.status==='done')?.finishedAt,j?.startedAt||j?.createdAt,null,config?.enabled,
      j?.status==='failed'?'The last job failed. Review its history before retrying.':'',link,config?.time||config?.times?.join(', ')||'Conditional');
  }
  const texts=s.runner?.pings||[];
  add('Check-in texts',texts.find(x=>x.status==='sent')?.sentAt,texts[0]?.claimedAt,null,s.pings?.enabled,null,'settings',s.pings?.times?.join(', '));
  return list;
}
function syncLabel(){
  const rows=syncRows(S),issues=rows.filter(r=>r.enabled&&r.issue&&r.interval);
  const alerts=statusLines().filter(x=>['off','bad'].includes(x.k));
  const messages=rows.filter(r=>r.enabled&&r.name.endsWith('· Messages'));
  const ok=messages.filter(r=>!r.issue).length;
  const warn=issues.length||alerts.length;
  return `<a class="pillinfo ${warn?'amb':''}" href="#health">${warn?'● Sync needs attention':'System health'}${messages.length?' · '+ok+'/'+messages.length+' message feeds current':''} →</a>`;
}
function systemHealth(){
  const stamp=t=>t&&Number.isFinite(new Date(t).getTime())?esc(coachesTime(t)):'Not recorded';
  const ls=lastScans();
  return `<div class="bar"><b>Mac Mini batch</b><span>Last completed · ${stamp(ls.full?.finishedAt)}</span>${nextPill()}</div>
    <p class="hint">MCP checks run independently of the Mini batch. Times are Central. The next check is estimated from the last attempt. A missing or failed read can leave older numbers on screen.</p>
    ${statusLines().filter(x=>x.k!=='on'&&!/MCP/.test(x.t)).map(stLine).join('')}
    <div class="healthGrid">${syncRows(S).map(r=>{
      const base=Date.parse(r.attempt||r.success), next=base+r.interval;
      const label=r.enabled===false?'Off':r.enabled==null?'Unknown':r.issue?'Check':'On';
      return `<article class="card"><div class="bar"><strong>${esc(r.name)}</strong><span class="sp"></span><span class="tag ${label==='Check'?'amb':label==='On'?'grn':''}">${label}</span></div>
        <div class="hint">Last success · ${stamp(r.success)}<br>Last attempt · ${stamp(r.attempt)}<br>Next · ${r.enabled===false?'Off':r.schedule?esc(r.schedule):next>Date.now()?stamp(next):r.interval?'Every '+(r.interval<60000?'30 sec':r.interval/60000+' min'):'Unknown'}</div>
        ${r.issue&&r.enabled!==false?'<p class="amb">'+esc(r.issue)+'</p>':''}
        <a class="lk" href="#${esc(r.fix)}">Review ${r.fix==='settings'?'settings':'source'} →</a></article>`;
    }).join('')}</div>`;
}
if(typeof module!=='undefined')module.exports={syncRows};
