const test=require('node:test'),assert=require('node:assert/strict');
const {discordInbox,isDiscordInboxRead}=require('../discord-inbox');
const {GUILD}=require('../coaches-messages');
const {campaignMessages}=require('../campaign-messages');
const guild='111111111111111111',channel='222222222222222222',id='333333333333333333';
const time=Date.parse('2026-12-23T16:00:00Z');
const tag={at:new Date(time-1000).toISOString(),messageId:id,chatId:channel,answered:false,text:'hello',url:'https://discord.com/channels/'+guild+'/'+channel+'/'+id};
const state={campaigns:[{tagged:[tag],unanswered:[tag]}]};
test('cursor survives restarts, answered wins, incomplete polls never advance',async()=>{
  let stored,t=time,result={tags:[tag,tag]},calls=[];
  const init=()=>discordInbox({now:()=>t,load:()=>stored,save:s=>stored=s,call:async(name,args)=>{
    assert.ok(isDiscordInboxRead(name,args));assert.equal(isDiscordInboxRead(name,{...args,chatId:channel}),false);
    calls.push(args);return result;
  }});
  let inbox=init();
  await Promise.all([inbox.poll(),inbox.poll()]);
  assert.equal(calls.length,1);assert.equal(inbox.view(state).discordInbox.items.length,1);
  inbox=init();t+=60000;result={tags:[],hasMore:true};await inbox.poll();
  assert.ok(inbox.view(state).discordInbox.failed);
  result={tags:[{...tag,answered:true},tag]};await inbox.poll();
  assert.equal(calls[1].since,calls[2].since);
  assert.equal(inbox.view(state).discordInbox.items.length,0);
  assert.equal(inbox.view(state).campaigns[0].tagged.length,0);
  assert.equal(inbox.view(state).campaigns[0].unanswered.length,0);
});
test('Coaches exclusions and exact reply identity',async()=>{
  const m={...tag,url:tag.url.replace(guild,GUILD)};
  const inbox=discordInbox({now:()=>time,load:()=>null,save:()=>{},call:async()=>({tags:[m]})});
  await inbox.poll();inbox.onDirectory(new Map());
  assert.equal(inbox.view(state).discordInbox.items.length,0);
  inbox.onDirectory(new Map([[channel,{}]]));inbox.answered(guild,channel,id);
  assert.equal(inbox.view(state).discordInbox.items.length,1);
  inbox.answered(GUILD,channel,id);
  assert.equal(inbox.view(state).discordInbox.items.length,0);
});
test('one batch per tick, page only the indicated campaign, retry failed window',async()=>{
  const calls=[], programs=['a','b'].map(cid=>({cid,id:cid}));
  let bad=false,t=time;
  const page=campaignId=>({campaignId,connected:true,guildId:guild,rows:[],nextOffset:null});
  const sync=campaignMessages({batch:()=>true,active:()=>true,programs,now:()=>t,call:async(name,args)=>{
    calls.push(args);
    if(args.campaignId){assert.equal(args.campaignId,'a');assert.equal(args.offset,1);return page('a')}
    return {items:programs.map(({id:k})=>({id:k,state:'available',value:k==='b'?page(k):{...page(k),connected:!bad,rows:[{channelId:channel,messageId:id,sentAt:new Date(t-500).toISOString()}],nextOffset:1}}))};
  }});
  await Promise.all([sync.poll(),sync.poll()]);
  assert.equal(calls.length,2);assert.deepEqual(calls[0].campaignIds,['a','b']);
  t+=300000;bad=true;await sync.poll();assert.equal(calls[2].from,new Date(time-10000).toISOString());
  t+=300000;bad=false;await sync.poll();assert.equal(calls[3].from,calls[2].from);
  assert.equal(calls.length,5);
});
test('capped window shows available IDs and keeps polling forward with a coverage warning',async()=>{
  let saved;
  const inbox=discordInbox({load:()=>null,now:()=>time,save:s=>saved=s,call:async()=>({tags:[tag],hasMore:true})});
  await inbox.poll();assert.equal(saved.cursor,time-10000);
  assert.equal(inbox.view(state).discordInbox.items.length,1);
  assert.ok(inbox.view(state).discordInbox.gap);
});
test('Coaches tracker suppressed in personal inbox, human format follow-up retained',async()=>{
  const tracker={...tag,url:tag.url.replace(guild,GUILD),text:'Week of Jan 1 · 2 of 4 submitted · 2 approved · Due Saturday'};
  const inbox=discordInbox({now:()=>time,load:()=>null,save:()=>{},call:async()=>({tags:[tracker]})});
  inbox.onDirectory(new Map([[channel,{}]]));await inbox.poll();
  assert.equal(inbox.view(state).discordInbox.items.length,0);
  tracker.text+=' @Ty please review';
  await inbox.poll();assert.equal(inbox.view(state).discordInbox.items.length,1);
});
test('a capped batch retries the omitted campaign without dropping the others',async()=>{
 const page=campaignId=>({campaignId,connected:true,guildId:guild,rows:[],nextOffset:null});
 const calls=[];
 const sync=campaignMessages({batch:()=>true,active:()=>true,programs:['a','b'].map(cid=>({cid,id:cid})),now:()=>time,call:async(name,args)=>{
  calls.push(args);
  if(args.campaignId)return page(args.campaignId);
  return {items:[{id:'a',state:'available',value:page('a')}]};
 }});
 await sync.poll();
 assert.equal(calls.length,2);assert.equal(calls[1].campaignId,'b');
 assert.equal(calls[1].to,calls[0].to);
 assert.deepEqual(sync.view({campaigns:['a','b'].map(id=>({id,lpId:id}))}).messageSync,{a:'ok',b:'ok'});
});
test('failed batch falls back to scoped reads except for access or rate limits',async()=>{
 for(const status of [503,403,429]){
  const ids=[];
  const sync=campaignMessages({batch:()=>true,active:()=>true,programs:['a','b'].map(cid=>({cid,id:cid})),now:()=>time,call:async(name,args)=>{
   if(args.campaignIds)throw Object.assign(Error(),{status});
   ids.push(args.campaignId);
   return {campaignId:args.campaignId,connected:true,guildId:guild,rows:[],nextOffset:null};
  }});
  await sync.poll();
  assert.deepEqual(ids,status===503?['a','b']:[]);
 }
});
