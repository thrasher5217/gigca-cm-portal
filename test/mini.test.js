const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {bridge,discord}=require('../mini-bridge');
const {capture,invoke,clean}=require('../runner/mcp-reader');
const job={name:discord,args:{campaignId:'test',activity:'messages',offset:0}};
test('independent lanes, no duplicate claims, no stale results, no writes',async()=>{
  let time=0;
  const q=bridge({now:()=>time,timeout:100});
  await assert.rejects(q.request('remove_creator',{}));
  const slow=q.request('list_posts',{}), fast=q.request(discord,job.args);
  const m=q.claim('messages');
  assert.equal(m.name,discord);
  assert.equal(q.claim('messages'),null);
  assert.equal(q.finish({id:m.id,data:{rows:[]}}),true);
  assert.equal(q.finish({id:m.id,data:{rows:[]}}),false);
  assert.deepEqual(await fast,{rows:[]});
  const a=q.claim('analytics');
  q.finish({id:a.id,data:null});
  await assert.rejects(slow);
  assert(q.online());
  time=180000;
  assert(!q.online());
  const abandoned=q.request(discord,job.args);
  const id=q.claim('messages').id;
  await assert.rejects(abandoned);
  assert(!q.finish({id,data:{}}));
});
test('only exact approved read events accepted',()=>{
  assert.throws(()=>capture({name:'approve_media'}));
  const c=capture(job);
  const e={tool_name:c.tool,tool_input:job.args,tool_use_id:'abc',hook_event_name:'PreToolUse'};
  assert.throws(()=>c.event({...e,tool_input:{...job.args,campaignId:'other'}}));
  assert.throws(()=>c.event({...e,tool_name:'Bash'}));
  c.event(e);
  assert.throws(()=>c.event(e));
  assert.throws(()=>c.event({...e,hook_event_name:'PostToolUse',tool_use_id:'wrong'}));
  assert.throws(()=>clean(discord,'assistant text'));
  assert.equal(c.result(),undefined);
});
test('offline fake Claude uses actual child hook IPC without a live tool or portal',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mock-mini-'));
  const exe=path.join(dir,'fake');
  t.after(()=>{fs.unlinkSync(exe);fs.rmdirSync(dir)});
  fs.writeFileSync(exe,`#!/usr/bin/env node
const {execFileSync}=require('node:child_process');
const args=process.argv;
const tool=args[args.indexOf('--allowedTools')+1].split(',')[1];
const hooks=JSON.parse(args[args.indexOf('--settings')+1]).hooks;
for(const event of ['PreToolUse','PostToolUse']){
 const command=hooks[event][0].hooks[0].command.split(' ');
 const input=JSON.stringify({hook_event_name:event,tool_name:tool,tool_input:${JSON.stringify(job.args)},tool_use_id:'abc',
 tool_response:[{type:'text',text:JSON.stringify({connected:true,campaignId:'test',guildId:'server',nextOffset:null,rows:[]})}]});
 const result=JSON.parse(execFileSync(command.shift(),command,{input}));
 if(event==='PostToolUse'&&result.continue!==false)process.exit(2);
}
`,{mode:0o700});
  const data=await invoke(job,exe);
  assert.deepEqual(data,{campaignId:'test',guildId:'server',connected:true,nextOffset:null,rows:[]});
});
test('Mini mode needs no Launchpoint credentials and cannot confirm writes',async t=>{
  const env=process.env;
  const keys=['LAUNCHPOINT_MCP_MODE','LAUNCHPOINT_MCP_WRITES','LAUNCHPOINT_MCP_URL','LAUNCHPOINT_MCP_TOKEN','RUNNER_TOKEN'];
  const original=keys.map(k=>env[k]);
  t.after(()=>keys.forEach((k,i)=>{if(original[i]===undefined)delete env[k];else env[k]=original[i];}));
  env.LAUNCHPOINT_MCP_MODE='mini';
  env.LAUNCHPOINT_MCP_WRITES='enabled';
  delete env.LAUNCHPOINT_MCP_URL;
  delete env.LAUNCHPOINT_MCP_TOKEN;
  env.RUNNER_TOKEN='synthetic';
  const mcp=require('../launchpoint-mcp');
  assert.equal(mcp.enabled(),true);
  assert.equal(mcp.writes(),false);
  await assert.rejects(mcp.call('approve_onboarding_proof',{}));
  const request=mcp.call(discord,job.args);
  const task=mcp.mini.claim('messages');
  assert.deepEqual(task.args,job.args);
  mcp.mini.finish({id:task.id,data:{partial:true}});
  await assert.rejects(request);
});
test('creator results omit unrelated campaigns and private profile fields',()=>{
  const item={id:'example',phone:'discard',customFields:['discard'],campaigns:[
    {programId:'other',contractId:'discard'},{programId:'test',contractId:'discard',contractStatus:'active'}]};
  const page=clean('list_creators',{data:[item],page:1,total:1,totalPages:1},{program_id:'test'});
  assert.equal(page.data[0].campaigns.length,1);
  assert.equal(page.data[0].campaigns[0].programId,'test');
  assert(!JSON.stringify(page).includes('discard'));
});
test('unexpected tools are explicitly denied and a tool failure stops the run',()=>{
  const {guarded}=require('../runner/mcp-reader');
  const c=capture(job);
  const b=guarded(c,{hook_event_name:'PreToolUse',tool_name:'remove_creator'});
  assert.equal(b.hookSpecificOutput.permissionDecision,'deny');
  assert.equal(guarded(c,{hook_event_name:'PostToolUseFailure'}).continue,false);
  assert.equal(c.result(),undefined);
});
