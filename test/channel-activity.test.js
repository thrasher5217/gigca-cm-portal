const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const {campaignMessages} = require('../campaign-messages');
const scan=fs.readFileSync(require.resolve('../scan/discord.js'),'utf8');
const guilds=vm.runInNewContext(scan.slice(scan.indexOf('const GUILDS'),scan.indexOf('const MINE'))+';GUILDS');
test('campaign categories match team sections and skip unrelated areas',()=>{
  for(const [id,label] of [['stash',"STASH (A's Team)"],['atria','Atria AI (B’s Team) 2'],['astrocade',"Astrocade (C's Team)"]]){
    const re=guilds.find(x=>x[0]===id)[2];
    for(const name of [label,'Team A',"A's Creators"])assert.ok(re.test(name));
    for(const name of ['Admin','Archive 2','Voice Channels','Community'])assert.ok(!re.test(name));
    assert.equal(re.test('KADIN'),id==='astrocade');
  }
});
test('a plain coach update is visible even after a reply from Ty',()=>{
  const latest=vm.runInNewContext(scan.slice(scan.indexOf('function latestActivity'),scan.indexOf('function coachItem'))+';latestActivity',
    {isTyName:a=>a==='Ty',isBot:m=>m.b});
  const now=Date.now(), msg={id:'1',a:'Coach',x:'done',t:now-2000};
  assert.equal(latest([msg,{...msg,a:'Ty',id:'2'}],now).messageId,'1');
  assert.equal(latest([{...msg,b:true}],now).messageId,'1');
  assert.equal(latest([msg],now+86400000),undefined);
});
const guildId='111111111111111111',channelId='222222222222222222',messageId='333333333333333333';
for(const cid of ['stash','atria','astrocade'])test(cid+' shows latest untagged activity independently of reply status',async()=>{
  const now=Date.now(), sentAt=new Date(now-7200000).toISOString();
  const m={channelId,messageId,sentAt,content:'Thanks'};
  let rows=[m,{...m,messageId:'444444444444444444',channelId:'555555555555555555'}];
  const sync=campaignMessages({programs:[{cid,id:'p'}],active:()=>true,now:()=>now,auditAt:()=>now,
    call:async()=>({campaignId:'p',connected:true,guildId,rows,nextOffset:null})});
  const c={id:cid,lpId:'p',guildId,creators:[{channelLinked:true,channelId}],discordScannedAt:new Date(now).toISOString()};
  const view=()=>sync.view({campaigns:[c]}).campaigns[0];
  await sync.poll();
  assert.deepEqual(Object.keys(view().discord.channels),[channelId]);
  assert.equal(view().discord.channels[channelId].activity.messageId,messageId);
  assert.equal(view().unanswered.length,0);
  rows=[{...m,sentAt:new Date(now-1000).toISOString(),messageId:'666666666666666666',content:''}];
  await sync.poll();
  assert.equal(view().discord.channels[channelId].activity.messageId,rows[0].messageId);
  rows[0].deletedAt=new Date(now).toISOString();
  await sync.poll();
  assert.equal(view().discord.channels[channelId].activity.messageId,messageId);
  c.guildId='777777777777777777';
  assert.equal(view().discord,undefined);
});
