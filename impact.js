'use strict';
const {hash}=require('./portfolio');
const DAY=86400000;
const definitions=[
  ['Drafts','Draft review','drafts waiting 72h','Run a joint review session','Ask the two busiest CMs to separate internal review from brand holds. Assign one reviewer to the oldest actionable batch and check back tomorrow.','Publish the handoff that worked. Ask another CM to run it without you.','Check that first-pass quality and posting volume held.'],
  ['Onboarding','Pending onboarding checks','onboarding records waiting 48h','Unblock first posts','Have coaches label the oldest cases by missing proof, team review or account setup. Fix the most common team-controlled step with its owner.','Turn the fix into a checklist and pilot it with a second coach.','Compare first posts after seven days. An empty queue alone is insufficient.'],
  ['Campaigns','pending format reviews','pending format matches','Shorten format review','Ask the busiest CMs to review a sample of unmatched clips together. Document the top mismatch and send reproducible examples to the product owner.','Agree on an acceptance test with Product, then check the rollout in a second campaign.','Verify match accuracy and confirm creators are credited correctly.'],
  ['Campaigns','no first post over 5 days','late first posts','Improve creator activation','Work with coaches to identify the step before the first missed post. Try one change in two cohorts and compare the next week.','Teach the better-performing coach’s process to the next cohort and credit the coach.','Confirm the roster stayed comparable and actual posts increased.']
];
function impact(view,queue,records={},now=Date.now()){
  const measures={},ideas=[];
  const fresh=(s,age)=>s?.at>now-age&&!s.failed;
  const ready=fresh(view.health.Campaigns,20*60000);
  if(ready){
    for(const x of view.gaps){
      const key=hash('cost:'+x.id);
      measures[key]={value:x.cost,unit:'CPM',at:view.health.Campaigns.at};
    }
    const top=view.gaps.find(x=>x.excess>0);
    if(top){
      const key=hash('cost:'+top.id);
      ideas.push({key,title:'Reduce cost per view',scope:top.name,unit:'CPM',category:'Margin',excess:top.excess,
        reason:'Largest 30-day cost gap above the contracted rate at current volume.',
        action:'Compare the top and bottom formats with the CM. Test one lower-cost format for a week with the same posting volume. Confirm economics with Finance before scaling.',
        growth:'Lead the test with the CM, share the result with Finance and teach the winning approach to a second campaign.',
        guard:'Check delivery, views and coach cost. Validate actual gross profit separately.'});
    }
  }
  const queues=[];
  for(const [source,title,unit,heading,action,growth,guard] of definitions){
    const status=queue.status[source];
    if(!fresh(status,40*60000)||status.missing?.length)continue;
    const items=queue.items.filter(i=>!i.cleared&&i.source===source&&i.title===title);
    if(items.some(i=>!i.ages&&!Number.isInteger(i.count)))continue;
    const count=i=>i.ages?(i.ages[source==='Drafts'?72:48]||0):i.count;
    const rows=items.filter(i=>count(i)>0).sort((a,b)=>count(b)-count(a));
    const key=hash(source+':'+title),value=rows.reduce((n,i)=>n+count(i),0);
    measures[key]={value,unit,at:status.at};
    if(value)queues.push({key,title:heading,category:'Team leverage',unit,reach:rows.length,
      scope:rows.slice(0,2).map(i=>i.campaign+' ('+count(i)+')').join(' · '),
      reason:'Affects '+rows.length+(rows.length===1?' campaign':' campaigns')+'. Start with the largest queues.',action,growth,guard});
  }
  queues.sort((a,b)=>b.reach-a.reach);
  if(queues.length)ideas.push(queues[0]);
  if(ready&&view.clientMappingReady&&view.slackStatus==="ok"&&view.slackAt&&Date.parse(view.slackAt)>now-2*3600000){
    const unique=new Map();
    for(const c of view.rows)for(const m of c.waiting)unique.set(m.id,{...m,name:c.name});
    const key=hash('audits:unanswered:'+JSON.stringify(view.rows.map(r=>[r.id,r.channel]).sort()));
    measures[key]={value:unique.size,unit:'unanswered client messages',at:Date.parse(view.slackAt)};
    if(unique.size){
      const first=[...unique.values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))[0];
      ideas.push({key,title:'Close the oldest client loop',category:'Client trust',unit:'unanswered client messages',
        scope:first.name,reason:'Oldest matching Slack message is from '+String(first.at).slice(0,10)+'.',
        action:'Compare the client’s question with the latest Granola notes. Agree on an owner and a delivery date with the CM, then verify the result with the client.',
        growth:'Bring the client’s requested outcome and the evidence of delivery to the next account review.',
        guard:'Confirm closure in Slack. Messages aging out of the inbox can also lower this count.'});
    }
  }
  if(ideas.length<3)ideas.push(...queues.slice(1,4-ideas.length));
  if(fresh(view.health.Accounting,20*60000)&&view.loss.length){
    const x=view.loss[0];
    ideas.unshift({key:hash('client:'+x.clientId+view.month),title:'Diagnose the biggest client loss',scope:x.clientName,
      category:'Gross profit',loss:x.deliveredGrossProfitCents,unit:'MTD gross profit',
      reason:'Largest negative delivered gross profit in this accounting month.',
      action:'Check delivery recognition, free-view credits, creator pay and coaching cost with Finance. Separate timing effects from recurring losses before recommending changes.',
      growth:'Own a recovery plan with the account lead. Document which actions Finance verified and credit the team that delivered them.',
      guard:'Compare like-for-like delivery. Month-to-date changes alone do not prove savings.'});
  }
  if(fresh(view.health.Accounting,20*60000))for(const x of view.clients){
    if(Number.isFinite(x.deliveredGrossProfitCents))measures[hash('client:'+x.clientId+view.month)]={value:x.deliveredGrossProfitCents,unit:'MTD gross profit',at:view.health.Accounting.at};
  }
  return {ideas:ideas.map(i=>({...i,measure:measures[i.key]})),
    records:Object.entries(records).map(([key,v])=>({...v,key,current:measures[key]})).sort((a,b)=>b.at-a.at)};
}
function record(data,records,key,action,now=Date.now()){
  const idea=data.ideas.find(x=>x.key===key);
  if(action==='start'&&idea?.measure&&!records[key]){
    records[key]={at:now,title:idea.title,scope:idea.scope,baseline:idea.measure,guard:idea.guard};
    return true;
  }
  if(!Object.hasOwn(records,key))return false;
  if(action==='archive'){delete records[key];return true}
  return false;
}
module.exports={impact,record};
