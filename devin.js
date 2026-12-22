const {randomUUID}=require('node:crypto');
const {destination}=require('./support-routing');
const guild='1552479657566142566';
const snow=id=>typeof id==='string' && /^\d{15,22}$/.test(id);
const stamp=t=>typeof t==='string' && /^\d{10}\.\d{6}$/.test(t);
const channel=id=>typeof id==='string' && /^C[A-Z0-9]{8,20}$/.test(id);
const interval=300000;

function request(coaches,id,queue,state,now){
  const m=coaches?.items?.find(x=>x.messageId===id);
  if(!snow(id)||!m||!snow(m.channelId)||coaches.guildId!==guild) return null;
  const seen=state.seen ||= {}, cases=state.devin ||= {};
  const prior=queue.slice().reverse().find(j=>j.type==='tech_support'&&j.items?.some(i=>i.id===id));
  const retry=cases[id]?.status==='retry';
  if(cases[id]&&!retry) return cases[id].status;
  const promote=prior?.status==='pending'&&prior.source==='scan'&&seen[id]?.status!=='sent';
  if(promote){
    prior.items=prior.items.filter(i=>i.id!==id);
    if(!prior.items.length)queue.splice(queue.indexOf(prior),1);
  }
  const open=!promote&&prior&&['pending','running'].includes(prior.status);
  const url='https://discord.com/channels/'+guild+'/'+m.channelId+'/'+id;
  const item={id,messageId:id,channelId:m.channelId,channel:m.channel,category:m.category,
    author:m.from,at:m.lastAt,text:String(m.text||'').slice(0,800),url};
  const record={at:now,url,channel:m.channel,question:item.text.slice(0,300)};
  // An automatic post may already exist. Locate that thread without reposting.
  if(seen[id]?.status==='sent'||open||(!promote&&!retry&&(prior||seen[id])&&seen[id]?.status!=='skipped')){
    cases[id]={...record,status:open?'queued':'waiting',job:prior?.id,unconfirmed:!open&&seen[id]?.status!=='sent'};
  } else {
    const job=randomUUID();
    queue.push({id:job,type:'tech_support',source:'manual',to:destination,items:[item],status:'pending',createdAt:now});
    cases[id]={...record,job,status:'queued',manual:true};
    seen[id]={at:now,status:'queued',tries:1};
  }
  return cases[id].status;
}

function finish(state,job,results,now,queue,preflight=false){
  for(const item of job.items||[]){
    const c=state.devin?.[item.id];
    if(!c||c.job!==job.id||c.status!=='queued') continue;
    const r=results.find(x=>x.id===item.id);
    if(!c.manual&&r?.status==='skipped'&&r.triageOnly===true&&!r.threadTs){
      const follow={id:randomUUID(),type:'tech_support',source:'manual',to:destination,items:[item],status:'pending',createdAt:now};
      queue.push(follow);
      Object.assign(c,{manual:true,job:follow.id});
      state.seen[item.id]={at:now,status:'queued'};
      continue;
    }
    if((preflight&&!r)||(r?.status==='failed'&&r.beforePost===true&&!r.threadTs)){
      c.status='retry';c.reason='Stopped before posting. You can retry.';
      continue;
    }
    if(r?.status==='skipped'&&!r.threadTs){
      c.status='not sent';
      c.reason=String(r.why||'').slice(0,200);
      continue;
    }
    c.status='waiting';
    if(channel(r?.channelId)&&stamp(r?.threadTs)){
      c.channelId=r.channelId;c.threadTs=r.threadTs;
    }else c.unconfirmed=true;
    c.at=now;
  }
}

function claim(state,queue,now){
  const time=Date.parse(now);
  if(time-Date.parse(state.watch?.at)<interval) return null;
  const due=[];
  for(const [id,c] of Object.entries(state.devin||{})){
    if(c.status==='queued'&&!queue.some(j=>j.id===c.job&&['pending','running'].includes(j.status))){
      c.status='waiting';c.unconfirmed=true;
    }
    if(c.status==='waiting') due.push({id,url:c.url,channelId:c.channelId,threadTs:c.threadTs});
  }
  if(!due.length)return null;
  const id=randomUUID();
  state.watch={id,at:now,ids:due.map(x=>x.id)};
  return {id,threads:due};
}

function report(state,job,results,now){
  const watch=state.watch;
  if(!watch||watch.id!==job||watch.done||!Array.isArray(results))return false;
  watch.done=true;
  for(const id of watch.ids){
    const c=state.devin[id];
    if(c?.status!=='waiting') continue;
    const r=results.find(x=>x?.id===id);
    c.delayed=true;
    if(!r||r.workspace!=='T09CKD8UKCH'||r.channelName!=='devin-questions'||r.public!==true||
       r.url!==c.url||!channel(r.channelId)||!stamp(r.threadTs)||
       (c.threadTs&&(c.threadTs!==r.threadTs||c.channelId!==r.channelId)))continue;
    Object.assign(c,{threadTs:r.threadTs,channelId:r.channelId,checkedAt:now,unconfirmed:false,delayed:false});
    if(r.status==='waiting')continue;
    if(!['progress','answered'].includes(r.status)||!/^B[A-Z0-9]{8,20}$/.test(r.botId)||
      r.appName!=='Devin'||!stamp(r.replyTs)||r.replyTs<=c.threadTs||
      (c.botId&&r.botId!==c.botId)||typeof r.text!=='string'||!r.text.trim()){
      c.delayed=true;continue;
    }
    if(c.replyTs&&r.replyTs<c.replyTs)continue;
    Object.assign(c,{botId:r.botId,replyTs:r.replyTs,response:r.text.trim().slice(0,2400)});
    if(r.status==='answered') c.status='answered';
  }
  return true;
}
module.exports={request,finish,claim,report};
