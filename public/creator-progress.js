const categories=[
  ['posted','Posted today','grn'],['missed','Missed yesterday','amb'],
  ['quiet','No coach contact · 48h','red'],['onboarding','No first post · over 5 days','amb'],
  ['idle3','Inactive · 3+ days','red']
];
function progressGroups(c,now=Date.now()){
  const rows=c.creators||[],groups={};
  const split=(id,base,predicate)=>{groups[id]={total:base.length,items:base.filter(predicate)}};
  const fresh=Date.parse(c.scannedAt)>now-86400000&&c.id!=='yri';
  if(fresh){
    split('posted',rows.filter(x=>Number.isFinite(x.postsToday)),x=>x.postsToday>0);
    const active=rows.filter(x=>x.everPosted===true||x.postsAllTime>0);
    if(!c.paused){
      split('missed',active.filter(x=>Number.isFinite(x.postsYesterday)&&x.daysOnCampaign>=2&&x.postsAllTime>x.postsToday),x=>x.postsYesterday===0);
      split('onboarding',rows.filter(x=>x.everPosted===false&&x.daysOnCampaign>0),x=>x.daysOnCampaign>5);
      split('idle3',active.filter(x=>x.daily?.length>=7&&x.daysOnCampaign>=4&&x.daily.slice(-4).every(Number.isFinite)),x=>x.daily.slice(-4).every(v=>v===0));
    }
  }
  const cutoff=now-48*3600000;
  const dc=x=>c.discord?.channels?.[x.channelId];
  if(Date.parse(c.messageCheckedAt||c.discordScannedAt)>now-3*3600000){
    const measured=rows.filter(x=>{
      const ch=dc(x);
      return ch&&!ch.general&&(Number.isFinite(Date.parse(ch.lastStaffMsgAt))||
        (ch.startLoaded===true&&Date.parse(ch.firstMsgAt)<=cutoff));
    });
    split('quiet',measured,x=>!dc(x).lastStaffMsgAt||Date.parse(dc(x).lastStaffMsgAt)<=cutoff);
  }
  return groups;
}
function progressCards(){
  return `<div class="bar"><b>Creator progress</b><span class="sp"></span><a href="#creators/all/all" class="lk">Browse roster →</a></div>
    <div class="progressGrid">${S.campaigns.map(c=>{
      const g=progressGroups(c);
      return `<article class="card"><div class="bar"><strong>${esc(c.name)}</strong><span class="sp"></span>
        <a href="#creators/${esc(c.id)}/all" class="lk">${plural(c.creators.length,'creator')} →</a></div>
        ${c.paused?'<p class="amb">Paused · posting checks suspended</p>':''}
        ${categories.map(([id,label,color])=>{
          const data=g[id],n=data?.items.length,total=data?.total;
          const reason=c.paused&&!['posted','quiet'].includes(id)?'Paused':total===0?'None eligible':'Not measured';
          return total?`<a class="progressLine" href="#creators/${esc(c.id)}/${id}">
            <span>${label}</span><b>${n} / ${total}</b>
            <progress aria-label="${label}" max="${total}" value="${n}" style="--fill:var(--${color})"></progress></a>`:
            `<div class="progressLine hint"><span>${label}</span><span>${reason}</span></div>`;
        }).join('')}
        <div class="hint">Launchpoint · ${c.id==='yri'?'Not linked':c.scannedAt?ago(c.scannedAt):'Unavailable'}<br>Discord · ${c.messageCheckedAt||c.discordScannedAt?ago(c.messageCheckedAt||c.discordScannedAt):'Unavailable'}</div>
      </article>`;
    }).join('')}</div>
    <details class="card"><summary>Who counts in each bar?</summary>Each bar uses eligible creators with measured data. Posted today covers the roster. Missed yesterday excludes new starters. Contact uses verified Discord channel history. Onboarding counts creators without a first post after five days. Inactivity requires three completed days without a post and none today. Campaigns on pause have no posting escalations.</details>`;
}
if(typeof module!=='undefined')module.exports={progressGroups};
