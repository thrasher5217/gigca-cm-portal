const opsQueueView=(()=>{
  const groups=['Needs my attention','Waiting on CMs','Waiting on coaches','Creator blockers','Campaign health','Follow-ups','All open','Cleared'];
  const sources=['Drafts','Onboarding','Campaigns','Applications'];
  let data,failed,busy=false,next=0,group=0,campaign='mine',source='',page=0;
  const stamp=t=>new Date(t).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  const overdue=i=>i.due && i.due<=Date.now();
  const role=i=>i.role||i.level;
  const mine=i=>i.owner?/^Ty( McGuire)?$/i.test(i.owner):i.mine;
  const matches=(i,k)=>i.cleared?k===7:[
    (mine(i)&&(role(i)==='Ops'||i.high))||overdue(i),role(i)==='CM',role(i)==='Coach',
    i.category==='blocker',i.category==='health',i.lastFollow||i.due||i.action,true
  ][k];
  const priority=i=>overdue(i)?0:i.high?1:i.level==='CM'?2:3;
  const repaint=()=>{const root=document.getElementById('oq');if(root&&!root.querySelector('select:focus'))root.innerHTML=body()};
  async function fetchQueue(force=false){
    if(busy){next=0;return}
    busy=true;next=Infinity;
    if(force)toast('Checking Launchpoint…');
    try{
      const r=await fetch('api/ops-queue'+(force?'?refresh=1':''),{cache:'no-store'});
      if(!r.ok)throw Error();
      data=await r.json();
      failed=false;
    }catch{failed=true}
    busy=false;
    if(next===0)return fetchQueue();
    next=Date.now()+(failed?30000:data.running?3000:60000);
    repaint();
  }
  setInterval(()=>{if(document.getElementById('oq')&&live&&Date.now()>=next)fetchQueue()},1000);
  function options(list,selected){
    return list.map(v=>`<option ${v===selected?'selected':''}>${esc(v)}</option>`).join('');
  }
  function age(i){
    if(i.oldest)return esc(i.count)+' pending · oldest '+stamp(i.oldest);
    return i.ages?Object.entries(i.ages).map(([hr,n])=>`<span><b>${n}</b> ≥${hr}h</span>`).join(' · '):
      esc(i.kind)+' · '+(i.count==null?'Flagged':i.count+' flagged');
  }
  function row(i){
    const due=i.due?`<span class="${overdue(i)?'red':''}">Due ${stamp(i.due)}</span>`:'';
    const label=i.cleared?'Cleared':overdue(i)?'Past due':i.high?'High priority':i.level;
    return `<button class="oqrow" data-oqitem="${esc(i.key)}">
      <span><strong>${esc(i.campaign)}</strong><small>${i.stale?'Cached · ':''}${esc(i.title)}</small></span>
      <span>${age(i)}<small>${esc(i.action||('First seen '+stamp(i.first)))}</small></span>
      <span>${esc(i.owner||role(i))}<small>${i.cleared?stamp(i.cleared):due|| (i.lastFollow?'Followed up '+stamp(i.lastFollow):'No follow-up logged')}</small></span>
      <span class="tag ${i.cleared?'grn':priority(i)<2?'red':'blu'}">${label}</span></button>`;
  }
  function body(){
    const error=failed?'<p class="red">Queue unavailable. Any results below are cached. Retrying shortly.</p>':'';
    if(!data)return error||'<p class="hint">Loading queue…</p>';
    const status=s=>{
      const x=data.status[s]||{};
      const stale=x.failed||x.missing?.length||!data.enabled||!x.at||Date.now()-x.at>20*60000;
      return `<span class="${stale?'amb':''}">${s} · ${x.missing?.length?x.missing.length+' unavailable · ':''}${x.failed?'failed · ':''}${x.at?(stale?'last good ':'')+stamp(x.at):'no snapshot'}</span>`;
    };
    const filtered=data.items.filter(i=>(!campaign||(campaign==='mine'?i.mine||mine(i):campaign===i.id))&&(!source||source===i.source));
    const rows=filtered.filter(i=>matches(i,group)).sort((a,b)=>group===7?b.cleared-a.cleared:
      priority(a)-priority(b)||(a.due||Infinity)-(b.due||Infinity)||a.first-b.first||a.campaign.localeCompare(b.campaign));
    const campaigns=new Map(data.items.map(i=>[i.id,i.campaign]));
    if(campaign&&campaign!=='mine'&&!campaigns.has(campaign))campaigns.set(campaign,'Previous campaign');
    const pages=Math.max(1,Math.ceil(rows.length/30));
    page=Math.min(page,pages-1);
    return error+`<div class="bar"><b>Launchpoint activity</b><span class="sp"></span>
      <button class="sm" data-oqrefresh ${!data.enabled||data.running||data.refreshAfter>Date.now()?'disabled':''}>${data.running?'Checking…':data.refreshAfter>Date.now()?'Just checked':'Refresh'}</button></div>
      <div class="bar hint">${sources.map(status).join('')}</div>
      ${data.enabled?'':'<p class="amb">Live reads unavailable. Connect direct Launchpoint access to refresh this queue.</p>'}
      <div class="oqgroups">${groups.map((g,k)=>`<button data-oqgroup="${k}" aria-pressed="${group===k}">${g}<b>${filtered.filter(i=>matches(i,k)).length}</b></button>`).join('')}</div>
      <div class="bar"><select id="oqcampaign" aria-label="Campaign"><option value="mine" ${campaign==='mine'?'selected':''}>My campaigns</option><option value="" ${!campaign?'selected':''}>All campaigns</option>${[...campaigns].sort((a,b)=>a[1].localeCompare(b[1])).map(([id,n])=>`<option value="${esc(id)}" ${id===campaign?'selected':''}>${esc(n)}</option>`).join('')}</select>
      <select id="oqsource" aria-label="Source"><option value="">All sources</option>${options(sources,source)}</select>
      <span class="sp"></span><span class="hint">${rows.length} issues · views overlap</span></div>
      <div class="card oqtable">${rows.slice(page*30,page*30+30).map(row).join('')||'<div class="empty">No matching issues in the available snapshots.</div>'}</div>
      ${pages>1?`<div class="bar"><button data-oqpage="-1" ${!page?'disabled':''}>Previous</button> Page ${page+1} of ${pages} <button data-oqpage="1" ${page+1===pages?'disabled':''}>Next</button></div>`:''}
      <p class="hint">Needs my attention includes priority issues for Ty’s campaigns and all overdue follow-ups. One issue per campaign and condition. Counts at 24, 48 and 72 hours overlap. Drafts use submission time and onboarding uses the oldest pending item per record. Suggested owners progress from coach to CM to Ops. Campaign flags cover visible active campaigns. Review inboxes may include other campaigns. Applications use configured programs with a sampled wait of at least 7 days.</p>
      <p class="hint">Cleared means absent from a complete scan, including campaigns that leave scope. Up to 100 updates stay here for 30 days after clearing. No messages or approvals are sent.</p>`;
  }
  function edit(i){
    const dialog=document.createElement('dialog');
    dialog.className='oqdialog';
    const due=i.due?new Date(i.due-new Date(i.due).getTimezoneOffset()*60000).toISOString().slice(0,16):'';
    dialog.innerHTML=`<form><div class="bar"><b>${esc(i.campaign)}</b><span class="sp"></span><button type="button" aria-label="Close">✕</button></div>
      <h3>${esc(i.title)}</h3><p>${age(i)}</p>
      <p class="hint">First seen ${stamp(i.first)} · Suggested ${i.level}${i.opsOwner?' · Ops owner '+esc(i.opsOwner):''}</p>
      <p><a href="https://dashboard.launchpointhq.com/campaigns/${encodeURIComponent(i.id)}" target="_blank" rel="noopener noreferrer">Open campaign ↗</a></p>
      <fieldset ${i.cleared?'disabled':''}>
      <label>Waiting on<select name="role">${options(['Ops','CM','Coach'],role(i))}</select></label>
      <label>Owner<input name="owner" maxlength="60" placeholder="Staff name" value="${esc(i.owner)}"></label>
      <label>Next action<textarea name="action" maxlength="240" placeholder="Keep creator contact and payment details out of notes">${esc(i.action)}</textarea></label>
      <label>Follow-up due (local time)<input name="due" type="datetime-local" value="${due}"></label>
      ${i.cleared?'':'<label><input name="followed" type="checkbox"> Log a follow-up I already made</label><button class="pri">Save in GigaCM</button>'}</fieldset>
      <div role="alert" class="red"></div><h3>History</h3>
      ${i.history.slice().reverse().map(h=>`<p><b>${stamp(h.at)}</b> · ${esc(h.event)} ${esc(h.role)} ${esc(h.owner)}<br>${esc(h.action)} ${h.due?' · Due '+stamp(h.due):''}</p>`).join('')||'<p class="hint">No updates yet</p>'}</form>`;
    document.body.append(dialog);
    dialog.onclose=()=>dialog.remove();
    dialog.querySelector('button').onclick=()=>dialog.close();
    dialog.querySelector('form').onsubmit=async e=>{
      e.preventDefault();
      const f=e.target.elements, submit=e.target.querySelector('.pri');
      if(!submit||submit.disabled)return;
      submit.disabled=true;
      try{
        const r=await fetch('api/ops-queue',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
          key:i.key,version:i.version||0,role:f.role.value,owner:f.owner.value,action:f.action.value,
          due:f.due.value?new Date(f.due.value).getTime():null,followed:f.followed.checked})});
        if(!r.ok)throw r.status;
        dialog.close();toast('Saved in GigaCM');await fetchQueue();
      }catch(status){
        dialog.querySelector('[role=alert]').textContent=status===409?'This issue changed. Close and reopen it.':'Save failed. Check the fields and retry.';
        submit.disabled=false;
        if(status===409)fetchQueue();
      }
    };
    dialog.showModal();
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('#oq button');
    if(!b)return;
    const d=b.dataset;
    if(d.oqitem)return edit(data.items.find(i=>i.key===d.oqitem));
    if('oqrefresh' in d)return fetchQueue(true);
    if(d.oqgroup!==undefined){group=Number(d.oqgroup);page=0}
    if(d.oqpage)page+=Number(d.oqpage);
    repaint();
  });
  document.addEventListener('change',e=>{
    if(e.target.id==='oqcampaign')campaign=e.target.value;
    else if(e.target.id==='oqsource')source=e.target.value;
    else return;
    page=0;e.target.blur();repaint();
  });
  return ()=>{
    if(!live)return '<p class="hint">Connect to GigaCM to view the Ops Queue.</p>';
    if(Date.now()>=next)fetchQueue();
    return '<section id="oq">'+body()+'</section>';
  };
})();
