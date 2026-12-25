const portfolioPage=(()=>{
  let data,link,selected='',days=7,filter='All',loading=false,next=0,error=false,panel='work',expanded=false;
  const cash=n=>Number.isFinite(n)?(n/100).toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}):'—';
  const nfmt=n=>Number.isFinite(n)?n.toLocaleString('en-US'):'—';
  const pct=(a,b)=>Number.isFinite(a)&&b>0?(100*a/b).toFixed(1)+'%':'—';
  const tone=n=>Number.isFinite(n)?n<0?'red':n>0?'grn':'':'';
  const stamp=t=>t?new Date(t).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'No check yet';
  const linkTo=(url,label)=>/^https:\/\/(?:[\w-]+\.)?slack\.com\/|^https:\/\/discord\.com\/channels\//.test(url)?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`:'';
  const change=(a,b,money=false)=>{
    if(!Number.isFinite(a)||!Number.isFinite(b))return '—';
    return `<span class="${tone((a-b)*(money?-1:1))}">${a>b?'+':''}${money?cash(a-b):nfmt(a-b)}</span>`;
  };
  const pending=r=>r.questions.length+r.waiting.length;
  const kpi=(label,value,caption,cls='')=>`<div><small>${label}</small><strong class="${cls}">${value}</strong><small>${caption}</small></div>`;
  function meter(a,b){
    if(!Number.isFinite(a)||!(b>0))return '';
    return `<div class="pfmeter"><i style="width:${Math.max(0,Math.min(100,100*a/b))}%;background:var(--${a>b?'red':'acc'})"></i></div>`;
  }
  async function fetchData(){
    if(loading||!live)return;
    loading=true;
    try{
      const response=await fetch('api/portfolio',{cache:'no-store'});
      if(!response.ok)throw Error();
      data=await response.json();
      error=false;
      const state=await fetch('api/ops-work/status',{cache:'no-store'});
      if(state.ok)link=await state.json();
    }catch{error=true}
    loading=false;next=Date.now()+(data?.running?10000:30000);
    redraw();
  }
  function redraw(){
    const root=document.getElementById('portfolio');
    if(root)root.innerHTML=body();
  }
  setInterval(()=>{if(document.getElementById('portfolio')&&Date.now()>=next)fetchData()},5000);
  function trend(r){
    const w=r.series?.data[days];
    if(!w)return '<p class="hint">Waiting for a complete performance window.</p>';
    const current=w.current,old=w.previous;
    return `<div class="pfmetrics">${[['cpm',days+'d CPM'],['spend','Spend'],['views','Views'],['posts','Posts']].map(([k,label])=>
      kpi(label,(k==='spend'||k==='cpm'?cash:nfmt)(current[k]),(change(current[k],old[k],k==='cpm'||k==='spend'))+' vs prior '+days+'d')).join('')}</div>
      <small>Completed days through ${esc(r.series.end)} ET. Changes compare equal periods. Spend is campaign performance spend.</small>`;
  }
  function row(r){
    const t=r.terms,a=r.account,w=r.series?.data[days],p=a?.deliveredGrossProfitCents;
    const cost=campaignCards.costOf(data.details?.[r.cid]?.finance);
    const amt=data.details?.[r.cid]?.finance?.spend;
    const shared=r.shared||t.shared||t.otherContracts;
    const outside=t.end<data.asOf||t.start>data.asOf;
    const comparable=!t.shared&&!outside&&t.monthly>0&&Number.isFinite(amt);
    return `<tr class="${r.cid===selected?'chosen':''}"><td><button class="pfname" data-pfc="${esc(r.cid)}">${esc(r.name)}</button><small>${r.state==='paused'?'Paused · ':''}${!r.id?'Unmapped':t.drain?'Drain · 1 mo estimate':t.months?t.months.toFixed(2)+' months':'Check terms'}${t.expired?' · expired':''}</small></td>
      <td>${cash(t.monthly)}<small>${t.shared?'Shared budget':t.start?esc(t.start)+' → '+esc(t.end||'open'):'CRM'}</small></td>
      <td>${cash(amt)}<small>${t.shared?'Shared budget':outside?'Outside term':comparable?pct(amt,t.monthly)+' used':'No comparison'}</small>${comparable?meter(amt,t.monthly):''}</td>
      <td>${cash(cost)} / ${cash(t.target)}<small>${pct(cost,t.target)} of target · ${esc(t.source)}</small>${meter(cost,t.target)}</td>
      <td>${cash(a?.deliveredChargedCents)}<small>${shared?'Client-wide':'Accounting'}</small></td>
      <td class="${tone(p)}">${cash(p)}<small>${!Number.isFinite(p)?'Unavailable':r.shared?'Client total':p>0?'Profitable':p<0?'Loss':'Break-even'}</small></td>
      <td>${nfmt(w?.current.views)}<small>${change(w?.current.views,w?.previous.views)} vs prior</small></td>
      <td>${esc(campaignDetail.sentimentLabel(data.details?.[r.cid]?.sentiment))}</td>
      <td><button data-pfq="${esc(r.cid)}" class="pfbell ${pending(r)?'flag':''}" aria-label="Replies for ${esc(r.name)}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 10a7 7 0 0 1 14 0v5l2 3H3l2-3zM10 20q2 4 4 0"/></svg> ${pending(r)}</button></td></tr>`;
  }
  function card(text,meta,action=''){
    return `<div class="pfitem"><div>${esc(text)}<small>${esc(meta)}</small></div>${action}</div>`;
  }
  const no=s=>`<p class="hint">${s}</p>`;
  function work(r){
    return `<div class="pfsplit"><section><h3>What to do next</h3>
      ${r.actions.map(x=>card(x,'Campaign analysis')).join('')}
      ${r.questions.slice(0,3).map(x=>card(x.text,'Coach · '+stamp(x.at),`<button data-pfq="${esc(r.cid)}">Review</button>`)).join('')}
      ${r.work.slice(0,8).map(x=>card(x.action||x.title,[x.owner,x.count].filter(y=>y!=null).join(' · '),'<a href="#ops-queue">Queue ↗</a>')).join('')}
      ${!r.actions.length&&!r.work.length&&!r.questions.length?no('No current signals from the available feeds.'):''}</section>
      <section><h3>Coach roadblocks</h3><small>Latest EOD · ${stamp(r.latestReport)}</small>
      ${r.highlights.slice(0,10).map(x=>card(x.text,stamp(x.at),linkTo(x.url,'Report'))).join('')||no('No flagged report lines in the last seven days.')}</section></div>`;
  }
  function tracking(r){
    const items=[...(r.notes?.requests||[]),...r.slackRequests];
    for(const [id,x] of Object.entries(data.tracking)){
      if(x.campaign===r.cid&&!items.some(i=>i.id===id)&&['Open','In progress'].includes(x.status))
        items.push({id,title:'Saved follow-up',at:x.at,text:x.label||'Source outside recent window. Check original follow-up.',url:x.url});
    }
    return `<p class="hint">Possible requests from recent client calls and Slack. Review before treating a line as a commitment. Last Granola note · ${stamp(r.notes?.at)}</p>
      ${items.map(x=>{
        const status=data.tracking[x.id]||{status:'Review'};
        const actual=r.series?.data[7].current[status.metric],rate=status.metric==='cpm';
        const val=rate&&Number.isFinite(actual)?actual/100:actual;
        const goal=status.metric&&Number.isFinite(val)?' · 7d '+status.metric+' '+val.toFixed(rate?2:0)+' / '+status.goal+' · '+((rate?val<=status.goal:val>=status.goal)?'Meeting goal':'Off target'):'';
        return card(x.text,x.title+' · '+stamp(x.at)+goal,linkTo(x.url,'Source')+`<button data-pft="${esc(x.id)}">${esc(status.status)}</button>`);
      }).join('')||no('No matching requests found in available notes and channel messages.')}`;
  }
  function replies(r){
    return `<div class="pfsplit"><section><h3>Discord questions & mentions</h3>${r.questions.map(m=>card(m.text,m.from+' · '+m.channel+' · '+stamp(m.at),
      linkTo('https://discord.com/channels/1552479657566142566/'+m.channelId+'/'+m.messageId,'Open')+
      (m.author?`<button class="pri" data-pfr="${esc(m.messageId)}">Reply</button>`:'<small>Author unverified</small>'))).join('')||no('No open questions found.')}</section>
      <section><h3>Slack awaiting a reply</h3>${r.waiting.map(m=>card(m.text,stamp(m.at),linkTo(m.url,'Open'))).join('')||no(r.channel?'No matching messages in the Slack inbox.':'No CRM channel mapped.')}<a href="#ops/clients">All client follow-ups ↗</a></section></div>`;
  }
  function details(r){
    if(!r)return '';
    const a=r.account;
    return `<div class="card pfdetail" id="pfdetail"><div class="bar"><h2>${esc(r.name)}</h2><span class="sp"></span>${campaignCards.dashboard(r.id)}</div>
      <p class="hint">${r.shared?'Shared or unverified allocation. Charges and profit are client-wide.':'Client accounting · month to date'} Creator pay ${cash(a?.creatorPayCents)} · Coach pay ${cash(a?.coachPayCents)} · Gross margin ${pct(a?.deliveredGrossProfitCents,a?.deliveredChargedCents)}</p>
      ${trend(r)}${campaignDetail.sentiment(data.details?.[r.cid]?.sentiment)}<div class="bar pfbuttons">${[['work','Actions & blockers'],['insights','Campaign details'],['messages','Replies · '+pending(r)],['requests','Client requests']].map(([k,l])=>`<button data-pfp="${k}" class="${panel===k?'pri':''}">${l}</button>`).join('')}</div>
      ${panel==='insights'?campaignDetail.render(data.details?.[r.cid],r):panel==='work'?work(r):panel==='messages'?replies(r):tracking(r)}</div>`;
  }
  function company(){
    const b=data.ranking;
    const entry=c=>card(c.clientName,'Creator pay '+cash(c.creatorPayCents)+' · Coach pay '+cash(c.coachPayCents),`<b class="${tone(c.deliveredGrossProfitCents)}">${cash(c.deliveredGrossProfitCents)}</b>`);
    return `<div class="pfsplit"><section class="card"><h2>Launchpoint · biggest levers</h2>
      <h3>Cost above contracted CPM</h3><small>30-day cost gap at the current view volume. Check format and creator mix. This is potential savings, not booked profit.</small>
      ${data.opportunities.map(x=>card(x.name,'Review cost per view',`<b>${cash(x.excess)}</b>`)).join('')||no('No verified cost gaps available.')}
      <h3>Largest client losses</h3>${data.loss.map(entry).join('')||no('No losses in available data.')}
      <h3>Largest profit contributors</h3>${data.wins.map(entry).join('')}</section>
      <section class="card"><h2>Ops leaderboard</h2>
      ${b?`<small>30 complete days through ${b.end} · ${b.loaded}/${b.expected} assigned campaigns · ${b.unassigned} unassigned</small>
      ${b.incomplete.length?no('Rank withheld for '+esc(b.incomplete.join(', '))+' until coverage is complete.'):''}
      <div class="tw"><table><thead><tr><th>Kind</th><th>Rank</th><th>Ops</th><th>Posts</th><th>Creators</th></tr></thead><tbody>
      ${b.rows.map(x=>`<tr class="${/^Ty McGuire$/i.test(x.name)?'chosen':''}"><td>${esc(x.kind)}</td><td>#${x.rank}</td><td>${esc(x.name)}</td><td>${nfmt(x.posts)}</td><td>${nfmt(x.creators)}</td></tr>`).join('')}</tbody></table></div>`:no('Gathering campaign history…')}
      <small>Each peer comparison weights posts 3 and posting creators 2. Creators count once per campaign. Current assignments, separate campaign types.</small></section></div>`;
  }
  function body(){
    if(!data)return no(error?'Portfolio unavailable. Check sign-in and reload.':'Loading portfolio…');
    if(location.hash==='#portfolio/company')return companyImpact.render(data.impact)+company();
    if(location.hash==='#portfolio/impact')return '<div class="bar"><a href="#portfolio">← Full portfolio</a><span class="sp"></span><span class="hint">'+(error?'Offline · last readings only':data.running?'Updating…':'Accounting through '+stamp(data.summary?.deliveryRefreshedAt)+' ET')+'</span></div>'+companyImpact.render(data.impact)+company();
    const failed=Object.keys(data.health).filter(k=>data.health[k].failed);
    const rows=data.rows.filter(r=>filter==='All'||(filter==='Questions'?pending(r):r.account?.deliveredGrossProfitCents<0));
    const r=rows.find(x=>x.cid===selected)||rows[0];
    selected=r?.cid||'';
    const sum=data.summary;
    return `<div class="bar"><b>${esc(data.month)} · Month to date</b><span class="sp"></span><small>${data.running?'Updating · ':''}Accounting through ${stamp(sum?.deliveryRefreshedAt)} ET</small><a href="#portfolio/impact">Company impact →</a><button data-pfrefresh>Reload</button></div>
      ${error||failed.length||!data.enabled?`<p class="amb">${error?'Portal unavailable. Showing cached results. ':''}${!data.enabled?'Direct access unavailable. ':''}${failed.length?'Missing or stale · '+esc(failed.join(', ')):''}</p>`:''}
      <div class="card pfmetrics">${kpi('Audited gross profit',cash(data.auditProfit),data.covered+' fully covered clients · '+data.rows.length+' audits',tone(data.auditProfit))}
      ${kpi('Replies to check',data.discordAt||data.slackAt?data.rows.reduce((n,x)=>n+pending(x),0):'—','Discord & Slack')}</div>
      <div class="bar pfbuttons">${['All','Questions','Losses'].map(x=>`<button data-pff="${x}" class="${filter===x?'pri':''}">${x}</button>`).join('')}<span class="sp"></span>
      <span class="hint">Completed-day trends</span>${[1,7,30].map(x=>`<button data-pfd="${x}" class="${days===x?'pri':''}">${x}d</button>`).join('')}</div>
      ${campaignCards.selector()}<div class="tw"><table><thead><tr><th>Campaign</th><th>Monthly target</th><th>Campaign spend MTD</th><th>${campaignCards.label()} / target</th><th>Client charges MTD</th><th>Gross profit</th><th>Views</th><th>Client sentiment</th><th>Replies</th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>
      <p class="hint">Click a campaign to inspect it. Monthly target uses signed CRM terms divided by calendar months or 30-day equivalents. Open terms use one month. Client totals can repeat across campaigns and only count once when fully covered. Gross profit excludes company overhead. A dash means unavailable.</p>
      ${data.rows.some(x=>x.shared||!x.account)?no('Excluded from audit subtotal · '+esc(data.rows.filter(x=>!x.account||!x.inSubtotal).map(x=>x.name).join(', ')||'None')):''}
      ${details(r)}
      <details id="pfstatus" ${expanded?'open':''}><summary>Sources & private connection</summary>
      <p>Discord · ${stamp(data.discordAt)} · EOD · ${stamp(data.reportsAt)} · Slack inbox · ${stamp(data.slackAt)} ET</p>
      ${Object.entries(data.health).map(([k,v])=>`<small>${esc(k)} · ${stamp(v.at)} ${v.failed?' · delayed':''}</small>`).join('')}
      <p>Ops Work · ${link?.pairedAt?'Paired '+stamp(link.pairedAt):'Not paired'} ${link?.pairedAt?'<button data-pfrevoke>Revoke</button>':''}</p></details>`;
  }
  function modal(title,html,label,submit){
    const d=document.createElement('dialog');
    d.className='pfmodal';
    d.innerHTML=`<form><h2>${esc(title)}</h2>${html}<p role="alert" class="red"></p><div class="bar"><button type="button">Cancel</button><span class="sp"></span><button class="pri" type="submit">${label}</button></div></form>`;
    document.body.append(d);
    d.querySelector('button[type=button]').onclick=()=>d.close();
    d.onclose=()=>d.remove();
    d.querySelector('form').onsubmit=async e=>{
      e.preventDefault();
      const b=d.querySelector('.pri');
      if(b.disabled)return;
      b.disabled=true;
      try{if(await submit(new FormData(e.target))){d.close();await fetchData()}}
      catch{d.querySelector('[role=alert]').textContent='Could not save. Reload and try again.'}
      finally{b.disabled=false}
    };
    d.showModal();
    return d;
  }
  function track(key){
    const t=data.tracking[key]||{};
    const opts=(values,sel)=>values.map(x=>`<option ${x===sel?'selected':''}>${x}</option>`).join('');
    modal('Track client request',`<label>Follow-up label (no private terms or contacts)<input name="label" maxlength="120" value="${esc(t.label||'')}"></label><label>Status<select name="status">${opts(['Review','Open','In progress','Met','Not a request'],t.status)}</select></label>
    <label>Optional rolling 7-day goal<select name="metric"><option value="">No metric</option>${opts(['posts','views','cpm'],t.metric)}</select></label>
    <label>Minimum posts or views, or maximum CPM in dollars<input name="goal" type="number" min="0.01" step="0.01" value="${esc(t.goal??'')}"></label>`,'Save',async f=>{
      const r=await fetch('api/portfolio/track',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key,campaign:selected,label:f.get('label'),status:f.get('status'),metric:f.get('metric'),goal:Number(f.get('goal'))})});
      if(!r.ok)throw Error();
      return true;
    });
  }
  function reply(r,id){
    const m=r.questions.find(q=>q.messageId===id);
    if(!m?.author||!live||error)return;
    const presets=['can u send a screenshot of what ur seeing?', 'what have u tried so far?', 'lmk once this is done please','keep me posted on this'];
    const d=modal('Reply in '+m.channel,`<p>${esc(m.text)}</p><label>To ${esc(m.from)} · verified Discord mention</label>
      <select aria-label="Template"><option value="">Choose a reply or write your own</option>${presets.map(x=>`<option>${esc(x)}</option>`).join('')}</select>
      <textarea name="reply" required maxlength="1950" rows="4" placeholder="Review before sending"></textarea>`,'Review & send',async f=>{
        const body=f.get('reply').trim();
        if(!body||/@everyone|@here|<@/i.test(body))throw Error();
        return reviewDiscord({campaign:'coaches',channelId:m.channelId,guildId:GUILD.coaches,replyItem:m.messageId,portfolio:true},body,d.querySelector('[role=alert]'));
      });
    d.querySelector('select').onchange=e=>{d.querySelector('textarea').value=e.target.value};
    d.querySelector('[role=alert]').textContent=replyWarning(m.messageId);
    const draft=document.createElement('button');
    draft.type='button';draft.textContent='Draft in my voice';
    d.querySelector('textarea').after(draft);
    draft.onclick=async()=>{
      draft.disabled=true;
      try{
        const text=await getVoiceDraft({campaign:'coaches',channelId:m.channelId,guildId:GUILD.coaches,replyItem:m.messageId,portfolio:true});
        const box=d.querySelector('textarea');
        if(!box.value.trim()||confirm('Replace this draft?'))box.value=text;
      }catch(e){d.querySelector('[role=alert]').textContent=e.message}finally{draft.disabled=false}
    };
  }
  document.addEventListener('toggle',e=>{if(e.target.id==='pfstatus')expanded=e.target.open},true);
  document.addEventListener('click',async e=>{
    const button=e.target.closest('#portfolio button');
    if(!button)return;
    const b=button.dataset;
    if('pfrefresh' in b)return fetchData();
    if(b.pfstart||b.pfstop){
      if(b.pfstop&&!confirm('Remove this baseline and stop tracking it?'))return;
      button.disabled=true;
      try{
        const res=await fetch('api/portfolio/impact',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({key:b.pfstart||b.pfstop,action:b.pfstart?'start':'archive'})});
        if(!res.ok)throw Error();
        toast(b.pfstart?'Baseline saved':'Tracking stopped');
      }catch{toast('Could not update tracking. Review the latest signals.')}
      finally{button.disabled=false;await fetchData()}
      return;
    }
    if('pfrevoke' in b){
      if(confirm('Disconnect Ops Work from this portal?')){
        const r=await fetch('api/ops-work/revoke',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
        if(!r.ok)return toast('Could not disconnect');
        await fetchData();
      }
      return;
    }
    if(b.pft)return track(b.pft);
    if(b.pfr)return reply(data.rows.find(r=>r.cid===selected),b.pfr);
    if(b.pfd)days=Number(b.pfd);
    if(b.pff)filter=b.pff;
    if(b.pfp)panel=b.pfp;
    if(b.pfc||b.pfq){selected=b.pfc||b.pfq;panel=b.pfq?'messages':'work'}
    redraw();
    if(b.pfc||b.pfq)document.getElementById('pfdetail')?.scrollIntoView({block:'nearest'});
  });
  return {render(){
    if(live&&Date.now()>=next)fetchData();
    return '<section id="portfolio">'+body()+'</section>';
  },count:()=>data?.rows.reduce((n,r)=>n+pending(r),0)||0};
})();
