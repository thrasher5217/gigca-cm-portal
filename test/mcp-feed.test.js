const test=require('node:test'),assert=require('node:assert/strict');
const {feedReader,errorStatus}=require('../mcp-feed');
function fixture(){
 let time=0;
 const waits=[];
 const read=feedReader({now:()=>time,wait:async ms=>{waits.push(ms);time+=ms},random:()=>0});
 return {waits,read};
}
test('structured and text rate limits pause affected reads without returning the remote message',async()=>{
 for(const data of [{error:{status:'429'}},{error:{code:'RATE_LIMITED'}},{message:'Too many requests'}]){
  const {read,waits}=fixture();
  let calls=0;
  const result=await read('internal_dashboard_read_messages',async()=>{
   if(!calls++)throw Object.assign(Error(),{status:errorStatus(data)});
   return true;
  });
  assert.equal(result,true);assert.deepEqual(waits,[61000]);
 }
});
test('bounded retries never replay sends, approvals or permanent denials',async()=>{
 for(const [name,status,count] of [['list_creators',503,3],['list_posts',null,3],['list_posts',403,1],
  ['internal_dashboard_send_message',503,1],['approve_onboarding_proof',429,1]]){
  let calls=0;
  await assert.rejects(fixture().read(name,async()=>{calls++;throw Object.assign(Error(),{status})}));
  assert.equal(calls,count);
 }
});
test('background reads share two slots and release them on failure',async()=>{
 const {read}=fixture();
 let active=0,peak=0;
 await Promise.allSettled(Array.from({length:8},(_,i)=>read('list_creators',async()=>{
  peak=Math.max(peak,++active);
  await new Promise(resolve=>setImmediate(resolve));active--;
  if(i%2)throw Object.assign(Error(),{status:403});
 })));
 assert.equal(peak,2);assert.equal(active,0);
});
test('a queued request sees a rate limit before the failed slot is released',async()=>{
 const {read,waits}=fixture();
 let first=true,observed;
 await Promise.all([
  read('list_creators',async()=>{if(first){first=false;throw Object.assign(Error(),{status:429})}}),
  read('list_creators',async()=>new Promise(resolve=>setImmediate(resolve))),
  read('list_creators',async()=>{observed=waits.length})
 ]);
 assert.ok(observed>0);
});
