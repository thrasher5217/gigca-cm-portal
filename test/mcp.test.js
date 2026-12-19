const test = require('node:test');
const assert = require('node:assert/strict');
const {workspace, pages} = require('../launchpoint-mcp');
const {campaignMessages, INTERVAL} = require('../campaign-messages');

const programs = [{id:'program',name:'Example',cid:'example'}];
const page = data => ({data,page:1,total:data.length,totalPages:1});
test('workspace resolution uses exact IDs, including for posts',async()=>{
  const w = workspace(programs,async (name,args)=>{
    if(name==='list_programs_across_brands')return page([{programId:'other',brandId:'wrong'},{programId:'program',brandId:'right'}]);
    return args;
  });
  assert.deepEqual(await w.read('list_posts','program'),{program_ids:['program'],brand_id:'right'});
  await assert.rejects(w.read('list_creators','other'));
  await assert.rejects(pages(async()=>({...page([]),total:1})));
  assert.deepEqual(await pages(async({page})=>({page,total:2,totalPages:2,data:[page]})),[1,2]);
});
test('writes require explicit enablement, preview, and a single confirmation',async()=>{
  const env = process.env;
  const saved = {...env};
  try {
    env.LAUNCHPOINT_MCP_URL='https://example.invalid';
    env.LAUNCHPOINT_MCP_TOKEN='fake';
    delete env.LAUNCHPOINT_MCP_WRITES;
    const calls=[];
    const w=workspace(programs,async(name,a)=>{
      if(name==='list_programs_across_brands')return page([{programId:'program',brandId:'brand'}]);
      calls.push(a);
      return a.confirm_token?{approved:true}:{confirm_token:'fake'};
    });
    const approve=()=>w.write('approve_onboarding_proof','program',{proof_id:'example'});
    await assert.rejects(approve());
    assert.equal(calls.length,0);
    env.LAUNCHPOINT_MCP_WRITES='enabled';
    await approve();
    assert.equal(calls.length,2);
    assert.deepEqual(calls[1],{...calls[0],confirm_token:'fake'});
  } finally {
    for(const k of ['LAUNCHPOINT_MCP_URL','LAUNCHPOINT_MCP_TOKEN','LAUNCHPOINT_MCP_WRITES'])
      if(saved[k]===undefined)delete env[k];else env[k]=saved[k];
  }
});
const channelId='111111111111111111',guildId='222222222222222222';
const now=Date.parse('2026-01-01T10:00:00Z');
const row={channelId,authorUid:'creator',sentAt:new Date(now-60000).toISOString(),messageId:'333333333333333333',content:'Test question?'};
const state={campaigns:[{id:'example',lpId:'program',guildId,unanswered:[],creators:[{id:'creator',channelLinked:true,channelId,lpCoachId:'coach'}]}]};
const result=rows=>({campaignId:'program',guildId,connected:true,nextOffset:null,rows});
test('five minute message reads overlap safely and preserve audit state', async()=>{
  let time=now, active=true, data=result([row]),calls=0;
  const sync=campaignMessages({programs,active:()=>active,now:()=>time,call:async(name,a)=>{
    assert.equal(name,'internal_dashboard_list_discord_activity');
    assert.equal(a.activity,'messages');
    calls++;
    return a.offset?data:{...result([row]),nextOffset:1};
  }});
  assert.equal(INTERVAL,300000);
  await Promise.all([sync.poll(),sync.poll()]);
  assert.equal(calls,2);
  assert.equal(sync.current(state.campaigns[0]),true);
  const read=()=>sync.view(state).campaigns[0].unanswered;
  assert.equal(read().length,1);
  assert.equal(state.campaigns[0].unanswered.length,0);
  assert.equal(sync.view({campaigns:[{...state.campaigns[0],guildId:'wrong'}]}).campaigns[0].unanswered.length,0);
  time+=INTERVAL;
  data={...data,connected:false};
  await sync.poll();
  assert.equal(read().length,1);
  assert.equal(sync.view(state).messageSync.example,'failed');
  assert.equal(sync.current(state.campaigns[0]),false);
  data=result([{...row,authorUid:'coach',messageId:'444444444444444444',sentAt:new Date(time).toISOString()}]);
  await sync.poll();
  assert.equal(read().length,0);
  active=false;
  await sync.poll();
  assert.equal(calls,6);
});
test('pending and resolved messages survive long gaps between audits',async()=>{
  let time=now,rows=[row];
  const sync=campaignMessages({programs,active:()=>true,now:()=>time,call:async()=>result(rows)});
  const c={...state.campaigns[0],creators:[...state.campaigns[0].creators,{lpCoachId:'otherStaff'}]};
  const pending=()=>sync.view({campaigns:[c]}).campaigns[0].unanswered;
  await sync.poll();
  for(let i=0;i<64;i++){
    time+=INTERVAL;
    rows=i===0?[row]:[];
    await sync.poll();
  }
  assert.equal(pending().length,1);
  c.unanswered=pending();
  rows=[{...row,messageId:'444444444444444444',authorUid:'otherStaff',sentAt:new Date(time).toISOString()}];
  await sync.poll();
  for(let i=0;i<64;i++){
    time+=INTERVAL;
    if(i>1)rows=[];
    await sync.poll();
  }
  assert.equal(pending().length,0);
});
test('audit overlap preserves mid-scan questions but respects channel rechecks and acknowledgments',async()=>{
  let data=result([row]);
  const sync=campaignMessages({programs,active:()=>true,now:()=>now,auditAt:()=>now,call:async()=>data});
  const channel={lastCreatorMsgAt:new Date(now-120000).toISOString()};
  const c={...state.campaigns[0],discordScannedAt:new Date(now).toISOString(),discord:{channels:{[channelId]:channel}}};
  const pending=()=>sync.view({campaigns:[c]}).campaigns[0].unanswered;
  await sync.poll();
  assert.equal(pending().length,1);
  channel.lastCreatorMsgAt=row.sentAt;
  assert.equal(pending().length,0);
  data=result([{...row,content:'Thanks!',sentAt:new Date(now).toISOString()}]);
  await sync.poll();
  assert.equal(pending().length,0);
  data=result([{...row,content:'Thanks! Can you help?',sentAt:new Date(now).toISOString()}]);
  await sync.poll();
  assert.equal(pending().length,1);
});
