// A full scan at :43 covers that hour's Slack check. Use UTC slot IDs to
// distinguish the two 1 AM hours when Chicago leaves daylight saving time.
function slackSlot(now, minute=43) {
  const hour=3600000;
  const at=Math.floor((now-minute*60000)/hour)*hour+minute*60000;
  return new Date(at).toISOString();
}
function browserParts(parts, askedDms) {
  return parts.filter(p=>!p.startsWith('lp.') && p!=='dc.capcut' && (p!=='dms' || askedDms));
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
module.exports={browserParts,slackSlot,needsSlack,cancelDisabled,finishPart};
