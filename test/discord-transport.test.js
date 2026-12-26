const test=require('node:test');
const assert=require('node:assert/strict');
const {service}=require('../mcp-replies');

for(const previewRequired of [false,true])test('confirmed Discord execution '+(previewRequired?'with provider preview':'with immediate delivery'),async t=>{
  // Load the real adapter with an isolated client. No network or stored credentials.
  const calls=[];
  class Client {
    async connect(){}
    async callTool({name,arguments:args}){
      assert.equal(name,'internal_dashboard_send_message');
      calls.push(args);
      return {structuredContent:!previewRequired||args.confirm_token
        ? {status:'sent',chatId:args.chatId,messageId:'4'.repeat(18)}
        : {confirm_token:'fixture',preview:{...args,account:'Sample'}}};
    }
  }
  const sdk=require('@modelcontextprotocol/sdk/client/index.js');
  const auth=require('../launchpoint-oauth');
  const oldClient=sdk.Client,oldStore=auth.oauthStore,mode=process.env.LAUNCHPOINT_MCP_MODE;
  const path=require.resolve('../launchpoint-mcp'),cached=require.cache[path];
  t.after(()=>{
    sdk.Client=oldClient;auth.oauthStore=oldStore;
    if(mode===undefined)delete process.env.LAUNCHPOINT_MCP_MODE;else process.env.LAUNCHPOINT_MCP_MODE=mode;
    if(cached)require.cache[path]=cached;else delete require.cache[path];
  });
  sdk.Client=Client;
  auth.oauthStore=()=>({active:()=>true});
  process.env.LAUNCHPOINT_MCP_MODE='mini';
  delete require.cache[path];
  const transport=require('../launchpoint-mcp');
  transport.setupOAuth(null,'fixture'.repeat(3));
  const a={campaign:'coaches',guildId:'1'.repeat(18),channelId:'2'.repeat(18),replyItem:'3'.repeat(18)};
  const api=service({enabled:transport.direct,resolve:()=>({context:['sample']}),
    read:async()=>({canPost:true,chatId:a.channelId,messages:[{messageId:a.replyItem,
      sender:'Sample',mine:false,text:'Question?',url:'https://discord.com/channels/'+[a.guildId,a.channelId,a.replyItem].join('/')}]}),
    reserve:()=>true,releasePreview(){},finish(){},send:transport.sendReviewedReply});
  const review=await api.review(a,'Reply');
  assert.equal(calls.length,0);
  const preview=await api.confirm(review.id);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0],{provider:'discord',execute:true,chatId:a.channelId,
    replyToMessageId:a.replyItem,text:'Reply',operationId:calls[0].operationId});
  assert.match(calls[0].operationId,/^[a-f0-9-]{36}$/);
  if(!previewRequired){
    assert.equal(preview.delivered,true);
    await assert.rejects(api.confirm(review.id),/expired/);
    assert.equal(calls.length,1);
    return;
  }
  assert.equal((await api.confirm(preview.id)).delivered,true);
  assert.deepEqual(calls[1],{...calls[0],confirm_token:'fixture'});
});
