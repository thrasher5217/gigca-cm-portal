function formatBoard(){
 const now=Date.now(),current=etWeek(now),previous=filters().get('week')==='previous';
 const week=previous?addDay(current,-7):current;
 return '<div class="bar"><h2>Notion format quota</h2><a class="lk" href="#formats">This week</a><a class="lk" href="#formats?week=previous">Last week</a></div>'+
 '<p class="hint">'+week+' through '+addDay(week,6)+' ET · 10 publications per campaign · manual Notion verification</p><div class="progressGrid">'+S.campaigns.map(c=>{
  const {row,state,count:n,goal}=campaignRules.quotaResult(S.policyEvents||[],c,week,etDate(now));
  const detail=state==='Final count needed'?'Last count was taken before week-end. Verify the full week in Notion.':
   !previous&&!c.paused&&n!=null&&n<10?'Pace target today · '+goal+' of 10. '+(10-n)+' remaining this week.':'';
  return '<article class="card"><div class="bar"><b>'+esc(c.name)+'</b><span class="sp"></span><strong>'+(n??'—')+' / 10</strong></div>'+
   (n!=null?'<progress style="width:100%" max="10" value="'+Math.min(n,10)+'" aria-label="Published formats"></progress>':'')+
   '<p class="'+(state==='Goal met'||state==='On pace'?'grn':state.startsWith('Miss')?'red':state==='Behind pace'?'amb':'hint')+'">'+state+' · '+esc(row?.owner||S.settings?.cms?.[c.id]||'Owner unknown')+'</p>'+
   (detail?'<p class="hint">'+detail+'</p>':'')+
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
   const proof=weeklyAudit.proof(e.proof);
   const result=proof?'<a class="lk" target="_blank" rel="noopener noreferrer" href="'+esc(proof)+'">Review proof ↗</a>':'';
   const source=(followSuggestions.sharedSource(e.source)||/^https:\/\/(?:[\w-]+\.)?notion\.(?:so|site|com)\//i.test(e.source))?'<a class="lk" target="_blank" rel="noopener" href="'+esc(e.source)+'">Source ↗</a>':'';
   return '<article style="overflow-wrap:anywhere;border-top:1px solid var(--line);padding:12px 0"><small>'+esc([coachesTime(e.at),e.actor,NAMES[e.campaign]||e.campaign,decisionTypes[e.kind]].filter(Boolean).join(' · '))+'</small><div><b>'+esc(e.title)+'</b></div>'+
    (e.rules?'<p>'+esc(ruleLabel(e.rules))+'</p>':'')+'<div class="hint">'+esc(e.note||'No review note')+'</div>'+source+result+'</article>';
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
const ruleLists=new Map();
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-more-rules],[data-prev-rules]');
 if(!b)return;
 const page=ruleLists.get(b.dataset.moreRules||b.dataset.prevRules);
 if(!page)return;
 page.offset=Math.max(0,page.offset+(b.dataset.moreRules?20:-20));
 const root=b.closest('.ruleRows');
 root.querySelector('[data-rule-page]').innerHTML=page.items.slice(page.offset,page.offset+20).map(page.renderRow).join('');
 root.querySelector('[data-more-rules]').hidden=page.offset+20>=page.items.length;
 root.querySelector('[data-prev-rules]').hidden=!page.offset;
 root.querySelector('summary').focus();
});
function ruleResults(c,r,baseline){
 if(c.paused)return '<p>Campaign paused. No posting or removal checks.</p>';
 const comparing=baseline!==undefined;
 const {rows,formats,unknown,measured}=campaignRules.preview(c,r,baseline);
 const changed=rows.filter(x=>x.changed),review=rows.filter(x=>x.review);
 const label=x=>x?x.max+'/day'+(x.review?' · Removal review':''):'No limits';
 const list=(title,items,renderRow)=>{
  if(!items.length)return '';
  const key=c.id+'-'+comparing+'-'+title;
  ruleLists.set(key,{items,renderRow,offset:0});
  return '<details class="ruleRows"><summary>'+esc(title)+' · '+items.length+'</summary>'+
   '<div data-rule-page>'+items.slice(0,20).map(renderRow).join('')+'</div>'+
   (items.length>20?'<button type="button" hidden data-prev-rules="'+esc(key)+'">Previous 20</button><button type="button" data-more-rules="'+esc(key)+'">Next 20</button>':'')+'</details>';
 };
 const creator=x=>'<article><b>'+esc(x.name)+'</b> · '+esc(x.coach||'Coach unknown')+
  '<br>'+(x.max?money(x.cpm)+' CPM · '+(comparing?label(x.before)+' → ':'')+label(x):'CPM unavailable')+'</article>';
 const format=f=>'<article><b>'+esc(f.name)+'</b> · '+f.videos+' runs<br>Best single-platform post · '+
  (f.peak==null?'Views unavailable':f.peak.toLocaleString('en-US')+' views')+'</article>';
 return '<p>'+esc(ruleLabel(r))+'</p>'+
  (rows.length?'<p>'+[5,3,1].map(n=>rows.filter(x=>x.max===n).length+' at '+n+'/day').join(' · ')+' · '+rows.filter(x=>!x.max).length+' unmeasured</p>':'<p>No eligible roster available.</p>')+
  (comparing?'<p data-rule-diff>'+plural(changed.length,'creator')+' with a changed limit or review status on the selected date.</p>'+list('Changed creators',changed,creator):'')+
  list('Removal review',review,creator)+list('All eligible creators',rows,creator)+
  (!r.breakout?'<p class="hint">Set a single-platform breakout threshold to evaluate repeat formats.</p>':
   !measured?'<p class="hint">Format history unavailable.</p>':
   '<p>All-time format history · '+formats.length+' below threshold · '+unknown.length+' with incomplete view data after '+r.runs+'+ runs</p>'+
   list('Stop using',formats,format)+list('Check missing views',unknown,format));
}
function rulesPanel(c){
 const today=etDate(Date.now()),events=S.policyEvents||[];
 const r=campaignRules.active(events,c.id,today);
 const dates=[...new Set(events.filter(e=>e.kind==='rules'&&e.campaign===c.id).map(e=>e.date))].sort();
 const active=dates.filter(d=>d<=today).at(-1),next=dates.find(d=>d>today);
 const status=active?'Effective '+active+' ET':r?'Campaign defaults':'No rules configured';
 return '<details class="card" data-rule-panel="'+esc(c.id)+'"><summary>Campaign rules · preview only</summary><p class="hint">'+esc(status)+' · Launchpoint '+(c.scannedAt?ago(c.scannedAt):'Unknown age')+' · No automatic changes or removals</p>'+
 (r?ruleResults(c,r):'')+' <button data-rules="'+esc(c.id)+'">Preview new rules</button>'+
 (next?'<p>Next change · '+esc(next)+' ET <button data-rules="'+esc(c.id)+'" data-effective="'+esc(next)+'">Review scheduled rules</button></p>':'')+'</details>';
}
function editPolicy(b){
 const c=camp(b.dataset.quota||b.dataset.rules),week=b.dataset.week,version=S.policyEvents?.length||0;
 const past=campaignRules.quota(S.policyEvents||[],c.id,week);
 const finalCount=week&&week<etWeek(Date.now());
 const effective=b.dataset.effective||etDate(Date.now());
 const r=campaignRules.active(S.policyEvents||[],c.id,effective)||campaignRules.defaults;
 const field=(name,label,type,value,options='required')=>'<label>'+label+' <input name="'+name+'" type="'+type+'" value="'+esc(String(value??''))+'" '+options+'></label>';
 const d=pop('<h2>'+esc(c.name)+' · '+(week?'Notion count for '+week:'Rules preview')+'</h2><form class="policyEditor">'+
 (week?(finalCount?'<p>Verify all publications through '+addDay(week,6)+' ET. Saving records the final count. A miss requires a separate review.</p>':'')+field('owner','CM','text',past?.owner||S.settings?.cms?.[c.id])+field('count','Published','number',past?.count,'required min="0" max="10000"')+field('source','Notion evidence','url',past?.source)+'<button type="button" data-find-pages>Find Notion pages</button>':
 field('date','Effective date (ET)','date',effective)+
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
  if(!valid||!v.date||!Number.isFinite(Date.parse(v.date))){
   preview.textContent='Check the effective date, CPM thresholds and run counts.';return null;
  }
  const compareDate=b.dataset.effective===v.date?addDay(v.date,-1):v.date;
  const baseline=campaignRules.active(S.policyEvents||[],c.id,compareDate);
  preview.innerHTML='<p class="hint">Compared with rules on '+esc(compareDate)+' ET using the current roster · Launchpoint '+(c.scannedAt?ago(c.scannedAt):'sync time unknown')+'</p>'+ruleResults(c,rules,baseline);
  return {...base,kind:'rules',date:v.date,rules};
 }
 f.oninput=e=>{if(e.target.name!=='note')read()};read();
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
 const same=n=>String(n||'').trim().toLowerCase()===a.name.trim().toLowerCase();
 const blocks=(c.bottlenecks?.evidence||[]).filter(x=>x.source==='Coach EOD'&&same(x.coach));
 const tasks=weeklyAudit.commitments(opsArr('actions').filter(x=>same(x.owner)),S.ops?.originalDeadlines||[],c.id,lastWeek(),etDate(Date.now()),true);
 const strikes=opsArr('strikes').filter(x=>same(x.who)&&x.camp===c.id&&!x.void).sort((x,y)=>String(y.date).localeCompare(String(x.date)));
 const count=strikes.filter(x=>x.date?.startsWith(etMonth(Date.now()))).length;
 const score=scoreOf(a),unknown=a.tf==='lw'&&!weeklyAudit.period(c,lastWeek());
 const key=c.id+'-'+hh(a.name),show=document.querySelector('[data-coach-prep]')?.dataset.coachPrep===key&&document.querySelector('[data-coach-prep]').open;
 const link=(url,label)=>url?' <a class="lk" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+label+' ↗</a>':'';
 const section=(name,items)=>'<h3>'+esc(name)+'</h3>'+(items.length?items.slice(0,20).map(s=>'<article>'+s+'</article>').join('')+(items.length>20?'<p>Showing 20 of '+items.length+'</p>':''):'<p class="hint">No records found</p>');
 const fields=[['median','Median reply'],['checkins','Check-ins'],['volume','Post volume'],['cpm','Pod CPM']];
 const when=t=>t?ago(t):'unavailable';
 return '<details class="card auditWorkspace" data-coach-prep="'+esc(key)+'" '+(show?'open':'')+'><summary>Coach 1:1 prep · '+esc(a.name)+' · '+plural(tasks.filter(x=>!x.done).length,'open commitment')+'</summary>'+
  '<p class="hint">'+esc(a.tfLabel)+' · Launchpoint '+when(c.scannedAt)+' · Discord audit '+when(c.discordScannedAt)+' · Team '+when(S.ops?.updatedAt)+'</p>'+
  '<div class="bar"><b>'+(unknown||score.score==null?'Grade withheld':score.score+'% SOP')+'</b><span>'+score.graded+' of '+a.all.length+' measured</span><span>'+plural(count,'logged strike')+' this month</span></div>'+
  '<div class="miniStrip">'+fields.map(([k,label])=>{
   const check=a.all.find(x=>x.k===k);
   return '<div><small>'+label+'</small><br><b>'+esc(unknown||!check||check.state==='na'?'Unavailable':check.v)+'</b></div>';
  }).join('')+'</div>'+
  section('Commitments · ET',tasks.map(t=>'<b>'+esc(t.task)+'</b> · '+esc(t.deadline)+'<br>'+esc(t.status+(t.late?' · After original deadline':''))+taskEvidence(t)))+
  section('Waiting for a reply',a.un.map(x=>esc(x.creator||x.channel)+' · '+esc(Number.isFinite(x.waitingMin)?wait(x.waitingMin):'Time unknown')+link(msgUrl(c,x),'Conversation')))+
  section('EOD roadblocks',blocks.map(x=>esc(x.text)+' · '+when(x.at)+(x.stale?' · Older report':'')+link(msgUrl({id:'coaches'},{channelId:x.channel,messageId:x.id}),'EOD')))+
  section('SOP risks to review',unknown?[]:a.strikes.map(x=>esc(x)))+
  section('Logged strikes',strikes.map(x=>esc([x.date,x.trig,x.step].filter(Boolean).join(' · '))))+
  '<a href="#ops/team" class="lk">Review commitments →</a></details>';
}
function taskProof(a,i){
 const url=weeklyAudit.proof(a.proof);
 return '<details><summary>'+(url?'Proof attached':a.proof?'Check proof link':'Add proof')+'</summary>'+
  '<label>Result link '+oin('actions.'+i+'.proof','https://…','190px','url')+'</label>'+
  (url?' <a class="lk" target="_blank" rel="noopener noreferrer" href="'+esc(url)+'">Review ↗</a>':'<small>Use a Discord, Slack, Notion, Drive, Launchpoint or post link.</small>')+'</details>';
}
function taskEvidence(t){
 const links=[['Source',followSuggestions.sharedSource(t.source)&&t.source],['Proof',t.proof]];
 return links.filter(([,url])=>url).map(([label,url])=>' <a class="lk" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+label+' ↗</a>').join('');
}
const weeklyDrafts=new Map(),expandedAudits=new Set();
function auditPrep(c){
 const week=lastWeek(),lw=weeklyAudit.period(c,week),id=c.id+'-'+week.from;
 const note=opsObj('reviewNotes')['week'+c.id+week.from];
 const nextKey='week'+c.id+addDay(week.from,7);
 const tasks=weeklyAudit.commitments(opsArr('actions'),S.ops?.originalDeadlines||[],c.id,week,etDate(Date.now()));
 const open=tasks.filter(t=>!t.done),missing=tasks.filter(t=>t.done&&!t.proof);
 const when=t=>t?coachesTime(t):'Time unavailable';
 const plain=s=>String(s||'').replace(/[\r\n]+/g,' ').replace(/[<>[\]!*_\\]/g,'\\$&');
 const labels=['Posts','Views','CPM'];
 const metrics=[
  [lw?.posts,lw?.prevPosts,c.postsAllTime],
  [lw?.views,lw?.prevViews,c.viewsAllTime],
  [lw?.cpm,lw?.prevCpm,c.cpmAllTime]
 ].map(([current,prior,total],i)=>{
  const show=n=>Number.isFinite(n)?i===2?money(n):n.toLocaleString('en-US'):'Unavailable';
  return [labels[i],show(current),weeklyAudit.change(current,prior,i===2?'$':'')||'Unavailable',show(total)];
 });
 const scores=c.coachNames.map(n=>{
  const a=fullAudit(c,n,'lw'),s=scoreOf(a);
  const grade=c.paused?'Paused':!lw||s.score==null?'Grade withheld':s.score+'%';
  const risks=a.all.filter(k=>['warn','bad'].includes(k.state)).map(k=>k.label+' · '+k.v);
  return plain(n)+' · '+grade+' · '+s.graded+' of '+a.all.length+' measured'+(lw&&risks.length?' · '+plain(risks.join(' / ')):'');
 });
 const evidence=(c.bottlenecks?.evidence||[]).filter(x=>!x.stale).slice(0,5);
 const taskLines=tasks.map(t=>'- '+plain(t.owner)+' · '+plain(t.task)+' · '+t.deadline+' · '+t.status+
  (t.doneAt?' '+t.doneAt:'')+(t.late?' · After original deadline':'')+
  (followSuggestions.sharedSource(t.source)&&!/[<>]/.test(t.source)?' · Source <'+t.source+'>':'')+(t.proof?' · Proof <'+t.proof+'>':''));
 const prompts=open.slice(0,3).map(t=>'- '+plain(t.owner)+', what is blocking “'+plain(t.task)+'”? Confirm the next delivery date.');
 if(missing.length)prompts.push('- Request proof for '+plural(missing.length,'completed task')+'.');
 if(Number.isFinite(lw?.cpm)&&c.targetCpm>0&&lw.cpm>c.targetCpm)prompts.push('- CPM exceeded target by '+money(lw.cpm-c.targetCpm)+'. Which format or creator should we test next?');
 const quota=campaignRules.quotaResult(S.policyEvents||[],c,week.from,etDate(Date.now()));
 const owner=quota.row?.owner||S.settings?.cms?.[c.id]||'Owner unknown';
 const source=weeklyAudit.proof(quota.row?.source);
 const quotaLine=quota.state+' · '+(quota.count??'—')+'/10 · '+owner+' · '+(quota.recorded?'Recorded '+quota.recorded+' ET':'No verification date');
 if(quota.state==='Final count needed'||quota.state==='Unverified')prompts.push('- Verify the full week’s publication count in Notion with '+plain(owner)+'.');
 if(quota.state.startsWith('Miss'))prompts.push('- Review the '+(10-quota.count)+' missing formats with '+plain(owner)+' and document the CM decision.');
 const drivers=cpmDiagnosis.audit(c.cpmBreakdown,week,lw);
 const activeRules=campaignRules.active(S.policyEvents||[],c.id,etDate(Date.now()));
 const checks=campaignRules.preview(c,activeRules);
 const formatNotes=c.paused?['Campaign paused.']:!activeRules?.breakout?['Breakout threshold unset.']:
  !checks.measured?['Format history unavailable.']:[
   'All-time · '+activeRules.runs+'+ runs · '+activeRules.breakout.toLocaleString('en-US')+' views required on one platform',
   checks.formats.length+' below threshold · '+checks.unknown.length+' with incomplete evidence',
   ...checks.formats.slice(0,10).map(f=>'- '+plain(f.name)+' · '+f.videos+' runs · best post '+f.peak.toLocaleString('en-US')+' views'),
   ...(checks.formats.length>10?['See campaign rules for the remaining formats.']:[])];
 if(checks.formats.length)prompts.push('- Which replacement formats will we test for the '+checks.formats.length+' below threshold?');
 const diagnosisLines=drivers.issue?[drivers.issue]:drivers.items.flatMap(x=>[
  '- '+x.kind+' · '+plain(x.actual),'  - Hypothesis · '+plain(x.hypothesis),'  - Test · '+plain(x.test),
  ...x.links.map(([label,url])=>'  - '+label+' <'+url+'>')]);
 const text=['# '+plain(c.name)+' · '+week.from+' through '+week.to+' CT','Internal only · Contains internal CPM',
  '## Performance','Launchpoint posts · '+when(c.scannedAt),
  'Campaign-to-date CPM · '+plain(c.cpmSource||'Launchpoint')+' · '+when(c.cpmAt||c.scannedAt),
  '| Metric | Last week | Change vs prior week | To date |','| --- | --- | --- | --- |',...metrics.map(r=>'| '+r.join(' | ')+' |'),
  '## CPM drivers · Launchpoint · '+when(c.scannedAt),...(drivers.items?['Format and platform explain the same CPM change. Do not add them together.']:[]),...diagnosisLines,
  '## Format quota · Monday through Sunday ET',plain(quotaLine),...(source?['Notion <'+source+'>']:[]),
  '## Current format review · Launchpoint · '+when(c.scannedAt),...formatNotes,
  '## SOP · last week plus current checks','Discord audit · '+when(c.discordScannedAt),
  ...(scores.length?scores.map(s=>'- '+s):['No coach records available.']),
  '## Last commitments · deadlines in ET',note||'No written commitments recorded.',
  'Team tracker · '+when(S.ops?.updatedAt),...(taskLines.length?taskLines:['No matching tasks.']),
  '## Current observations',...(c.bottlenecks?.partial?['Coverage incomplete.']:[]),
  ...(evidence.length?evidence.map(x=>'- '+plain([x.source,x.coach,when(x.at)].filter(Boolean).join(' · '))+' · '+plain(x.text)):['No recent evidence found.']),
  '## Talking points',...prompts,'- Who owns the next step and when is it due?'].join('\n');
 const draft=weeklyDrafts.get(id);
 const existing=document.querySelector('[data-audit-week]');
 const isOpen=existing?.dataset.auditWeek===id?existing.open:expandedAudits.has(id);
 const table='<div class="tw"><table><thead><tr><th>Metric</th><th>Last week</th><th>Change</th><th>To date</th></tr></thead><tbody>'+metrics.map(r=>'<tr>'+r.map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
 return '<details class="card auditWorkspace" data-audit-week="'+esc(id)+'" '+(isOpen?'open':'')+'><summary>Weekly audit · '+week.from+' – '+week.to+' CT · '+open.length+' open · '+missing.length+' need proof</summary>'+
  '<p class="hint">Launchpoint · '+esc(when(c.scannedAt))+' · Change vs prior week · To-date CPM updated '+esc(when(c.cpmAt||c.scannedAt))+'</p>'+table+
  '<p data-audit-quota>Formats · '+esc(quotaLine)+(source?' <a class="lk" href="'+esc(source)+'" target="_blank" rel="noopener noreferrer">Notion ↗</a>':'')+' <button class="sm" data-quota="'+esc(c.id)+'" data-week="'+week.from+'">Verify count</button></p>'+
  '<p class="hint">'+esc(drivers.issue||drivers.items[0].actual)+' <a class="lk" href="#'+esc(c.id)+'/insights">CPM details →</a></p>'+
  '<h3>Last commitments</h3><p style="white-space:pre-wrap">'+esc(note||'No written commitments recorded.')+'</p>'+
  '<p class="hint">Team · '+esc(when(S.ops?.updatedAt))+' · Last week and unresolved earlier tasks · Dates in ET</p>'+
  tasks.slice(0,25).map(t=>'<article><b>'+esc(t.owner)+'</b> · '+esc(t.task)+'<br><span class="'+(t.status==='Overdue'?'red':t.done&&!t.proof?'amb':'hint')+'">'+esc(t.status+(t.doneAt?' '+t.doneAt:'')+(t.late?' · Late':''))+'</span> · '+esc(t.deadline)+taskEvidence(t)+'</article>').join('')+
  (!tasks.length?'<p>No matching tasks.</p>':tasks.length>25?'<p>Showing the first 25. All tasks are in the draft.</p>':'')+
  '<a class="lk" href="#ops/team">Update tasks and proof →</a><h3>New commitments</h3>'+ota('reviewNotes.'+nextKey,'Owner, deliverable and deadline',3)+
  '<h3>Internal audit draft</h3><p class="hint">Contains internal CPM. Use only in private Notion pages. Edits stay in this tab until reload. New commitments are appended on export.</p>'+
  '<p class="amb" data-audit-notice>'+(draft&&draft.base!==text?'Evidence has changed. Rebuild to update your edited draft.':'')+'</p>'+
  '<textarea id="auditPrep" aria-label="Audit draft" rows="12">'+esc(draft?.value??text)+'</textarea>'+
  '<div class="bar"><button data-audit-export="copy">Copy for Notion</button><button data-audit-export="file">Download Markdown</button><button data-audit-export="reset">Rebuild from evidence</button></div></details>';
}
document.addEventListener('toggle',e=>{
 const id=e.target.dataset?.auditWeek;
 if(id&&e.target.isConnected){if(e.target.open)expandedAudits.add(id);else expandedAudits.delete(id)}
},true);
document.addEventListener('input',e=>{
 if(e.target.id!=='auditPrep')return;
 const id=e.target.closest('[data-audit-week]').dataset.auditWeek;
 weeklyDrafts.set(id,{base:weeklyDrafts.get(id)?.base??e.target.defaultValue,value:e.target.value});
});
document.addEventListener('click',async e=>{
 const mode=e.target.dataset.auditExport;
 if(!mode)return;
 const panel=e.target.closest('[data-audit-week]'),id=panel.dataset.auditWeek;
 if(mode==='reset'){
  if(weeklyDrafts.has(id)&&!confirm('Replace this edited draft with the current evidence?'))return;
  weeklyDrafts.delete(id);expandedAudits.add(id);render();return;
 }
 const body=panel.querySelector('#auditPrep').value.trim(),next=panel.querySelector('[data-o]').value.trim();
 if(!body)return toast('The draft is empty.');
 const text=body+(next?'\n\n## New commitments\n'+next:'');
 if(mode==='copy')return toast(await copy(text)?'Copied internal audit':'Copy failed. Download Markdown instead.');
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));
 a.download='internal-audit-'+id+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
});
const diagnosisState=new Map();
function diagnosis(c){
 const d=c.cpmBreakdown,issue=cpmDiagnosis.status(d,lastWeek());
 const state=diagnosisState.get(c.id)||{kind:'Creator',offset:0};
 const open=document.getElementById('diagnosis-'+c.id)?.open;
 const heading=issue?'CPM diagnosis · comparison unavailable':'CPM diagnosis · '+cpmDiagnosis.signed(d.change)+' vs prior week';
 return '<details class="card diagnosis" id="diagnosis-'+esc(c.id)+'" data-diagnose="'+esc(c.id)+'" '+(open?'open':'')+'><summary>'+esc(heading)+'</summary>'+
  '<p class="hint">Launchpoint posts · active contracts at sync · current coach assignments · '+(c.scannedAt?esc(coachesTime(c.scannedAt)):'Sync time unknown')+'</p>'+
  (issue?'<p>'+esc(issue)+'</p>':'<div data-comparison>'+diagnosisBody(c,state)+'</div>')+
  '<div class="bar"><a class="lk" href="#'+esc(c.id)+'/caudit">Campaign audit →</a><a class="lk" href="#'+esc(c.id)+'/fmtviews">Format views →</a></div></details>';
}
function diagnosisBody(c,state){
 const d=c.cpmBreakdown,{amount,signed,dimensions}=cpmDiagnosis;
 const {kind}=state,list=d.rows[kind],limit=12;
 const offset=Math.min(state.offset,Math.max(0,Math.floor((list.length-1)/limit)*limit));
 const lead=cpmDiagnosis.leader(d,kind),finding=cpmDiagnosis.insight(lead);
 const max=Math.max(.000001,Math.abs(list[0]?.impact||0));
 const priorLabel=d.start+' – '+addDay(d.boundary,-1),currentLabel=d.boundary+' – '+d.end;
 const values=(x,total,label)=>{
  const link=cpmDiagnosis.postLink(x.url);
  const views=x.views.toLocaleString('en-US'),share=(100*x.views/total.views).toFixed(1);
  return '<div><b>'+esc(label)+'</b><br>'+(x.posts?amount(x.spend/100)+' earned · '+views+' views ('+share+'%)<br>CPM '+amount(x.rate)+' · '+plural(x.posts,'platform post'):'No posts')+
   (link?'<br><a class="lk" href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">Example post ↗</a>':'')+'</div>';
 };
 return '<div class="diagnosisPair">'+[priorLabel,currentLabel].map((label,i)=>{
  const w=i?d.current:d.prior;
  return '<div><small>'+esc(label)+' CT</small><h3>'+amount(w.rate)+' CPM</h3><span class="hint">'+amount(w.spend/100)+' earned · '+w.views.toLocaleString('en-US')+' views</span></div>';
 }).join('')+'</div><div class="bar" role="group" aria-label="Break down CPM by">'+dimensions.map(k=>'<button class="sm" data-dim="'+k+'" aria-pressed="'+(k===kind)+'">'+k+'</button>').join('')+'</div>'+
 (finding?'<div class="diagnosisNote"><b>'+esc(finding.actual)+'</b><p>Hypothesis · '+esc(finding.hypothesis)+'</p><p>Test · '+esc(finding.test)+'</p><button class="sm" data-show-impact="'+list.indexOf(lead)+'">See evidence</button></div>':'<p>No measured change in this breakdown.</p>')+
 '<p class="hint">Ranked by impact on campaign CPM. Each tab explains the same total change. Expand a row to see its evidence.</p>'+
 list.slice(offset,offset+limit).map((row,i)=>{
  const cls=row.impact>=.005?'red':row.impact<=-.005?'grn':'hint';
  const split=row.rateEffect==null?'A separate rate and volume comparison requires views in both weeks.':'Own CPM change contributed '+signed(row.rateEffect)+' · View volume contributed '+signed(row.mixEffect);
  return '<details class="diagnosisRow" data-impact="'+(offset+i)+'"><summary><span>'+esc(row.name)+'</span><span class="impactTrack" aria-hidden="true"><i class="'+cls+'" style="width:'+Math.min(100,100*Math.abs(row.impact)/max)+'%"></i></span><strong class="'+cls+'">'+signed(row.impact)+'</strong></summary>'+
   '<div class="diagnosisPair">'+values(row.prior,d.prior,'Prior week')+values(row.current,d.current,'Last week')+'</div><p class="hint">'+esc(split)+'</p></details>';
 }).join('')+
 (list.length>limit?'<div class="bar"><button data-impact-page="'+(offset-limit)+'" '+(offset?'':'disabled')+'>Previous</button><span>'+(offset+1)+'–'+Math.min(offset+limit,list.length)+' of '+list.length+'</span><button data-impact-page="'+(offset+limit)+'" '+(offset+limit>=list.length?'disabled':'')+'>Next</button></div>':'')+
 '<details><summary>How this is calculated</summary><p>CPM is creator earnings divided by views, multiplied by 1,000. For each group, subtract the cost of its additional views at the prior campaign CPM from its change in earnings. Divide by last week’s total campaign views in thousands. This includes groups that entered or left. Values round independently.</p></details>';
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-dim],[data-impact-page],[data-show-impact]');
 const root=b?.closest('[data-diagnose]');
 if(!root)return;
 const c=camp(root.dataset.diagnose),state=diagnosisState.get(c.id)||{kind:'Creator',offset:0};
 const index=Number(b.dataset.showImpact);
 if(b.dataset.dim){state.kind=b.dataset.dim;state.offset=0}
 else state.offset=Number.isInteger(index)?Math.floor(index/12)*12:Math.max(0,Number(b.dataset.impactPage));
 diagnosisState.set(c.id,state);
 root.querySelector('[data-comparison]').innerHTML=diagnosisBody(c,state);
 if(Number.isInteger(index)){
  const row=root.querySelector('[data-impact="'+index+'"]');
  if(row){row.open=true;row.querySelector('summary').focus()}
 }else root.querySelector(b.dataset.dim?'[aria-pressed=true]':'.diagnosisRow summary')?.focus({preventScroll:!!b.dataset.dim});
});

