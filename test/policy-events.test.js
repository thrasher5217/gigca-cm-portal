const {test}=require('node:test'),assert=require('node:assert/strict');
const rules=require('../public/campaign-rules');
const {policyEvent}=require('../policy-events');
const base={campaign:'capcut',date:'2026-12-21',note:'test'};
const parse=row=>policyEvent({...base,...row},['capcut'],new Date('2026-12-25T12:00Z'));
test('limits are previews, CPM bands use strict boundaries, paused and unknown are excluded',()=>{
 const r=rules.defaults;
 for(const [cpm,max,review] of [[3.99,5,false],[4,3,false],[10,1,false],[15,1,false],[15.01,1,true]])
   assert.deepEqual(rules.limits(r,{cpm}),{min:1,max,review});
 assert.equal(rules.limits(r,{cpm:null}),null);
 assert.deepEqual(rules.evaluate({paused:true,creators:[{cpm:4}]},r),[]);
 assert.deepEqual(rules.evaluate({creators:[{cpm:20,isStaff:true}]},r),[]);
 assert.equal(rules.active([],'other',base.date),null);
});
test('dated versions select latest effective record and reject invalid thresholds',()=>{
 const row=parse({kind:'rules',rules:{...rules.defaults,fast:3}});
 assert.equal(rules.active([row],'capcut','2026-12-20').fast,4);
 assert.equal(rules.active([row],'capcut',base.date).fast,3);
 assert.equal(parse({kind:'rules',rules:{...rules.defaults,fast:12}}),null);
 assert.equal(parse({kind:'rules',rules:rules.defaults,date:'2026-02-30'}),null);
});
test('Notion counts require evidence and a Monday and revisions replace counts in the view',()=>{
 const q={kind:'quota',owner:'CM',source:'https://example.notion.site/board',count:3};
 const list=[parse(q),parse({...q,count:4})];
 assert.equal(rules.quota(list,'capcut',base.date).count,4);
 assert.equal(parse({...q,source:'https://notion.so.invalid/test'}),null);
 assert.equal(parse({...q,date:'2026-12-22'}),null);
});
test('single platform peaks use individual posts instead of the cross-post sum',()=>{
 const build=require('../lp-mcp').build;
 const posts=Array.from({length:10},(_,i)=>({id:String(i),creatorId:'x',title:'Test',crossPostGroupId:'v'+Math.floor(i/2),uploadedAt:Date.now(),views:700}));
 const run=()=>build({cid:'test'},'p',[{id:'x',campaigns:[{programId:'p',contractStatus:'active'}]}],posts).formatViews.all.formats[0];
 const r={...rules.defaults,breakout:1000};
 assert.equal(run().videos,5);assert.equal(run().peak,700);assert.ok(rules.stop(r,run()));
 posts[1].views=1000;assert.equal(rules.stop(r,run()),false);
 posts[1].views=null;assert.equal(rules.stop(r,run()),false);
});
test('CPM by group is weighted, handles unknown spend, and separates same-name creators',()=>{
 const {breakdown}=require('../cpm-breakdown');
 const people=['a','b'].map(id=>({id,name:'Sample',coach:'Sample coach'}));
 const post=(creatorId,uploadedAt,views,amount)=>({creatorId,uploadedAt,views,amount});
 const d=breakdown(people,[post('a',1,100,100),post('b',1,900,100),post('a',2,100,150),post('b',2,100,null)],x=>x,p=>p.amount,1,2,2);
 assert.equal(d.rows.Creator.length,2);assert.equal(d.rows.Creator[0].delta,5);
 assert.equal(d.rows.Coach[0].before,2);assert.equal(d.rows.Coach[0].after,null);
});
test('format misses need a verified count after Sunday in Eastern time',()=>{
 const event={...base,kind:'quota',count:7,at:'2026-12-28T04:59:59Z'};
 const result=(events,today='2026-12-28',paused=false)=>rules.quotaResult(events,{id:'capcut',paused},base.date,today);
 assert.equal(result([]).state,'Unverified');
 assert.equal(result([event]).state,'Final count needed');
 const closed={...event,at:'2026-12-28T05:00:00Z',count:0};
 assert.equal(result([event,closed]).state,'Miss · review with CM');
 assert.equal(result([closed],undefined,true).state,'Paused');
 assert.equal(result([closed,{...closed,count:10}]).state,'Goal met');
 assert.equal(result([{...event,at:'2026-12-25T14:00:00Z'}],'2026-12-25').goal,8);
});
test('rule comparison uses the selected effective date, excludes staff and separates unknown evidence',()=>{
 const next={...rules.defaults,fast:3,review:17,breakout:1000};
 const event={kind:'rules',date:'2026-12-28',campaign:'capcut',rules:next};
 const c={creators:[{name:'First',cpm:3},{name:'Second',cpm:16},{name:'Same',cpm:8},
  {name:'Staff',isStaff:true,cpm:16},{name:'Unknown',cpm:null}],
  formatViews:{all:{formats:[{name:'Repeat',videos:5,peak:999},{name:'Breakout',videos:6,peak:1000},
   {name:'Gap',videos:6,peak:null},{name:'Early',videos:4,peak:2},{name:'(no format)',videos:9,peak:1}]}}};
 const run=date=>rules.preview(c,next,rules.active([event],'capcut',date));
 const q=run('2026-12-27');
 assert.deepEqual(q.rows.filter(x=>x.changed).map(x=>x.name),['First','Second']);
 assert.equal(q.rows.length,4);
 assert.deepEqual(q.formats.map(x=>x.name),['Repeat']);
 assert.deepEqual(q.unknown.map(x=>x.name),['Gap']);
 assert.equal(run(event.date).rows.some(x=>x.changed),false);
 c.creators=[];
 assert.equal(run(event.date).formats.length,1);
 c.paused=true;
 assert.equal(run(event.date).formats.length,0);
});
