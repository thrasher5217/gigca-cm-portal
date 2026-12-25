const test=require('node:test'),assert=require('node:assert/strict');
const {discordAppLink}=require('../public/discord-links');
test('Discord app links keep the channel and optional message for servers and DMs',()=>{
  for(const path of ['123/456','123/456/789','@me/456','@me/456/789']){
    assert.equal(discordAppLink('https://discord.com/channels/'+path+'?source=test'),'discord://-/channels/'+path);
  }
});
test('never intercept unrelated sites, account pages or malformed links',()=>{
  for(const url of ['https://discord.com.example/channels/1/2','https://discord.com/login','https://discord.com/channels/1/2/3/4','https://discord.com/channels/1/abc','https://discord.gg/example','https://slack.com/channels/1/2']){
    assert.equal(discordAppLink(url),null);
  }
});
