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
