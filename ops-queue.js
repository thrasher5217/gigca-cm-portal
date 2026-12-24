'use strict';
const {oldestApplications}=require('./application-inbox');
const HOUR=3600000;
const sources=['Drafts','Onboarding','Campaigns','Applications'];
const exceptionTool='internal_dashboard_list_campaign_exceptions';
const complete=ok=>{if(!ok) throw Error('Incomplete Ops Queue data')};
const validId=id=>typeof id==='string' && /^[a-z0-9-]{1,80}$/i.test(id);

// Only server-built reads may cross the direct OAuth transport.
const requests=new WeakMap();
function read(call,name,args){
  requests.set(args,name);
  return call(name,args);
}
const isQueueRead=(name,args)=>!!args && requests.get(args)===name;

async function reviews(call,source,now){
  const draft=source==='Drafts', id=draft?'offerId':'campaignId', date=draft?'submittedAt':'oldestPendingAt';
  const tool='internal_dashboard_list_review_'+(draft?'drafts':'onboarding');
  const issues=new Map();
  for(const hours of [24,48,72]){
    const result=await read(call,tool,{limit:100,query:{pages:40,limit:500,
      range:{[date]:{max:new Date(now-hours*HOUR).toISOString()}},
      group_by:[id,'campaignName'],metrics:['count']}});
    complete(!result.partial && !result.next && !result.truncated && !result.nextResultCursor &&
      !result.unavailable?.length && result.rows?.length===result.totalRows &&
      result.rows.reduce((n,r)=>n+r.count,0)===result.matched);
    const seen=new Set();
    for(const row of result.rows){
      const key=source+'-'+row[id];
      complete(validId(row[id]) && typeof row.campaignName==='string' && !seen.has(key) &&
        Number.isInteger(row.count) && row.count>0);
      seen.add(key);
      if(hours===24) issues.set(key,{key,source,campaign:row.campaignName,id:row[id],
        title:draft?'Draft review':'Pending onboarding checks',category:'blocker',ages:{}});
      const issue=issues.get(key);
      complete(issue && (hours===24 || issue.ages[hours-24]>=row.count));
      issue.ages[hours]=row.count;
      issue.level=hours===72?'Ops':hours===48?'CM':'Coach';
      issue.high=hours===72;
    }
  }
  return [...issues.values()];
}

async function campaigns(call){
  const items=[], ids=new Set(), owners={};
  let afterCampaignId;
  do {
    let offset=0,total,last;
    do {
      const r=await read(call,exceptionTool,{onlyFlagged:false,limit:5,offset,...(afterCampaignId?{afterCampaignId}:{})});
      complete(!r.partial && !r.truncated && !r.unavailable?.length && !r.answerLimit && Array.isArray(r.campaigns) && Number.isInteger(r.totalCount));
      total??=r.totalCount;
      complete(r.totalCount===total && r.totalScanned===total);
      for(const c of r.campaigns){
        complete(validId(c.campaignId) && !ids.has(c.campaignId) && typeof c.campaignName==='string' &&
          Array.isArray(c.exceptions) && c.exceptions.length===c.exceptionCount);
        ids.add(c.campaignId);
        owners[c.campaignId]=typeof c.opsOwner==='string'?c.opsOwner:'';
        for(const e of c.exceptions){
          complete(typeof e.code==='string' && /^[a-z0-9_]+$/i.test(e.code));
          const blocker=['onboarding','formats','payouts'].includes(e.category);
          items.push({key:'Campaigns-'+c.campaignId+'-'+e.code,id:c.campaignId,source:'Campaigns',
            category:blocker?'blocker':'health',campaign:c.campaignName,
            opsOwner:typeof c.opsOwner==='string'?c.opsOwner:'',
            title:e.code.replaceAll('_',' '),count:Number.isInteger(e.count)?e.count:null,
            level:'Ops',high:e.severity==='high',kind:e.category});
        }
      }
      offset+=r.campaigns.length;
      complete(r.nextOffset==null ? offset===total : r.nextOffset===offset && r.campaigns.length>0);
      last=r;
    }while(last.nextOffset!=null);
    afterCampaignId=last.nextCampaignId;
    complete(afterCampaignId ? validId(afterCampaignId) && total>0 : !last.scanTruncated && !last.campaignsNotScanned);
  }while(afterCampaignId);
  complete(new Set(items.map(i=>i.key)).size===items.length);
  return {items,owners};
}

