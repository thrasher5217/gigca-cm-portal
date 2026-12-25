const campaignDetail=(()=>{
  let loaded=0,busy=false,data={};
  const money=n=>Number.isFinite(n)?(n/100).toLocaleString('en-US',{style:'currency',currency:'USD'}):'—';
  const units=n=>Number.isFinite(n)?n.toFixed(2):'—';
  const stamp=t=>t?new Date(t).toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' CT':'—';
  const link=(url,title)=>url?'<a class="lk" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(title)+' ↗</a>':'';
  function read(id){
    if(live&&!busy&&Date.now()-loaded>25000){
      busy=true;
      fetch('api/campaign-details',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json()})
        .then(x=>{data=x}).catch(()=>{data={}}).finally(()=>{
          loaded=Date.now();busy=false;
          if(!typing()&&route().v!=='portfolio')render();
        });
    }
    return data[id]||{};
  }
  function accountability(d,r){
    const events=d.events||[],wins=events.filter(e=>!e.excluded&&e.kind==='win'),misses=events.filter(e=>!e.excluded&&e.kind==='miss');
    const people=new Set(['Ty',...(d.pay?.people||[]).map(p=>p.name),...events.map(e=>e.owner)].filter(Boolean));
    const share=(rows,name)=>{
      const n=rows.filter(e=>e.owner===name).length;
      return n?Math.round(100*n/rows.length)+'% · '+n+'/'+rows.length:'—';
    };
    const w=r?.series?.data?.[7],risks=[];
    if(r?.terms?.target>0&&r.cost>r.terms.target)risks.push('30-day CPM above target');
    if(r&&!r.shared&&r.account?.deliveredGrossProfitCents<0)risks.push('negative monthly gross profit');
    if(w&&w.current.posts<w.previous.posts)risks.push('posts down week over week');
    return '<h3>Team accountability · 30 days</h3>'+
      (risks.length?'<p class="red">Review needed · '+risks.join(' · ')+'</p>':'')+
      '<p class="hint">Share of documented wins and missed commitments, one vote per sourced outcome. These are review notes, not causal shares of profit or loss. Open items and external blockers are excluded. A dash means no attributed evidence.</p>'+
      (wins.length+misses.length?'<div class="tw"><table><thead><tr><th>Owner</th><th>Wins</th><th>Misses</th></tr></thead><tbody>'+
        [...people].map(name=>'<tr><td>'+esc(name)+'</td><td>'+share(wins,name)+'</td><td>'+share(misses,name)+'</td></tr>').join('')+'</tbody></table></div>':'<p>No attributable outcomes found.</p>')+
      events.map(e=>'<p><b>'+esc(e.owner||'Unassigned')+' · '+esc(e.excluded?'excluded':e.kind)+'</b> '+esc(e.what)+'<br><small>'+esc(e.basis)+' '+link(e.agreement,'Commitment')+' · '+link(e.url,e.day+' evidence')+'</small> <button class="sm" data-exclude="'+esc(e.key)+'" data-state="'+!!e.excluded+'">'+(e.excluded?'Restore':'Exclude')+'</button></p>').join('');
  }
  const sentimentLabel=s=>!s?'Pending':s.failed?'Unavailable':s.stale?'Stale':s.shared?'Shared channel':s.label;
  function sentiment(s){
    const label=s?.shared&&!s.failed&&!s.stale?s.label:sentimentLabel(s);
    const tone=l=>l==='Positive'?'grn':l==='Concerned'?'red':l==='Mixed'?'amb':'';
    const heading='<h3>'+(s?.shared?'Shared Slack channel sentiment':'Client sentiment')+' · <span class="'+tone(label)+'">'+esc(label)+'</span></h3>';
    if(!s||s.failed||s.stale)return heading+'<p class="hint">'+(!s?'Waiting for a verified CRM channel and Slack scan.':'No current reading. Last check '+stamp(s.checked)+'.')+'</p>';
    const prior=s.history.slice(1,7);
    return heading+`<p class="hint">${s.shared?'Includes other campaigns. No campaign-specific conclusion':'Campaign channel'} · #${esc(s.channel)} · ${s.count} external messages · ${stamp(s.at)}${s.limited?' · limited to 60 search results':''}</p>
      <ul class="sentimentReasons">${s.reasons.map(x=>`<li><b class="${tone(x.kind)}">${esc(x.topic)} · ${esc(x.kind)}</b> “${esc(x.excerpt)}” ${link(x.url,stamp(x.at))}</li>`).join('')}</ul>
      ${!s.reasons.length?'<p>No clear campaign feedback from external Slack users in the last seven days.</p>':''}
      <p class="hint">Estimated from external, non-bot accounts in the CRM channel. These may include client partners. ${s.older?'Latest feedback is over three days old.':'Explicit feedback from the last three days takes priority.'} Requests and silence alone do not indicate dissatisfaction.</p>
      ${prior.length?'<details><summary>Previous daily readings</summary>'+prior.map(x=>'<p>'+esc(x.day)+' · '+esc(x.label)+'</p>').join('')+'</details>':''}`;
  }
  const expandedPay=new Set();
  function payTable(people){
    return `<div class="tw"><table><thead><tr><th>Team member</th><th>Plan</th><th>ACUs</th><th>Projected</th><th>Pay updated</th></tr></thead><tbody>${people.map(x=>`<tr><td>${esc(x.name)} · ${esc(x.role?.replace(/_/g,' '))}</td><td>${esc(x.mode==='none'?'Unspecified':x.mode?.replace(/_/g,' ')||'—')}</td><td>${x.acu>0&&x.acu<0.005?'&lt;0.01':units(x.acu)}${x.derived?'*':''}</td><td>${money(x.projected)}</td><td>${stamp(x.at)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function coachPay(p,id){
    const active=p.people.filter(x=>x.acu!==0);
    const archived=p.people.filter(x=>x.acu===0);
    const key=esc((id||'unknown')+'-'+p.month);
    const open=expandedPay.has(key);
    const main=active.length?payTable(active):'<p class="hint">All team members have zero ACUs.</p>';
    if(!archived.length)return main;
    return main+`<div class="payArchive">
      <button type="button" data-pay-archive="${key}" aria-expanded="${open}" aria-controls="archived-${key}">Archived coaches (${archived.length})</button>
      <div id="archived-${key}" ${open?'':'hidden'}>${payTable(archived)}</div>
    </div>`;
  }
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-pay-archive]');
    if(!button)return;
    const key=button.dataset.payArchive;
    const open=button.getAttribute('aria-expanded')!=='true';
    if(open)expandedPay.add(key);else expandedPay.delete(key);
    button.setAttribute('aria-expanded',String(open));
    button.nextElementSibling.hidden=!open;
  });
  const openMeetings=new Set();
  document.addEventListener('toggle',event=>{
    const el=event.target,key=el.dataset?.meeting;
    if(!key||!el.isConnected)return;
    if(el.open)openMeetings.add(key);else openMeetings.delete(key);
  },true);
  function meetings(m,cid){
    const rows=m?.rows||[];
    const bullets=(label,items)=>items?.length?'<b>'+label+'</b><ul>'+items.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'';
    const status=m?.failed?'Refresh failed. Showing any previously loaded meetings.':
      m?.unmapped?'No verified CRM campaign yet.':!m?.rows?'Waiting for CRM meeting history.':
      'Launchpoint CRM · Updated '+stamp(m.at)+(m.limited?' · Partial timeline':'')+
      (m.linkError?' · Some links could not be checked. Retrying automatically.':'');
    return '<h3>Granola meetings'+(rows.length?' · '+rows.length:'')+'</h3><p class="hint">'+status+'</p>'+
      (m?.rows&&!rows.length&&!m.failed?'<p>No matching meetings in the CRM timeline.</p>':'')+
      rows.map(x=>`<details class="meetingRow" data-meeting="${esc(x.key)}" ${openMeetings.has(x.key)?'open':''}>
        <summary><strong>${esc(x.title)}</strong><small>${stamp(x.at)}</small></summary>
        <div>${bullets('Discussion',x.points)}${bullets('Follow-ups mentioned',x.actions)}
        ${x.actions.length&&followSuggestions.source(x.url)?'<button class="sm" data-meeting-action="'+esc(JSON.stringify({source:'Granola',person:x.title,actions:x.actions,url:x.url,at:x.at,c:{id:cid}}))+'">Review follow-up</button>':!x.points.length&&!x.actions.length?'<p>No preview available.</p>':''}
        ${link(x.url,'Open in Granola')||'<small>Original link unverified</small>'}</div></details>`).join('');
  }
  function renderDetails(d={},r,cid){
    const p=d.pay,f=d.formats;
    const partial=f&&f.at-f.start<7*86400000;
    return `<section class="reviewBlock">${r?'':sentiment(d.sentiment)}<h3>Creators & formats</h3>
      <div class="bar"><b>${units(p?.acu)} ACUs${p?.mixed?'*':''}</b><b>${money(p?.projected)} projected</b>
      <b>${f?f.added+' newly active · '+(partial?'partial week':'7 days')+' · '+f.active+' active now':'Format history pending'}</b></div>
      <p class="hint">Launchpoint · distinct formats observed becoming active, including reactivations. ${f?(partial?'Collecting since '+stamp(f.start)+'. ':'')+'Last scan '+stamp(f.at):''} ${d.formatError?'Scan failed. Showing last available observations.':''}</p>
      <h3>Coach pay ${esc(p?.month)}</h3>
      ${d.payError?'<p class="red">Pay refresh failed. Check dates before use.</p>':''}
      ${p?.people?.length?`${coachPay(p,d.finance?.programId||r?.cid)}
      <p class="hint">Launchpoint Pay totals include campaign managers and archived coaches. Totals require all listed values. ${p.mixed?'* Estimated from the 30-day scorecard ratio × pod size when Pay omits units.':''}</p>`:'<p>Team statements not found yet.</p>'}
      ${meetings(d.meetings,r?.cid||cid)}
      <h3>Notion · campaign Discord</h3>
      ${(d.links||[]).map(l=>'<p>'+link(l.url,l.title)+' <small>'+stamp(l.at)+(l.branded?'':' · check relevance')+'</small></p>').join('')||'<p>No matching page found yet.</p>'}
      <small>${d.discordError?'Discord search incomplete.':d.searching?'Checking earlier messages…':''}</small>
      <h3>Previous audits & next call</h3>
      ${(d.calls||[]).map(c=>`<p>${link(c.url,c.day+' · Granola')} · ${esc(c.summary)}</p>${c.tasks.map(t=>`<p><b>${esc(t.owner||'Confirm owner')} · ${esc(t.state)}</b> ${esc(t.task)} ${esc(t.due)}<br><small>${t.state==='verify'?'Ask for the result and a link. ':''}${esc(t.proof)} ${link(t.url,'Evidence')}</small></p>`).join('')}`).join('')||'<p>No audit follow-ups in the daily brief yet.</p>'}
      ${accountability(d,r)}</section>`;
  }
  document.addEventListener('click',async event=>{
    const b=event.target.closest('[data-exclude]');
    if(!b)return;
    b.disabled=true;
    try{
      const res=await fetch('api/campaign-details/evidence',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({key:b.dataset.exclude,excluded:b.dataset.state!=='true'})});
      if(!res.ok)throw Error();
      loaded=0;
      if(route().v==='portfolio')document.querySelector('[data-pfrefresh]')?.click();
      else render();
    }catch{toast('Unable to update evidence. Please reload.')}
    finally{b.disabled=false}
  });
  return {render:renderDetails,sentiment,sentimentLabel,read,money,units};
})();
