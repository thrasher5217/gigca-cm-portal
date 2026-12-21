const test=require('node:test'), assert=require('node:assert');
const {campaignMessages}=require('../campaign-messages');
const G='123456789012345678', CH='111111111111111111', T0=Date.UTC(2026,11,20,5,0);
const ANNA='222222222222222222', TY='582823252120829958';
const row=(n,t,text,author,discord)=>({messageId:String(n).padStart(18,'7'),channelId:CH,sentAt:new Date(t).toISOString(),authorUid:author,discordUserId:discord,content:text});
async function waiting(rows,creator={}){
  const now=T0+20*3600000;
  const m=campaignMessages({active:()=>true,programs:[{cid:'capcut',id:'a'}],now:()=>now,
    call:async()=>({campaignId:'a',connected:true,guildId:G,rows,nextOffset:null})});
  await m.poll('capcut');
  const st={campaigns:[{id:'capcut',lpId:'a',guildId:G,discordScannedAt:new Date(T0-86400000).toISOString(),
    creators:[{id:'crt_anna',name:'Anna',discordUserId:ANNA,channelLinked:true,channelId:CH,lpCoachId:'crt_ty',...creator},
      {id:'crt_other',name:'Other',discordUserId:'333333333333333333',channelLinked:true,channelId:'444444444444444444'}],
    unanswered:[],discord:{channels:{}}}]};
  return m.view(st).campaigns[0].unanswered.filter(u=>u.channelId===CH).length;
}
test('creator message puts the channel on the waiting list',async()=>{
  assert.equal(await waiting([row(1,T0,'did you see my video?','uid_anna',ANNA)]),1);
});
test("Ty's reply (account uid, not a LaunchPoint coach id) clears it",async()=>{
  assert.equal(await waiting([row(1,T0,'did you see my video?','uid_anna',ANNA),row(2,T0+60000,'My bad, looking now','uid_ty',TY)]),0);
});
test('another creator of the campaign posting there does not clear it',async()=>{
  assert.equal(await waiting([row(1,T0,'did you see my video?','uid_anna',ANNA),row(2,T0+60000,'hi','uid_o','333333333333333333')]),1);
});
test('without the creator Discord id, unknown authors are not treated as staff',async()=>{
  assert.equal(await waiting([row(1,T0,'did you see my video?','crt_anna',ANNA),row(2,T0+60000,'more','x','555555555555555555')],{discordUserId:null}),1);
});
