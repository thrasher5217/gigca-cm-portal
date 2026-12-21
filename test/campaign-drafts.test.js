const test=require('node:test'), assert=require('node:assert');
const {campaignMessages}=require('../campaign-messages');
const G='123456789012345678', CH='111111111111111111', T0=Date.UTC(2026,11,20,3,0);
const row=(id,t,text,author=null,discord='999999999999999999')=>({messageId:String(id).padStart(18,'7'),channelId:CH,sentAt:new Date(t).toISOString(),authorUid:author,discordUserId:discord,content:text});
async function viewWith(rows){
  const now=T0+6*3600000;
  const m=campaignMessages({active:()=>true,programs:[{cid:'capcut',id:'a'}],now:()=>now,
    call:async()=>({campaignId:'a',connected:true,guildId:G,rows,nextOffset:null})});
  await m.poll('capcut');
  const st={campaigns:[{id:'capcut',lpId:'a',guildId:G,discordScannedAt:new Date(T0-86400000).toISOString(),
    creators:[{id:'crt_anna',name:'Anna Mauszycki',discordUserId:'222222222222222222',channelLinked:true,channelId:CH,coach:'Ty McGuire',lpCoachId:null},{id:'x',lpCoachId:'coach_ty',channelLinked:false}],
    unanswered:[],discord:{channels:{[CH]:{name:'anna-mauszycki'}}}}]};
  return m.view(st).campaigns[0];
}
const draft='🎬 <@222222222222222222> submitted a new draft for "Transition V3 (1M views)" (CapCut). cc <@582823252120829958>';

test('a LaunchPoint draft submission puts the channel on the waiting list',async()=>{
  const c=await viewWith([row(1,T0,draft)]);
  assert.equal(c.unanswered.length,1);
  assert.match(c.unanswered[0].message,/Transition V3/);
  assert.equal(c.unanswered[0].draft,true);
  assert.equal(c.discord.channels[CH].lastSubmitAt,new Date(T0).toISOString());
});
test('a staff reply clears it',async()=>{
  const c=await viewWith([row(1,T0,draft),row(2,T0+60000,'looks good','coach_ty')]);
  assert.equal(c.unanswered.length,0);
});
test('the draft being approved clears a draft-only wait',async()=>{
  const c=await viewWith([row(1,T0,draft),row(2,T0+60000,'Ty M approved this submission for "Transition V3 (1M views)".')]);
  assert.equal(c.unanswered.length,0);
});
test('approval keeps the wait when the creator also asked something',async()=>{
  const c=await viewWith([row(1,T0,draft),row(2,T0+60000,'did you see my draft?','crt_anna','222222222222222222'),row(3,T0+120000,'Submission approved')]);
  assert.equal(c.unanswered.length,1);
});
test('a draft tagging another creator is ignored',async()=>{
  const c=await viewWith([row(1,T0,draft.replace('222222222222222222','333333333333333333'))]);
  assert.equal(c.unanswered.length,0);
});
