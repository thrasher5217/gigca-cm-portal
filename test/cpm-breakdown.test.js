'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {breakdown}=require('../cpm-breakdown');
const {status,leader,insight,postLink,dimensions}=require('../public/cpm-diagnosis');
const start='2026-12-07',from='2026-12-14',to='2026-12-20',week={from,to};
const people=['A','B','C','D'].map(id=>({id,name:id,coach:id==='B'?'Second':'First'}));
const post=(creatorId,uploadedAt,views,amount)=>({creatorId,uploadedAt,views,amount,title:creatorId,platform:'Video'});
const compute=(...posts)=>breakdown(people,posts,x=>x,p=>p.amount,start,from,to);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' vs '+b);

test('each breakdown reconciles across arrivals, departures and paid posts with zero views',()=>{
 const d=compute(post('A',start,120,4),post('A',from,120,8),post('B',start,20,10),
  post('C',to,100,15),post('D',to,0,50),post('A','2026-12-21',900,500),post('E',from,100,100));
 assert.equal(status(d,week),'');
 near(d.change,730/220-1);
 for(const key of dimensions){
  near(d.rows[key].reduce((n,row)=>n+row.impact,0),d.change);
  for(const row of d.rows[key])if(row.rateEffect!=null)near(row.rateEffect+row.mixEffect,row.impact);
 }
 assert.match(insight(d.rows.Creator.find(x=>x.name==='C')).hypothesis,/New activity/);
 assert.match(insight(d.rows.Creator.find(x=>x.name==='B')).hypothesis,/loss/);
});
test('campaign impact outranks large individual swings on tiny volume',()=>{
 const d=compute(post('A',start,1,0),post('A',to,1,1),post('B',start,10000,1000),post('B',to,10000,2000));
 assert.equal(leader(d,'Creator').name,'B');
 assert.equal(d.rows.Creator[1].delta,10);
 assert.equal(d.rows.Creator[1].before,0);
});
test('a shift toward higher CPM posts explains a rise even when individual rates stay flat',()=>{
 const d=compute(post('A',start,1000,100),post('A',to,500,50),post('B',start,500,200),post('B',to,1000,400));
 near(d.change,1);
 for(const row of d.rows.Creator){near(row.rateEffect,0);near(row.mixEffect,row.impact)}
 assert.match(insight(leader(d,'Creator')).hypothesis,/shift in views/);
});
test('unmeasured weeks and stale snapshots cannot produce a current diagnosis',()=>{
 for(const [p,reason] of [[post('A',to,null,4),/view data/],[post('A',to,10,null),/spend data/],
  [post('A',to,0,1),/Zero recorded/],[post('A',start,100,100),/No posts/]]){
  const d=compute(post('A',start,100,1),p);
  assert.match(status(d,week),reason);
  assert.equal(d.change,null);
  assert.equal(d.rows.Creator[0].impact,null);
 }
 const d=compute(post('A',start,100,1),post('A',to,100,1));
 assert.equal(insight(leader(d,'Creator')),null);
 assert.match(status({...d,start:from},week),/older period/);
 assert.match(status({},week),/Waiting/);
});
test('link the highest-view safe example and remove tracking',()=>{
 const d=compute(...['https://youtu.be/low','https://www.youtube.com/watch?v=abc&utm_source=test','https://youtube.com.example.org/watch'].map((url,i)=>({...post('A',to,10+i,1),url})));
 assert.equal(d.rows.Creator[0].current.url,'https://www.youtube.com/watch?v=abc');
 for(const url of ['http://youtu.be/id','https://x.com/','javascript:alert(1)','https://user@instagram.com/p'])assert.equal(postLink(url),null);
});
test('audit explanations require matching weekly totals and only export safe post links',()=>{
 const {audit}=require('../public/cpm-diagnosis');
 const data=compute({...post('A',start,100,10),url:'https://example.org/unrelated'},
  {...post('A',to,300,70),url:'https://youtu.be/example?track=1'});
 const lw={views:300,prevViews:100,cpm:2.33,prevCpm:1};
 const result=audit(data,week,lw);
 assert.deepEqual(result.items.map(x=>x.kind),['Format','Platform']);
 assert.deepEqual(result.items[0].links,[['Last week example','https://youtu.be/example']]);
 for(const mismatch of [{views:301},{prevViews:90},{cpm:null},{prevCpm:1.1}]){
  assert.match(audit(data,week,{...lw,...mismatch}).issue,/do not match/);
 }
});
