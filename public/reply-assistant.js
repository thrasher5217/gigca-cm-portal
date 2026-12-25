const pendingDrafts=new Set();
function draftButton(c,m){
 const guildId=c.id==='coaches'?S.coaches?.guildId||GUILD.coaches:c.guildId||GUILD[c.id];
 if(![guildId,m.channelId,m.messageId].every(x=>/^\d{15,22}$/.test(x)))return '';
 const dest={guildId,channelId:m.channelId,campaign:c.id,replyItem:m.messageId};
 const key=JSON.stringify(dest);
 return '<button type="button" class="sm" data-voice="'+esc(key)+'" '+(pendingDrafts.has(key)?'disabled':'')+'>'+(pendingDrafts.has(key)?'Drafting…':'Draft in my voice')+'</button>';
}
async function getVoiceDraft(discord){
 let r=await fetch('api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({discord})});
 const job=await r.json();
 if(r.status!==202)throw Error(job.error||'Opswork is unavailable');
 const until=Date.now()+180000;
 while(Date.now()<until){
  await new Promise(resolve=>setTimeout(resolve,1800));
  r=await fetch('api/ask/'+encodeURIComponent(job.id),{cache:'no-store'});
  if(r.status===202)continue;
  const result=await r.json();
  if(!r.ok||!result.answer)throw Error(result.error||'Draft expired. Refresh and try again.');
  if(/@everyone|@here|<@/i.test(result.answer))throw Error('Draft included an unverified mention. Please write this reply manually.');
  return (/^\d{15,22}$/.test(result.author)?'<@'+result.author+'> ':'')+result.answer;
 }
 throw Error('Draft timed out');
}
async function proposeReply(button){
 const key=button.dataset.voice,box=button.closest('.item')?.querySelector('textarea');
 if(!box||box.disabled||pendingDrafts.has(key))return;
 const original=box.value;
 pendingDrafts.add(key);button.disabled=true;button.textContent='Drafting…';
 try{
  const draft=await getVoiceDraft(JSON.parse(key));
  const locate=()=>[...document.querySelectorAll('[data-voice]')].find(b=>b.dataset.voice===key)?.closest('.item')?.querySelector('textarea');
  const t=locate();
  if(!t||t.disabled)return toast('Conversation changed. Refresh and draft again.');
  if(t.value!==original||original.trim()){
   if(!confirm('Replace the current reply with this draft?\n\n'+draft))return;
  }
  t.value=draft;t.dispatchEvent(new Event('input',{bubbles:true}));t.focus();
  toast('Draft ready. Review the wording and recipient before sending.');
 }catch(err){toast(err.message||'Draft unavailable')}
 finally{
  pendingDrafts.delete(key);
  for(const b of document.querySelectorAll('[data-voice]'))if(b.dataset.voice===key){b.disabled=false;b.textContent='Draft in my voice'}
 }
}
function followUp(r=activeGroup()?.at(-1)){
 if(!r)return;
 const link=r.source==='Coaches'?msgUrl({id:'coaches',guildId:S.coaches?.guildId||GUILD.coaches},r.m):r.url;
 const d=pop('<h2>Review follow-up</h2><p>'+esc(r.person||r.source)+'</p><form id="followForm"><label>Commitment<textarea required maxlength="500" name="task"></textarea></label><label>Owner<input name="owner" required maxlength="80"></label><label>Due date (ET)<input type="date" name="due" required></label><label>Source link<input type="url" required name="source" value="'+esc(link||'')+'"></label><button class="pri">Approve and save</button></form>');
 const f=d.querySelector('#followForm');f.elements.task.value=String(r.body||'').slice(0,500);f.elements.owner.value=opsObj('triage')[r.id]?.owner||'Ty';
 f.onsubmit=async e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(f));
  if(!data.owner.trim()||!data.task.trim()||!/^https:\/\/(?:discord\.com\/channels\/|calendar\.google\.com\/calendar\/|(?:[\w-]+\.)*slack\.com\/)/.test(data.source))return toast('Enter the task, owner and Discord, Slack or Calendar source.');
  const button=f.querySelector('button');button.disabled=true;
  try{
   const response=await fetch('api/follow-up',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,camp:r.c?.id||CAMPS.find(k=>NAMES[k]===r.m.category)||''})});
   if(!response.ok)throw Error();
   d.close();toast('Saved under Team → Strikes & actions');await load();
  }catch{button.disabled=false;toast('Could not verify the save. Check Team before retrying.')}
 };
}
document.addEventListener('click',e=>{
 const draft=e.target.closest('[data-voice]');
 if(draft)proposeReply(draft);
 if(e.target.id==='followUp')followUp();
 const {followReport,followEvent}=e.target.dataset;
 if(followReport){
  const m=EOD.data?.rows.find(x=>String(x.id)===followReport);
  if(m)followUp({m:{category:m.campaign},person:m.coach,source:'EOD',body:m.notes.actions[0]||'',url:msgUrl({id:'coaches'}, {...m,messageId:m.parts[0]})});
 }
 if(followEvent){
  const m=scheduleView(S.calendar?.week||[],opsObj('eventTypes')).find(x=>x.ref===followEvent);
  if(m)followUp({m,person:m.title,source:'Calendar',body:'',url:'https://calendar.google.com/calendar/u/0/r/day/'+chiDate(m.start).replaceAll('-','/')});
 }
});
