const test=require('node:test'),assert=require('node:assert/strict');
const {impact,record}=require('../impact');
const now=Date.parse('2026-12-23T18:00:00Z');
const signal={at:now};
const client={clientId:'one',clientName:'Example',deliveredGrossProfitCents:-2300};
const view={health:{Accounting:signal,Campaigns:signal},month:'2026-12',loss:[client],clients:[client],
  gaps:[{id:'campaign',name:'One',cost:440,excess:1000}],rows:[]};
const queue={status:{Drafts:signal},items:[{source:'Drafts',campaign:'One',title:'Draft review',ages:{24:19,48:12,72:6}}]};
test('prioritize loss, cost and oldest queue without adding overlapping counts',()=>{
  const d=impact(view,queue,{},now);
  assert.deepEqual(d.ideas.map(x=>x.measure.value),[-2300,440,6]);
  const stale=impact(view,queue,{},now+86400000);
  assert.equal(stale.ideas.length,0);
});
test('baseline is server measured, cannot be overwritten, and continues after leaving top opportunities',()=>{
  const d=impact(view,queue,{},now),records={};
  const key=d.ideas[1].key;
  assert.ok(record(d,records,key,'start',now));
  assert.equal(record(d,records,key,'start',now+1),false);
  assert.equal(record(d,records,'unknown','start',now),false);
  const after=impact({...view,gaps:[{...view.gaps[0],cost:280,excess:-20}]},queue,records,now);
  assert.equal(after.records[0].current.value,280);
  assert.equal(after.records[0].baseline.value,440);
  assert.ok(record(d,records,key,'archive',now));
  assert.deepEqual(records,{});
});
test('month change never compares a new accounting month with a prior baseline',()=>{
  const d=impact(view,queue,{},now),records={};
  record(d,records,d.ideas[0].key,'start',now);
  assert.equal(impact({...view,month:'2027-01'},queue,records,now).records[0].current,undefined);
});
test('stale sources cannot clear tracked blockers or create false wins',()=>{
  const d=impact(view,queue,{},now),records={};
  record(d,records,d.ideas[2].key,'start',now);
  const after=impact(view,{status:{Drafts:{at:now,failed:true}},items:[]},records,now);
  assert.equal(after.records[0].current,undefined);
  assert.equal(impact(view,{status:{Drafts:signal},items:[]},records,now).records[0].current.value,0);
});
test('incomplete Slack coverage cannot clear a tracked backlog',()=>{
  const v={...view,slackAt:new Date(now).toISOString(),slackStatus:'ok',clientMappingReady:true,
    rows:[{id:'a',channel:'one',waiting:[{id:'1',at:'2026-12-23'}]}]};
  const d=impact(v,queue,{},now),records={};
  record(d,records,d.ideas.find(i=>i.category==='Client trust').key,'start',now);
  for(const gap of [{slackStatus:'failed'},{clientMappingReady:false}])
    assert.equal(impact({...v,...gap},queue,records,now).records[0].current,undefined);
});
