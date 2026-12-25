'use strict';
const list=v=>Array.isArray(v)?v:[];
const text=v=>typeof v==='string'?v.trim().slice(0,1200):'';
function record(ops,key,value,at){
  const events=[];
  function add(kind,campaign,title,note){
    events.push({at,kind,campaign:text(campaign),title,note,actor:'Portal owner'});
  }
  if(key==='actions'&&Array.isArray(value)){
    const before=new Map(list(ops.actions).filter(x=>x?.id).map(x=>[x.id,x]));
    const proof=require('./public/weekly-audit').proof;
    for(const task of value){
      const prior=before.get(task?.id);
      if(!prior)continue;
      before.delete(task.id);
      const changes=[];
      if(text(task.due)!==text(prior.due))changes.push('Deadline '+(text(prior.due)||'unset')+' → '+(text(task.due)||'unset')+' ET');
      if(!!task.done!==!!prior.done)changes.push(task.done?'Marked done':'Reopened');
      const link=proof(task.proof),previous=proof(prior.proof);
      if(link!==previous)changes.push(link?(previous?'Proof changed':'Proof attached'):'Proof removed');
      if(!changes.length)continue;
      add('followup',task.camp,changes.join(' · '),[text(task.owner),text(task.task),
        task.done&&!link?'Needs proof':''].filter(Boolean).join(' · '));
      Object.assign(events.at(-1),{change:true,taskId:task.id,proof:link||undefined});
    }
    for(const prior of before.values()){
      add('followup',prior.camp,'Removed from Team',[text(prior.owner),text(prior.task),text(prior.due)].filter(Boolean).join(' · '));
      Object.assign(events.at(-1),{change:true,taskId:prior.id});
    }
  }
  if(key==='reviewNotes'){
    const refs=new Set(list(ops.decisionHistory).map(x=>x.ref).filter(Boolean));
    for(const [id,entry] of Object.entries(value||{})){
      if(!/^decision_[a-z0-9]+$/.test(id)||!text(entry?.ref)||refs.has(id+entry.ref)||ops.reviewNotes?.[id]?.ref===entry.ref)continue;
      if(!['Excused','Not a strike','Late','Auto'].includes(entry.outcome))continue;
      add('review',entry.campaign,entry.outcome+' · '+text(entry.who),
        [text(entry.basis),text(entry.note)].filter(Boolean).join(' · '));
      events.at(-1).ref=id+entry.ref;
    }
  }
  if(key==='strikes'||key==='gated'){
    const before=new Map(list(ops[key]).map(x=>[x?.id,x]));
    for(const row of list(value)){
      if(!row?.id)continue;
      const prior=before.get(row.id);
      if(key==='strikes'){
        if(prior&&!!prior.void===!!row.void)continue;
        const label=row.void?'Strike overturned':prior?'Strike reinstated':'Strike logged';
        const original=prior||row;
        const evidence=[original.date,original.trig,original.note,original.step].map(text).filter(Boolean).join(' · ');
        add('strike',row.camp,label+' · '+text(row.who),prior||row.void?
          'No reversal reason recorded · Original strike · '+(evidence||'No evidence recorded'):evidence);
      }else{
        const status=r=>r?.declined?'Declined':r?.doneAt?'Marked done':null;
        if(!status(row)||status(row)===status(prior))continue;
        const evidence=text(row.yes);
        add('approval',row.camp,status(row)+' · '+text(row.action),
          [text(row.why),evidence?'Recorded evidence (unverified) · '+evidence:'No approval evidence recorded'].filter(Boolean).join(' · '));
      }
    }
  }
  if(events.length)ops.decisionHistory=[...list(ops.decisionHistory),...events];
}
function visibleOps(ops,campaign){
  const {decisionHistory,...visible}=ops||{};
  if(visible.reviewNotes)visible.reviewNotes=Object.fromEntries(Object.entries(visible.reviewNotes).filter(([k])=>!k.startsWith('decision_')));
  if(campaign){
    const ids=new Set(list(ops?.actions).filter(x=>x?.camp===campaign).map(x=>x.id));
    visible.originalDeadlines=list(decisionHistory).filter(x=>x.kind==='followup'&&!x.change&&x.campaign===campaign&&ids.has(x.taskId))
      .map(x=>({id:x.taskId,camp:campaign,due:x.originalDue||text(x.note).match(/ · Due (\d{4}-\d\d-\d\d)$/)?.[1]}));
  }
  return visible;
}
function approvedTask(task){
  return {kind:'followup',at:task.approvedAt,campaign:task.camp,actor:'Portal owner',
    title:'Follow-up approved · '+text(task.owner),note:text(task.task)+' · Due '+text(task.due),originalDue:task.due,source:task.source,taskId:task.id};
}
function page(ops,policy,queue,query){
  const rows=[...list(ops.decisionHistory)];
  for(const e of list(policy)){
    const quota=e.kind==='quota';
    rows.push({kind:e.kind,campaign:e.campaign,at:e.at,actor:e.actor,
      title:quota?e.owner+' · '+e.count+' formats for '+e.date:'Rules effective '+e.date,
      note:e.note,source:quota?e.source:null,rules:quota?null:e.rules});
  }
  for(const job of list(queue)){
    if(job?.type!=='offboard')continue;
    const who=text(job.creator)||'Unknown creator',ref='Job '+text(job.id);
    const legacyCancellation=job.status==='cancelled'&&!job.finishedAt;
    if(job.createdAt){
      rows.push({kind:'offboard',at:job.createdAt,campaign:job.campaign,
        actor:job.removalPreview?'Portal owner':'Requester unknown',
        title:(legacyCancellation?'Offboarding requested, later cancelled · ':'Offboarding requested · ')+who,
        note:[job.removalPreview?'Portal preview confirmed':'No preview record',text(job.removalPreview?.programName),legacyCancellation?'Cancellation time unknown':'',legacyCancellation?text(job.detail):'',ref].filter(Boolean).join(' · ')});
    }
    if(!job.finishedAt||!['failed','done','cancelled'].includes(job.status))continue;
    const kick=/^done(?: - already not in the server)?$/.test(job.steps?.kick);
    const removed=job.steps?.launchpoint==='done';
    const timeout=/^No report after/i.test(job.detail||'');
    const cancelled=job.status==='cancelled';
    const title=cancelled?'Offboarding cancelled':timeout?'Offboarding timed out':
      removed&&kick?'Offboarded':'Offboarding incomplete';
    const detail=cancelled?text(job.detail):job.status==='failed'?(text(job.detail)||'Failure reason unavailable'):'';
    rows.push({kind:'offboard',at:job.finishedAt,campaign:job.campaign,actor:'Portal job history',
      title:title+' · '+who,note:[!job.steps?.kick?'No Discord runner report received':
        'Discord runner · '+(kick?'removal confirmed':'removal unverified'),
        'Launchpoint via portal · '+(removed?'removal confirmed':'removal unverified'),detail,ref].filter(Boolean).join(' · ')});
  }
  const saved=new Set(rows.filter(r=>r.kind==='followup'&&!r.change).map(r=>r.taskId));
  for(const task of list(ops.actions)){
    if(task?.approvedAt&&!saved.has(task.id))rows.push({...approvedTask(task),actor:'Existing task · current details'});
  }
  const filtered=rows.filter(x=>(!query.kind||x.kind===query.kind)&&(!query.campaign||x.campaign===query.campaign))
    .reverse().sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  const offset=Math.max(0,Number.parseInt(query.offset,10)||0);
  const items=filtered.slice(offset,offset+25).map(row=>{
    if(!/^https:\/\/notes\.granola\.ai\//i.test(row.source))return row;
    const {source,...visible}=row;
    return visible;
  });
  return {total:filtered.length,items};
}
module.exports={record,visibleOps,page,approvedTask};
