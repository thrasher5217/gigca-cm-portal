const companyImpact=(()=>{
  const number=m=>!m?'Awaiting comparable data':m.unit==='CPM'||m.unit==='MTD gross profit'?
    (m.value/100).toLocaleString('en-US',{style:'currency',currency:'USD'})+' '+m.unit:
    m.value.toLocaleString('en-US')+' '+(m.value===1?m.unit.replace('messages','message').replace('matches','match')
      .replace('drafts','draft').replace('checks','check').replace('posts','post'):m.unit);
  const date=t=>new Date(t).toLocaleDateString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric'});
  function evidence(r){
    const due=r.at+7*86400000;
    const current=r.current;
    const change=current?current.value-r.baseline.value:null;
    const label=change===null?'No comparable reading':change===0?'Unchanged':(change>0?'+':'')+number({...current,value:change});
    return `<div class="pfitem"><div><b>${esc(r.title)} · ${esc(r.scope)}</b>
      <small>${date(r.at)} · ${esc(number(r.baseline))} → ${esc(number(current))}</small>
      <p>${esc(label)} · ${due<=Date.now()?'Review due':'Review '+date(due)}</p>
      <small>${esc(r.guard)}${r.baseline.unit==="MTD gross profit"?" Comparisons stop at month end.":""}</small></div>
      <button data-pfstop="${r.key}">Stop tracking</button></div>`;
  }
  function render(data){
    const {ideas=[],records=[]}=data||{};
    return `<section class="card impact"><div class="bar"><h2>Where you can help Launchpoint most</h2>
      <a class="sp" href="#ops-queue" style="text-align:right">Open Ops Queue ↗</a></div>
      <small>Suggested order · Confirm losses first, then review cost gaps, recurring team blockers and client follow-ups. Pick one to own this week.</small>
      <div class="impactgrid">${ideas.map((i,index)=>{
        const tracked=records.some(r=>r.key===i.key);
        return `<article><small>${index+1} · ${esc(i.category)}</small><h3>${esc(i.title)}</h3>
          <strong>${esc(number(i.measure))}</strong>
          <p>${esc(i.scope)}</p><small>${esc(i.reason)}</small>
          ${i.excess?'<small>Closing 10% of the gap at fixed volume would lower modeled cost by '+esc(number({value:i.excess*.1,unit:'CPM'}).replace(' CPM',''))+'. Verify against actual gross profit.</small>':''}
          <p>${esc(i.action)}</p><details><summary>How to demonstrate impact</summary><p>${esc(i.growth)}</p><small>${esc(i.guard)}</small></details>
          <button class="sm" data-pfstart="${i.key}" ${tracked||!i.measure?'disabled':''}>${tracked?'Tracking':'Track for 7 days'}</button></article>`;
      }).join('')||'<p>Waiting for current accounting and queue signals.</p>'}</div>
      ${records.length?'<h3>Your impact reviews</h3>'+records.map(evidence).join(''):''}
      <div class="impactnote"><b>Build a case for more responsibility</b>
      <p>Agree on one result with the team lead. Record the baseline and the change you own. At the weekly review, show the before and after, name who helped, and explain what else could have moved the number. Ask a second CM to repeat the fix. Bring the verified result and a specific proposal for what you can own next.</p>
      <small>Internal only. Tracking saves a baseline in GigaCM. No reports are sent. A change in a metric does not establish who caused it.</small></div></section>`;
  }
  return {render};
})();
