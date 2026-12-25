const {test}=require('node:test');
const assert=require('node:assert/strict');
const {rankings,rankRead,metrics,roster}=require('../campaign-ranks');
const {rankCampaigns}=require('../public/campaign-ranks');
const ids=[1,2].map(i=>'00000000-0000-4000-8000-00000000000'+i);
const page=i=>({periods:{current:{from:'2026-01-01',through:'2026-01-07'},timeZone:'America/New_York'},
  totals:{campaigns:2},priorities:[{campaignKind:'ugc',campaignName:'Example '+i,campaignId:ids[i]}],nextOffset:i?null:1});
const report={showsSpend:true,stats:{summary:{posts:{current:5},views:{current:10000},spendCents:{current:4321}},uniqueCreators:{current:2}}};
test('weekly measures use spend cents and avoid missing denominators',()=>{
  assert.deepEqual(metrics(report),{views:10000,posts:5,creators:2,cpm:4.321,perPost:2000,perCreator:5000});
  assert.equal(metrics({...report,showsSpend:false}).cpm,null);
  const empty=structuredClone(report);
  empty.stats.summary.spendCents.current=0;
  assert.equal(metrics(empty).cpm,null);
  empty.stats.summary.posts.current=0;
  assert.equal(metrics(empty).perPost,null);
});
test('ties share competition ranks, excludes unavailable rows, lower CPM wins',()=>{
  const rows=[4,2,null,2,8].map((v,i)=>({name:String(i),cpm:v,views:v}));
  rows.push({name:'missing',failed:true,views:100});
  const {ranked,median}=rankCampaigns(rows,'cpm');
  assert.deepEqual(ranked.map(x=>x.rank),[1,1,3,4]);
  assert.equal(median,3);
  assert.equal(rankCampaigns(rows,'views').ranked[0].views,8);
  assert.equal(rankCampaigns([],'views').median,null);
});
test('complete coverage required, no duplicate campaigns or other kinds',async()=>{
  await assert.rejects(roster(async()=>({...page(0),nextOffset:null})));
  await assert.rejects(roster(async()=>page(0)));
  const bad=page(0); bad.priorities[0].campaignKind='ads';
  await assert.rejects(roster(async()=>bad));
});
test('pages across the whole roster, shares refresh, flags failures and restricts OAuth reads',async()=>{
  let calls=0;
  const read=rankings({programs:[{cid:'local',id:ids[0]}],call:async(name,args)=>{
    calls++;
    assert.ok(rankRead(name,args));
    assert.ok(!rankRead(name,{...args,other:true}));
    if(args.offset!=null)return page(args.offset);
    if(args.campaignId===ids[1])throw Error();
    return report;
  }});
  assert.equal(read().status,'loading');
  assert.equal(read().status,'loading');
  await new Promise(resolve=>setImmediate(resolve));
  const result=read();
  assert.equal(result.status,'ready');
  assert.equal(result.failures,1);
  assert.equal(result.rows[0].cid,'local');
  assert.equal(result.rows[1].failed,true);
  assert.equal(calls,4);
});
test('failed refresh returns no invented ranks and recovers after cooldown',async()=>{
  let clock=0, online=false;
  const read=rankings({programs:[],now:()=>clock,call:async(name,args)=>{
    if(!online) throw Error('offline');
    if(args.offset!=null)return page(args.offset);
    return report;
  }});
  read();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(read(),{status:'error'});
  online=true;
  clock=60001;
  assert.equal(read().status,'loading');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(read().rows.length,2);
  clock+=3600001;
  assert.equal(read().status,'loading');
});

test('rank ranges use complete Eastern days and reject inverted, future or impossible dates',()=>{
  const {rangeFor}=require('../campaign-ranks'),now=Date.parse('2026-03-10T01:00Z');
  assert.deepEqual(rangeFor({window:'7'},now),{from:'2026-03-02',through:'2026-03-08'});
  assert.deepEqual(rangeFor({window:'month'},now),{from:'2026-03-01',through:'2026-03-09'});
  for(const through of ['2026-02-30','2026-02-01','2026-03-10'])assert.throws(()=>rangeFor({window:'custom',from:'2026-02-15',through},now));
});
test('each new range requests fresh performance reports for the same active roster',async()=>{
  const seen=[];
  const read=rankings({programs:[],now:()=>Date.parse('2026-04-01T12:00Z'),call:async(name,args)=>{
    assert.ok(rankRead(name,args));
    if(args.offset!=null)return page(args.offset);
    seen.push(args.startDate);return report;
  }});
  for(const window of ['7','30','7']){
    read({window});await new Promise(resolve=>setImmediate(resolve));
    assert.equal(read({window}).through,'2026-03-31');
  }
  assert.deepEqual(seen,['2026-03-25','2026-03-25','2026-03-02','2026-03-02']);
});
