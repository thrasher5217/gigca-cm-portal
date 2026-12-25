const {test}=require('node:test'),assert=require('node:assert/strict');
const {project,sendView}=require('../view-state');
test('compact home omits raw messages and creator data and supports conditional requests',()=>{
 const row={text:'x'.repeat(5000),messageId:'1',kind:'mention',channelId:'2',watch:true};
 const big=Array(600).fill(row);
 const view=project({campaigns:[{id:'sample',creators:big,unanswered:big}],coaches:{items:big},queue:[],read:{'co:2:1':true}},'today',()=>0);
 assert.ok(Buffer.byteLength(JSON.stringify(view))<300000);
 assert.equal(view.campaigns[0].creators,undefined);assert.equal(view.today.mentions,0);
 let etag,code;
 const res={set(h){etag=h.ETag},status(n){code=n;return this},end(){},type(){return this},send(){}};
 sendView({get:()=>undefined},res,view);const saved=etag;
 sendView({get:()=>saved},res,view);assert.equal(code,304);
});
test('campaign payload excludes other campaign coaching messages and rosters',()=>{
 const s={campaigns:[{id:'a',name:'A'},{id:'b',name:'B',creators:[{}]}],coaches:{items:[{category:'A'},{category:'B'}]}};
 const result=project(s,'a');
 assert.deepEqual(result.coaches.items,[{category:'A'}]);assert.equal(result.campaigns[1].creators,undefined);
});
test('campaign navigation retains other campaign alerts without other message bodies',()=>{
 const s={campaigns:[{id:'a',name:'A'},{id:'b',name:'B'}],coaches:{items:[
   {category:'B',kind:'mention'},{category:'B',answered:true},{category:'B',kind:'update',text:''}]}};
 assert.deepEqual(project(s,'a').coachCounts,{b:1});
 assert.deepEqual(s.coaches.items,[]);
});
