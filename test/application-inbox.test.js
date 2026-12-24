const test=require('node:test');
const assert=require('node:assert/strict');
const {oldestApplications,isApplicationRead}=require('../application-inbox');
const {queue}=require('../ops-queue');
const transport=require('../launchpoint-mcp');
const now=Date.parse('2026-12-22T12:00:00Z');
const program={id:'demo',cid:'example',name:'Example'};
function result(id='demo',count=6){
  return {reviewInbox:{kind:'applications',filters:{campaignId:id,tab:'recommended',sort:'oldest',offset:0},
    totalCount:count,items:count?[{campaignId:id,appliedAt:'2026-12-01T01:00:00Z'}]:[]}};
}
test('oldest read checks scope, sort, partial responses, clock and empty queues',async()=>{
  for(const patch of [{kind:'other'},{items:[]},{items:[{campaignId:'other',appliedAt:'2026-12-01'}]},
    {items:[{campaignId:'demo',appliedAt:'bad'}]},{totalCount:-1},{filters:{}}]){
    await assert.rejects(oldestApplications(async()=>({reviewInbox:{...result().reviewInbox,...patch}}),program));
  }
  for(const patch of [{partial:true},{answerLimit:{}},{truncated:true}]){
    await assert.rejects(oldestApplications(async()=>({...result(),...patch}),program));
  }
  const empty=await oldestApplications(async()=>result('demo',0),program);
  assert.equal(empty.pending,0);
  assert.equal(empty.oldestPendingAt,null);
});
test('all failed caches recover via one scoped read per campaign, failed rechecks retain issues',async()=>{
  const programs=Array.from({length:7},(_,i)=>({id:'demo'+i,cid:'app'+i,name:'Demo '+i}));
  let db,reads=0,mode='ok';
  const q=queue({enabled:()=>true,clock:()=>now,programs,applications:()=>Object.fromEntries(
    programs.map(p=>[p.cid,{pending:0,error:'failed',checkedAt:new Date(now).toISOString()}])),
    load:()=>db,save:value=>db=value,call:async(name,args)=>{
      if(name!=='internal_dashboard_list_review_applications')throw Error('other source');
      reads++;
      assert.ok(isApplicationRead(name,args));
      assert.ok(!isApplicationRead(name,{...args}));
      assert.deepEqual(args,{campaignId:args.campaignId,limit:1,sort:'oldest',tab:'recommended'});
      if(mode==='failed')throw Error('source down');
      return result(args.campaignId,mode==='ok'?6:0);
    }});
  await q.refresh();
  assert.equal(reads,7);
  assert.equal(db.items.length,7);
  assert.equal(db.items[0].count,6);
  assert.equal(db.status.Applications.at,now);
  mode='failed';await q.refresh();
  assert.equal(db.status.Applications.failed,now);
  assert.ok(db.items.every(i=>!i.cleared));
  mode='empty';await q.refresh();
  assert.ok(db.items.every(i=>i.cleared===now));
});
test('history errors preserve pending rows, workspace failures can use the scoped inbox',async t=>{
  let brandFails=false;
  t.mock.method(transport,'workspace',()=>({read:async(name,id,args)=>{
    assert.equal(name,'list_applications');
    if(brandFails)throw Error('workspace unavailable');
    if(args.status!=='pending')throw Error('decision history failed');
    return {total:1,page:1,totalPages:1,data:[{programId:id,submittedAt:now-86400000}]};
  }}));
  const lp=require('../lp-mcp'), p=lp.programs()[0];
  const previous={error:'old failure',checkedAt:'2026-12-10T00:00:00Z',approved7d:5,recent:[]};
  const current=await lp.syncApplications(p,previous);
  assert.equal(current.pending,1);
  assert.equal(current.error,undefined);
  assert.equal(current.historyStale,true);
  assert.equal(current.decisionsAt,previous.checkedAt);
  brandFails=true;
  const api={mini:true,direct:()=>true,call:async(_,args)=>{
    assert.equal(args.limit,25);return result(p.id,1);
  }};
  const recovered=await lp.syncApplications(p,current,api);
  assert.equal(recovered.pending,1);
  assert.equal(recovered.inboxOnly,true);
  assert.equal(recovered.decisionsAt,previous.checkedAt);
  await assert.rejects(lp.syncApplications(p,current,{...api,direct:()=>false}));
  await assert.rejects(lp.syncApplications(program,current,api));
});
test('a scheduled refresh survives an overlapping failed count and saves every campaign',async()=>{
  const {applicationSync}=require('../application-sync');
  const cache={example:{pending:2},other:{pending:4,inboxOnly:true}};
  const events=[];
  let release;
  const lp={enabled:()=>true,pendingCount:async id=>{
    events.push('count '+id);
    await new Promise(resolve=>{release=resolve});
    throw Error('count failed');
  },syncApplications:async p=>{
    events.push('sync '+p.id);
    if(p.cid==='other')throw Error('unavailable');
    return {pending:9};
  }};
  const sync=applicationSync({lp,load:()=>cache,save:()=>events.push('saved'),
    programs:()=>[program,{id:'other',cid:'other'}]});
  const counts=sync.counts();
  await Promise.resolve();
  const full=sync.refresh();
  assert.equal(full,counts);
  release();await full;
  assert.deepEqual(events,['count demo','saved','sync demo','saved','sync other','saved']);
  assert.equal(cache.example.pending,9);
  assert.equal(cache.other.pending,4);
  assert.ok(cache.other.error);
});
