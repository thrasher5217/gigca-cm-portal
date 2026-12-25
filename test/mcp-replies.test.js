const {test}=require('node:test'),assert=require('node:assert/strict');
const {service}=require('../mcp-replies');
const {ledger}=require('../reply-ledger');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const a={campaign:'capcut',channelId:'2'.repeat(18),guildId:'1'.repeat(18),replyItem:'3'.repeat(18)};
const msg=id=>({messageId:id,sender:'Sample',mine:false,text:'Question?',url:'https://discord.com/channels/'+a.guildId+'/'+a.channelId+'/'+id});
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reply-test-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const x={data:{chatId:a.channelId,channel:'sample',canPost:true,messages:[msg(a.replyItem)]},time:0,calls:[],done:0,
   response:{status:'sent',chatId:a.channelId,messageId:'5'.repeat(18)},ok:true};
 x.api=service({enabled:()=>true,resolve:()=>x.ok&&{context:['fixture']},read:async()=>x.data,now:()=>x.time,
   ...ledger(dir),send:async args=>{x.calls.push(args);return x.response},finish:()=>x.done++});
 return x;
}
test('draft context and review never send, only a fresh single confirmation posts',async t=>{
 const x=fixture(t);await x.api.current(a);
 const r=await x.api.review(a,'response');
 assert.equal(x.calls.length,0);
 const results=await Promise.allSettled([x.api.confirm(r.id),x.api.confirm(r.id)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(x.calls.length,1);assert.equal(x.calls[0].replyToMessageId,a.replyItem);
 assert.equal(x.calls[0].text,'response');assert.equal(x.done,1);
});
test('rejects wrong channel, account replies, permission changes, later messages, edits and stale review',async t=>{
 for(const mutate of [x=>x.data.chatId='other',x=>x.data.messages[0].mine=true,x=>x.data.canPost=false,
  x=>x.data.messages.unshift(msg('4'.repeat(18))),x=>x.data.messages[0].text='changed',
  x=>x.data.messages[0].url='wrong',x=>x.ok=false,x=>x.time=121000]){
  const x=fixture(t),r=await x.api.review(a,'reply');mutate(x);
  await assert.rejects(x.api.confirm(r.id));assert.equal(x.calls.length,0);
 }
});
test('unknown submission is never marked sent, retried, or duplicated via another review',async t=>{
 const x=fixture(t);x.response={status:'submitted'};
 const r=await x.api.review(a,'reply'),s=await x.api.review(a,'second');
 await assert.rejects(x.api.confirm(r.id),/unverified/);
 await assert.rejects(x.api.confirm(s.id),/Already/);assert.equal(x.calls.length,1);assert.equal(x.done,0);
});
test('MCP preview requires another approval and keeps the operation ID private and stable',async t=>{
 const x=fixture(t),r=await x.api.review(a,'reply'),final=x.response;
 x.response={confirm_token:'fixture',preview:{account:'sample',text:'reply',chatId:a.channelId,replyToMessageId:a.replyItem}};
 const p=await x.api.confirm(r.id);
 assert.equal(p.preview,'sample');assert.equal(p.confirm_token,undefined);assert.equal(x.done,0);
 x.response=final;await x.api.confirm(p.id);
 assert.equal(x.done,1);assert.equal(x.calls[1].operationId,x.calls[0].operationId);
});
test('draft uses a private guide, strips links and refuses broad mentions',async t=>{
 const x=fixture(t);
 await assert.rejects(x.api.review(a,'@everyone'));assert.equal(x.calls.length,0);
 const p=require('../voice-draft').prompt('guide',{audience:'coach',context:[{speaker:'other',text:'https://example.org $100'}]});
 assert.match(p.system,/guide/);assert.doesNotMatch(p.input,/100|example/);
});
test('an abandoned or rejected preview allows a fresh review without unlocking a real submission',async t=>{
 const x=fixture(t),final=x.response;
 x.response={confirm_token:'fixture',preview:{account:'sample',text:'reply',chatId:a.channelId,replyToMessageId:a.replyItem}};
 const pending=await x.api.confirm((await x.api.review(a,'reply')).id);
 await assert.rejects(x.api.confirm((await x.api.review(a,'edited')).id),/verify MCP preview/);
 x.response=final;
 await x.api.confirm((await x.api.review(a,'edited')).id);
 await assert.rejects(x.api.confirm(pending.id),/Already/);
 assert.equal(x.done,1);assert.equal(x.calls.length,3);
});
test('a contradictory submission result keeps its reservation',async t=>{
 const x=fixture(t);x.response={confirm_token:'fixture',status:'submitted'};
 await assert.rejects(x.api.confirm((await x.api.review(a,'reply')).id),/unverified/);
 await assert.rejects(x.api.confirm((await x.api.review(a,'reply')).id),/Already/);
 assert.equal(x.calls.length,1);
});
test('voice input suppresses display names, handles, invite links and common rates',()=>{
 const p=require('../voice-draft').prompt('guide',{audience:'coach',context:[{speaker:'other',sender:'Example Person',text:'example @sample discord.gg/example www.test.org USD 500 €40 CPM 4.5 notion.so/x discord.com/invite/x 25/video 3k bonus 500 dollars 25 per video $1.5k'}]});
 assert.doesNotMatch(p.input,/example|sample|test.org|notion|discord|[0-9]/i);
});
