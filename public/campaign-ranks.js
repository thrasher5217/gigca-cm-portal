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
  const panels=()=>document.querySelectorAll('campaign-ranks');
  const paint=()=>panels().forEach(el=>el.draw());
  async function update() {
    clearTimeout(timer);
    timer=null;
    if (pending || !panels().length) return;
    pending=true;
    try {
      const res=await fetch('api/campaign-ranks',{cache:'no-store'});
      const result=await res.json();
      snapshot=['ready','loading','disconnected','error'].includes(result?.status)?result:{status:'error'};
    } catch { snapshot={status:'error'}; }
    pending=false;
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
        this.innerHTML='<div class="hint">Campaign rank · '+msg+'</div>';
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
      this.querySelector('select').onchange=e=>{
        metric=e.target.value;
        try{localStorage.setItem('gigaRankMetric',metric)}catch{}
        paint();
      };
      this.querySelector('button').onclick=()=>{expanded=!expanded;paint();this.querySelector('button').focus({preventScroll:true})};
    }
  });
}
