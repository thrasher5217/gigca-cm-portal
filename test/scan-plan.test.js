const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {slackSlot,needsSlack,browserParts} = require('../scan-plan');
const {campaignMessages} = require('../campaign-messages');

test('one Slack slot per hour, including midnight, shared with full checks',()=>{
  let last;
  for(let hour=0;hour<26;hour++) {
    const now=Date.UTC(2026,11,19,hour,43);
    if(last) assert(!needsSlack(now-1,last,[]));
    assert(needsSlack(now,last,[]));
    assert(!needsSlack(now,last,['dc.yri','coaches','slack']));
    assert(needsSlack(now+19*60000,last,['dc.yri']));
    last=slackSlot(now);
    assert(!needsSlack(now+1000,last,[]));
  }
});

test('browser scopes omit CapCut even when merged with manual checks',()=>{
  assert.deepEqual(browserParts(['dc.capcut'],true),[]);
  const mixed=['lp.capcut','dc.capcut','dc.yri','dms','coaches','slack'];
  assert.deepEqual(browserParts(mixed,false),['dc.yri','coaches','slack']);
  assert.deepEqual(browserParts(mixed,true),['dc.yri','dms','coaches','slack']);
});

test('legacy and explicit CapCut browser requests never navigate',()=>{
  const script=fs.readFileSync(require.resolve('../scan/discord.js'),'utf8');
  for(const scope of [{mode:'mine'},{mode:'channel',key:'capcut',channelId:'123'},
    {mode:'campaign',key:'capcut'},{mode:'parts',keys:['capcut']}]) {
    const window={__discScope:scope};
    const visited=[];
    vm.runInNewContext(script,{window,history:{pushState:(a,b,p)=>visited.push(p)}});
    assert.deepEqual(visited,[]);
    assert.equal(window.__disc.done,true);
    assert.equal(window.__disc.campaigns.length,0);
  }
});

test('targeted CapCut refresh uses MCP only and leaves later full refresh intact',async()=>{
  const seen=[];
  const m=campaignMessages({active:()=>true,programs:[{cid:'capcut',id:'a'},{cid:'artlist',id:'b'}],
    call:async (name,{campaignId})=>{
      seen.push(campaignId);
      return {campaignId,connected:true,guildId:'123456789012345678',rows:[],nextOffset:null};
    }});
  await m.poll('capcut');
  assert.deepEqual(seen,['a']);
  await m.poll();
  assert.deepEqual(seen,['a','a','b']);
});

test('busy-hour catchup and bounded retry eligibility',()=>{
  const at=Date.UTC(2026,11,19,15,43);
  const delayed=at+45*60000;
  const slot=slackSlot(at);
  assert(needsSlack(delayed,slackSlot(at-3600000),[]));
  assert(!needsSlack(delayed,slot,[],43,delayed+1000));
  assert(needsSlack(delayed,slot,[],43,delayed));
  assert(!needsSlack(delayed,slot,['slack'],43,delayed));
  assert(!needsSlack(delayed,slot,[],43,0));
});

test('disabled automations cancel only unclaimed automated work',()=>{
  const {cancelDisabled}=require('../scan-plan');
  const cfg={autoWelcome:false,nudges:{enabled:false},autoApproveVideos:false,devinReminder:{enabled:false}};
  const jobs=[['discord_send','auto welcome'],['discord_send','check-in: formats'],['approve_videos','11 PM run'],
    ['slack_msg','midnight'],['slack_msg','18:00'],['approve_videos','pressed Approve now'],['slack_msg','pressed Send now'],
    ['discord_send','manual']].map(([type,source])=>({type,source,campaign:'capcut',status:'pending'}));
  jobs.push({...jobs[0],status:'running'});
  assert(cancelDisabled(jobs,cfg,'test'));
  assert(jobs.slice(0,5).every(a=>a.status==='cancelled'));
  assert.deepEqual(jobs.slice(5).map(a=>a.status),['pending','pending','pending','running']);
  assert(!cancelDisabled(jobs,cfg,'test'));
});

test('overlapping manual CapCut checks share a failure and can recover',async()=>{
  let calls=0;
  const m=campaignMessages({active:()=>true,programs:[{cid:'capcut',id:'a'}],
    call:async()=>{ if(!calls++)throw Error('offline');
      return {campaignId:'a',connected:true,guildId:'123456789012345678',rows:[],nextOffset:null}; }});
  assert.deepEqual(await Promise.all([m.poll('capcut'),m.poll('capcut')]),[false,false]);
  assert.equal(calls,1);
  assert.equal(await m.poll('capcut'),true);
});

