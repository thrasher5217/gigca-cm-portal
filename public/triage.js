function triageKind(text,kind){
 const t=String(text||'').trim();
 if(/^(?:eod|end.of.day)\b/i.test(t)||kind==='eod')return 'Reports';
 if(kind==='bot'||/^🎬\s*<@!?\d+>\s+submitted\b/i.test(t)&&!/[?？]/.test(t))return 'Bots';
 if(/^(?:sounds good|just replied|thank you|thanks|got it|ok(?:ay)?|done|on it)[.! 🙏👍]*$/i.test(t))return 'FYI';
 return /[?？]|\b(?:please|help|blocked|need you|thoughts|let me know)\b/i.test(t)?'Questions':kind==='update'?'FYI':'Direct';
}
const inboxDrafts=new Map();
let triageRows=[],undoItem,inboxCounts={};
function visibleBody(text){
 return String(text||'').split('\n').filter(line=>!/^🎬\s*<@!?\d+>\s+submitted\b/i.test(line)||/[?？]/.test(line)).join('\n').trim()||String(text||'');
}
function inboxView(){
 const query=filters(),mode=query.get('show')||'Needs me',now=Date.now(),state=opsObj('triage'),rows=[];
 const clients=waitingClient(),matched=new Set(clients.map(m=>m.key));
 function add(m,source,key,url,person,body,at,c){
  if(!at&&Number.isFinite(m.waitingMin))at=now-m.waitingMin*60000;
  const kind=triageKind(body,m.kind),id=hh(source+'|'+(m.authorId||person||key)+'|'+(m.channelId||m.channel||c?.id||''));
  const due=source==='Clients'&&at?slaDue(at):source==='Creators'&&at?at+15*H:null;
  const actionable=!['Bots','Reports','FYI'].includes(kind)&&!m.answered&&!(source==='Coaches'&&S.coaches?.replied?.[m.messageId]);
  rows.push({m,source,key,url,person,body,at,c,kind,id,due,actionable});
 }
 for(const m of clients)add(m,'Clients',m.key,slackUrl(m.url),clientById(m.client)?.name,m.text,m.at);
 for(const m of S.slack)if(!matched.has(slKey(m)))add(m,'Slack',slKey(m),slackUrl(m.url),m.from,m.text,Date.parse(m.lastAt));
 for(const m of S.dms||[])add(m,'DMs',dmKey(m),dmUrl(m),m.from,m.text,Date.parse(m.lastAt));
 for(const m of S.coachItems||[])if(sendOf({id:'coaches'},m)?.status!=='done')add(m,'Coaches',coKey(m),null,m.from,m.text,Date.parse(m.lastAt));
 for(const c of S.campaigns)for(const m of (MINE.includes(c.id)?replyQueue(c).filter(m=>!m.nr):c.tagged||[])){
  add(m,MINE.includes(c.id)?'Creators':'Tags',unKey(m),msgUrl(c,m),m.creator||m.name||m.from||m.channel,visibleBody(m.message),Date.parse(m.startAt||m.lastAt),c);
 }
 const groups=new Map(),waiting=new Map();inboxCounts={};
 for(const r of rows.sort((a,b)=>a.at-b.at)){
  const snooze=state[r.id]?.until>now;
  if(!snooze&&r.actionable&&!waiting.has(r.id)){waiting.set(r.id,true);inboxCounts[r.source]=(inboxCounts[r.source]||0)+1}
  if(mode==='Snoozed'?!snooze:snooze||(mode==='Needs me'?!r.actionable:mode!==r.kind&&mode!==r.source))continue;
  if(!groups.has(r.id))groups.set(r.id,[]);
  groups.get(r.id).push(r);
 }
 triageRows=[...groups.values()].sort((a,b)=>(a[0].due||Infinity)-(b[0].due||Infinity));
 const i=Math.max(0,triageRows.findIndex(g=>g[0].id===query.get('item'))),g=triageRows[i],r=g?.at(-1),page=Math.floor(i/40);
 const link=(k,id='')=>'#inbox?show='+encodeURIComponent(k)+'&item='+encodeURIComponent(id);
 const actions=['Needs me','Questions','Clients','Creators','Coaches','Tags','DMs','Slack','Reports','Bots','FYI','Snoozed'];
 const clock=x=>x.due?'<b class="'+(x.due<now?'red':'amb')+'">'+(x.due<now?'Overdue by ':'Due in ')+wait(Math.abs(x.due-now)/60000)+'</b>':x.at?ago(x.at):'Time unknown';
 const fmt=x=>messageMarkup(x.body||'Attachment or update');
 return '<div class="bar"><select id="triMode" aria-label="Inbox filter">'+actions.map(k=>'<option '+(k===mode?'selected':'')+'>'+k+'</option>').join('')+'</select><b>'+plural(groups.size,'conversation')+'</b><span class="hint">J / K to move · E to mark read</span>'+(undoItem?'<button id="triUndo">Undo read</button>':'')+'</div>'+
 (!r?'<div class="empty">No matches in the available feeds. <a href="#health">Check coverage</a></div>':
 '<div class="tri"><div class="triList">'+triageRows.slice(page*40,page*40+40).map((a,j)=>{
 const x=a.at(-1);return '<a href="'+link(mode,x.id)+'" '+(a===g?'aria-current="true"':'')+'><b>'+esc(x.person||x.source)+'</b> '+(a.length>1?'× '+a.length:'')+'<small>'+esc(x.source)+' · '+clock(a[0])+' '+esc(state[x.id]?.owner||'')+'</small><span>'+fmt(x)+'</span></a>';
 }).join('')+[page-1,page+1].map(p=>triageRows[p*40]?'<a href="'+link(mode,triageRows[p*40][0].id)+'">'+(p<page?'Previous':'Next')+'</a>':'').join('')+'</div>'+
 '<article class="card"><div class="bar"><b>'+esc(r.person||r.source)+'</b>'+clock(g[0])+'</div>'+
 g.slice(-15,-1).map((x,i)=>'<p>'+fmt(x)+(followSuggestions.tasks(x.body).length?' <button class="sm" data-follow-prior="'+i+'">Follow up</button>':'')+'</p>').join('')+
 (r.source==='Coaches'?coachMessageRow(r.m):r.source==='Creators'?replyItem(r.c,r.m,r.body):'<p class="quote">'+fmt(r)+'</p>'+(r.url?'<a class="lk" target="_blank" rel="noopener" href="'+esc(r.url)+'">Reply in source ↗</a>':r.source==='Clients'?'<a href="#ops/clients">Review client log →</a>':'<span class="hint">Open the original channel to reply</span>'))+
 attachmentPreview(r.m)+'<div class="bar">'+(r.key&&r.source!=='Clients'?'<button class="red" id="triRead">Mark read</button>':'')+'<button id="triLater">'+(mode==='Snoozed'?'Wake now':'Snooze 1h')+'</button><button id="followUp">Follow up</button><button id="triAssign">'+esc(state[r.id]?.owner||'Assign')+'</button><button id="triSave">Save reply</button><button id="triUse">Use saved reply</button></div></article></div>');
}
function activeGroup(){return triageRows.find(g=>g[0].id===filters().get('item'))||triageRows[0]}
document.addEventListener('change',e=>{if(e.target.id==='triMode')location.hash='inbox?show='+encodeURIComponent(e.target.value)});
document.addEventListener('keydown',e=>{
 if(route().v!=='inbox'||e.metaKey||e.ctrlKey||e.altKey||e.target.closest('input,textarea,select,dialog,[contenteditable]'))return;
 if(e.key==='e')$('#triRead')?.click();
 if(['j','k'].includes(e.key)){
  const g=triageRows[triageRows.indexOf(activeGroup())+(e.key==='j'?1:-1)];
  if(g)updateFilter({item:g[0].id});
 }
});
document.addEventListener('click',async e=>{
 if(!e.target.id?.startsWith('tri')||route().v!=='inbox')return;
 const action=e.target.id,r=activeGroup()?.at(-1),s=opsObj('triage');
 if(action==='triUndo'&&undoItem){const item=undoItem;undoItem=null;return markRead(item.key,item.source,false)}
 if(!r)return;
 if(action==='triRead'){undoItem={key:r.key,source:r.source};return markRead(r.key,r.source,true)}
 const item=s[r.id]||={};
 if(action==='triLater')item.until=item.until>Date.now()?0:Date.now()+H;
 else if(action==='triAssign'){const owner=prompt('Owner (blank to clear)',item.owner||'');if(owner===null)return;item.owner=owner.slice(0,70)}
 else if(action==='triSave'){const t=prompt('Save a reusable reply',$('.tri textarea')?.value||'');if(!t)return;s.replies=[t,...(s.replies||[])].slice(0,20)}
 else if(action==='triUse'){
  const d=pop('<h2>Saved replies</h2>'+(s.replies||[]).map((t,i)=>'<button data-reply-index="'+i+'">'+esc(t)+'</button>').join(''));
  d.onclick=async ev=>{const i=ev.target.dataset.replyIndex;if(i==null)return;if(activeGroup()?.at(-1)?.key!==r.key){d.close();return toast('Conversation changed. Select the reply again.')}const box=$('.tri textarea');if(box){box.value=s.replies[i];box.dispatchEvent(new Event('input',{bubbles:true}))}else await navigator.clipboard.writeText(s.replies[i]);d.close()};return;
 }else return;
 opsSave('triage');render();
});
function messageMarkup(text){
 return esc(text).replace(/&lt;@!?([A-Z0-9]+)(?:\|([^&<>]+))?&gt;/g,(_,id,label)=>{
  const known=S.campaigns.flatMap(c=>c.creators||[]).find(x=>x.discordUserId===id)?.name||
    S.settings?.people?.find(x=>x.discordId===id)?.name;
  return '@'+(known?esc(known):label||'member');
 }).replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>');
}
function attachmentPreview(m){
 const urls=[...(Array.isArray(m.attachments)?m.attachments.map(x=>x?.url||x):[]),...String(m.text||m.message||'').match(/https:\/\/[^\s<>]+/g)||[]];
 return urls.filter(u=>/^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\/attachments\//.test(u)).slice(0,4).map(u=>{
 const src=esc(u);
 return /\.(png|jpe?g|gif|webp)(\?|$)/i.test(u)?'<img loading="lazy" alt="Message attachment" referrerpolicy="no-referrer" style="max-width:100%;max-height:260px" src="'+src+'">':'<a class="lk" href="'+src+'" target="_blank" rel="noopener noreferrer">Attachment ↗</a>';
 }).join('');
}
