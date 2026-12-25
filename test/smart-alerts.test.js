const {test}=require('node:test'),assert=require('node:assert/strict');
const {smartAlerts}=require('../smart-alerts');
const opts={today:'2026-12-25',now:Date.parse('2026-12-25T19:00Z'),due:x=>x+3600000,hash:()=>1};
test('alerts suppress answered, delegated, duplicate and early items without returning messages',()=>{
 const at='2026-12-25T18:15Z',slack=[{channel:'sample',text:'private',lastAt:at}];
 const ops={clients:[{id:'a',match:'sample'},{id:'b',cm:true}],cmsgs:[{client:'b',at},{at:'2026-12-25T18:16Z'},{at,key:'s:sample:'+at+':1'}]};
 const run=()=>smartAlerts({campaigns:[],ops,slack},opts);
 assert.equal(run().clients,1);assert.ok(!JSON.stringify(run()).includes('private'));
 ops.cmsgs[2].repliedAt=at;assert.equal(run().clients,0);
});
test('alerts require actual crossings, open overdue dates and three current nonvoid strikes',()=>{
 const c={id:'sample',targetCpm:4,previousRollingCpm:4,cpm:4.1};
 const strike={who:'sample',date:opts.today};
 const ops={actions:[{due:opts.today},{due:'2026-12-24'},{due:'2026-12-23',done:true}],strikes:[strike,strike,{...strike,void:true}]};
 const run=()=>smartAlerts({campaigns:[c],ops,mcpConfigured:true,discordInbox:{failed:true}},opts);
 assert.deepEqual(run().crossings,['sample']);assert.equal(run().late,1);assert.equal(run().strikes,0);
 assert.deepEqual(run().failed,['Discord mentions']);ops.strikes.push(strike);assert.equal(run().strikes,1);
 for(const value of [4.5,null,undefined]){c.previousRollingCpm=value;assert.deepEqual(run().crossings,[])}
 c.previousRollingCpm=3;c.paused=true;assert.deepEqual(run().crossings,[]);
});
test('Team review matches alert counts and keeps original task indices after sorting',()=>{
 const {teamReview}=require('../public/weekly-audit');
 const ops={actions:[{due:'2026-02-30'},{due:'2026-12-24'},{due:'2026-12-21'},
  {due:opts.today},{done:true},{done:true,proof:'https://www.notion.so/result'}],
  strikes:['Sample Name',' sample  name ','SAMPLE NAME'].map(who=>({who,date:opts.today}))};
 for(const date of ['2026-11-30','2026-12-26','2026-12-00'])ops.strikes.push({who:'Sample Name',date});
 const q=teamReview(ops,opts.today),a=smartAlerts({campaigns:[],ops},opts);
 assert.deepEqual(q.overdue.map(x=>x.index),[2,1]);
 assert.deepEqual(q.due.map(x=>x.index),[3]);
 assert.deepEqual(q.proofNeeded.map(x=>x.index),[4]);
 assert.equal(q.strikes[0].records.length,3);
 assert.equal(a.strikes,q.strikes.length);
 assert.equal(a.late,q.overdue.length);
 assert.equal(a.oldest,'2026-12-21');
 assert.ok(!JSON.stringify(a).includes('Sample'));
});
const queue=require('../public/client-deadlines');
test('client queue preserves logged escalation and Slack link with one alert at the exact boundary',()=>{
 const at='2026-12-25T18:15Z',key='s:sample:'+at+':1';
 const ops={clients:[{id:'a',match:'sample'}],cmsgs:[{id:'logged',key,at,client:'a',cpm:true}]};
 const m={channel:'sample',text:'example',lastAt:at,url:'https://example.slack.com/archives/sample'};
 const q=queue(ops,[m,m],opts);
 assert.equal(q.waiting.length,1);
 assert.equal(q.urgent[0].id,'logged');
 assert.equal(q.urgent[0].cpm,true);
 assert.equal(q.urgent[0].url,m.url);
 assert.equal(q.urgent[0].deadline,opts.now+900000);
 assert.equal(ops.cmsgs[0].url,undefined);
 ops.cmsgs[0].repliedAt=at;
 assert.equal(queue(ops,[m],opts).waiting.length,0);
});
test('exact client matches outrank partial matches and untimed records stay outside deadline counts',()=>{
 const ops={clients:[{id:'a',match:'sample'},{id:'b',match:'#sample-other',cm:true}],
  cmsgs:[{id:'early',client:'a',at:'2026-12-25T18:15:01Z'},{id:'old',client:'a',at:'2026-12-25T16:30Z'}]};
 const slack=[{channel:'sample-other',lastAt:'2026-12-25T17:00Z'},{channel:'sample',waitingMin:125}];
 const q=queue(ops,slack,opts),a=smartAlerts({ops,slack,campaigns:[]},opts);
 assert.equal(q.unknown.length,1);
 assert.deepEqual(q.waiting.map(x=>x.client),['a','b','a']);
 assert.deepEqual(q.urgent.map(x=>x.id),['old']);
 assert.equal(a.clients,q.urgent.length);
 assert.equal(a.earliest,q.urgent[0].deadline);
});
