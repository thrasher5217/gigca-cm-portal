function formatBoard(){
 const now=Date.now(),current=etWeek(now),previous=filters().get('week')==='previous';
 const week=previous?addDay(current,-7):current,elapsed=1+(Date.parse(etDate(now))-Date.parse(current))/DAY;
 const goal=previous?10:Math.ceil(elapsed*10/7);
 return '<div class="bar"><h2>Notion format quota</h2><a class="lk" href="#formats">This week</a><a class="lk" href="#formats?week=previous">Last week</a></div>'+
 '<p class="hint">'+week+' through '+addDay(week,6)+' ET · 10 publications per campaign · manual Notion verification</p><div class="progressGrid">'+S.campaigns.map(c=>{
  const row=campaignRules.quota(S.policyEvents||[],c.id,week),n=row?.count;
  const state=c.paused?'Paused':!row?'Unverified':n>=10?'Goal met':previous?'Miss · review with CM':n>=goal?'On pace':'Behind pace';
  return '<article class="card"><div class="bar"><b>'+esc(c.name)+'</b><span class="sp"></span><strong>'+(n??'—')+' / 10</strong></div>'+
   (row?'<progress style="width:100%" max="10" value="'+Math.min(n,10)+'" aria-label="Published formats"></progress>':'')+
   '<p class="'+(state==='Goal met'||state==='On pace'?'grn':state.startsWith('Miss')?'red':state==='Behind pace'?'amb':'hint')+'">'+state+' · '+esc(row?.owner||S.settings?.cms?.[c.id]||'Owner unknown')+'</p>'+
   (row?'<a class="lk" href="'+esc(row.source)+'" target="_blank" rel="noopener">Notion · '+ago(row.at)+'</a> ':'')+
   '<button class="sm" data-quota="'+esc(c.id)+'" data-week="'+week+'">Record count</button>'+(state.startsWith('Miss')?' <a class="lk" href="#ops/team">Review →</a>':'')+'</article>';
 }).join('')+'</div>';
}
let showDecisions=false;
const historyFilters={campaign:'',kind:'',offset:0};
const decisionTypes={approval:'Approval records',review:'Excusals & reviews',strike:'Strikes',offboard:'Offboarding',rules:'Rules',quota:'Format counts',followup:'Follow-ups'};
function policyLog(){
 const options=(key,pairs)=>pairs.map(([v,label])=>'<option value="'+esc(v)+'" '+(historyFilters[key]===v?'selected':'')+'>'+esc(label)+'</option>').join('');
 return '<details id="decisionLog" class="card" '+(showDecisions?'open':'')+'><summary>Decision log</summary>'+
 '<div class="bar"><select aria-label="Filter decisions by campaign" data-log-filter="campaign"><option value="">All campaigns</option>'+options('campaign',S.campaigns.map(c=>[c.id,c.name]))+'</select>'+
 '<select aria-label="Filter decisions by type" data-log-filter="kind"><option value="">All decisions</option>'+options('kind',Object.entries(decisionTypes))+'</select>'+
 '<button data-log-step="0">Refresh</button></div><p class="hint">Owner entries are self-reported. Offboarding requests and outcomes come from retained job records.</p><div data-log-results aria-live="polite"></div></details>';
}
async function loadDecisions(){
 const root=$('#decisionLog'),out=root?.querySelector('[data-log-results]');
 if(!out||!root.open)return;
 const key=new URLSearchParams(historyFilters).toString();
 out.dataset.request=key;out.textContent='Loading decisions…';
 try{
  const r=await fetch('api/decisions?'+key,{cache:'no-store'});
  if(!r.ok)throw Error();
  const {items,total}=await r.json();
  if(out.dataset.request!==key)return;
  const offset=historyFilters.offset;
  const rows=items.map(e=>{
   const source=(followSuggestions.source(e.source)||/^https:\/\/(?:[\w-]+\.)?notion\.(?:so|site|com)\//i.test(e.source))?'<a class="lk" target="_blank" rel="noopener" href="'+esc(e.source)+'">Source ↗</a>':'';
   return '<article style="overflow-wrap:anywhere;border-top:1px solid var(--line);padding:12px 0"><small>'+esc([coachesTime(e.at),e.actor,NAMES[e.campaign]||e.campaign,decisionTypes[e.kind]].filter(Boolean).join(' · '))+'</small><div><b>'+esc(e.title)+'</b></div>'+
    (e.rules?'<p>'+esc(ruleLabel(e.rules))+'</p>':'')+'<div class="hint">'+esc(e.note||'No review note')+'</div>'+source+'</article>';
  }).join('');
  out.innerHTML=(rows||'<p>No decisions found.</p>')+'<div class="bar"><button data-log-step="-25" '+(offset?'':'disabled')+'>Newer</button><span>'+esc(String(total))+' decisions</span><button data-log-step="25" '+(offset+25>=total?'disabled':'')+'>Older</button></div>';
 }catch{if(out.dataset.request===key)out.textContent='Decision history unavailable. Try Refresh.'}
}
document.addEventListener('toggle',e=>{if(e.target.id==='decisionLog'&&e.target.isConnected){showDecisions=e.target.open;if(showDecisions)loadDecisions()}},true);
document.addEventListener('change',e=>{
 const key=e.target.dataset.logFilter;
 if(!['campaign','kind'].includes(key))return;
 historyFilters[key]=e.target.value;historyFilters.offset=0;loadDecisions();
});
document.addEventListener('click',e=>{
 if(e.target.dataset.logStep===undefined)return;
 historyFilters.offset=Math.max(0,historyFilters.offset+Number(e.target.dataset.logStep));loadDecisions();
});
function ruleLabel(r){
 return '7d CPM under $'+r.fast+' → 5/day · under $'+r.standard+' → 3/day · otherwise 1/day · minimum 1/day · above $'+r.review+' → removal review · '+r.runs+' format runs · '+(r.breakout?fmtN(r.breakout)+' breakout views':'breakout threshold unset');
}
function ruleResults(c,r,all=false){
 if(c.paused)return '<p>Campaign paused. No posting or removal checks.</p>';
 const rows=campaignRules.evaluate(c,r),review=rows.filter(x=>x.review);
 const formats=(c.formatViews?.all?.formats||[]).filter(f=>f.name!=='(no format)'&&campaignRules.stop(r,f));
 if(!rows.length)return '<p>'+esc(ruleLabel(r))+'</p><p>No eligible roster available for preview.</p>';
 return '<p>'+esc(ruleLabel(r))+'</p><p>'+[5,3,1].map(n=>rows.filter(x=>x.max===n).length+' at '+n+'/day').join(' · ')+' · '+rows.filter(x=>!x.max).length+' unmeasured</p>'+
 '<p class="amb">'+plural(review.length,'removal review')+'</p>'+
 (r.breakout?'<p>Stop after '+r.runs+' runs below '+fmtN(r.breakout)+' views on every platform · '+(formats.length?formats.map(f=>esc(f.name)).join(', '):'No measured matches')+'</p>':'<p class="hint">Set a single-platform breakout threshold to evaluate repeat formats.</p>')+
 '<div style="max-height:240px;overflow:auto">'+(all?rows:review).map(x=>'<div class="bar"><b>'+esc(x.name)+'</b> '+(x.max?money(x.cpm)+' · '+x.max+'/day':'CPM unavailable')+(x.review?' · Review removal':'')+'</div>').join('')+'</div>';
}
function rulesPanel(c){
 const r=campaignRules.active(S.policyEvents||[],c.id,etDate(Date.now()));
 return '<details class="card"><summary>Campaign rules · preview only</summary><p class="hint">Launchpoint · '+(c.scannedAt?ago(c.scannedAt):'Unknown age')+' · No automatic changes or removals</p>'+
 (c.paused?'Checks paused':r?ruleResults(c,r):'No rules configured')+' <button data-rules="'+esc(c.id)+'">Preview new rules</button></details>';
}
function editPolicy(b){
 const c=camp(b.dataset.quota||b.dataset.rules),week=b.dataset.week,version=S.policyEvents?.length||0;
 const past=campaignRules.quota(S.policyEvents||[],c.id,week);
 const r=campaignRules.active(S.policyEvents||[],c.id,etDate(Date.now()))||campaignRules.defaults;
 const field=(name,label,type,value,options='required')=>'<label>'+label+' <input name="'+name+'" type="'+type+'" value="'+esc(String(value??''))+'" '+options+'></label>';
 const d=pop('<h2>'+esc(c.name)+' · '+(week?'Notion count for '+week:'Rules preview')+'</h2><form class="policyEditor">'+
 (week?field('owner','CM','text',past?.owner||S.settings?.cms?.[c.id])+field('count','Published','number',past?.count,'required min="0" max="10000"')+field('source','Notion evidence','url',past?.source)+'<button type="button" data-find-pages>Find Notion pages</button>':
 field('date','Effective date (ET)','date',etDate(Date.now()))+
 [['fast','5/day below $'],['standard','3/day below $'],['review','Removal review above $'],['runs','Format runs'],['breakout','Breakout views per platform']].map(([k,l])=>field(k,l,'number',r[k],(k==='breakout'?'':'required ')+(['runs','breakout'].includes(k)?'min="1"':'min=".01" step=".01"'))).join(''))+
 field('note','Evidence or reason','text','','required maxlength="500"')+'<section></section><button class="pri">Review and save</button><p role="status"></p></form>');
 const f=d.querySelector('.policyEditor'),preview=f.querySelector('section'),status=f.querySelector('[role=status]');
 if(week){
  const find=f.querySelector('[data-find-pages]');
  find.onclick=async()=>{
   find.disabled=true;preview.textContent='Checking Notion…';
   try{
    const response=await fetch('api/format-evidence/'+encodeURIComponent(c.id));
    if(!response.ok)throw Error();
    const {pages,at}=await response.json();
    preview.innerHTML='<p class="hint">Notion search · '+ago(at)+' · Verify publication dates for '+week+' through '+addDay(week,6)+' ET. Search matches never change the count.</p>'+
     (pages.map((x,i)=>'<div class="bar"><a class="lk" style="overflow-wrap:anywhere" target="_blank" rel="noopener noreferrer" href="'+esc(x.url)+'">'+esc(x.title)+' ↗</a><button type="button" data-page-index="'+i+'">Use link</button></div>').join('')||'<p>No matching pages found. Paste a verified page link above.</p>');
    for(const button of preview.querySelectorAll('[data-page-index]'))button.onclick=()=>{
     f.elements.source.value=pages[Number(button.dataset.pageIndex)].url;
     status.textContent='Source selected. Confirm the count before saving.';
    };
   }catch{preview.textContent='Notion search unavailable. Paste a verified link or try again later.'}
   finally{find.disabled=false}
  };
 }
 function read(){
  const v=Object.fromEntries(new FormData(f)),rules={minimum:1};
  for(const k of ['fast','standard','review','runs','breakout'])rules[k]=v[k]?Number(v[k]):null;
  const base={campaign:c.id,note:v.note,version};
  if(week)return {...base,kind:'quota',date:week,owner:v.owner,count:Number(v.count),source:v.source};
  const valid=campaignRules.validate(rules);
  preview.innerHTML=valid?ruleResults(c,rules,true):'Check CPM thresholds and run counts.';
  return valid?{...base,kind:'rules',date:v.date,rules}:null;
 }
 f.oninput=read;read();
 f.onsubmit=async e=>{
  e.preventDefault();const row=read();
  if(!row||!confirm('Save '+c.name+' · '+row.date+'?\n'+(week?row.count+' formats · '+row.owner+'\n'+row.source:ruleLabel(row.rules))+'\n'+row.note))return;
  f.querySelector('button.pri').disabled=true;
  try{
   const res=await fetch('api/policy-events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(row)});
   if(!res.ok)throw Error((await res.json()).error);
   d.close();await load();
  }catch(err){status.textContent=err.message;f.querySelector('button.pri').disabled=false}
 };
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-quota],[data-rules]');if(b)editPolicy(b)});
function coachPrep(c,a){
 const same=n=>String(n||'').toLowerCase()===a.name.toLowerCase();
 const blocks=(c.bottlenecks?.evidence||[]).filter(x=>same(x.coach));
 const tasks=opsArr('actions').filter(x=>same(x.owner)&&x.camp===c.id);
 const strikes=opsArr('strikes').filter(x=>same(x.who)&&x.camp===c.id&&!x.void);
 return '<details class="card"><summary>Coach 1:1 prep · '+esc(a.name)+'</summary><p>'+plural(a.un.length,'waiting creator')+' · '+plural(a.strikes.length,'risk')+' · '+plural(strikes.length,'logged strike')+'</p>'+
 [['EOD roadblocks',blocks.map(x=>x.text+' · '+ago(x.at))],['Agreed actions',tasks.map(x=>x.task+' · '+(x.done?'Done':x.due||'Undated'))],['Strike history',strikes.map(x=>x.date+' · '+x.trig)],['Waiting on a reply',a.un.map(x=>x.creator+' · '+wait(x.waitingMin))]].map(([title,list])=>'<h3>'+title+'</h3>'+(list.length?'<ul>'+list.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'<p class="hint">No records found</p>')).join('')+
 '<a href="#ops/team" class="lk">Review commitments →</a></details>';
}
function auditPrep(c){
 const week=lastWeek(),lw=c.lastWeek?.start===week.from?c.lastWeek:null;
 const note=opsObj('reviewNotes')['week'+c.id+week.from];
 const metric=n=>n==null?'Unavailable':fmtN(n);
 const scores=c.coachNames.map(n=>{
  const a=fullAudit(c,n,'lw'),measured=a.all.filter(x=>x.state!=='na');
  const pct=measured.length>=a.minimum?Math.round(100*measured.reduce((s,x)=>s+(x.state==='ok'?1:x.state==='warn'?0.5:0),0)/measured.length)+'%':'Grade withheld';
  return n+' · '+pct+' · '+measured.length+' of '+a.all.length+' measured';
 });
 const evidence=(c.bottlenecks?.evidence||[]).filter(x=>!x.stale).slice(0,5);
 const text=['# '+c.name+' · '+week.from+' through '+week.to+' CT',
  'Launchpoint · '+(c.scannedAt?coachesTime(c.scannedAt):'Check unavailable'),
  'Last week · '+metric(lw?.posts)+' posts · '+metric(lw?.views)+' views · CPM '+(lw?.cpm==null?'Unavailable':money(lw.cpm)),
  'Campaign to date · '+metric(c.viewsAllTime)+' views · CPM '+(c.cpmAllTime==null?'Unavailable':money(c.cpmAllTime)),
  '## SOP · last week plus current checks',...scores,
  '## Last commitments',note||'No commitments recorded',
  '## Talking points',...evidence.map(x=>'- '+x.source+' · '+x.text),
  '- Which commitments are still open? Who owns the next step and when is it due?'].join('\n');
 return '<details class="card"><summary>Weekly audit prep · internal only</summary><p>Review before copying to a private Notion page. Includes internal CPM.</p><textarea id="auditPrep" aria-label="Audit draft" rows="12">'+esc(text)+'</textarea>'+copyBtn('auditPrep','Copy for Notion')+'<p>New commitments</p>'+ota('reviewNotes.week'+c.id+addDay(week.from,7),'Owner, deliverable and deadline',3)+'</details>';
}
function diagnosis(c){
 const data=c.cpmBreakdown;
 if(!data)return '<p class="hint">CPM breakdown unavailable until the next post sync.</p>';
 return '<details class="card"><summary>CPM changes · last two completed weeks</summary><p class="hint">Launchpoint posts for the active roster · current coach attribution · '+esc(data.start)+' through '+esc(data.end)+' CT · '+ago(c.scannedAt)+'</p>'+
 Object.entries(data.rows).map(([group,list])=>{
 const largest=list.find(x=>x.delta>0);
 return '<details><summary>'+esc(group)+' · '+list.length+'</summary>'+
 (largest?'<p>Seeing a '+money(largest.delta)+' CPM increase for '+esc(largest.name)+'. Hypothesis only · spend grew faster than views, or views fell. Test by comparing spend and reach in both weeks.</p>':'')+
 '<div class="tw"><table><thead><tr><th>Group</th><th>Prior CPM</th><th>Last week</th><th>Change</th></tr></thead><tbody>'+list.map(x=>'<tr><td>'+esc(x.name)+'</td>'+[x.before,x.after,x.delta].map(n=>'<td>'+(n==null?'Unavailable':money(n))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></details>';
 }).join('')+'<a class="lk" href="#'+esc(c.id)+'/caudit">Audit evidence →</a> · <a class="lk" href="#'+esc(c.id)+'/fmtviews">Format views →</a></details>';
}
