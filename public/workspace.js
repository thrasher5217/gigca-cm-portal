const areas=[['today','Today','today'],['inbox','Inbox','chat'],['campaigns','Campaigns','camp'],['creators','Creators','people'],['audits','Team','people'],['formats','Formats','film'],['portfolio','Business','shield'],['health','System','gear']];
const sections={
 today:[['today','Priorities'],['ops/highlights','Checklist'],['calendar','Calendar'],['ops/eod','EOD']],
 inbox:[['inbox','Inbox'],['capcut/videos','Video reviews'],['coaches','Coaches server'],['slack','Slack & DMs']],
 creators:[['creators','Progress'],['creators/all/all','Roster'],['capcut/apps','Applications'],['capcut/warm','Warm-ups'],['creators/all/missed','Missed posts'],['capcut/cuts','Cuts'],['capcut/mass','Mass message'],['capcut/offboard','Offboarding']],
 audits:[['audits','Weekly audits'],['ops/team','Strikes & actions'],['reports','EOD reports']],
 portfolio:[['portfolio','My campaigns'],['portfolio/company','Company'],['ops/total','Total operations'],['ops-queue','Ops queue'],['ops/money','Payouts'],['ops/clients','Clients'],['ops/approvals','Approvals']],
 health:[['health','System health'],['settings','Settings'],['ops/playbook','Playbook']]
};
function areaFor(v,sub){
 const path=v+(sub?'/'+sub:'');
 return Object.keys(sections).find(k=>sections[k].some(([u])=>u===path))||(CAMPS.includes(v)?'campaigns':v==='ops'?'today':v);
}
function barFor(v,sub){
 const group=areaFor(v,sub),links=sections[group]||[];
 return '<div class="areaBar">'+links.map(([u,l])=>'<a href="#'+u+'" '+(u===v+(sub?'/'+sub:'')?'aria-current="page"':'')+'>'+l+'</a>').join('')+'<a class="sopLink" href="#ops/playbook">SOP ↗</a></div>';
}
const filters=()=>new URLSearchParams(location.hash.split('?')[1]);
function updateFilter(changes){
 const p=filters();for(const [k,v] of Object.entries(changes))v?p.set(k,v):p.delete(k);
 window.history.replaceState(null,'',location.hash.split('?')[0]+(p.size?'?'+p:''));
 render();
}
function pop(content){
 const d=document.createElement('dialog');d.className='workDialog';
 d.innerHTML='<form method="dialog"><button aria-label="Close" style="float:right">×</button></form>'+content;
 document.body.append(d);d.onclose=()=>d.remove();d.showModal();return d;
}
async function palette(){
 const d=pop('<input autofocus type="search" aria-label="Search workspace" placeholder="Search campaigns, creators, coaches, formats…" style="width:80%"><div class="results"></div>');
 const entries=[...VIEWS,...Object.values(sections).flat()].map(([u,l])=>[l,u]);
 const q=d.querySelector('input'),list=d.querySelector('.results');
 function show(){
  const term=q.value.toLowerCase();
  list.innerHTML=entries.filter(([l])=>l.toLowerCase().includes(term)).slice(0,30).map(([l,u])=>'<a href="#'+esc(u)+'">'+esc(l)+'</a>').join('')||'No matches';
 }
 q.oninput=show;list.onclick=()=>d.close();q.onkeydown=e=>{if(e.key==='Enter')list.querySelector('a')?.click();if(e.key==='ArrowDown'){e.preventDefault();list.querySelector('a')?.focus()}};
 q.focus();show();
 try{
  const s=await fetch('api/views/creators').then(r=>r.json());
  for(const c of s.campaigns){
   for(const x of c.creators||[])entries.push([x.name+' · '+c.name,'creators/'+c.id+'/all?q='+encodeURIComponent(x.name)]);
   for(const n of new Set((c.creators||[]).map(x=>x.coach).filter(Boolean)))entries.push([n+' · '+c.name,c.id+'/coach:'+encodeURIComponent(n)]);
  }
  const f=await fetch('api/views/formats').then(r=>r.json());
  for(const c of Object.values(f.formats?.campaigns||{}))for(const x of c.formats||[])entries.push([x.name+' · '+c.name,'formats?q='+encodeURIComponent(x.name)]);
  show();
 }catch{list.insertAdjacentHTML('beforeend','<p>Search data unavailable.</p>')}
}
document.addEventListener('keydown',e=>{
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();if(!document.querySelector('dialog[open]'))palette()}
 if(e.target.matches('.seg span[role=button]')&&['Enter',' '].includes(e.key)){e.preventDefault();e.target.click()}
});
function scheduleView(events,tags={}){
 const map=new Map();
 for(const e of events){
  const title=e.title.replace(/\s*\(clone\)/ig,'').trim().replace(/\s+/g,' '),key=title.toLowerCase()+'|'+Date.parse(e.start);
  const type=tags[hh(key)]||(/audit/i.test(title)?'Audit':/office hours/i.test(title)?'Office hours':/onboard/i.test(title)?'Onboarding':/internal|team sync|standup|ops poc/i.test(title)?'Internal':/booking|open slot|available/i.test(title)?'Slot':'Client');
  if(!map.has(key)||e.link&&!map.get(key).link)map.set(key,{...e,title,type,ref:hh(key)});
 }
 const all=[...map.values()].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
 return all.map(e=>({...e,conflict:e.type!=='Slot'&&all.some(x=>x!==e&&x.type!=='Slot'&&Date.parse(x.start)<Date.parse(e.end)&&Date.parse(e.start)<Date.parse(x.end))}));
}
function eventLabels(events){
 const row=e=>'<div class="bar"><span>'+esc(fmtWhen(e))+' · '+esc(e.title)+'</span>'+(e.conflict?'<b class="red">Conflict</b>':'')+'<select aria-label="Event category" data-event-type="'+e.ref+'">'+['Client','Audit','Internal','Office hours','Onboarding','Slot'].map(t=>'<option '+(t===e.type?'selected':'')+'>'+t+'</option>').join('')+'</select></div>';
 return '<details class="card"><summary>Calendar tags · '+events.filter(e=>e.conflict).length+' conflicting events</summary>'+events.filter(e=>e.type!=='Slot').map(row).join('')+'<details><summary>Open slots</summary>'+events.filter(e=>e.type==='Slot').map(row).join('')+'</details></details>';
}
function comparison(){
 return '<div class="tw"><table class="compare"><thead><tr>'+['Campaign','Status','7d CPM / target','WoW CPM','Budget used','Posts / daily goal','Coach risks','Applications','Waiting','Updated'].map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+S.campaigns.map(c=>{
 const f=campaignDetail.read(c.id).finance,rows=c.creators||[],age=c.scannedAt;
 const known=rows.length&&rows.every(x=>Number.isFinite(x.postsToday)),names=c.coachNames||[];
 const risk=names.map(n=>fullAudit(c,n)).filter(a=>a.all.filter(x=>x.state!=='na').length>=a.minimum);
 return '<tr><td><a class="lk" href="#'+esc(c.id)+'">'+esc(c.name)+'</a>'+coachFlag(c.id)+'</td>'+[
 c.paused?'Paused':c.id==='yri'?'Not linked':!age?'Unavailable':Date.now()-Date.parse(age)>86400000?'Stale':'Active',
 (c.cpm==null?'Unavailable':money(c.cpm))+' / '+(c.targetCpm?money(c.targetCpm):'Unknown'),
 c.trend==null?'Unavailable':(c.trend>0?'+':'')+c.trend+'%',
 f?.monthly&&!f.budgetShared&&f.spend!=null?Math.round(100*f.spend/f.monthly)+'%':'Unavailable',
 known?rows.reduce((n,x)=>n+x.postsToday,0)+' / '+rows.reduce((n,x)=>n+(x.expectedPerDay||c.expectedPerDay),0):'Unknown',
 risk.length?risk.filter(a=>a.strikes.length).length+' of '+risk.length:'Unmeasured',appsOf(c.id)?.pending??'Unknown',waitingOn(c).length,age?ago(age):'Unknown'].map(t=>'<td>'+esc(String(t))+'</td>').join('')+'</tr>';
 }).join('')+'</tbody></table></div>';
}
function relayState(f){
 if(/archive|do not create|retired|banned|under construction/i.test([f.status,f.notionStatus].join(' ')))return 'archived';
 if(f.setupIssues?.length)return 'issues';
 if(f.shownInApp===true&&(f.setupComplete||f.delivered>0))return 'live';
 if(f.shownInApp===false)return 'hidden';
 return f.setupComplete===false&&!f.delivered?'issues':'unknown';
}
function videoReview(v,c){
 const format=S.formats?.campaigns?.[c.id]?.formats?.find(f=>f.name?.trim().toLowerCase()===v.title?.trim().toLowerCase());
 const state=format?relayState(format):'unknown';
 return '<p class="'+(state==='live'?'grn':state==='archived'?'red':'amb')+'">'+(state==='archived'?'Do not approve · archived':state==='live'?'Live format':'Verify format before approval · '+state)+'</p>'+
 (v.videoUrl&&/^https:\/\//.test(v.videoUrl)?'<video controls preload="none" style="max-width:100%" src="'+esc(v.videoUrl)+'"></video>':'<small>Video unavailable here · review in source</small>')+'<p>'+esc(v.caption||'Caption unavailable')+'</p><div class="bar">'+['Format allowed','Hook & brief','Caption','Disclosure'].map(l=>'<label><input type="checkbox"> '+l+'</label>').join('')+'</div>';
}
function weeklyTeam(){
 return '<p>Weekly audit deadline · Sunday 11:59 PM ET</p><div class="cards">'+S.campaigns.map(c=>{
 const a=S.campaignAudits?.[c.id],calls=scheduleView(S.calendar?.week||[],opsObj('eventTypes')).filter(e=>e.type==='Audit'&&e.title.toLowerCase().includes(c.name.toLowerCase()));
 return '<article class="card"><h3>'+esc(c.name)+'</h3><p>'+(c.paused?'Paused':a?.generatedAt?'Updated '+ago(a.generatedAt):'No audit loaded')+' · '+(calls[0]?esc(fmtWhen(calls[0])):'Call not found')+'</p><a class="lk" href="#'+esc(c.id)+'/caudit">Campaign audit →</a> · <a class="lk" href="#'+esc(c.id)+'/summary">Coach evidence →</a>'+(/^https:\/\/(www\.)?notion\.(so|site)\//.test(a?.url)?'<a href="'+esc(a.url)+'">Notion ↗</a>':'')+'<details><summary>Last week’s commitments</summary>'+ota('reviewNotes.week'+c.id+lastWeek().from,'Agreed follow-ups',3)+'</details></article>';
 }).join('')+'</div>';
}
function reportWeek(rows,data){
 loadAttendance();const a=ATT.data;
 if(!a?.days||ATT.error)return '<p>Attendance unavailable</p>';
 const holidays=String(opsObj('holidayDates').days||'').split(/[,\s]+/);
 return '<details><summary>Holidays to skip</summary>'+oin('holidayDates.days','YYYY-MM-DD, YYYY-MM-DD')+'</details><div class="tw"><table><thead><tr><th>Coach</th>'+a.days.map(d=>'<th>'+esc(d.slice(5))+'</th>').join('')+'</tr></thead><tbody>'+a.rows.filter(m=>!S.campaigns.some(c=>c.paused&&m.campaign===c.name)&&(!EOD.campaign||m.campaign===EOD.campaign)).map(m=>'<tr><th>'+esc(m.name)+' · '+esc(m.campaign)+'</th>'+m.counts.map((n,i)=>{
 const d=a.days[i],key=hh([m.name,m.campaign,d].join('|')),status=holidays.includes(d)?'Holiday':opsObj('reviewNotes')[key]||(n?'Received':m.partial||!a.covered.includes(d)?'Unknown':'Missing');
 return '<td><button class="'+(status==='Missing'?'red':status==='Late'?'amb':status==='Received'?'grn':'')+'" data-att-status="'+key+'" data-review="'+esc(JSON.stringify([m.name,m.campaign,d]))+'" >'+esc(status)+'</button></td>';
 }).join('')+'</tr>').join('')+'</tbody></table></div>';
}
function enhanceWorkspace(v,sub){
 drawRoster();
 for(const button of document.querySelectorAll('#view [data-anchor]')){
  const input=button.closest('.item')?.querySelector('textarea'),anchor=button.dataset.anchor;
  if(!input||input.disabled||!anchor)continue;
  if(inboxDrafts.has(anchor))input.value=inboxDrafts.get(anchor);
  input.oninput=()=>inboxDrafts.set(anchor,input.value);
 }
 if(v==='inbox')$('.triList [aria-current]')?.scrollIntoView({block:'nearest'});
 for(const el of document.querySelectorAll('#view .seg span[data-fmf],#view .seg>span[class]')){el.setAttribute('role','button');el.tabIndex=0}
 for(const el of document.querySelectorAll('#view textarea:not([aria-label]),#view input:not([aria-label]),#view select:not([aria-label])')){
 if(!el.labels?.length)el.setAttribute('aria-label',el.placeholder||el.title||el.closest('article,.card,.item')?.querySelector('h2,h3,b')?.textContent||el.id||el.type);
 }
 if(v==='settings'){
 const labels=['Campaigns','People','Targets and rules','Automations','Notifications','Connections'];
 const k=labels.indexOf(sub)<0?0:labels.indexOf(sub);
 let index=0;
 for(const child of [...$('#view').children].slice(1)){
 if(child.querySelector('#ruleForm')){child.hidden=![1,2].includes(k);child.open=true;
 const form=child.querySelector('#ruleForm');
 for(const part of form.children){
  if(part.matches('.pri,template'))continue;
  part.hidden=part.matches('p:first-child,.tw')?k!==2:k!==1;
 }
 continue}
 if(child.tagName==='H2')index=/Text alerts/.test(child.textContent)?4:/Ask Opswork|Tech support/.test(child.textContent)?5:3;
 child.hidden=index!==k;
 }
 $('#view .areaBar').insertAdjacentHTML('afterend','<div class="areaBar">'+labels.map((l,i)=>'<a href="#settings/'+encodeURIComponent(l)+'" '+(i===k?'aria-current="page"':'')+'>'+l+'</a>').join('')+'</div>');
 if(k===5)$('#view .areaBar + .areaBar').insertAdjacentHTML('afterend',
  '<section class="card"><h3>Discord draft voice</h3><p>'+(voiceGuide?'Using your custom guide in this tab.':'Using Ty’s built-in style for creator and coach replies.')+'</p><div class="actions"><button id="changeVoiceGuide">Choose a guide for this tab</button>'+(voiceGuide?'<button id="resetVoiceGuide">Use default</button>':'')+'</div></section>');
 if(k===2)$('#view').insertAdjacentHTML('beforeend',policyLog());
 if(k===3)$('#view').insertAdjacentHTML('beforeend',systemHealth());
 }
 if(v==='ops'&&sub==='clients'&&filters().get('review')!=='urgent'){
 const options=[...new Set(S.slack.map(m=>m.channel).filter(Boolean))];
 $('#view .areaBar').insertAdjacentHTML('afterend','<div class="bar"><select id="knownSlack" aria-label="Known Slack channels">'+options.map(x=>'<option>'+esc(x)+'</option>').join('')+'</select><button id="configureClient" '+(!options.length?'disabled':'')+'>Set up Slack client</button></div>');
 }
 if(v==='ops'&&sub==='team')for(const el of document.querySelectorAll('[data-opstrikefrom]')){
 const key=hh(etDate(Date.now())+el.dataset.opstrikefrom);
 el.parentElement.dataset.review=JSON.stringify(el.dataset.opstrikefrom.split('|'));
 el.insertAdjacentHTML('afterend','<button data-decision="'+key+'">Excused</button><button data-decision="'+key+'">Not a strike</button><small>'+esc(opsObj('reviewNotes')[key]||'')+'</small>');
 }
}
document.addEventListener('click',e=>{
 const b=e.target;
 if(b.dataset.attStatus){
 const value=prompt('Late, Excused or Auto to restore source status','Excused');
 if(!['Late','Excused','Auto'].includes(value))return;
 const [who,name,day]=JSON.parse(b.dataset.review);
 const campaign=S.campaigns.find(c=>c.name===name)?.id||name;
 const note=prompt('Reason for changing attendance on '+day);
 if(!note?.trim())return;
 saveReview(b.dataset.attStatus,who,campaign,'Attendance '+day+' · previously '+b.textContent,value,note,value==='Auto'?'':value);
 }
 if(b.dataset.decision){
  const note=prompt('Review note');if(!note?.trim())return;
  const [who,campaign,...basis]=JSON.parse(b.parentElement.dataset.review);
  saveReview(b.dataset.decision,who,campaign,basis.join('|'),b.textContent,note,b.textContent+' · '+note);
 }
 if(b.id==='configureClient'){
 const match=$('#knownSlack').value,name=prompt('Client name for '+match);
 if(!name||!match)return;
 opsArr('clients').push({id:oid(),name,match,camp:'',cm:false});opsSave('clients');render();
 }
});
document.addEventListener('input',e=>{
 const key=e.target.dataset.segment;
 if(!key)return;
 segmentTemplates[key]=e.target.value;
 const g=MMG.find(g=>g.k===key);
 for(const r of mmGroups(camp('capcut'))[key]){
  const t=document.querySelector('[data-mmtext="'+CSS.escape(String(r.x.id))+'"]');
  if(t&&!t.disabled)t.value=mmText(g,r);
 }
});
function campaignLead(c){
 const issue=c.bottlenecks?.evidence?.find(x=>!x.stale),n=coachRequests(c.id).length;
 return '<div class="card"><strong>What changed</strong><p>'+(c.trend==null?'Weekly CPM comparison unavailable':Math.abs(c.trend)+'% '+(c.trend<0?'lower':c.trend>0?'higher':'change in')+' CPM vs previous completed week')+' · '+plural(n,'coach request')+'</p><strong>Why</strong><p>'+esc(issue?.text||'No verified explanation yet.')+'</p><strong>Next step</strong> · <a class="lk" href="#'+esc(c.id)+(n?'/inbox">Review coach requests':c.paused?'/caudit">Review pause history':'/summary">Review coach evidence')+' →</a></div>';
}

function saveReview(key,who,campaign,basis,outcome,note,label){
 const notes=opsObj('reviewNotes');
 notes[key]=label;
 notes['decision_'+key]={ref:oid(),who,campaign,basis,outcome,note};
 opsSave('reviewNotes');render();
}
