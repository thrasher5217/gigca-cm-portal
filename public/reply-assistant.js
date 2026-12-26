const pendingDrafts=new Set();
function draftButton(c,m){
 const guildId=c.id==='coaches'?S.coaches?.guildId||GUILD.coaches:c.guildId||GUILD[c.id];
 if(![guildId,m.channelId,m.messageId].every(x=>/^\d{15,22}$/.test(x)))return '';
 const dest={guildId,channelId:m.channelId,campaign:c.id,replyItem:m.messageId};
 const key=JSON.stringify(dest);
 return '<span role="alert" class="red" data-reply-warning="'+esc(m.messageId)+'">'+esc(replyWarning(m.messageId))+'</span><button type="button" class="sm" data-voice="'+esc(key)+'" '+(pendingDrafts.has(key)?'disabled':'')+'>'+(pendingDrafts.has(key)?'Drafting…':'Draft in my voice')+'</button>';
}
async function replyRequest(path,body){
 const response=await fetch('api/discord-reply/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const data=await response.json();
 if(!response.ok)throw Object.assign(Error(data.error||'Unable to verify Discord. Check the conversation.'),{status:response.status});
 return data;
}
let voiceGuide='';
function chooseGuide(){
 return new Promise((resolve,reject)=>{
  const d=pop('<h2>Choose your voice guide</h2><p>This file replaces the built-in style for drafts in this tab. Reload to restore the default.</p><input type="file" accept=".md,.txt,text/plain,text/markdown" aria-label="Voice guide">');
  d.addEventListener('close',()=>reject(Error('Draft cancelled.')),{once:true});
  d.querySelector('input').onchange=async e=>{
   const file=e.target.files[0];
   if(!file||file.size>24000)return toast('Choose a Markdown file under 24 KB.');
   try{
    const guide=await file.text();
    if(!guide.trim())return toast('Empty voice guide.');
    voiceGuide=guide;resolve(guide);d.close();
   }catch{toast('Could not read this file.')}
  };
 });
}
let cloudApproved=false;
async function getVoiceDraft(target){
 const guide=voiceGuide||undefined;
 const availability=typeof globalThis.LanguageModel?.availability==='function'&&await LanguageModel.availability().catch(()=>null);
 const local=availability==='available'||availability==='downloading'||(availability==='downloadable'&&confirm('Download the browser’s on-device model for private drafts? This may take several minutes.'));
 if(!local&&!cloudApproved){
  if(!confirm('Local AI is unavailable. Use the Railway Claude integration for this tab? Anthropic will process your guide and recent messages if configured. They may include names or private details.'))throw Error('Draft cancelled.');
  cloudApproved=true;
 }
 const result=await replyRequest('draft',{target,guide:local?undefined:guide,local});
 let draft=result.answer;
 if(local){
  const prompt=discordVoicePrompt(guide,result);
  const session=await LanguageModel.create({initialPrompts:[{role:'system',content:prompt.system}]});
  try{draft=await session.prompt(prompt.input)}finally{session.destroy()}
 }
 if(!draft?.trim()||draft.length>2000||/@everyone|@here|<@/i.test(draft))throw Error('Draft unavailable or contains mentions. Edit the reply manually.');
 return draft;
}
const reviewing=new Set();
const replyWarnings=new Map();
function replyWarning(id){
 let message=replyWarnings.get(id);
 try{if(sessionStorage.getItem('discord-uncertain:'+id))message='Delivery unverified. Check Discord before taking any further action.'}catch{}
 return message||'';
}
async function reviewDiscord(target,text,modalAlert){
 if(!live||S.sample)return toast('Discord sends are disabled in preview.');
 if(reviewing.has(target.replyItem))return;
 reviewing.add(target.replyItem);
 try{
  let r=await replyRequest('review',{target,text});
  while(!r.delivered){
   const d=pop('<h2>Review Discord reply</h2><p>'+esc(r.preview||'Linked Discord account')+' · APP · '+esc(r.channel)+'</p><a class="lk" target="_blank" rel="noopener" href="'+esc(r.url)+'">Reply to '+esc(r.sender)+' ↗</a><blockquote style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(r.latest)+'</blockquote><h3>Your reply</h3><p style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(r.text)+'</p><p class="hint">Discord tags the author. The portal will recheck the conversation before sending.</p><button class="pri" data-confirm-reply>'+(r.preview?'Confirm MCP preview':'Send via Discord')+'</button> <button data-cancel-reply>Cancel</button>');
   const ok=await new Promise(resolve=>{
    d.addEventListener('close',()=>resolve(false),{once:true});
    d.querySelector('[data-cancel-reply]').onclick=()=>d.close();
    d.querySelector('[data-confirm-reply]').onclick=()=>{resolve(true);d.close()};
   });
   if(!ok)return;
   try{r=await replyRequest('confirm',{id:r.id})}
   catch(e){
    if(!e.status||e.status>=500||/awaiting verification/i.test(e.message)){
     try{sessionStorage.setItem('discord-uncertain:'+target.replyItem,'1')}catch{}
     throw Error('Delivery unverified. Check Discord before taking any further action.');
    }
    throw e;
   }
  }
  replyWarnings.delete(target.replyItem);
  try{sessionStorage.removeItem('discord-uncertain:'+target.replyItem)}catch{}
  inboxDrafts.delete(target.replyItem);toast('Discord reply sent.');await load();return true;
 }catch(err){
  replyWarnings.set(target.replyItem,err.message);
  if(modalAlert)modalAlert.textContent=replyWarning(target.replyItem);
  for(const el of document.querySelectorAll('[data-reply-warning]')){
   if(el.dataset.replyWarning===target.replyItem)el.textContent=replyWarning(target.replyItem);
  }
  toast(err.message);
 }finally{reviewing.delete(target.replyItem)}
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
 const items=r.actions||followSuggestions.tasks(r.body);
 const sourceAt=r.m?.lastAt||r.at;
 const campaign=r.c?.id||CAMPS.find(k=>NAMES[k]===r.m?.category)||'';
 const d=pop('<h2>Review follow-up</h2><p class="hint">'+esc(r.person||r.source)+' · '+esc(r.source)+(sourceAt?' · '+esc(coachesTime(sourceAt)):'')+'</p>'+
  '<form id="followForm">'+(items.length>1?'<label>Suggested commitments<select name="choice">'+items.map((t,i)=>'<option value="'+i+'">'+esc(t.slice(0,90))+'</option>').join('')+'</select></label>':'')+
  '<label>Commitment<textarea required maxlength="500" rows="3" name="task"></textarea></label>'+
  '<label>Owner<input name="owner" required maxlength="80" placeholder="Confirm owner"></label>'+
  '<label>Campaign<select name="camp"><option value="">Operations</option>'+CAMPS.map(id=>'<option value="'+esc(id)+'">'+esc(NAMES[id])+'</option>').join('')+'</select></label>'+
  '<label>Due date (ET)<input type="date" name="due" required></label>'+
  '<label>Source link<input type="url" required name="source" value="'+esc(link||'')+'"></label>'+
  '<small>Check the wording, owner and date before saving to Team. Keep private meeting details out of the task.</small>'+
  '<div role="alert" class="red"></div><button class="pri">Approve and save</button></form>');
 const f=d.querySelector('#followForm'),fields=f.elements,error=f.querySelector('[role=alert]');
 fields.camp.value=CAMPS.includes(campaign)?campaign:'';
 function fillTask(i){
  const task=String(items[i]||r.body||'').slice(0,500);
  fields.task.value=task;
  fields.owner.value=opsObj('triage')[r.id]?.owner||r.owner||(/^i(?:['’]ll| will)\b/i.test(task)&&['EOD','Coaches','Slack','DMs','Creators'].includes(r.source)?r.person:'')||'';
  fields.due.value=followSuggestions.due(task,sourceAt);
 }
 fillTask(0);
 if(fields.choice)fields.choice.onchange=()=>fillTask(Number(fields.choice.value));
 f.onsubmit=async e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(f));delete data.choice;
  for(const key of ['task','owner','source'])data[key]=data[key].trim();
  if(!data.owner||!data.task||!followSuggestions.source(data.source)){
   error.textContent='Enter a task, owner and Discord, Slack, Calendar or Granola source.';return;
  }
  const button=f.querySelector('button');if(button.disabled)return;
  button.disabled=true;
  try{
   const response=await fetch('api/follow-up',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
   if(!response.ok)throw Error();
   d.close();toast(response.status===204?'Already saved in Team.':'Saved under Team → Strikes & actions');await load();
  }catch{button.disabled=false;error.textContent='Could not verify the save. Check Team before retrying.'}
 };
}
document.addEventListener('click',e=>{
 if(e.target.id==='changeVoiceGuide'){
  chooseGuide().then(()=>{cloudApproved=false;render()}).catch(()=>{});
  return;
 }
 if(e.target.id==='resetVoiceGuide'){voiceGuide='';cloudApproved=false;render();return}
 const draft=e.target.closest('[data-voice]');
 if(draft)proposeReply(draft);
 if(e.target.id==='followUp')followUp();
 if(e.target.dataset.followPrior!==undefined){
  const row=activeGroup()?.slice(-15,-1)[Number(e.target.dataset.followPrior)];
  if(row)followUp(row);
 }
 if(e.target.dataset.meetingAction)followUp(JSON.parse(e.target.dataset.meetingAction));
 const {followReport,followEvent}=e.target.dataset;
 if(followReport){
  const m=EOD.data?.rows.find(x=>String(x.id)===followReport);
  if(m)followUp({m:{category:m.campaign},person:m.coach,at:m.at,source:'EOD',actions:m.notes.actions,body:'',url:msgUrl({id:'coaches'}, {...m,messageId:m.parts[0]})});
 }
 if(followEvent){
  const m=scheduleView(S.calendar?.week||[],opsObj('eventTypes')).find(x=>x.ref===followEvent);
  if(m)followUp({m,person:m.title,source:'Calendar',at:m.start,body:'',url:'https://calendar.google.com/calendar/u/0/r/day/'+chiDate(m.start).replaceAll('-','/')});
 }
});
