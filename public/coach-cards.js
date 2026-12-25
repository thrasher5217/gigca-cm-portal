function coachCards(inbox, unread, guild, now=Date.now()){
  const edge=now-86400000;
  const rows=inbox.summaries.map((summary,index)=>{
    const items=unread.filter(m=>m.category===summary.name&&Date.parse(m.lastAt)>=edge&&Date.parse(m.lastAt)<=now)
      .sort((a,b)=>Date.parse(b.lastAt)-Date.parse(a.lastAt));
    const tags=items.filter(m=>m.kind==='mention');
    return {summary,items,tags,index};
  });
  const total=rows.reduce((n,r)=>n+r.items.length,0);
  return `<div class="coachTitle"><h2>Campaigns and Ops</h2><span>${total} unread · Last 24 hours</span></div>
    <div class="coachGrid">${rows.map(({summary:s,items,tags})=>{
      const latest=tags[0]||items[0];
      const item=latest||s;
      const valid=v=>/^\d{15,22}$/.test(v);
      const link=valid(guild)&&valid(item.channelId)?'https://discord.com/channels/'+guild+'/'+item.channelId+(valid(item.messageId)?'/'+item.messageId:''):'';
      const text=String(latest?.text||s.latest||'').replace(/\*\*|__|~~/g,'').replace(/<@!?\d+>/g,'@member').replace(/\s+/g,' ').trim();
      const count=items.length,ids=items.map(m=>m.messageId).join(',');
      const status=!s.channels?'Unmapped':count?'':'Read';
      return `<article class="coachTile ${tags.length?'ping':''}">
        <div><strong>${esc(s.name)}</strong>${tags.length?`<b>${tags.length} @ you</b>`:status?`<span class="${s.channels?'hint':'amb'}">${!s.channels?status:s.count?'✓ Read':'No activity'}</span>`:''}</div>
        <span>${plural(s.count,'message')} · ${plural(s.channels,'channel')}</span>
        <p>${esc(text||(!s.channels?'Channel mapping unavailable':'No new messages'))}</p>
        <footer>${link?`<a href="${link}" target="_blank" rel="noopener noreferrer" title="${esc(item.channel||'Open channel')}"><span>${esc(item.channel||'Open channel')}</span> ↗</a>`:'<span>Link unavailable</span>'}
          <em>${item.lastAt||item.at?ago(item.lastAt||item.at):''}</em></footer>
        ${count?`<div class="coachActions"><button class="ghost sm" data-cof="${esc(s.name)}" data-see-inbox="1">View unread</button><button class="danger sm" data-coachread="${esc(s.name)}" data-visible-ids="${esc(ids)}" aria-label="Mark ${count} unread messages in ${esc(s.name)} from the last 24 hours as read">✓ Mark read (${count})</button></div>`:''}
      </article>`;
    }).join('')}</div>`;
}

