const test=require('node:test'), assert=require('node:assert/strict');
const {retainFailedChannels}=require('../discord-recovery');
const channelId='111111111111111111', other='222222222222222222';
const row={channelId}, rows=[row,{channelId:other}];
test('partial reads preserve alerts only for failed channels and never duplicate them',()=>{
  const before={campaigns:[{id:'stash',guildId:'a',unanswered:rows,tagged:rows,discord:{channels:{[channelId]:{activity:row}}}}],
    coaches:{guildId:'b',items:rows,activity:rows,asks:rows}};
  const scanStatus={discord:'partial: stash: channel read failed '+channelId+'; coaches: channel read failed '+channelId};
  const next={campaigns:[{id:'stash',guildId:'a',discord:{channels:{}}}],coaches:{guildId:'b'},scanStatus};
  for(let i=0;i<2;i++)retainFailedChannels(before,next);
  const c=next.campaigns[0];
  for(const list of [c.unanswered,c.tagged,next.coaches.items,next.coaches.activity,next.coaches.asks])assert.deepEqual(list,[row]);
  assert.equal(c.discord.channels[channelId].activity,row);
  const changed={campaigns:[{id:'stash',guildId:'different'}],scanStatus};
  retainFailedChannels(before,changed);
  assert.equal(changed.campaigns[0].unanswered,undefined);
  const empty={coaches:{guildId:'b',items:[]},scanStatus:{discord:'ok'}};
  retainFailedChannels(before,empty);
  assert.deepEqual(empty.coaches.items,[]);
});
