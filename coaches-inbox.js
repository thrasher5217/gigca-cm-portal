// Use full account IDs only. The four-digit fallback is never a lookup key.
const valid=id=>typeof id==='string' && /^\d{15,22}$/.test(id);
const display=name=>typeof name==='string' && !/^(unknown|deleted user|discord user|\d{15,22})$/i.test(name.trim()) &&
  !name.includes('@') && name.trim().slice(0,80);
const fields=['connected','messages.authorId','messages.authorName'];
function senderNames({call,programs,rosters,now=Date.now}) {
  const checked=new Map();
  return async (items,authorIds,active)=>{
    const names=new Map(), wanted=new Set(items.map(m=>authorIds[m.messageId]).filter(valid));
    if(!wanted.size) return;
    for(const m of items) {
      const id=authorIds[m.messageId];
      if(valid(id)&&!m.from.startsWith('Discord · ')&&display(m.from)) names.set(id,m.from);
    }
    for(const c of rosters()) for(const x of c.creators||[]) {
      const name=display(x.name);
      if(wanted.has(x.discordUserId)&&name&&!names.has(x.discordUserId)) names.set(x.discordUserId,name);
    }
    // Look up only the two identity fields. Limit the extra traffic when
    // Launchpoint is busy and retain existing names through directory outages.
    const eligible=programs.filter(p=>active.some(c=>c.id===p.cid));
    const missing=p=>items.some(m=>m.category===p.name&&!names.has(authorIds[m.messageId]));
    eligible.sort((a,b)=>Number(missing(b))-Number(missing(a)));
    for(const p of eligible) {
      if([...wanted].every(id=>names.has(id))) break;
      if(now()-(checked.get(p.id)??-Infinity)<3600000) continue;
      checked.set(p.id,now());
      try {
        const page=await call('internal_dashboard_get_discord_context',{
          campaignId:p.id,server:'campaign',limit:50,fields
        });
        if(!page.connected||!Array.isArray(page.messages)) continue;
        for(const m of page.messages) {
          const name=display(m.authorName);
          if(wanted.has(m.authorId)&&name&&!names.has(m.authorId)) names.set(m.authorId,name);
        }
      } catch { break; }
    }
    for(const m of items) {
      const name=names.get(authorIds[m.messageId]);
      if(name) m.from=name;
    }
  };
}
function markSection(coaches,read,section,ids,at) {
  if(coaches?.source!=='mcp'||typeof section!=='string'||!section||!Array.isArray(ids)||
    !ids.length||!ids.every(valid)) return null;
  const selected=new Set(ids);
  const matches=coaches.items.filter(m=>selected.has(m.messageId)&&(section==='all'||m.category===section));
  if(!matches.length||matches.length!==selected.size) return null;
  let count=0;
  for(const m of matches) {
    const key='co:'+m.channelId+':'+m.messageId;
    if(read[key]) continue;
    read[key]={at,label:(m.from+' '+m.channel).slice(0,120)};
    count++;
  }
  return count;
}
module.exports={senderNames,markSection};
