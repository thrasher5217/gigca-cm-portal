// Personal Discord inbox. This feed never enters support or outbound queues.
const {GUILD,automated}=require('./coaches-messages');
const TOOL='internal_dashboard_read_messages',WEEK=7*86400000;
function isDiscordInboxRead(name,a){
  return name===TOOL&&a?.provider==='discord'&&a.limit===100&&Number.isFinite(Date.parse(a.since))&&
    Object.keys(a).every(k=>['provider','limit','since'].includes(k));
}
function discordInbox({call,load,save,now=Date.now}){
  let state=load()||{}, running, failed=false, allowed;
  const replies=new Map();
  function answered(guild,channel,id){
    const key=[guild,channel,id].join('/');
    replies.set(key,now());
    const row=state.rows?.find(r=>r.url.endsWith('/'+key));
    if(row&&!row.answered){row.answered=true;save(state)}
  }
  async function refresh(){
    const end=now(), since=Math.max(end-WEEK+60000,state.cursor||end-86400000);
    const result=await call(TOOL,{provider:'discord',since:new Date(since).toISOString(),limit:100});
    if(!Array.isArray(result.tags))throw Error('Incomplete Discord inbox');
    const incomplete=!!(result.hasMore||result.answerLimit);
    if(incomplete&&!result.tags.length)throw Error('Empty partial inbox');
    const byId=new Map((state.rows||[]).filter(r=>Date.parse(r.at)>=end-WEEK).map(r=>[r.messageId,r]));
    for(const m of result.tags){
      const match=String(m.url).match(/^https:\/\/discord\.com\/channels\/(\d{15,22})\/(\d{15,22})\/(\d{15,22})$/);
      if(!match||match[3]!==m.messageId||match[2]!==m.chatId||typeof m.answered!=='boolean'||!Number.isFinite(Date.parse(m.at)))throw Error('Invalid Discord tag');
      if(match[1]===GUILD&&automated(m)){byId.delete(m.messageId);continue}
      const prior=byId.get(m.messageId);
      if(prior&&prior.url!==m.url)throw Error('Changed Discord identity');
      if(prior&&!m.answered)continue;
      byId.set(m.messageId,{guild:match[1],channelId:m.chatId,messageId:m.messageId,at:m.at,url:m.url,
        sender:String(m.sender||'Discord').slice(0,100),server:String(m.server||'').slice(0,120),
        channel:String(m.channel||'').slice(0,120),text:String(m.text||'').slice(0,4000),
        answered:m.answered||replies.has(match.slice(1).join('/'))});
    }
    // Allow for the connector's short indexing delay. Message IDs absorb the overlap.
    // This tool offers no page cursor. Save the visible messages and expose
    // a gap instead of permanently re-requesting an overflowing time range.
    const next={gapAt:incomplete?end:state.gapAt,cursor:end-10000,at:new Date(end).toISOString(),rows:[...byId.values()]};
    save(next);state=next;
    for(const [key,t] of replies)if(t<end-WEEK)replies.delete(key);
  }
  function view(s){
    const rows=(state.rows||[]).filter(m=>Date.parse(m.at)>=now()-WEEK&&
      (m.guild!==GUILD||(allowed?.has(m.channelId)&&!automated(m))));
    const handled=new Set(rows.filter(m=>m.answered).map(m=>m.messageId));
    const campaigns=s.campaigns.map(c=>({...c,tagged:c.tagged?.filter(m=>!handled.has(m.messageId)),
      unanswered:c.unanswered?.filter(m=>!handled.has(m.messageId))}));
    const coaches=s.coaches?{...s.coaches,items:s.coaches.items?.filter(m=>!handled.has(m.messageId))}:s.coaches;
    return {...s,campaigns,coaches,discordInbox:{at:state.at,failed,gap:state.gapAt>now()-WEEK,items:rows.filter(m=>!m.answered).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))}};
  }
  return {answered,view,onDirectory:map=>{allowed=map},poll:()=>running ||= refresh().then(()=>{failed=false}).catch(()=>{failed=true}).finally(()=>{running=null})};
}
module.exports={discordInbox,isDiscordInboxRead};