const openCoachGroups=new Set();
function coachNotice(id){
  const rows=coachRequests(id),C=S.coaches;
  const stale=S.coachesError||S.coachesStatus?.problem||!(Date.parse(C?.scannedAt)>Date.now()-600000)||
    (C?.source==='mcp'&&(!(Date.parse(S.coachesStatus?.sidebarAt||C.mappedAt)>Date.now()-86400000)||C.missingCategories?.includes(NAMES[id])||C.unmapped));
  if(!rows.length&&!stale)return '';
  const groups=new Map();
  for(const m of rows.sort((a,b)=>Date.parse(b.lastAt)-Date.parse(a.lastAt))){
    const key=JSON.stringify([m.channelId,(m.from||'').trim().toLowerCase()]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(m);
  }
  const summary=[...new Set(rows.map(m=>m.from))];
  return `<section class="coachNotice">
    ${rows.length?`<details data-coach-group="${id}" ${openCoachGroups.has(id)?'open':''}>
      <summary>${coachFlag(id,rows)} <strong>Coaches · Needs reply</strong>
        <span class="hint">${esc(summary.slice(0,2).join(', '))}${summary.length>2?' +'+(summary.length-2):''}</span></summary>
      ${[...groups.values()].map(list=>`<div class="coachThread">
        <strong>${esc(list[0].from)}</strong> <span class="hint">${esc(list[0].channel)} · ${plural(list.length,'message')}</span>
        ${list.map(m=>`<div class="bar"><a class="lk" target="_blank" rel="noopener" href="https://discord.com/channels/${esc(C.guildId||'1552479657566142566')}/${esc(m.channelId)}/${esc(m.messageId||'')}">${esc((m.text||'Open message').slice(0,120))} ↗</a>
          <span class="hint">${ago(m.lastAt)}</span>${readBtn(coKey(m),m.from+' '+m.channel)}</div>`).join('')}</div>`).join('')}
    </details>`:''}
    ${stale?'<a class="syncHint" href="#coaches">Partial Coaches coverage · Check sync →</a>':''}</section>`;
}
document.addEventListener('toggle',e=>{
  const key=e.target.dataset?.coachGroup;
  if(key&&e.target.isConnected)openCoachGroups[e.target.open?'add':'delete'](key);
},true);

function campaignBottlenecks(c){
  const b=c.bottlenecks||{},rows=b.evidence||[];
  return `<section class="card" style="margin:12px 0"><div class="bar"><strong>Bottlenecks</strong>
    <span class="hint">${b.lastReport?'Latest coach EOD · '+ago(b.lastReport):'No coach EOD found in the last 7 days'}</span>
    <span class="sp"></span><a class="lk" href="#reports">Reports →</a></div>
    ${b.partial?'<div class="amb">Partial report coverage</div>':''}
    ${rows.length?rows.map(r=>`<div class="bar" style="border-top:1px solid var(--line);padding-top:8px;overflow-wrap:anywhere">
      <span class="tag ${r.stale?'':'amb'}">${esc(r.source)}${r.stale?' · stale':''}</span>
      <span style="flex:1 1 260px">${r.coach?'<b>'+esc(r.coach)+'</b> · ':''}${esc(r.text)}</span>
      <span class="hint">${r.at?esc(coachesTime(r.at)):'Date unavailable'}</span>
      ${r.id&&r.channel?`<a class="lk" target="_blank" rel="noopener" href="https://discord.com/channels/${esc(S.coaches?.guildId||'1552479657566142566')}/${esc(r.channel)}/${esc(r.id)}">Source ↗</a>`:''}</div>`).join(''):'<p class="hint">No blockers identified in available reports or scans.</p>'}</section>`;
}

function campaignCoachItems(c,items=S.coachItems||[]){
  return items.filter(m=>coGroup(m).toLowerCase()===c.name.toLowerCase())
    .sort((a,b)=>Date.parse(b.lastAt)-Date.parse(a.lastAt));
}
function campaignCoachInbox(c){
  const inbox=S.coaches;
  if(!inbox)return '<div class="empty">Coaches server has not synced yet. <a href="#coaches">Check coverage</a></div>';
  const rows=campaignCoachItems(c),read=campaignCoachItems(c,S.readCoach||[]);
  const stale=S.coachesError||!(Date.parse(inbox.scannedAt)>Date.now()-600000)||inbox.missingCategories?.includes(c.name)||inbox.unmapped;
  return `<div class="bar"><strong>Coaches server · ${esc(c.name)}</strong><span class="hint">${rows.length} unread · ${ago(inbox.scannedAt)}</span>
    <span class="sp"></span><a class="lk" href="#${c.id}/responses">Coach responses →</a></div>
    ${stale?'<p class="amb">Partial coverage · <a href="#coaches">Check sync</a></p>':''}
    ${rows.length?'<div class="list">'+rows.map(m=>coachMessageRow(m)).join('')+'</div>':'<p class="hint">No unread messages in the available Coaches history.</p>'}
    ${readSection(read,coKey,coachMessageRow)}`;
}
