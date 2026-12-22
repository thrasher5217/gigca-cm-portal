// Read-only Coaches archive. The guild snowflake bounds the earliest possible post.
const {directory,GUILD,TY,readPage}=require('./coaches-messages');
const first=Number(BigInt(GUILD)>>22n)+1420070400000;
const day=86400000, iso=t=>new Date(t).toISOString(), valid=x=>typeof x==='string'&&/^\d{15,22}$/.test(x);
const clean=s=>s.replace(/[*_`#>~]/g,'').replace(/^[^\p{L}@]+/u,'').trim();
function isReport(text){
  const lines=text.split('\n').map(clean).filter(Boolean);
  const title=lines.slice(0,3).some(l=>/^(?:(?:daily|coach|cm)\s+)?(?:e\.?o\.?d\.?|end[ -]of[ -]day|daily (?:report|recap|update))(?=\s|$|[:|—–-])/i.test(l)&&
    !/\b(?:reminder|due|please|submit|template|missing|where|send (?:me|your))\b/i.test(l));
  const work=lines.some(l=>/^(?:what (?:i|we) (?:worked on|did|completed)|today.s (?:work|progress)|tasks completed|work completed)/i.test(l));
  const sections=lines.filter(l=>/^(wins?\b|tomorrow\b|blockers?\b|highlights?\b|next steps\b|support (needed|&)|challenges?\b)/i.test(l));
  return (title&&(lines.length>1||text.length>80||/\breport\b/i.test(lines[0])))||
    (work&&(sections.length>0||text.length>150))||
    (sections.length>=3&&text.length>150);
}
function notes(text){
  const out={actions:[],highlights:[],flags:[]};
  let section='';
  for(const line of text.split('\n')){
    let l=clean(line);
    if(!l)continue;
    if(/^tomorrow(?:[’']s)? (?:focus|priorities|plan|tasks)\b/i.test(l)){section='';continue;}
    const header=l.match(/^(action items? for (?:ty|you)|asks? for ty|needs? from ty|support(?: needed| and escalations| & escalations)?|help needed|wins?|highlights?|red flags?|blockers?|risks?|issues?|concerns?|escalations?|challenges?|tomorrow(?:.s focus)?|next steps|team|what i worked on|notes|other)(?:\s*[:—–-]\s*|$)/i);
    if(header){
      section=/ty$|for you/i.test(header[1])?'actions':/wins?|highlight/i.test(header[1])?'highlights':/flag|block|risk|issue|concern|escalat|challenge|help|support/i.test(header[1])?'flags':'';
      l=l.slice(header[0].length).trim();
    }
    if(!l||/^(?:no(?:ne|thing)?(?: (?:new |current |major |known )?(?:blockers?|issues?|concerns?|red flags?|risks?|escalations?|support needed|help needed|needed|to report|for now|today|at this time))?|n\/?a|nil|all good)[.! ]*$/i.test(l))continue;
    let group=section;
    if(/^(?:no (?:new |major )?(?:issues|blockers|concerns|red flags|risks)|nothing (?:needed|to escalate)|none at)/i.test(l))continue;
    if(/\b(?:can|could|would|will) you\b|\bneed (?:you to|your (?:help|approval|input|decision))|\bwaiting (?:on|for) (?:you|@?ty\b)|\bplease (?:check|review|approve|confirm|send|advise)|@ty\b.*(?:\?|please|need|review|approve|confirm|help)/i.test(l))group='actions';
    else if(/\b(?:blocked|overdue|delayed|at risk|stuck|broken|missed deadline|not tracking|unresponsive|behind (?:pace|schedule|target)|urgent|escalat(?:e|ed|ing))\b/i.test(l)&&!/\b(?:not blocked|no longer|resolved|fixed|unblocked)\b/i.test(l))group='flags';
    else if(!group&&/\b(?:hit (?:our |the )?target|exceeded|record high|milestone|surpassed|outperformed)\b/i.test(l))group='highlights';
    if(group&&!out[group].includes(l))out[group].push(l);
  }
  return out;
}
function reports(rows,authors){
  const groups=new Map(),found=[];
  for(const m of [...rows].sort((a,b)=>a.lastAt.localeCompare(b.lastAt))){
    const author=authors[m.messageId];
    if(!valid(author)||author===TY||!valid(m.messageId)||!valid(m.channelId))continue;
    const prev=groups.get(m.channelId), time=Date.parse(m.lastAt);
    const header=isReport(m.text)||/^(?:eod|end.of.day)(?: report)?\s*[:|—–-]?$/i.test(clean(m.text));
    const continuation=prev&&prev.author===author&&time-prev.time<90000&&
      (!header||!/(?:\beod\b|end.of.day|what i worked on|daily report)/i.test(m.text.slice(0,160)))&&
      (m.text.length>=120||prev.row.text.length>=1800||/^(?:wins|tomorrow|support|help needed|red flags|blockers|@Ty|highlights|asks|risks|challenges)\b/i.test(clean(m.text)));
    if(continuation){
      prev.row.text+='\n'+m.text;
      prev.row.parts.push(m.messageId);
      prev.row.partTimes.push(time);
      prev.time=time;
    }else if(header){
      const row={id:m.messageId,author,coach:m.from,campaign:m.category,channelId:m.channelId,channel:m.channel,at:m.lastAt,text:m.text,parts:[m.messageId],partTimes:[time]};
      groups.set(m.channelId,{author,time,row});
      found.push(row);
    }else groups.delete(m.channelId);
  }
  return found;
}
function archive({load,save,call,mapping,campaigns,resolveNames,now=Date.now,pause=()=>new Promise(r=>setTimeout(r,4000))}){
  let busy=false, retry=0;
  function ingest(items,ids,from,to,extra={}){
    const state=load(),active=new Set(campaigns().map(c=>c.name));
    const rows=reports(items.filter(m=>active.has(m.category)),ids);
    // A previous report can gain a continuation just inside the refreshed window.
    const inside=new Set(items.filter(m=>Date.parse(m.lastAt)>=from&&Date.parse(m.lastAt)<to).map(m=>m.messageId));
    // Rebuild a report even if the only in-window part was deleted.
    const affected=new Set((state.rows||[]).filter(r=>r.partTimes?.some(t=>t>=from&&t<to)).map(r=>r.id));
    const existing=new Set((state.rows||[]).flatMap(r=>r.parts));
    const changed=rows.filter(r=>affected.has(r.id)||r.parts.some(id=>inside.has(id))||
      (extra.seed&&Date.parse(r.at)<extra.cursor&&!existing.has(r.id)));
    const replaced=new Set(changed.flatMap(r=>r.parts));
    const keep=(state.rows||[]).filter(r=>(!extra.scope||extra.scope===state.scope||extra.mapped.includes(r.channelId+':'+r.campaign))&&!replaced.has(r.id)&&(Date.parse(r.at)<from||Date.parse(r.at)>=to));
    const names=new Map([...(state.rows||[]).map(r=>[r.author,r.coach]),...items.map(m=>[ids[m.messageId],m.from])].filter(([,name])=>name&&!name.startsWith('Discord · ')));
    for(const r of [...keep,...rows])r.coach=names.get(r.author)||r.coach;
    save({...state,...extra,rows:keep.concat(changed)});
  }
  function live(snapshot,channels=[]){
    const end=Date.parse(snapshot.scannedAt);
    const state=load();
    const from=Date.parse(snapshot.windowStart);
    if(!Number.isFinite(from))return;
    // Keep the previous checkpoint on an outage. The background reader fills the gap.
    const last=state.latest||end;
    const gapEnd=last<from?(state.through<from?from:state.gapEnd||from):null;
    const scope=JSON.stringify([campaigns().map(c=>c.id).sort(),channels]);
    const cursor=state.scope===scope?state.cursor:from;
    ingest(snapshot.items,snapshot.authorIds,from,end,{scope,mapped:channels,seed:!state.mapped,cursor,gapEnd,latest:last<from?last:end,through:end});
  }
  async function step(){
    if(busy||now()<retry)return;
    const state=load(),map=mapping(),active=campaigns();
    if(!state.cursor||!active.length||map?.guildId!==GUILD||!(Date.parse(map.at)>now()-day))return;
    const gap=state.latest<state.through;
    if(!gap&&state.cursor<=first)return;
    busy=true;
    const span=state.span||(state.delayed?day/8:day);
    const start=gap?state.latest:Math.max(first,state.cursor-span),end=gap?Math.min(start+span,state.gapEnd||state.through):state.cursor;
    let offset=0;
    try{
      const rows=[],ids={};
      let dir,channels;
      do{
        const from=Math.max(first,start-300000), to=Math.min(state.through,end+300000);
        const p=await readPage(call,{server:'coaches',view:'messages',from:iso(from),to:iso(to),limit:50,offset},channels);
        channels=p.channels;
        if(p.guildId!==GUILD||p.server!=='coaches'||p.view!=='messages'||!Array.isArray(p.channels)||!Array.isArray(p.messages))throw Error('page');
        dir ||= directory(p.channels,map,active);
        for(const m of p.messages){
          const t=Date.parse(m.sentAt);
          if(!valid(m.messageId)||!valid(m.authorId)||!valid(m.channelId)||!(t>=from&&t<to))throw Error('record');
          const c=dir.allowed.get(m.channelId);
          if(!c||!active.some(a=>a.name===c.category)||m.deletedAt||m.authorId===TY)continue;
          ids[m.messageId]=m.authorId;
          rows.push({...c,messageId:m.messageId,lastAt:iso(t),from:'Discord · '+m.authorId.slice(-4),text:String(m.content||'').replace(new RegExp('<@!?'+TY+'>','g'),'@Ty')});
        }
        if(p.nextOffset===null)break;
        if(!p.messages.length||p.nextOffset!==offset+p.messages.length)throw Error('pagination');
        offset=p.nextOffset;
        await pause();
      }while(true);
      await resolveNames(rows,ids,active);
      if(JSON.stringify(mapping()?.parents)!==JSON.stringify(map.parents)||JSON.stringify(campaigns())!==JSON.stringify(active))throw Error('scope');
      const current=load();
      if(current.scope!==state.scope)return;
      const closed=gap&&end===current.gapEnd;
      ingest(rows,ids,start,end,{...(gap?{latest:closed?current.through:end,gapEnd:closed?null:current.gapEnd}:{cursor:start}),delayed:false,issue:null,span:offset<100?Math.min(day,span*2):span});
     }catch(error){
      retry=now()+(error.status===429?300000:65000);
      const reason=['page','record','pagination','scope','Ops channel missing','Incomplete Coaches page','Invalid Coaches page'].includes(error.message)?error.message:'MCP read';
      save({...load(),delayed:true,issue:reason+' · '+offset+' messages read before retry',span:Math.max(1800000,span/2)});
    }
    finally{busy=false;}
  }
  function view(includeMapping=false){
    const s=load(),active=campaigns().map(c=>c.name);
    const rows=(s.rows||[]).filter(r=>active.includes(r.campaign)).sort((a,b)=>b.at.localeCompare(a.at));
    return {campaigns:active,mapped:includeMapping?s.mapped:undefined,through:s.through,cursor:s.cursor,complete:s.cursor===first,delayed:!!s.delayed,issue:s.issue,gap:s.latest<s.through,
      rows:rows.map(({author,partTimes,...r})=>({...r,key:require("node:crypto").createHash("sha256").update(author).digest("hex").slice(0,16),notes:notes(r.text)}))};
  }
  return {live,step,view};
}
module.exports={archive,notes,isReport,reports};
