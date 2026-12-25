const {createHash}=require('node:crypto');
const pick=(x,keys)=>Object.fromEntries(keys.split(' ').map(k=>[k,x?.[k]]));
function overview(s,hash){
  const read=s.read||{};
  const cards=s.campaigns.map(c=>{
    const pending=u=>!read['discord:'+u.messageId]&&!read['u:'+(u.channelId||u.id)+':'+(u.lastAt||'')+':'+hash(u.message)];
    const all=(c.unanswered||[]).filter(pending);
    const own=all.filter(u=>/^Ty\b/.test(u.coach||''));
    const mine=['capcut','yri'].includes(c.id);
    const waiting=mine?(c.id==='yri'&&!own.length?all:own):all;
    const tags=(c.tagged||[]).filter(pending).filter(u=>!waiting.some(m=>m.channelId===u.channelId));
    const messages=[...waiting,...tags];
    return {...pick(c,'id name paused messageCheckedAt discordScannedAt scannedAt cpm trend budgetUsed targetCpm cpmAt targetSource'),
      open:messages.length,oldest:messages.map(m=>m.startAt||m.lastAt).filter(Boolean).sort()[0],
      blockers:c.bottlenecks?.evidence?.filter(e=>!e.stale).length};
  });
  const unread=(s.coaches?.items||[]).filter(m=>!read['co:'+m.channelId+':'+(m.watch!==undefined?m.messageId:(m.lastAt||'')+':'+hash(m.text))]);
  const today={
    coaches:unread.length,mentions:unread.filter(m=>m.kind==='mention'&&!m.answered&&!s.coaches?.replied?.[m.messageId]).length,
    reviews:s.capcutVideos?.items?.filter(x=>x.mine).length,
    slack:(s.slack||[]).filter(m=>!read['s:'+m.channel+':'+(m.lastAt||'')+':'+hash(m.text)]).length,
    dms:(s.dms||[]).filter(m=>!read['dm:'+m.id+':'+(m.lastAt||'')+':'+hash(m.text)]).length
  };
  return {...pick(s,'sample live syncClock coachesError mcpConfigured mcpOAuth mcpMini messageSync schedule capcutPause chat'),today,
    coachesStatus:pick(s.coachesStatus,'startedAt problem sidebarAt'),coaches:pick(s.coaches,'scannedAt unmapped'),
    capcutVideos:pick(s.capcutVideos,'at failed'),discordInbox:pick(s.discordInbox,'at failed'),
    scanStatus:pick(s.scanStatus,'lp lpAt lpAttempt lpFailures lpSource lpError slackAt'),
    runner:pick(s.runner,'lastPollAt chrome lastSlot'),settings:{campaigns:(s.settings?.campaigns||[]).map(x=>pick(x,'id active'))},
    queue:s.queue.slice(-40).map(x=>pick(x,'id status source type live startedAt finishedAt createdAt scope runScope campaign')),
    campaigns:cards,ops:{visits:s.ops?.visits}};
}
function coachCounts(s,hash=()=>0){
  const counts={};
  for(const m of s.coaches?.items||[]){
    const key='co:'+m.channelId+':'+(m.watch!==undefined?m.messageId:(m.lastAt||'')+':'+hash(m.text));
    if(s.read?.[key]||m.answered||s.coaches.replied?.[m.messageId])continue;
    if(m.kind==='update'&&!/[?？]|\b(?:please|pls|can you|could you|would you|help|stuck|blocked|let me know|any update|thoughts on)\b/i.test(m.text||''))continue;
    const c=s.campaigns.find(c=>c.name&&c.name.toLowerCase()===m.category?.toLowerCase());
    if(!c)continue;
    const sent=s.queue?.some(a=>a.campaign==='coaches'&&a.type==='discord_send'&&a.live&&a.status==='done'&&a.channelId===m.channelId&&
      (m.watch===undefined||a.replyItem===m.messageId)&&Date.parse(a.createdAt)>=Date.parse(m.lastAt)-1000);
    if(!sent)counts[c.id]=(counts[c.id]||0)+1;
  }
  return counts;
}
function project(s,view,hash){
  if(view==='today')return {...overview(s,hash),coachCounts:coachCounts(s,hash)};
  const selected=s.campaigns.find(c=>c.id===view);
  if(selected){
    s.coachCounts=coachCounts(s,hash);
    delete s.coachCounts[view];
    s.campaigns=s.campaigns.map(c=>c===selected?c:pick(c,'id name scannedAt messageCheckedAt discordScannedAt targetCpm cpm paused unanswered tagged'));
    if(s.coaches)s.coaches={...s.coaches,items:(s.coaches.items||[]).filter(m=>m.category===selected.name)};
    s.campaignAudits={[view]:s.campaignAudits?.[view]};
    s.applications={[view]:s.applications?.[view]};
    delete s.discordInbox;
  }
  if(!selected)for(const c of s.campaigns)delete c.cpmBreakdown;
  if(!['today','brief','ops','calendar','audits'].includes(view))delete s.calendar;
  if(!['today','brief','ops','settings'].includes(view))delete s.brief;
  if(!['formats','ops','settings'].includes(view)&&!selected)delete s.formats;
  if(['coaches','reports','health','slack','calendar','settings','formats'].includes(view))
    s.campaigns=s.campaigns.map(c=>pick(c,'id name scannedAt messageCheckedAt discordScannedAt paused targetCpm'));
  return s;
}
function sendView(req,res,state){
  const body=JSON.stringify(state);
  const tag='"'+createHash('sha256').update(body).digest('hex')+'"';
  res.set({'ETag':tag,'Cache-Control':'private, no-cache'});
  if(req.get('if-none-match')===tag)return res.status(304).end();
  return res.type('json').send(body);
}
module.exports={overview,project,sendView};