// Reuse GigaCM's application sync. Never treat a failed or old cache as zero.
function applicationIssues(programs,cache,now){
  const items=[];
  complete(cache && programs.length);
  for(const p of programs){
    const a=cache[p.cid];
    complete(a && !a.error && !a.pendingIncomplete && Date.parse(a.checkedAt)>=now-HOUR && Number.isInteger(a.pending) && a.pending>=0);
    if(!a.pending)continue;
    const oldest=Date.parse(a.oldestPendingAt);
    complete(Number.isFinite(oldest));
    if(now-oldest<168*HOUR)continue;
    items.push({key:'Applications-'+p.id,id:p.id,source:'Applications',category:'health',
      campaign:p.name,title:'Check recruiting demand',level:'CM',high:false,
      oldest,count:a.pending,kind:'applications'});
  }
  return items;
}

function queue({call,enabled,load,save,clock=Date.now,programs=[],applications}){
  let running;
  const state=()=>load()??{items:[],status:{}};
  const view=()=>{
    const db=state();
    return {...db,items:db.items.map(i=>{
      const owner=db.owners?.[i.id]||'';
      const mine=owner?/^Ty( McGuire)?$/i.test(owner):programs.some(p=>p.id===i.id);
      return {...i,opsOwner:owner,mine,stale:!!db.status[i.source]?.missing?.includes(i.id)};
    }),enabled:enabled(),running:!!running};
  };
  function reconcile(source,rows,now,owners,missing=[]){
    const db=state(), old=new Map(db.items.filter(i=>i.source===source).map(i=>[i.key,i]));
    if(owners)db.owners=owners;
    db.items=db.items.filter(i=>i.source!==source);
    for(const row of rows){
      const previous=old.get(row.key);
      old.delete(row.key);
      const current=previous||{first:now,history:[]};
      if(current.cleared){
        delete current.cleared;
        current.first=now;
        current.version=(current.version||0)+1;
        current.history.push({at:now,event:'Reopened'});
      }
      db.items.push({...current,...row});
    }
    for(const item of old.values()){
      if(missing.includes(item.id)){db.items.push(item);continue}
      if(!item.cleared){
        item.cleared=now;
        item.history.push({at:now,event:'No longer flagged'});
      }
      if(now-item.cleared<30*24*HOUR) db.items.push(item);
    }
    db.status[source]={at:now,missing};
    for(const i of db.items)i.history=i.history.slice(-100);
    save(db);
  }
  async function scan(){
    for(const source of sources){
      if(source==='Applications'&&!applications)continue;
      try{
        if(source==='Applications'){
          const cache=applications(), rows=[], missing=[], now=clock();
          for(const program of programs){
            try{rows.push(...applicationIssues([program],cache,now))}
            catch{
              try{
                const pending=await oldestApplications(call,program);
                const entry={...pending,checkedAt:new Date(now).toISOString()};
                rows.push(...applicationIssues([program],{[program.cid]:entry},now));
              }catch{missing.push(program.id)}
            }
          }
          complete(missing.length<programs.length);
          reconcile(source,rows,now,null,missing);
          continue;
        }
        const result=source==='Campaigns'?await campaigns(call):{items:await reviews(call,source,clock())};
        reconcile(source,result.items,clock(),result.owners);
      }catch{
        const db=state();
        db.status[source]={...db.status[source],failed:clock()};
        save(db);
      }
    }
  }
  function refresh(){
    if(!enabled()) return;
    if(!running) running=scan().finally(()=>{running=null});
    return running;
  }
  function update({key,role,owner,action,due,followed,version}){
    const db=state(), item=db.items.find(i=>i.key===key && !i.cleared);
    if(!item || (item.version||0)!==version) return 409;
    if(!['Ops','CM','Coach'].includes(role) || typeof owner!=='string'||owner.length>60 ||
       typeof action!=='string'||action.length>240 || typeof followed!=='boolean' ||
       !(due===null || (Number.isSafeInteger(due)&&due>0&&due<8640000000000000))) return 400;
    const now=clock(), fields={role,owner:owner.trim(),action:action.trim(),due};
    if(followed) item.lastFollow=now;
    item.history.push({at:now,event:followed?'Follow-up logged':'Updated',...fields});
    Object.assign(item,fields,{version:version+1});
    item.history=item.history.slice(-100);
    save(db);
    return 200;
  }
  return {refresh,view,update};
}
module.exports={queue,isQueueRead,reviews,campaigns,applicationIssues};