test('combined Slack and CapCut jobs wait for both and keep any failure',()=>{
  const {finishPart}=require('../scan-plan');
  for (const first of ['browser','capcut']) {
    const second=first==='browser'?'capcut':'browser';
    for(const fail of ['browser','capcut',null]){
      const job={status:'running',waitingFor:['browser','capcut']};
      finishPart(job,first,fail!==first,first,1);
      assert.equal(job.status,'running');
      finishPart(job,second,fail!==second,second,2);
      assert.equal(job.status,fail?'failed':'done');
      if(fail) assert.equal(job.detail,fail);
      assert.equal(job.finishedAt,2);
    }
  }
});

test('only YRI, the map, explicit DMs and Slack go to the Mini',()=>{
  const {mcpTargets,needsMap}=require('../scan-plan');
  const linked=['capcut','artlist','creatify','melius','stash','atria','astrocade'];
  const parts=[...linked.map(k=>'dc.'+k),'lp.artlist','dc.artlist','dc.yri','dms','slack','coaches'];
  assert.deepEqual(mcpTargets(parts),linked);
  assert.deepEqual(browserParts(parts,false),['dc.yri','slack','coaches']);
  assert.deepEqual(browserParts(parts,true),['dc.yri','dms','slack','coaches']);
  const now=Date.now();
  assert(needsMap(null,now));
  assert(!needsMap(new Date(now-3600000).toISOString(),now));
  assert(needsMap(new Date(now-12*3600000).toISOString(),now));
});

test('MCP checks share reads and isolate failures from other campaigns and Mini completion',async()=>{
  const {refreshMessages,finishPart}=require('../scan-plan');
  const jobs=[['mcp.atria','browser','mcp.stash'],['mcp.stash'],['mcp.atria']].map((waitingFor,id)=>({id,waitingFor,status:'running'}));
  const queue=structuredClone(jobs), calls=[];
  await refreshMessages(jobs,async k=>{calls.push(k);if(k==='atria')throw Error('offline');return true},
    (ids,p,ok)=>ids.forEach(id=>finishPart(queue[id],p,ok,p,1)));
  assert.deepEqual(calls.sort(),['atria','stash']);
  assert.deepEqual(queue.map(a=>a.status),['running','done','failed']);
  finishPart(queue[0],'browser',true,'ok',2);
  assert.equal(queue[0].status,'failed');
  assert.equal(queue[0].detail,'mcp.atria');
});

test('restart settles orphaned MCP reads and preserves pending browser work',()=>{
  const {interruptMcp,finishPart}=require('../scan-plan');
  const jobs=[['mcp.artlist','mcp.atria'],['browser','mcp.stash'],['browser']].map(waitingFor=>({type:'rescan',status:'running',waitingFor}));
  assert(interruptMcp(jobs,1));
  assert(!interruptMcp(jobs,2));
  assert.equal(jobs[0].status,'failed');
  assert.deepEqual(jobs[1].waitingFor,['browser']);
  finishPart(jobs[1],'browser',true,'done',3);
  assert.equal(jobs[1].status,'failed');
  assert.equal(jobs[2].status,'running');
});

test('cold MCP batch replays unanswered questions and clears old replies across campaigns',async()=>{
  const day=86400000,now=Date.UTC(2026,11,24),guild='123456789012345678',ch='223456789012345678';
  const stamp=days=>new Date(now-days*day).toISOString();
  const rows=[3,2].map((days,i)=>({messageId:String(3+i)+ch,channelId:ch,sentAt:stamp(days),authorUid:i?'creator':'staff',content:i?'New question':'Answered'}));
  let from;
  const sync=campaignMessages({now:()=>now,active:()=>true,programs:[{cid:'artlist',id:'p'}],auditAt:()=>now-6*day,batch:()=>true,
    call:async (tool,args)=>{from=args.from;return {items:[{id:'p',state:'available',value:{connected:true,campaignId:'p',guildId:guild,rows}}]}}});
  await sync.poll();
  assert(Date.parse(from)<=now-6*day);
  const old={channelId:ch,lastAt:stamp(6),message:'Old question'};
  const c=sync.view({campaigns:[{id:'artlist',lpId:'p',guildId:guild,discordScannedAt:stamp(6),creators:[{id:'creator',channelLinked:true,channelId:ch,lpCoachId:'staff'}],tagged:[old],unanswered:[old]}]}).campaigns[0];
  assert.equal(c.unanswered.length,1);
  assert.equal(c.unanswered[0].message,'New question');
  assert.equal(c.unanswered[0].waitingMin,2880);
  assert.equal(c.tagged.length,0);
});
