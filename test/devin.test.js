const test=require('node:test'),assert=require('node:assert/strict');
const devin=require('../devin'),routing=require('../support-routing');
const now=Date.UTC(2026,11,22),at=(minutes=0)=>new Date(now+minutes*60000).toISOString();
const id='111111111111111111',channelId='222222222222222222',guildId='1552479657566142566';
const m={channelId,messageId:id,channel:'#sample',category:'Sample',from:'Sample sender',text:'How do I fix this?',lastAt:at()};
const coaches={guildId,items:[m]},to='#devin-questions';
function setup(){
  const state={},queue=[];
  devin.request(coaches,id,queue,state,at());
  const job=queue[0];
  const reply={id,url:job.items[0].url,workspace:'T09CKD8UKCH',channelName:'devin-questions',public:true,
    channelId:'C123456789',threadTs:'1797960000.123456',replyTs:'1797960010.123456',botId:'B123456789',appName:'Devin',text:'Solved',status:'answered'};
  return {state,queue,job,reply};
}
test('only a real Coaches message can create a single manual connector job',()=>{
  const {state,queue,job}=setup();
  assert.equal(devin.request(coaches,id,queue,state,at()),'queued');
  assert.equal(devin.request(coaches,channelId,queue,state,at()),null);
  assert.equal(devin.request({...coaches,guildId:channelId},id,queue,state,at()),null);
  assert.equal(queue.length,1);assert.equal(job.to,to);
  assert.equal(job.items[0].url,'https://discord.com/channels/'+guildId+'/'+channelId+'/'+id);
  assert.equal(routing.claim(queue,to,at()),null);
  assert.equal(routing.claim(queue,to,at(),true).manual,true);
  assert.equal(routing.claim(queue,to,at(),true),null);
});
test('already sent or uncertain delivery starts read-only lookup, never a second send',()=>{
  for(const status of ['sent','failed']){
    const queue=[],state={seen:{[id]:{status}}};
    assert.equal(devin.request(coaches,id,queue,state,at()),'waiting');
    assert.equal(queue.length,0);
    assert.equal(devin.claim(state,queue,at()).threads.length,1);
  }
});
test('only the Devin bot in the exact public thread can supply the response',()=>{
  for(const bad of [{threadTs:'1797960000.123457'},{channelId:'C123456780'},{workspace:'other'},{public:false},
      {url:'wrong'},{botId:'U123456789'},{appName:'Someone'},{replyTs:'1797960000.123456'}]){
    const {state,queue,job,reply}=setup();
    devin.finish(state,job,[{...reply,status:'sent'}],at());
    const watch=devin.claim(state,queue,at());
    assert.equal(devin.report(state,watch.id,[{...reply,...bad}],at()),true);
    assert.equal(state.devin[id].response,undefined);
    assert.equal(state.devin[id].status,'waiting');
  }
});
test('progress continues every five minutes, final answer stops and stale reports are ignored',()=>{
  const {state,queue,job,reply}=setup();
  devin.finish(state,job,[{...reply,status:'sent'}],at());
  const first=devin.claim(state,queue,at());
  assert.equal(devin.report(state,first.id,[{...reply,status:'progress',text:'Working'}],at()),true);
  assert.equal(state.devin[id].response,'Working');
  assert.equal(devin.claim(state,queue,at(4)),null);
  const next=devin.claim(state,queue,at(5));
  assert.equal(devin.report(state,first.id,[reply],at(6)),false);
  assert.equal(devin.report(state,next.id,[reply],at(6)),true);
  assert.equal(state.devin[id].response,'Solved');
  assert.equal(devin.claim(state,queue,at(10)),null);
  assert.equal(devin.request(coaches,id,queue,state,at(12)),'answered');
  assert.equal(queue.length,1);
});
test('promote only the selected message in a pending automatic batch',()=>{
  const state={seen:{[id]:{status:'queued'}}};
  const queue=[{id:'scan',source:'scan',type:'tech_support',status:'pending',items:[{id},{id:channelId}]}];
  devin.request(coaches,id,queue,state,at());
  assert.deepEqual(queue[0].items,[{id:channelId}]);
  assert.equal(queue[1].source,'manual');
  assert.equal(queue[1].items[0].id,id);
});
test('wait for a running scan and promote only a confirmed triage skip once',()=>{
  for(const triageOnly of [true,false]){
    const state={seen:{[id]:{status:'queued'}}};
    const job={id:'scan',source:'scan',type:'tech_support',status:'running',items:[{id}]};
    const queue=[job];
    devin.request(coaches,id,queue,state,at());
    assert.equal(queue.length,1);
    for(let i=0;i<2;i++)devin.finish(state,job,[{id,status:'skipped',triageOnly}],at(),queue);
    assert.equal(queue.length,triageOnly?2:1);
    if(triageOnly)assert.equal(queue[1].source,'manual');
  }
});
test('only verified failures before posting permit an explicit retry',()=>{
  for(const mode of ['preflight','beforePost','uncertain']){
    const {state,queue,job}=setup();
    job.status='failed';
    devin.finish(state,job,mode==='preflight'?[]:[{id,status:'failed',beforePost:mode==='beforePost'}],at(),queue,mode==='preflight');
    assert.equal(state.devin[id].status,mode==='uncertain'?'waiting':'retry');
    devin.request(coaches,id,queue,state,at(1));
    devin.request(coaches,id,queue,state,at(2));
    assert.equal(queue.length,mode==='uncertain'?1:2);
  }
});
