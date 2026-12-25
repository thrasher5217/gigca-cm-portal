let rosterRows=[];
function rosterView(rows){
 const p=filters(),q=p.get('q')||'',sort=p.get('sort')||'flags',groups=new Map();
 for(const r of rows){
  const k=r.x.discordUserId?'d'+r.x.discordUserId:r.x.id?'l'+r.x.id:r;
  if(!groups.has(k))groups.set(k,[]);
  groups.get(k).push(r);
 }
 rosterRows=[...groups.values()].filter(g=>g.some(({x,c})=>[x.name,x.handle,x.coach,c.name].join(' ').toLowerCase().includes(q.toLowerCase())));
 const value=g=>sort==='cpm'?g[0].x.cpm??-1:sort==='posts'?g[0].x.postsToday??-1:g[0].f.length;
 rosterRows.sort((a,b)=>sort==='name'?String(a[0].x.name).localeCompare(b[0].x.name):value(b)-value(a));
 const saved=opsObj('triage').views||[];
 return '<div class="bar"><input type="search" id="rosterQ" aria-label="Search roster" value="'+esc(q)+'" placeholder="Name, handle or coach"><select id="rosterSort" aria-label="Sort roster">'+[['flags','Most flags'],['name','Name'],['posts','Posts today'],['cpm','Highest CPM']].map(([k,l])=>'<option value="'+k+'" '+(k===sort?'selected':'')+'>'+l+'</option>').join('')+'</select><button id="saveRoster">Save view</button>'+saved.filter(x=>/^#creators\//.test(x.url)).map(x=>'<a class="lk" href="'+esc(x.url)+'">'+esc(x.name)+'</a>').join('')+'<span>'+plural(rosterRows.length,'person')+'</span></div><div id="rosterWindow"><div class="rosterLine"><strong>Creator</strong><strong>Campaigns</strong><strong>Primary status</strong><strong>Next step</strong></div><div id="rosterBody"></div></div>';
}
function drawRoster(){
 const root=$('#rosterWindow');if(!root)return;
 const start=Math.max(0,Math.floor(root.scrollTop/76)-4),end=Math.min(rosterRows.length,start+24);
 $('#rosterBody').innerHTML='<div style="height:'+start*76+'px"></div>'+rosterRows.slice(start,end).map((g,i)=>{
 const {x,c,f}=g[0],flag=f.find(v=>v.c==='red')||f[0];
 const action={cut:'Review evidence',missed:'Check in',idle3:'Escalate',warming:'Check warm-up',nodiscord:'Verify channel',scale:'Review offer'};
 return '<button class="rosterLine" data-person-index="'+(start+i)+'"><b>'+esc(x.name)+'</b><span>'+esc(g.map(r=>r.c.name).join(', '))+'</span><span class="'+(flag?.c||'hint')+'">'+esc(c.paused?'Paused':flag?.t||'No current flag')+'</span><span>'+esc(c.paused?'On hold':action[flag?.k]||'Review details')+' →</span></button>';
 }).join('')+'<div style="height:'+Math.max(0,rosterRows.length-end)*76+'px"></div>';
 root.onscroll=()=>{if(Math.abs(Math.max(0,Math.floor(root.scrollTop/76)-4)-start)>2)drawRoster()};
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-person-index]');
 if(b){
 const g=rosterRows[b.dataset.personIndex];
 const d=pop('<h2>'+esc(g[0].x.name)+'</h2>'+g.map(({c,x,f})=>'<h3>'+esc(c.name)+' · '+esc(x.coach)+'</h3><p>'+esc(/^\d+$/.test(x.handle)?x.discordHandle||'Handle unavailable':x.handle||'')+'</p><p>7d CPM '+(x.cpm==null?'Unavailable':money(x.cpm))+' · All time '+(x.cpmAllTime==null?'Unavailable':money(x.cpmAllTime))+'</p><p>Posts today '+(x.postsToday??'—')+' · Yesterday '+(x.postsYesterday??'—')+' · 7 days '+(x.posts7d??'—')+'</p>'+ (x.accounts||[]).map(a=>'<span class="tag">'+esc(a.platform)+'</span>').join(' ')+'<ul>'+f.map(v=>'<li>'+esc(v.t)+'</li>').join('')+'</ul><a class="lk" href="#'+esc(c.id)+'/posts">Campaign posts →</a>').join(''));
 d.classList.add('sidePanel');
 }
 if(e.target.id==='saveRoster'){const name=prompt('Name this view');if(!name)return;const s=opsObj('triage');s.views=[{name,url:location.hash},...(s.views||[])].slice(0,10);opsSave('triage');render()}
});
document.addEventListener('change',e=>{
 const t=e.target;
 if(t.id==='rosterSort')updateFilter({sort:t.value});
 if(t.dataset.eventType){opsObj('eventTypes')[t.dataset.eventType]=t.value;opsSave('eventTypes');render()}
});
document.addEventListener('input',e=>{
 if(e.target.id!=='rosterQ')return;
 const t=e.target,i=t.selectionStart;updateFilter({q:t.value});$('#rosterQ').focus();$('#rosterQ').setSelectionRange(i,i);
});
