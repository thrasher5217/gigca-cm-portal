// Active assignments are campaign-specific. Only request the identity and role.
const fields=['data.id','data.name','data.roleTitle','page','total','totalPages'];
const categoryTool='internal_dashboard_list_coaches_discord_categories';
const categoryFields=['categories.categoryId','categories.name','categories.channelCount','totalCount','nextOffset','guildId'];
const roles={coach:'Coach',campaign_manager:'CM'};
function isRosterRead(tool,a){
  if(tool===categoryTool)return a?.limit===100&&JSON.stringify(a.fields)===JSON.stringify(categoryFields);
  return tool==='list_program_coaches'&&a?.program_id&&a.brand_id&&JSON.stringify(a.fields)===JSON.stringify(fields);
}
function rosterSync({call,read,pages,programs,campaigns,load,save,now=Date.now}){
  let busy=false;
  return async()=>{
    if(busy)return;
    busy=true;
    try{
      const data=load();
      if(call&&(!data.coverage||now()-data.coverage.at>=3600000)){
        try{
          const p=await call(categoryTool,{limit:100,fields:categoryFields});
          if(p.guildId===require('./coaches-messages').GUILD&&p.nextOffset===null&&p.categories.length===p.totalCount){
            data.coverage={at:now(),categories:p.categories.filter(x=>campaigns().some(c=>c.name===x.name))};
            save(data);
          }
        }catch{ /* Do not flag missing reports without channel coverage. */ }
      }
      for(const c of campaigns()){
        const program=programs.find(p=>p.cid===c.id);
        if(!program)continue;
        const roster=load(),prior=roster[c.id];
        if(prior&&now()-prior.at<3600000)continue;
        try{
          const records=await pages(p=>read('list_program_coaches',program.id,{...p,fields}));
          const members=records.filter(m=>Object.hasOwn(roles,m.roleTitle)).map(m=>{
            if(!m.id||typeof m.name!=='string'||!m.name.trim())throw Error('incomplete roster');
            return {name:m.name.trim(),role:roles[m.roleTitle]};
          });
          roster[c.id]={at:now(),members,ids:records.filter(m=>Object.hasOwn(roles,m.roleTitle)).map(m=>m.id)};
          save(roster);
        }catch{ /* Retain last successful roster and retry next cycle. */ }
      }
    }finally{busy=false}
  };
}
const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
const date=t=>fmt.format(new Date(t));
const normal=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/\[(?:cc|cm|coach)\]|\((?:cc|cm|coach)\)/g,'').replace(/[^a-z0-9]/g,'');
function incomplete(campaigns,inbox,coverage,now=Date.now(),map,mapped=[]){
  return campaigns.filter(c=>{
    const n=inbox?.summaries?.find(x=>x.name===c.name)?.channels;
    const expected=coverage?.categories.filter(x=>x.name===c.name);
    const ids=mapped.filter(k=>k.endsWith(':'+c.name)).map(k=>k.split(':')[0]);
    return !map?.parents||map.at!==inbox?.mappedAt||ids.length!==n||!expected?.[0]?.categoryId||
      ids.some(id=>map.parents[id]!==expected[0].categoryId)||!n||!(Date.parse(inbox.mappedAt)>now-86400000)||!expected||now-coverage.at>86400000||
      expected.length!==1||expected[0].channelCount!==n;
  }).map(c=>c.name);
}
function attendance({archive,rosters,campaigns,now=Date.now(),missing=[]}){
  const today=date(now), noon=Date.parse(today+'T12:00:00Z');
  const days=Array.from({length:7},(_,i)=>date(noon-(7-i)*86400000));
  const yesterday=days[6];
  const complete=d=>!!archive.cursor&&date(archive.cursor)<d&&date(archive.through)>d&&!archive.gap;
  const result={days,covered:days.filter(complete),unavailable:[],rows:[]};
  for(const c of campaigns){
    const roster=rosters[c.id];
    if(!roster||now-roster.at>86400000||!roster.members.length){result.unavailable.push(c.name);continue;}
    const group=roster.members.map(m=>({...m,campaign:c.name,counts:days.map(()=>0)}));
    const rows=archive.rows.filter(r=>r.campaign===c.name&&days.includes(date(r.at)));
    const byAuthor=new Map();
    for(const r of rows){
      const names=[normal(r.coach?.startsWith('Discord · ')?r.channel:r.coach)];
      const matches=group.filter(m=>normal(m.name)&&names.includes(normal(m.name)));
      if(!byAuthor.has(r.key))byAuthor.set(r.key,new Set());
      for(const m of matches)byAuthor.get(r.key).add(m);
    }
    const uncertain=new Set();
    for(const r of rows){
      const i=days.indexOf(date(r.at)),matches=byAuthor.get(r.key);
      if(matches.size!==1){uncertain.add(i);continue;}
      const [m]=matches;
      m.counts[i]++;
    }
    for(const m of group){
      m.total=m.counts.reduce((a,b)=>a+b,0);
      m.status=m.counts[6]?'received':!complete(yesterday)||missing.includes(c.name)?'pending':uncertain.has(6)?'review':'missing';
      m.partial=result.covered.length<7||missing.includes(c.name)||uncertain.size>0;
      result.rows.push(m);
    }
  }
  return result;
}
module.exports={incomplete,attendance,isRosterRead,rosterSync};
