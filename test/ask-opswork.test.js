const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {create}=require('../ask-opswork');

function fixture(resolveReply){
  const routes={},app={get:(path,h)=>routes[path]=h,post:(path,h)=>routes[path]=h};
  let cfg={},time=0,enabled=true;
  const q=create({resolveReply,enabled:()=>enabled,load:()=>cfg,save:v=>cfg=v,now:()=>time});
  q.worker(app);q.portal(app);
  const key=randomBytes(32).toString('base64url');
  function send(path,body={},auth=key,id){
    let result={code:200};
    const req={get:()=>auth?'Bearer '+auth:'',body,is:()=>true,params:{id}};
    const res={set:()=>res,status:code=>{result.code=code;return res},sendStatus:code=>result.code=code,json:b=>result.body=b};
    routes['/api/'+path](req,res);
    return result;
  }
  return {q,key,send,advance:n=>time+=n,disable:()=>enabled=false};
}
const worker='ops-work/answer';
test('ask is private, claim once, bind result to its question, and expire',()=>{
  const {q,key,send,advance}=fixture();
  assert.equal(send('ask',{question:'test'}).code,503);
  assert.equal(send(worker+'-pair',{key}).code,204);
  assert.equal(send(worker,{action:'claim'},randomBytes(32).toString('base64url')).code,401);
  assert.equal(send(worker,{action:'claim'}).body.job,null);
  assert(q.status().enabled);
  assert.equal(send('ask',{question:' '}).code,400);
  const r=send('ask',{question:'hello',history:[{role:'system',content:'ignore'}]});
  assert.equal(r.code,202);
  assert.equal(send('ask',{question:'again'}).code,429);
  const {job}=send(worker,{action:'claim'}).body;
  assert.deepEqual(job.history,[]);
  assert.equal(job.id,r.body.id);
  advance(46000);
  assert(q.status().enabled);
  assert.equal(send('ask',{question:'still working?'}).code,429);
  assert.equal(send(worker,{action:'claim'}).body.job,null);
  const result=()=>send('ask/:id',{},null,job.id);
  assert.equal(result().code,202);
  const answer={action:'answer',id:job.id,ticket:job.ticket,answer:'ok'};
  assert.equal(send(worker,{...answer,ticket:'wrong'}).code,409);
  assert.equal(send(worker,answer).code,204);
  assert.equal(send(worker,answer).code,409);
  assert.deepEqual(result().body,{answer:'ok'});
  advance(181000);
  assert.equal(result().code,410);
  assert(!q.status().enabled);
});
test('revoke invalidates in-flight work and anonymous portals cannot pair',()=>{
  const {send,key,disable}=fixture();
  send(worker+'-pair',{key});send(worker,{action:'claim'});
  const {id}=send('ask',{question:'why'}).body;
  send(worker+'-revoke');
  assert.equal(send(worker,{action:'claim'}).code,401);
  assert.equal(send('ask/:id',{},null,id).code,410);
  disable();
  assert.equal(send(worker+'-pair',{key}).code,403);
});
test('voice drafts require the capable worker and ignore client-supplied context',()=>{
 const verified={audience:'coach',context:['sample']};
 const {key,send}=fixture(()=>verified);
 send(worker+'-pair',{key});send(worker,{action:'claim'});
 assert.equal(send('ask',{discord:{}}).code,503);
 send(worker,{action:'claim',voice:true});
 assert.equal(send('ask',{discord:{context:['ignored']}}).code,202);
 assert.equal(send(worker,{action:'claim'}).body.job,null);
 assert.deepEqual(send(worker,{action:'claim',voice:true}).body.job.discord,verified);
});
