const {test}=require('node:test');
const assert=require('node:assert/strict');
const {queue,isQueueRead,campaigns,reviews}=require('../ops-queue');
const now=Date.parse('2026-12-20T06:00:00Z');
const campaign={campaignId:'abc',campaignName:'Example',exceptionCount:1,
  exceptions:[{category:'formats',code:'pending_format_reviews',severity:'medium',count:3}]};
function reply(rows){return {rows,totalRows:rows.length,matched:rows.reduce((s,x)=>s+x.count,0)}}
function setup(){
  let db;
  const control={now,empty:false,failed:false,calls:[]};
  const call=async(name,args)=>{
    assert.ok(isQueueRead(name,args));
    assert.ok(!isQueueRead(name,structuredClone(args)));
    assert.match(name,/^internal_dashboard_list_/);
    control.calls.push(name);
    if(name.endsWith('exceptions'))return {campaigns:[campaign],totalCount:1,totalScanned:1,nextOffset:null};
    if(control.failed)return {partial:true,...reply([])};
    if(control.empty)return reply([]);
    const draft=name.endsWith('drafts');
    const hours=(control.now-Date.parse(Object.values(args.query.range)[0].max))/3600000;
    return reply(hours>48&&!draft?[]:[{[draft?'offerId':'campaignId']:'abc',campaignName:'Example',count:96/hours|0}]);
  };
  return {control,q:queue({clock:()=>control.now,enabled:()=>true,call,load:()=>structuredClone(db),save:v=>db=structuredClone(v)})};
}
test('age bands overlap, campaign conditions remain distinct and refreshes coalesce',async()=>{
  const {q,control}=setup();
  await Promise.all([q.refresh(),q.refresh()]);
  assert.equal(control.calls.length,7);
  await q.refresh();
  const items=q.view().items;
  assert.equal(items.length,3);
  assert.deepEqual(items[0].ages,{24:4,48:2,72:1});
  assert.equal(items[0].level,'Ops');
  assert.equal(items[1].level,'CM');
  assert.equal(items[2].category,'blocker');
});
test('retains local follow-ups on partial reads, archives then reopens on complete scans',async()=>{
  const {q,control}=setup();
  await q.refresh();
  const edit={key:'Drafts-abc',version:0,role:'CM',owner:'Lead',action:'Review',due:now,followed:true};
  assert.equal(q.update({...edit,role:'anything'}),400);
  assert.equal(q.update(edit),200);
  assert.equal(q.update(edit),409);
  control.failed=true;
  await q.refresh();
  assert.equal(q.view().status.Drafts.failed,now);
  assert.equal(q.view().items[0].lastFollow,now);
  control.failed=false;control.empty=true;
  await q.refresh();
  assert.equal(q.view().items[0].cleared,now);
  assert.equal(q.update(edit),409);
  control.empty=false;control.now+=1000;
  await q.refresh();
  assert.equal(q.view().items[0].cleared,undefined);
  assert.equal(q.view().items[0].first,control.now);
  assert.equal(q.view().items[0].history.length,3);
  assert.equal(q.view().items[0].owner,'Lead');
  assert.equal(q.update({...edit,version:1}),409);
});
test('campaign windows follow offsets and reject missing or duplicate campaigns',async()=>{
  const read=async(_,a)=>({totalScanned:2,totalCount:2,nextOffset:a.offset?null:1,campaigns:[{...campaign,campaignId:'a'+a.offset}]});
  assert.equal((await campaigns(read)).items.length,2);
  await assert.rejects(campaigns(async()=>read('',{offset:0})));
  await assert.rejects(campaigns(async()=>read('',{offset:1})));
  await assert.rejects(reviews(async()=>({...reply([]),next:{offset:1}}),'Onboarding',now));
});
test('disconnected portal does not call Launchpoint',()=>{
  const q=queue({enabled:()=>false,load:()=>null,call:()=>assert.fail()});
  assert.equal(q.refresh(),undefined);
  assert.equal(q.view().enabled,false);
});
test('application signals use the full pending count and reject stale or missing caches',()=>{
  const {applicationIssues}=require('../ops-queue');
  const p=[{cid:'demo',id:'abc',name:'Demo'}];
  const demo={pending:5,oldestPendingAt:new Date(now-8*86400000).toISOString(),checkedAt:new Date(now).toISOString()};
  assert.equal(applicationIssues(p,{demo},now)[0].count,5);
  assert.deepEqual(applicationIssues(p,{demo:{...demo,pending:0}},now),[]);
  assert.throws(()=>applicationIssues(p,{},now));
  assert.throws(()=>applicationIssues(p,{demo},now+7200000));
});
test('a single missing application cache preserves its signal without blocking fresh programs',async()=>{
  let db;
  const cache={a:{pending:2,oldestPendingAt:new Date(now-9*86400000).toISOString(),checkedAt:new Date(now).toISOString()}};
  cache.b={...cache.a};
  const q=queue({clock:()=>now,enabled:()=>true,load:()=>db,save:v=>db=v,
    programs:['a','b'].map(id=>({cid:id,id,name:id})),applications:()=>cache,
    call:async()=>{throw Error('unavailable')}});
  await q.refresh();
  delete cache.a;
  cache.b.pending=0;
  await q.refresh();
  assert.equal(q.view().items.find(i=>i.id==='a').stale,true);
  assert.equal(q.view().items.find(i=>i.id==='b').cleared,now);
});
