// A full scan at :43 covers that hour's Slack check. Use UTC slot IDs to
// distinguish the two 1 AM hours when Chicago leaves daylight saving time.
function slackSlot(now, minute=43) {
  const hour=3600000;
  const at=Math.floor((now-minute*60000)/hour)*hour+minute*60000;
  return new Date(at).toISOString();
}
function browserParts(parts, askedDms) {
  // Coaches here is directory maintenance only. Never widen a failed MCP
  // request into a browser scan. YRI still needs the Team Ty category filter.
  return parts.filter(p=>['dc.yri','coaches','slack'].includes(p) || (p==='dms' && askedDms));
}
function mcpTargets(parts) {
  return [...new Set(parts.filter(p=>p.startsWith('dc.') && p!=='dc.yri').map(p=>p.slice(3)))];
}
function needsMap(at,now) {
  const age=now-Date.parse(at);
  return !(age>=0 && age<12*3600000);
}
// One read per campaign even when several requests share a claim.
async function refreshMessages(jobs,poll,finish) {
  const targets=new Set(jobs.flatMap(job=>job.waitingFor.filter(p=>p.startsWith('mcp.'))));
  await Promise.all([...targets].map(async part=>{
    let ok=false;
    try { ok=await poll(part.slice(4))===true; } catch {}
    finish(jobs.filter(job=>job.waitingFor.includes(part)).map(job=>job.id),part,ok);
  }));
}
function interruptMcp(queue,now) {
  let changed=false;
  for(const job of queue) {
    if(job.type!=='rescan'||job.status!=='running')continue;
    for(const part of job.waitingFor||[]) if(part.startsWith('mcp.')||part==='capcut'){
      finishPart(job,part,false,'MCP check interrupted by portal restart',now);
      changed=true;
    }
  }
  return changed;
}
function needsSlack(now, previous, parts, minute=43, retryAt=0) {
  const slot=slackSlot(now,minute);
  return !parts.includes('slack') && (previous!==slot || (retryAt>0 && now>=retryAt));
}
function cancelDisabled(queue, settings, now) {
  let changed=false;
  for (const job of queue) {
    if (job.status!=='pending') continue;
    const creator = job.type==='discord_send' && job.campaign==='capcut';
    const disabled = (creator && job.source==='auto welcome' && settings.autoWelcome===false) ||
      (creator && /^check-in:/.test(job.source) && settings.nudges?.enabled===false) ||
      (job.type==='approve_videos' && job.source==='11 PM run' && settings.autoApproveVideos===false) ||
      (job.type==='slack_msg' && /^(midnight|[0-9]{2}:[0-9]{2})$/.test(job.source) && settings.devinReminder?.enabled===false);
    if (disabled) {
      Object.assign(job,{status:'cancelled',finishedAt:now,detail:'Automation disabled'});
      changed=true;
    }
  }
  return changed;
}
// A combined check completes only after both the runner and Railway have reported.
function finishPart(job,part,ok,detail,now) {
  if (job.status!=='running') return;
  if (!job.waitingFor) job.waitingFor=['browser'];
  if (!job.waitingFor.includes(part)) return;
  job.waitingFor=job.waitingFor.filter(x=>x!==part);
  if (!ok) job.scanFailure=detail || 'Scan failed';
  if (!job.waitingFor.length) {
    job.status=job.scanFailure?'failed':'done';
    job.finishedAt=now;
    job.detail=job.scanFailure || detail;
    delete job.waitingFor;
    delete job.scanFailure;
  }
}
module.exports={interruptMcp,browserParts,mcpTargets,needsMap,refreshMessages,slackSlot,needsSlack,cancelDisabled,finishPart};
