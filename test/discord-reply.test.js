const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const {target,conflict}=require('../discord-reply');
const guildId='1'.repeat(18),channelId='2'.repeat(18),replyItem='3'.repeat(18);
const a={campaign:'capcut',guildId,channelId,replyItem};
test('resolve only the latest item in the approved channel on a writable campaign',()=>{
 const row={channelId,messageId:replyItem,message:'fixture'};
 const c={id:'capcut',guildId,unanswered:[row]},s={campaigns:[c]};
 assert.equal(target(s,a).audience,'creator');
 for(const change of [{campaign:'artlist'},{guildId:channelId},{channelId:guildId},{replyItem:''}])assert.equal(target(s,{...a,...change}),null);
 c.unanswered.push({...row,messageId:'4'.repeat(18)});
 assert.equal(target(s,a),null);
 assert.equal(conflict([{...a,type:'discord_send',live:true,status:'pending'}],a),true);
});
async function chrome(change){
 const li=id=>({id:'chat-messages-'+channelId+'-'+id,querySelector:()=>null,querySelectorAll:()=>[],getBoundingClientRect:()=>({height:16}),parentElement:{scrollHeight:80,scrollTop:0,clientHeight:80}});
 const rows=[li(replyItem)],event=class{constructor(type){this.type=type}};
 let presses=0;
 const editor={isConnected:true,innerText:'',focus(){},dispatchEvent(e){
  if(e.type==='paste'){this.innerText='fixture';if(change==='during')rows.push(li('new'))}
  if(e.type==='keydown'){presses++;rows.push({...li('sent'),querySelectorAll:()=>[{innerText:'fixture',closest:()=>false}]})}
 }};
 if(change==='before')rows.push(li('changed'));
 if(change==='scroll')rows[0].parentElement.scrollHeight=500;
 const window={__sends:[{...a,id:'sample',expectedLastId:change==='missing'?undefined:change==='outbound'?null:replyItem,text:'fixture'}]};
 const ctx={window,navigator:{onLine:change!=='offline'},history:{pushState(){}},location:{pathname:'/channels/'+(change==='wrong'?channelId:guildId)+'/'+channelId},
  dispatchEvent(){},PopStateEvent:event,KeyboardEvent:event,ClipboardEvent:event,DataTransfer:class{setData(){}},
  setTimeout:f=>f(),getComputedStyle:()=>({overflowY:'auto'}),
  document:{execCommand:k=>{if(k==='delete')editor.innerText=''},querySelector:q=>q.startsWith('li')?rows[0]:q.includes('textbox')?editor:null,querySelectorAll:q=>q.startsWith('li')?rows:[editor]}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../scan/send.js'),'utf8'),ctx);
 await new Promise(resolve=>setImmediate(resolve));
 assert.ok(window.__send.done);if(change==='during')assert.equal(editor.innerText,'');
 return presses;
}
test('Chrome blocks stale, scrolled, switched and mid-paste changed conversations before Enter',async()=>{
 for(const change of ['before','during','wrong','scroll','missing','offline'])assert.equal(await chrome(change),0,change);
 assert.equal(await chrome('unchanged'),1);
});
test('outbound offboarding uses an explicit non-reply marker',async()=>{
 const prompt=fs.readFileSync(require.resolve('../runner/offboard.md'),'utf8');
 assert.match(prompt,/window\.__sends = .*"expectedLastId":null/);
 assert.equal(await chrome('outbound'),1);
});
