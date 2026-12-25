function cutoffReached(c,now=new Date()){
  return now.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:c.zone||'America/Chicago'})>=(c.cutoff||'20:00');
}
function warmDays(c,x){
  const channel=chInfo(c,x);
  const dates=[snow(x.channelId),Date.parse(channel?.warmAt)].filter(Number.isFinite);
  return dates.length?Math.max(1,1+Math.floor((Date.now()-Math.max(...dates))/86400000)):null;
}
function measure(c,a,tf){
  a.minimum=c.minimum||8;
  for(const k of a.all){
    const posting=['posted','volume','idle','warm','first'].includes(k.k);
    let missing='';
    if(!a.cr.length&&posting)missing='No creator data';
    if(c.paused)missing='Paused';
    else if(tf==='today'&&!cutoffReached(c)&&['posted','volume'].includes(k.k))missing='Before cutoff';
    else if(['median','reply','checkins','contact','quiet'].includes(k.k)&&!S.sample&&
      !(Date.parse(c.discordScannedAt)>Date.now()-10800000))missing='Audit stale';
    if(missing)Object.assign(k,{state:'na',strike:null,v:missing,detail:missing,items:[]});
  }
  a.bad=a.all.filter(k=>k.state==='bad').length;
  a.warn=a.all.filter(k=>k.state==='warn').length;
  a.strikes=a.all.filter(k=>k.strike&&k.state!=='na').map(k=>k.strike);
  return a;
}
function policyForm(){
 const row=p=>`<div class="bar" data-person>${['name','lpId','discordId','aliases'].map(k=>`<input aria-label="${k}" placeholder="${({name:'Name',lpId:'Launchpoint ID',discordId:'Discord ID',aliases:'Aliases, comma separated'})[k]}" value="${esc(k==='aliases'?p.aliases?.join(', '):p[k])}">`).join('')}<button type="button" data-drop-person>Remove mapping</button></div>`;
 return `<details class="card"><summary>Campaign rules and coach identities</summary><form id="ruleForm">
   <p>Leave targets blank for the CRM contract and leadership’s $4 stretch goal. Cutoff uses local campaign time. Coverage is the minimum measured out of 11.</p>
   <div class="tw"><table><thead><tr><th>Campaign</th><th>Target $</th><th>Stretch $</th><th>Cutoff</th><th>Time zone</th><th>Coverage</th></tr></thead>
   <tbody>${CAMPS.map(id=>{const p=S.settings?.rules?.[id]||{};return `<tr data-policy="${id}"><th>${esc(NAMES[id])}</th>${[['target','number',''],['stretch','number',''],['cutoff','time','20:00'],['zone','text','America/Chicago'],['minimum','number',8]].map(([k,type,v])=>`<td><input aria-label="${id} ${k}" name="${k}" type="${type}" value="${esc(p[k]??v)}" ${type==='number'?'min="0.01" step="any" style="width:80px"':''}></td>`).join('')}</tr>`}).join('')}</tbody></table></div>
   <h2>Merge coach identities</h2><p>Use a verified ID and list known aliases. Changes apply to reports only and leave original records intact.</p>
   <div id="peopleRows">${(S.settings?.people||[]).map(row).join('')}</div>
   <template id="personTemplate">${row({})}</template><button type="button" id="addPerson">Add person</button>
   <button class="pri">Save rules and mappings</button></form></details>`;
}
if(typeof document!=='undefined'){
 document.addEventListener('click',e=>{
   if(e.target.id==='addPerson')document.getElementById('peopleRows').append(document.getElementById('personTemplate').content.cloneNode(true));
   if(e.target.hasAttribute('data-drop-person'))e.target.closest('[data-person]').remove();
 });
 document.addEventListener('submit',async e=>{
   if(e.target.id!=='ruleForm')return;
   e.preventDefault();
   const rules={},people=[];
   for(const row of e.target.querySelectorAll('[data-policy]')){
     rules[row.dataset.policy]=Object.fromEntries([...row.querySelectorAll('input')].map(x=>[x.name,x.type==='number'?x.value===''?null:x.valueAsNumber:x.value]));
   }
   for(const row of e.target.querySelectorAll('[data-person]')){
     const [name,lpId,discordId,list]=[...row.querySelectorAll('input')].map(x=>x.value.trim());
     if(!name||(!lpId&&!discordId))return toast('Include a name and one verified ID');
     people.push({name,lpId,discordId,aliases:list.split(',').map(x=>x.trim()).filter(Boolean)});
   }
   if(!live)return toast('Sample only');
   try{
     const res=await fetch('api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rules,people})});
     if(!res.ok)throw Error();
     await load();toast('Rules and identities saved');
   }catch{toast('Check IDs, duplicate aliases, dates and thresholds')}
 });
}
if(typeof module!=='undefined')module.exports={cutoffReached};
