const campaignCards=(()=>{
  const cash=n=>Number.isFinite(n)?campaignDetail.money(n):'—';
  let selected='today';
  const options={today:'All time · today',yesterday:'All time · yesterday',week:'7 days',month:'30 days'};
  const label=()=>options[selected]+' CPM';
  const selector=()=>`<div class="cpmPeriods" role="group" aria-label="CPM period"><b>CPM</b>${Object.entries(options).map(([k,l])=>`<button type="button" data-cpm-window="${k}" aria-pressed="${selected===k}">${l}</button>`).join('')}</div>`;
  document.addEventListener('click',e=>{
    const k=e.target.closest('[data-cpm-window]')?.dataset.cpmWindow;
    if(!Object.hasOwn(options,k))return;
    selected=k;
    render();
    document.querySelector('[data-cpm-window="'+k+'"]')?.focus({preventScroll:true});
  });
  function costOf(f){
    const n=f?.periods?.[selected];
    return Number.isFinite(n)?n:null;
  }
  function metric(c){
    const f=campaignDetail.read(c.id).finance||{};
    const cost=costOf(f);
    const valid=Number.isFinite(cost)&&f.target>0;
    const ratio=!f.budgetShared&&Number.isFinite(f.spend)&&f.monthly>0?100*f.spend/f.monthly:null;
    return {...f,c,cost,ratio,period:options[selected],over:valid?cost>f.target:null,
      gap:valid?cost/f.target-1:null};
  }
  function percent(n){
    if(n==null)return '—';
    if(n>0&&n<1)return '<1%';
    if(n>99&&n<100)return '99%';
    if(n>100&&n<101)return '>100%';
    return Math.round(n)+'%';
  }
  function ring(ratio){
    const label=percent(ratio);
    return `<div class="budgetDial ${ratio==null?'unknown':ratio>100?'excess':''}" role="img" aria-label="${ratio==null?'Budget percentage unavailable':esc(label)+' of monthly budget used'}">
      <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43"/><circle cx="50" cy="50" r="43" pathLength="100" stroke-dasharray="${Math.min(100,Math.max(0,ratio||0))} 100"/></svg>
      <strong class="${label.length>5?'compact':''}">${esc(label)}</strong></div>`;
  }
  function dashboard(id){
    return /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)?
      `<a class="lk campaignLink" href="https://dashboard.launchpointhq.com/campaigns/${id}" target="_blank" rel="noopener noreferrer">Launchpoint ↗</a>`:'';
  }
  function card(m,hero=false,detail=false){
    const {c,cost,over,target,monthly,spend,ratio}=m;
    const month=m.month?new Date(m.month+'-01T12:00Z').toLocaleString('en-US',{month:'short',timeZone:'UTC'}):'Month';
    const status=m.state==='paused'?'Paused':over===null?'':over?'Above target':'On target';
    const note=c.id==='yri'&&!m.month?'No linked Launchpoint campaign':m.note;
    const stamp=t=>new Date(t).toLocaleString('en-US',{month:'short',day:'numeric',timeZone:'America/New_York'});
    const dates=[m.periods?.day&&Number.isFinite(cost)?'CPM through '+stamp(Date.parse(m.periods.day+'T12:00Z')-(selected==='yesterday'?86400000:0)):'',m.periods?.day&&Number.isFinite(spend)?'Spend '+stamp(m.periods.day+'T12:00Z'):'',m.at?'Accounting '+stamp(m.at):''].filter(Boolean);
    const legend=[m.delayed?'Refresh delayed':'',note,...dates].filter(Boolean).join(' · ');
    return `<article class="moneyCard ${hero?'focusCard':''}"><a class="moneyMain" href="#${detail?'campaigns':esc(c.id)+'/insights'}">
      <div class="moneyTop"><b>${esc(c.name)}</b>${typeof coachFlag==="function"?coachFlag(c.id):""}${status?`<span class="moneyStatus ${status==='Paused'?'':over?'above':'within'}">${status}</span>`:''}<span>${detail?'All campaigns ↗':'↗'}</span></div>
      <div class="moneyBody">
        <div class="moneyCpm"><span>${m.period} CPM</span><strong>${cash(cost)}</strong><span>Target <b>${cash(target)}</b></span></div>
        <div class="moneyBudget">${ring(ratio)}<div><span>${month} · Campaign spend</span>
          <b>${cash(spend)}</b><span>${m.budgetShared?'Budget ':'of '}${cash(monthly)}${m.drain?' est.':''}</span></div></div>
      </div>
      </a><div class="chargeRow"><span>Client charges${m.shared?' · client-wide':''} <b>${cash(m.charged)}</b></span>${dashboard(m.programId||c.lpId)}</div>
      <div class="moneyFoot"><span>${esc(legend||'Awaiting CRM')}</span><span>${waitingOn(c).length} waiting</span></div>
    </article>`;
  }
  function group(id,tabs,cur){
    const groups=[['Overview',['insights']],['Inbox',['inbox']],['My replies',['reply','videos','queue']],
      ['Team',['summary','responses','tagged','caudit',...tabs.map(t=>t[0]).filter(k=>k.startsWith('coach:'))]],
      ['Creators',['apps','new','fmtviews','cuts','posts','warm','approvals','scale','mass','offboard']]];
    const url=k=>'#'+id+'/'+encodeURIComponent(k);
    let select='';
    const links=groups.map(([name,keys])=>{
      const items=keys.map(k=>tabs.find(t=>t[0]===k)).filter(Boolean);
      if(!items.length)return '';
      const active=keys.includes(cur);
      const alerts=items.filter(t=>t[2]>0);
      const hot=alerts.some(t=>t[3]);
      const description=alerts.map(([,l,n])=>l+' ('+n+')').join(', ');
      const count=alerts.length===1?alerts[0][2]:alerts.length?'•':'';
      const first=name==='Team'?items[0]:alerts.find(t=>t[3])||alerts[0]||items[0];
      if(active&&items.length>1)select=`<label class="campaignSwitch">${name} view <select data-campaign-view>${items.map(([k,l,n])=>`<option value="${esc(url(k))}" ${k===cur?'selected':''}>${esc(k.startsWith('coach:')?k.slice(6):l)}${n?' ('+n+')':''}</option>`).join('')}</select></label>`;
      return `<a href="${esc(url(first[0]))}" ${active?'aria-current="page"':''}>${name}${count?`<small class="${hot?'hot':''}" title="${esc(description)}" aria-label="${esc(description)}">${count}</small>`:''}</a>`;
    }).join('');
    return '<div class="campaignBar"><div role="navigation" aria-label="Campaign sections">'+links+'</div>'+select+'</div>';
  }
  document.addEventListener('change',e=>{if(e.target.matches('[data-campaign-view]'))location.hash=e.target.value});
  return {dashboard,metric,card,group,percent,selector,label,costOf};
})();
