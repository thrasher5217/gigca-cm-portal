const key=x=>String(x||'').trim().replace(/\s+/g,' ').toLowerCase();
function settings(input,ids){
  const result={};
  for(const id of ids){
    const s=input?.[id];if(!s)continue;
    const {target,stretch,cutoff,zone,minimum}=s;
    if([target,stretch].some(x=>x!=null&&(!Number.isFinite(x)||x<=0||x>10000))||
       !Number.isInteger(minimum)||minimum<1||minimum>11||
       !/^([01]\d|2[0-3]):[0-5]\d$/.test(cutoff)||typeof zone!=='string')throw Error();
    new Intl.DateTimeFormat('en',{timeZone:zone});
    result[id]={target,stretch,cutoff,zone,minimum};
  }
  return result;
}
function people(c,roster={},aliases=[],cm=[]){
  const names=new Set(),ids=new Set(),discord=new Set([require('./coaches-messages').TY]);
  const register=(name,id,did)=>{
    if(name&&key(name)!=='unassigned')names.add(key(name));
    if(id)ids.add(id);if(did)discord.add(did);
  };
  for(const row of roster?.members||[])register(row.name,row.id,row.discordId);
  for(const id of roster?.ids||[])register(null,id);
  for(const n of Array.isArray(cm)?cm:[cm])register(n);
  for(const n of Object.keys(c.discord?.coachStats||{}))register(n);
  for(const x of c.creators||[]){register(x.lpCoach,x.lpCoachId);register(x.coach)}
  const canonical=new Map(),lpNames=new Map(),discordNames=new Map();
  const index=(name,lpId,discordId)=>{
    if(!key(name)||key(name)==='unassigned')return;
    if(lpId)lpNames.set(lpId,name);
    if(discordId)discordNames.set(discordId,name);
  };
  for(const row of roster?.members||[])index(row.name,row.id,row.discordId);
  for(const x of c.creators||[])if(!lpNames.has(x.lpCoachId))index(x.lpCoach,x.lpCoachId);
  for(const x of aliases){
    register(x.name,x.lpId,x.discordId);index(x.name,x.lpId,x.discordId);
    for(const a of [x.name,...x.aliases]){register(a);canonical.set(key(a),x.name)}
  }
  const resolve=(name,lpId,discordId)=>{
    const known=lpNames.get(lpId)||discordNames.get(discordId);
    if(known)name=known;
    const k=key(name);

    if(!canonical.get(k))canonical.set(k,name);
    return canonical.get(k);
  };
  const staff=x=>!!(x&&(x.isStaff||x.staff===true||['coach','cm','campaign_manager','staff'].includes(key(x.role))||
    ids.has(x.id)||discord.has(x.discordUserId)||names.has(key(x.name))));
  return {staff,resolve};
}
function prepare(c,card={},prefs={},roster,aliases,cm){
  const {staff,resolve}=people(c,roster,aliases,cm);
  const contract=card.target>0?card.target/100:null;
  c.targetCpm=prefs.target??contract;
  c.targetSource=prefs.target?'Settings':contract?'CRM contract':'Unavailable';
  c.stretch=prefs.stretch??4;c.minimum=prefs.minimum??8;
  c.zone=prefs.zone||'America/Chicago';c.cutoff=prefs.cutoff||'20:00';
  c.paused=c.paused===true||card.state==='paused'||c.lifecycleState==='paused';
  c.pausedSince=c.pausedAt||card.pausedAt||null;
  c.creators=(c.creators||[]).filter(x=>!staff(x));
  for(const x of c.creators){x.coach=resolve(x.coach,!x.lpCoach||key(x.coach)===key(x.lpCoach)||!x.coach?x.lpCoachId:null,x.coachDiscordId);x.lpCoach=resolve(x.lpCoach,x.lpCoachId)}
  for(const m of [...(c.unanswered||[]),...(c.tagged||[]),...Object.values(c.discord?.channels||{})])m.coach=resolve(m.coach,m.lpCoachId,m.coachDiscordId);
  const stats={};
  for(const [name,row] of Object.entries(c.discord?.coachStats||{})){
    const n=resolve(name,row.lpCoachId,row.coachDiscordId);if(!n||['__proto__','constructor','prototype'].includes(n))continue;
    if(!Object.hasOwn(stats,n)){stats[n]={...row};continue}
    for(const [field,value] of Object.entries(row)){
      if(Array.isArray(value)){
        const merged=[...(stats[n][field]||[]),...value];
        stats[n][field]=[...new Map(merged.map(v=>[JSON.stringify(v),v])).values()];
      }else stats[n][field]??=value;
    }
  }
  if(c.discord)c.discord.coachStats=stats;
  const trend=card.trend;
  c.trend=trend?.previous?.cpm>0&&Number.isFinite(trend.current?.cpm)?Math.round(100*(trend.current.cpm/trend.previous.cpm-1)):null;
  c.budgetUsed=!card.budgetShared&&card.monthly>0&&Number.isFinite(card.spend)?Math.round(100*card.spend/card.monthly):null;
  c.previousRollingCpm=Number.isFinite(card.periods?.previousWeek)?card.periods.previousWeek/100:null;
  if(card.periods){
    c.cpm=card.periods.week==null?null:card.periods.week/100;
    c.cpmAllTime=card.periods.today==null?null:card.periods.today/100;
    c.cpmAt=card.cpmAt;c.cpmSource='Launchpoint performance';
  }else c.cpmSource='Launchpoint posts';
  return c;
}
function stopped(campaignPaused,automationPaused,source){
  return campaignPaused||(automationPaused&&source!=='pressed Approve now');
}
module.exports={prepare,people,settings,key,stopped};
