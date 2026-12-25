function rankCampaigns(rows,key) {
  const sorted=rows.filter(x=>!x.failed && Number.isFinite(x[key]))
    .sort((a,b)=>(key==='cpm'?1:-1)*(a[key]-b[key]) || a.name.localeCompare(b.name));
  const mid=Math.floor(sorted.length/2);
  const median=sorted.length ? (sorted[mid][key]+sorted[sorted.length-1-mid][key])/2 : null;
  let rank=0;
  const ranked=sorted.map((x,i)=>{
    if (!i || sorted[i-1][key]!==x[key]) rank=i+1;
    return {...x,rank,tied:rank!==i+1 || sorted[i+1]?.[key]===x[key]};
  });
  return {ranked,median};
}

if (typeof module!=='undefined') module.exports={rankCampaigns};
else {
  const labels={views:'Views',cpm:'Internal CPM',creators:'Creators posting',posts:'Posts',
    perPost:'Views per post',perCreator:'Views per creator'};
  let metric='views', snapshot, pending=false, timer, expanded=false;
  try {
    const saved=localStorage.getItem('gigaRankMetric');
    if (Object.hasOwn(labels,saved)) metric=saved;
  } catch {}
  const ranges={'7':'Last 7 days','1':'Yesterday','14':'Last 14 days','30':'Last 30 days','90':'Last 90 days',today:'Today',month:'Month to date',custom:'Custom dates'};
  let range='7',editing=false,start='',end='';
  const query=()=>new URLSearchParams({window:range,...(range==='custom'?{from:start,through:end}:{})}).toString();
  function changeRange(value){
    range=value;editing=false;snapshot=null;
    paint();update();
  }
  function controls(el){
    const today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'});
    const select=el.querySelector('[data-window]');
    select.innerHTML=Object.entries(ranges).map(([k,v])=>`<option value="${k}" ${(editing?'custom':range)===k?'selected':''}>${v}</option>`).join('');
    select.onchange=()=>{
      if(select.value==='custom'){editing=true;paint();return}
      changeRange(select.value);
    };
    if(editing||range==='custom'){
      const form=document.createElement('form');
      form.className='bar';
      form.innerHTML=`<label>From <input required type="date" max="${today}" value="${start||snapshot?.from||today}"></label>
        <label>Through <input required type="date" max="${today}" value="${end||snapshot?.through||today}"></label>
        <button class="pri sm">Apply dates</button><span class="hint">ET · up to 366 days</span>`;
      const [a,b]=form.querySelectorAll('input');
      form.oninput=()=>{editing=true;b.setCustomValidity('')};
      form.onsubmit=e=>{
        e.preventDefault();
        if(a.value>b.value||b.valueAsNumber-a.valueAsNumber>365*86400000){
          b.setCustomValidity('Choose an end date within 366 days of the start.');b.reportValidity();return;
        }
        start=a.value;end=b.value;changeRange('custom');
      };
      select.parentElement.after(form);
    }
  }
  const panels=()=>document.querySelectorAll('campaign-ranks');
  const paint=()=>panels().forEach(el=>el.draw());
  async function update() {
    clearTimeout(timer);
    timer=null;
    if (pending || !panels().length) return;
    if(editing&&snapshot?.status==='ready'){timer=setTimeout(update,5000);return}
    pending=true;
    const requested=query();
    try {
      const res=await fetch('api/campaign-ranks?'+requested,{cache:'no-store'});
      const result=await res.json();
      snapshot=['ready','loading','disconnected','error'].includes(result?.status)?result:{status:'error'};
    } catch { snapshot={status:'error'}; }
    pending=false;
    if(requested!==query()){snapshot=null;update();return}
    paint();
    if (panels().length) timer=setTimeout(update,snapshot.status==='loading'?2500:60000);
  }
  customElements.define('campaign-ranks',class extends HTMLElement {
    connectedCallback() {
      this.style.cssText='display:block;margin:12px 0 18px';
      this.draw();
      if (!snapshot || !timer) update();
    }
    disconnectedCallback() {
      if (!panels().length) {clearTimeout(timer);timer=null;}
    }
    draw() {
      const d=snapshot, cid=this.dataset.cid;
      if (!d || d.status!=='ready') {
        const msg=d?.status==='disconnected'?'Connect Launchpoint directly to see ranks.':
          d?.status==='error'?'Ranks unavailable. Retrying in a minute.':
          'Loading active UGC campaigns'+(d?.total?' · '+d.done+' of '+d.total:'')+'…';
        this.innerHTML='<section class="card"><div class="bar"><b>Active UGC rank</b><select class="ovsel" data-window aria-label="Ranking time frame"></select></div><div class="hint">'+msg+'</div></section>';
        controls(this);
        return;
      }
      const {ranked,median}=rankCampaigns(d.rows,metric);
      const fmt=n=>n==null?'—':metric==='cpm'?'$'+n.toFixed(2):n.toLocaleString('en-US',{maximumFractionDigits:1});
      const focus=cid && ranked.find(x=>x.cid===cid);
      const place=x=>(x.tied?'Tied ':'')+'#'+x.rank+' of '+ranked.length;
      const shown=expanded?ranked:ranked.filter(x=>cid?x.cid===cid:x.cid);
      const note=cid && !focus ? (d.rows.some(x=>x.cid===cid)?'No eligible value for this metric.':'Outside the active UGC roster or not linked.'):'';
      this.innerHTML=`<section class="card" aria-label="Campaign rankings">
        <div class="bar"><b>Active UGC rank</b>
        <select class="ovsel" aria-label="Rank campaigns by">${Object.entries(labels).map(([k,v])=>`<option value="${k}" ${metric===k?'selected':''}>${v}</option>`).join('')}</select>
        <select class="ovsel" data-window aria-label="Ranking time frame"></select>
        ${focus?`<b class="num">${place(focus)} · ${fmt(focus[metric])}</b>`:''}
        <span class="sp"></span><button class="sm ghost" aria-expanded="${expanded}">${expanded?'Collapse':'Full ranking'}</button></div>
        <div class="hint">${esc(d.from)} – ${esc(d.through)} ET · Median ${fmt(median)} · ${ranked.length} of ${d.rows.length} active campaigns ranked${d.at?' · Updated '+new Date(d.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):''}${metric==='cpm'?' · Lower is better. Requires positive spend and views.':''}</div>
        ${d.failures?`<p class="amb">Partial ranking · ${d.failures} reports unavailable</p>`:''}
        ${note?`<p class="hint">${note}</p>`:''}
        ${(!cid||expanded)&&shown.length?`<div style="max-height:330px;overflow:auto;margin-top:10px">
          ${shown.map(x=>`<div style="display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line)">
          <span style="overflow-wrap:anywhere">${x.cid?`<b>${esc(x.name)}</b>`:esc(x.name)}</span>
          <span class="num">${fmt(x[metric])}</span><b class="num">${place(x)}</b></div>`).join('')}</div>`:''}
        ${!ranked.length?'<p class="hint">No eligible campaigns for this metric.</p>':''}</section>`;
      controls(this);
      this.querySelector('select').onchange=e=>{
        metric=e.target.value;
        try{localStorage.setItem('gigaRankMetric',metric)}catch{}
        paint();
      };
      this.querySelector('[aria-expanded]').onclick=()=>{expanded=!expanded;paint();this.querySelector('[aria-expanded]').focus({preventScroll:true})};
    }
  });
}
