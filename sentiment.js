'use strict';
const {hash,reader}=require('./portfolio');
const day=86400000;
const central=t=>new Date(t).toLocaleDateString('en-CA',{timeZone:'America/Chicago'});
const internal='T09CKD8UKCH';
const normalize=c=>String(c||'').trim().toLowerCase().replace(/^#/,'');
const themes=[
  ['Performance',/\b(views?|conversions?|results?|performance|cpm|roi|traction|engagement|metrics?|traffic|sales|spend|budget|roas)\b/i],
  ['Delivery',/\b(posting|posts?|delive\w+|deadlines?|timelines?|launch|volume|delays?|pace|progress|late|waiting|behind|missed)\b/i],
  ['Creative quality',/\b(content|formats?|drafts?|creative|videos?|quality|brief|edits?|creators?|hooks?)\b/i],
  ['Communication',/\b(respond\w*|repl\w+|communication|follow.up|updates?|clarif\w+|hear back)\b/i]
];
function classify(raw){
  const s=String(raw||'').split('\n').filter(l=>!/^\s*>/.test(l)).join(' ')
    .replace(/<[^>]*>|https?:\/\/\S+|\S+@\S+|\$[\d,.]+[kKmM]?/g,'…').replace(/’/g,"'").replace(/\s+/g,' ').trim();
  if(!s)return;
  const findings=[];
  for(const clause of s.split(/(?<=[.!?])\s+|,\s+(?=(?:can you|could you|great work|great job|please|would you)\b)/i)){
    const topic=themes.find(([,pattern])=>pattern.test(clause))?.[0];
    const text=clause.toLowerCase().replace(/\b(?:isn|aren|wasn|weren|don|doesn|didn|haven|hasn|wouldn|couldn|can)'t\b/g,'not');
    const request=/\b(any updates?|can (?:you|we)|could (?:you|we)|when (?:can|will|are)|please (?:share|send|confirm)|what's the status|how (?:are|is))\b/.test(text);
    if(/\b(?:competitor'?s?|on our side|new role|promotion|birthday|vacation)\b/.test(text))continue;
    const personal=/\b(?:i|we)(?:(?:'m|'re)| (?:am|are|feel|felt|have been))? (?:very |really |quite |so |not |been )*(?:disappointed|unhappy|worried|frustrated|concerned|happy|satisfied|impressed)\b/.test(text);
    const uncertain=/\?|\b(once|if|would(?! (?:like|love) (?:a |to ))|could|wish|hopefully|hope|not sure|whether|might|maybe|should|want to be|need to be)\b/.test(text);
    const denial=/\b(no (?:more |longer )?(?:issues?|concerns?|problems?|delays?|concerned|worried)|no need to (?:be )?(?:concerned|worry)|not (?:at all |really |very |too )?(?:worried|concerned|bad|unhappy|frustrated|disappointed|worrying|unacceptable|poor|behind|waiting|underperforming|worse|falling short|pause|stop|cancel)|no updates? (?:needed|required|necessary)|no longer (?:disappointed|unhappy|frustrated|waiting)|nothing to worry about)\b/.test(text);
    const negative=/\b(concern\w*|worried|worrying|disappoint\w*|frustrat\w*|unhappy|unacceptable|underperform\w*|behind schedule|still waiting|missed (?:the )?deadline|falling short|too (?:slow|low|expensive)|not (?:been |very |really |so |at all |looking )*(?:great|good|happy|enough|satisfied|working|on track|seeing|impressed|love|like|seen|heard|received)|no (?:progress|results?|response|updates?)|worse|poor|(?:cancel|pause|stop) (?:the |this |our )?campaign)\b/.test(text);
    const positive=/\b(looks? (?:much |a lot |so )?(?:better|good|great|amazing)|great (?:job|work|progress|results?)|well done|love (?:this|these|it|the)|very happy|happy with|exceed\w* (?:our )?expectations|on track|impressed|pleased with|much better|excellent (?:work|results?|progress))\b/.test(text);
    const relevant=personal||topic||/\b(campaign|strategy|team|ads?|ugc|great (?:work|job)|this (?:looks|is|not)|looks (?:much )?better|happy with (?:this|it))\b/.test(text);
    let kind;
    if(!uncertain&&!denial&&relevant){
      if(negative)kind='Concerned';
      else if(positive&&!/\b(?:not|never|no|hardly|barely|without)\b/.test(text))kind='Positive';
    }
    if(!kind&&request&&topic)kind='Request';
    if(kind)findings.push({kind,topic:topic||'Feedback',excerpt:shortQuote(clause,kind)});
  }
  const result=findings.find(x=>x.kind==='Concerned')||findings.find(x=>x.kind==='Positive')||findings[0];
  if(result?.kind==='Concerned'&&findings.some(x=>x.kind==='Positive')){
    const praise=findings.find(x=>x.kind==='Positive');
    return {...result,kind:'Mixed',excerpt:result.excerpt+' / '+praise.excerpt};
  }
  return result;
}
function shortQuote(clause,kind){
  const clean=clause.trim();
  if(clean.length<=240)return clean;
  const anchor=kind==='Concerned'?/concern|worr|disappoint|frustrat|unhappy|not |poor|behind|waiting|pause|stop|cancel|underperform/i:
    kind==='Positive'?/love|happy|great|pleased|impressed|better|on track|excellent/i:/update|can |could |when |please/i;
  const start=Math.max(0,clean.search(anchor)-90);
  return (start?'…':'')+clean.slice(start,start+240)+(start+240<clean.length?'…':'');
}
function analyze(messages,at){
  const unique=new Map();
  for(const m of messages){
    const t=Number(m.message_ts)*1000;
    if(!(t<=at&&t>at-7*day)||!/^https:\/\/[\w-]+\.slack\.com\/archives\/\w+\/p\d+/.test(m.permalink))continue;
    const result=classify(m.content);
    if(result)unique.set(m.message_ts,{...result,url:m.permalink,at:t});
  }
  const all=[...unique.values()].sort((a,b)=>b.at-a.at);
  const signal=all.filter(x=>x.kind!=='Request');
  const current=signal.filter(x=>x.at>at-3*day);
  const recent=current.length?current:signal;
  const kinds=new Set(recent.map(x=>x.kind));
  const label=kinds.size>1?'Mixed':recent[0]?.kind||'Insufficient evidence';
  const examples=[...kinds].map(k=>recent.find(x=>x.kind===k));
  const reasons=[...new Set([...examples,...recent,...all.filter(x=>x.kind==='Request')])].slice(0,4);
  return {label,at,reasons,count:messages.length,older:!!signal.length&&!current.length};
}
function tracker({call,load,save,clock=Date.now}){
  const read=reader(call),history=load(),live={},authors=new Map();
  async function collect(channel,at){
    let cursor;
    const selected=[];
    for(let n=0;n<3;n++){
      const res=await read('read_slack',{request:{action:'search',query:'in:'+channel+' after:'+central(at-8*day),limit:20,...(cursor?{cursor}:{})}});
      if(!Array.isArray(res.results?.messages))throw Error('Slack search unavailable');
      for(const m of res.results.messages){
        const user=m.author_user_id;
        if(normalize(m.channel_name)!==channel||!/^U[A-Z0-9]+$|^W[A-Z0-9]+$/.test(user)||Number(m.message_ts)*1000<=at-7*day)continue;
        if(!authors.has(user)){
          const person=(await read('read_slack',{request:{action:'person',user}})).user;
          if(person?.id!==user||!person.team_id||typeof person.is_bot!=='boolean')throw Error('Unknown sender');
          authors.set(user,!person.is_bot&&person.team_id!==internal);
        }
        if(authors.get(user))selected.push(m);
      }
      cursor=res.response_metadata?.next_cursor;
      if(!cursor)break;
    }
    return {...analyze(selected,at),limited:!!cursor};
  }
  async function sync({list,extras,programs,healthy}){
    const at=clock(),today=central(at);
    if(!healthy){for(const item of Object.values(live))item.invalid=true;return}
    const directory=new Map([...extras.values(),...list].map(c=>[c.id,c.clientId]));
    const results=new Map();
    for(const {id,cid} of programs){
      const clientId=directory.get(id);
      if(!clientId){delete live[cid];continue}
      const prev=live[cid];
      if(!prev?.invalid&&prev?.clientId===clientId&&central(prev.checked)===today&&at-prev.checked<(prev.failed?30*60000:6*3600000))continue;
      try{
        if(!results.has(clientId)){
          const mapping=await read('get_crm_client_summary',{clientId,fields:['clientId','slackChannel','campaignsHasMore','campaigns.campaignId','campaigns.state']});
          const channel=normalize(mapping.slackChannel);
          if(mapping.clientId!==clientId||!Array.isArray(mapping.campaigns)||mapping.campaignsHasMore||
            !/^[a-z0-9_-]+$/.test(channel)||/(^|[-_])internal($|[-_])/.test(channel))throw Error('Unverified channel');
          results.set(clientId,{mapping,channel,summary:await collect(channel,at)});
        }
        const {mapping,channel,summary}=results.get(clientId);
        if(!mapping.campaigns.some(c=>c.campaignId===id))throw Error('Wrong campaign');
        const shared=mapping.campaigns.some(c=>c.campaignId!==id&&!['draft','completed','ended','archived'].includes(c.state))||
          list.some(c=>c.clientId===clientId&&c.id!==id);
        const key=hash(JSON.stringify([id,clientId,channel,shared]));
        const days=(history[key]||[]).filter(x=>x.day!==today&&x.day>=central(at-13*day));
        history[key]=[{day:today,label:summary.label},...days];
        live[cid]={...summary,channel,shared,clientId,checked:at,history:history[key]};
      }catch{live[cid]={clientId,checked:at,failed:true}}
    }
    save(history);
  }
  function view(cid){
    const item=live[cid];
    if(!item)return;
    const {clientId,...result}=item;
    return {...result,stale:!!item.invalid||central(clock())!==central(item.checked)};
  }
  return {sync,view};
}
module.exports={classify,analyze,tracker};
