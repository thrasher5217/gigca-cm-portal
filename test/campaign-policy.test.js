const test=require('node:test'),assert=require('node:assert/strict');
const {prepare,settings}=require('../campaign-policy');
const {cutoffReached}=require('../public/measurement');
const {build}=require('../lp-mcp');
test('one CPM source for earned cents and fallback, incomplete spend never produces a partial CPM',()=>{
 const sample={id:'fixture',campaigns:[{programId:'sample',contractStatus:'active'}]};
 const post={id:'a',creatorId:'fixture',uploadedAt:Date.now(),views:1000,earnings:5};
 const run=posts=>build({cid:'sample'},'sample',[sample],posts);
 for(const [p,cpm] of [[post,5],[{...post,payment:{earnedCents:300}},3],[{...post,earnings:null},null]]){
   const c=run([p]);assert.equal(c.cpm,cpm);assert.equal(c.creators[0].cpmAllTime,cpm);
 }
 assert.equal(run([post,{...post,id:'b',earnings:null}]).cpm,null);
});
test('campaign target and pause are CRM sourced, settings win, identity merges and staff filtered',()=>{
 const c={creators:[{id:'coach'},{discordUserId:'staff'},{id:'member',coach:'Example',lpCoachId:'coach'}],discord:{coachStats:{Example:{resp:[[1,2]]},EXAMPLE:{resp:[[1,2],[2,3]]}}}};
 const p=prepare(c,{state:'paused',target:650,periods:{week:250,today:300}},{},null,[{name:'Example Coach',aliases:['Example'],discordId:'staff'}]);
 assert.equal(p.creators.length,1);assert.equal(p.creators[0].coach,'Example Coach');assert.equal(p.discord.coachStats['Example Coach'].resp.length,2);
 assert.equal(p.targetCpm,6.5);assert.equal(p.cpm,2.5);assert.equal(p.paused,true);
 assert.equal(prepare({},{target:650},{target:7}).targetCpm,7);
 assert.equal(prepare({}).targetCpm,null);
});
test('cutoff honors local zone and validates score coverage',()=>{
 const c={cutoff:'20:00',zone:'America/Chicago',minimum:8};
 assert.equal(cutoffReached(c,new Date('2026-12-25T07:45Z')),false);
 assert.equal(cutoffReached(c,new Date('2026-12-25T02:00Z')),true);
 assert.throws(()=>settings({x:{...c,minimum:12}},['x']));
 assert.throws(()=>settings({x:{...c,zone:'invalid'}},['x']));
});
test('linked IDs unify different staff display names without collapsing unrelated assignments',()=>{
 const c={creators:[{coach:'Old',lpCoach:'Old',lpCoachId:'a'},{coach:'Other',lpCoach:'Old',lpCoachId:'a'}],
   discord:{channels:{a:{coach:'Alias',coachDiscordId:'b'}}}};
 prepare(c,{}, {},null,[{name:'Sample Coach',lpId:'a',discordId:'b',aliases:[]}]);
 assert.equal(c.creators[0].coach,'Sample Coach');
 assert.equal(c.creators[1].coach,'Other');
 assert.equal(c.creators[1].lpCoach,'Sample Coach');
 assert.equal(c.discord.channels.a.coach,'Sample Coach');
});
test('manual video approvals respect campaign pause, scheduled work also respects automation pause',()=>{
 const {stopped}=require('../campaign-policy');
 for(const source of ['pressed Approve now','11 PM run',undefined]){
   assert.equal(stopped(true,false,source),true);
   assert.equal(stopped(true,true,source),true);
   assert.equal(stopped(false,true,source),source!=='pressed Approve now');
   assert.equal(stopped(false,false,source),false);
 }
});
