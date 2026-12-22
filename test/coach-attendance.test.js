const test=require('node:test'),assert=require('node:assert/strict');
const {attendance,rosterSync,isRosterRead}=require('../coach-attendance');
const now=Date.parse('2026-12-22T15:00:00Z'),campaigns=[{id:'a',name:'Sample'}];
const members=[{name:'Alex Smith',role:'Coach'},{name:'Robin',role:'CM'}];
const rosters={a:{at:now,members}};
const report=(at,coach='Alex Smith [CC]')=>({at,campaign:'Sample',key:'one',coach,parts:['a','b']});
const archive={cursor:now-9*86400000,through:now,latest:now,rows:[]};
function run(rows,options={}){return attendance({campaigns,rosters,now,archive:{...archive,rows},...options})}
test('seven completed ET days, one per report, include CM with zero',()=>{
  const {days,rows}=run(['2026-12-15T04:59Z','2026-12-15T05:00Z','2026-12-22T04:59Z','2026-12-22T05:00Z'].map(t=>report(t)));
  assert.equal(days[0],'2026-12-15');assert.equal(days[6],'2026-12-21');
  assert.deepEqual(rows.map(r=>[r.total,r.status]),[[2,'received'],[0,'missing']]);
});
test('no absence during pending history or a coverage gap',()=>{
  for(const patch of [{cursor:now-86400000},{gap:true}]){
    assert.ok(run([],{archive:{...archive,...patch}}).rows.every(r=>r.status==='pending'));
  }
  assert.ok(run([],{missing:['Sample']}).rows.every(r=>r.status==='pending'));
  assert.deepEqual(run([],{rosters:{}}).unavailable,['Sample']);
});
test('ambiguous names and unrecognized reports do not cause false missing badges',()=>{
  const r=report('2026-12-21T12:00Z','Discord · 1234');
  assert.ok(run([r]).rows.every(x=>x.status==='review'));
  assert.equal(run([{...r,channel:'#alex-smith'}]).rows[0].status,'received');
  assert.deepEqual(run([{...r,channel:'#alex-smith',coach:'Robin'}]).rows.map(x=>x.status),['missing','received']);
  assert.ok(run([{...r,channel:'#alex-smith',coach:'Not On Roster'}]).rows.every(x=>x.status==='review'));
  assert.ok(run([{...r,campaign:'Elsewhere'}]).rows.every(x=>x.status==='missing'));
});
test('roster requests only identity and role, caches per campaign, no creator records',async()=>{
  let calls=0,data={};
  const sync=rosterSync({campaigns:()=>campaigns,programs:[{cid:'a',id:'p'}],load:()=>data,save:r=>data=r,now:()=>now,
    pages:f=>f({page:1,limit:100}),read:(name,id,args)=>{
      calls++;
      assert.ok(isRosterRead(name,{...args,program_id:id,brand_id:'brand'}));
      assert.ok(!isRosterRead(name,{...args,program_id:id,brand_id:'brand',fields:['data']}));
      return [{id:'1',name:'Alex Smith',roleTitle:'coach'},{id:'2',name:'Robin',roleTitle:'campaign_manager'},{id:'3',name:'Test',roleTitle:'creator'}];
    }});
  await sync();await sync();assert.equal(calls,1);assert.deepEqual(data.a.members,members);
});
test('require a current complete channel count for each campaign',()=>{
  const {incomplete}=require('../coach-attendance');
  const inbox={mappedAt:new Date(now).toISOString(),summaries:[{name:'Sample',channels:2}]};
  const coverage={at:now,categories:[{name:'Sample',categoryId:'p',channelCount:2}]};
  const map={at:inbox.mappedAt,parents:{a:'p',b:'p'}},ids=['a:Sample','b:Sample'];
  assert.deepEqual(incomplete(campaigns,inbox,coverage,now,map,['a:Sample','x:Sample']),['Sample']);
  assert.deepEqual(incomplete(campaigns,inbox,coverage,now,map,ids),[]);
  assert.deepEqual(incomplete(campaigns,inbox,undefined,now),['Sample']);
  coverage.categories[0].channelCount++;
  assert.deepEqual(incomplete(campaigns,inbox,coverage,now,map,ids),['Sample']);
});
