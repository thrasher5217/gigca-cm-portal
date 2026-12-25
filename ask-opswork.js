'use strict';
const crypto=require('node:crypto');
const {matches}=require('./ops-work');

// Questions and answers live only in memory. The snapshot credential cannot
// read them. Each authenticated worker claim has a single-use answer ticket.
function create({enabled,load,save,now=Date.now,resolveReply=()=>null}) {
  const pending=new Map();
  let seen=null,voiceSeen=null;
  const configured=()=>enabled()&&!!load()?.digest;
  const online=()=>configured()&&seen!==null&&(now()-seen<45000||
    [...pending.values()].some(j=>j.ticket&&!j.result&&j.until>now()));
  function expire(){
    for(const [id,j] of pending) if(j.until<=now())pending.delete(id);
  }
  function worker(app){
    app.post('/api/ops-work/answer', (req,res)=>{
      res.set('Cache-Control','no-store');
      const bearer=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('authorization')||'');
      if(!enabled()||!bearer||!matches(bearer[1],load()))return res.sendStatus(401);
      if(!req.is('application/json'))return res.sendStatus(415);
      seen=now();expire();
      const b=req.body||{};
      if(b.action==='claim'){
        if(b.voice===true)voiceSeen=now();
        const job=[...pending.values()].find(j=>!j.ticket&&(!j.input?.discord||b.voice===true));
        if(!job)return res.json({job:null});
        job.ticket=crypto.randomUUID();
        return res.json({job:{id:job.id,ticket:job.ticket,...job.input}});
      }
      const j=pending.get(b.id);
      if(b.action!=='answer'||!j?.ticket||b.ticket!==j.ticket||j.result)return res.sendStatus(409);
      const answer=typeof b.answer==='string'?b.answer.trim():'';
      if(!b.failed&&(!answer||answer.length>24000))return res.sendStatus(400);
      if(j.author&&!b.failed&&answer.length>2000)return res.sendStatus(400);
      j.result=b.failed?{error:'Opswork could not answer. Please try again.'}:{answer,...(j.author?{author:j.author}:{})};
      j.input=null;
      return res.sendStatus(204);
    });
  }
  function portal(app){
    app.post('/api/ops-work/answer-pair',(req,res)=>{
      if(!enabled()||!req.is('application/json'))return res.sendStatus(403);
      const key=req.body?.key;
      if(typeof key!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(key))return res.sendStatus(400);
      save({digest:crypto.createHash('sha256').update(key).digest('hex')});
      pending.clear();seen=null;res.sendStatus(204);
    });
    app.post('/api/ops-work/answer-revoke',(req,res)=>{
      if(!enabled()||!req.is('application/json'))return res.sendStatus(403);
      save({});pending.clear();seen=null;res.sendStatus(204);
    });
    app.post('/api/ask',(req,res)=>{
      res.set('Cache-Control','no-store');
      if(!req.is('application/json'))return res.sendStatus(415);
      if(!online())return res.status(503).json({error:'Opswork is offline. Check the connection on your Mac.'});
      expire();
      if([...pending.values()].some(j=>!j.result))return res.status(429).json({error:'Opswork is answering another question. Try again shortly.'});
      if(req.body?.discord){
        if(voiceSeen===null||now()-voiceSeen>45000)return res.status(503).json({error:'Opswork voice worker unavailable. Write a reply manually or reconnect the worker.'});
        const t=resolveReply(req.body.discord);
        if(!t?.context.length)return res.status(409).json({error:'Conversation changed or unavailable. Refresh the inbox.'});
        const id=crypto.randomUUID();
        pending.set(id,{id,author:t.author,input:{discord:{audience:t.audience,context:t.context}},until:now()+180000});
        return res.status(202).json({id});
      }
      const b=req.body||{},question=typeof b.question==='string'?b.question.trim():'';
      if(!question||question.length>2000)return res.status(400).json({error:'Enter a question of up to 2,000 characters.'});
      const history=(Array.isArray(b.history)?b.history:[]).slice(-8)
        .filter(m=>m&&['user','assistant'].includes(m.role)&&typeof m.content==='string')
        .map(m=>({role:m.role,content:m.content.slice(0,3000)}));
      const campaign=typeof b.campaign==='string'?b.campaign.slice(0,80):'';
      const id=crypto.randomUUID();
      pending.set(id,{id,input:{question,campaign,history},until:now()+180000});
      res.status(202).json({id});
    });
    app.get('/api/ask/:id',(req,res)=>{
      res.set('Cache-Control','no-store');expire();
      const job=configured()&&pending.get(req.params.id);
      if(!job)return res.status(410).json({error:'The question expired. Please ask again.'});
      if(!job.result)return res.status(202).json({waiting:true});
      res.json(job.result);
    });
  }
  const timer=setInterval(expire,30000);timer.unref();
  return {worker,portal,status:()=>({enabled:online(),paired:configured()})};
}
module.exports={create};