function teamReviewPanel(){
 const mode=filters().get('review');
 const labels={overdue:'Overdue',due:'Due today',proofNeeded:'Needs proof',strikes:'3+ strikes'};
 if(!Object.hasOwn(labels,mode))return '';
 const today=etDate(Date.now()),groups=weeklyAudit.teamReview(OPS,today);
 const rows=groups[mode];
 const campaign=id=>id?esc(ON(id)):'Operations';
 const taskCard=({task:t,index:i})=>{
  const link=followSuggestions.sharedSource(t.source)?
   '<a class="lk" href="'+esc(t.source)+'" target="_blank" rel="noopener noreferrer">Source ↗</a>':'';
  return '<article class="card"><div class="bar"><b>'+esc(t.owner||'Unassigned')+'</b><span class="hint">'+campaign(t.camp)+'</span>'+link+'</div>'+
   '<p>'+esc(t.task||'Missing task')+'</p>'+
   '<div class="bar">'+(t.done?'<span>Completed · '+(t.doneAt?esc(coachesTime(t.doneAt)):'Time unavailable')+'</span>':
   '<label>Due (ET) '+oin('actions.'+i+'.due','','','date')+'</label>')+ock('actions.'+i+'.done','Done')+'</div>'+
   taskProof(t,i)+'</article>';
 };
 const strikeCard=({name,records})=>'<article class="card"><b>'+esc(name)+' · '+plural(records.length,'strike')+'</b>'+
  records.map(s=>'<p><small>'+esc(s.date)+' · '+campaign(s.camp)+'</small><br>'+esc(s.trig||'Trigger not recorded')+
   '<br><span class="hint">'+esc(s.step||'Action step not recorded')+'</span></p>').join('')+'</article>';
 return '<section class="teamReview"><div class="bar"><h2>Team follow-ups</h2><a class="lk" href="#ops/team">Full Team page →</a></div>'+
  '<p class="hint">Team log · '+(S.ops?.updatedAt?esc(coachesTime(S.ops.updatedAt)):'Update time unavailable')+' · '+today+' ET</p>'+
  '<div class="bar reviewLinks" role="navigation" aria-label="Team reviews">'+Object.entries(labels).map(([key,label])=>
   '<a class="lk" href="#ops/team?review='+key+'" '+(mode===key?'aria-current="page"':'')+'>'+label+' · '+groups[key].length+'</a>').join('')+'</div>'+
  '<p class="hint">'+({overdue:'Oldest deadlines first. Add proof before marking done or return to Needs proof.',due:'Open commitments due today in Eastern time.',proofNeeded:'Completed tasks without a supported result link.',strikes:'Current month across all campaigns. Overturned strikes are excluded. Review the records before escalating.'})[mode]+'</p>'+
  (rows.length?rows.map(mode==='strikes'?strikeCard:taskCard).join(''):'<p>No matching records in the Team log.</p>')+'</section>';
}
