// Separate launchd worker. Requires only Node built-ins and the Mini's signed-in Claude Code.
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const net=require('node:net'), {spawn}=require('node:child_process');
const {isDeepStrictEqual}=require('node:util');
const {reads,discord}=require('../mini-bridge');
const prefix='mcp__claude_ai_Launchpointhq_MCP__';
const base=path.resolve(__dirname,'..');
const max=8*1024*1024;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function decode(value) {
  if (typeof value==='string') return decode(JSON.parse(value));
  if (value?.isError) throw Error('Tool error');
  if (value?.structuredContent) return value.structuredContent;
  const blocks=Array.isArray(value)?value:value?.content;
  if (Array.isArray(blocks) && blocks.length===1 && blocks[0].type==='text') return JSON.parse(blocks[0].text);
  return value;
}
function clean(name,raw,args={}) {
  const r=decode(raw);
  if (!r || r.error || r.partial || r.truncated || r.ok===false || r.success===false) throw Error('Invalid response');
  if (name===discord) {
    if (!Array.isArray(r.rows) || !r.connected) throw Error('Discord not connected');
    return {connected:true,campaignId:r.campaignId,guildId:r.guildId,nextOffset:r.nextOffset,
      rows:r.rows.map(({messageId,channelId,sentAt,authorUid,discordUserId,content,deletedAt})=>
        ({messageId,channelId,sentAt,authorUid,discordUserId,content,deletedAt}))};
  }
  if (name==='get_program') {
    const p=r.data||r;
    if (!Array.isArray(p.briefs||p.formats)) throw Error('Invalid program');
    return {data:{briefs:p.briefs||p.formats}};
  }
  if (!Array.isArray(r.data)) throw Error('Invalid page');
  const data=r.data.map(item=>{
    switch(name) {
      case 'list_programs_across_brands':return {programId:item.programId,brandId:item.brandId};
      case 'list_creators':return {id:item.id,name:item.name,campaigns:item.campaigns.filter(c=>c.programId===args.program_id).map(c=>{
        const {programId,contractStatus,joinedAt,firstPostAt,discordChannelId,coach,handles,warmup,trial,step,trialSkipReason}=c;
        return {programId,contractStatus,joinedAt,firstPostAt,discordChannelId,handles,warmup,trial,step,trialSkipReason,
          coach:coach && {name:coach.name,id:coach.id,discordChannelId:coach.discordChannelId,assignedAt:coach.assignedAt}};
      })};
      case 'list_posts':{
        const {id,creatorId,programId,crossPostGroupId,title,uploadedAt,views,platform,url,earnings,payment}=item;
        return {id,creatorId,programId,crossPostGroupId,title,uploadedAt,views,platform,url,earnings,payment:{earnedCents:payment?.earnedCents}};
      }
      case 'list_applications':{
        const {programId,creatorId,creatorName,handles,submittedAt,decidedAt,applicationVideoUrl}=item;
        return {programId,creatorId,creatorName,handles,submittedAt,decidedAt,applicationVideoUrl};
      }
      case 'list_relay_formats':return item;
      default:throw Error('Unsupported read');
    }
  });
  const next=name==='list_posts'&&r.answerLimit?.next;
  if(next&&(!Number.isInteger(next.page)||!Number.isInteger(next.limit)||next.limit<1||next.limit>500))
    throw Error('Invalid post continuation');
  return {data,total:r.total,page:r.page,totalPages:r.totalPages,
    ...(next?{answerLimit:{next:{limit:next.limit,page:next.page}}}:{}),
    ...(name==='list_posts' && typeof r.nextChangedSince==='string' ? {nextChangedSince:r.nextChangedSince} : {})};
}

// Only exact tool events count. Never parse a model-written answer as a portal result.
function capture(job) {
  if (!reads.has(job.name) || !job.args || typeof job.args!=='object' || (job.name===discord && job.args.activity!=='messages')) throw Error('Unsupported read');
  const tool=prefix+job.name;
  let id, data;
  function event(e) {
    const pre=e.hook_event_name==='PreToolUse';
    if (e.hook_event_name==='PostToolUseFailure') throw Error('Tool failed');
    if (e.tool_name==='ToolSearch') return {};
    const {task_id,task_intent,...input}=e.tool_input||{};
    if (e.tool_name!==tool || !e.tool_use_id || !isDeepStrictEqual(input,job.args)) throw Error('Unexpected tool input');
    if (pre && !id) { id=e.tool_use_id; return {}; }
    if (e.hook_event_name!=='PostToolUse' || !id || e.tool_use_id!==id || data) throw Error('Unexpected tool event');
    data=clean(job.name,e.tool_response,job.args);
    return {continue:false,suppressOutput:true};
  }
  return {event,tool,result:()=>data};
}

// The worker moves hook results over a private socket. Claude manages its own tool cache.
function guarded(record, event) {
  try { return record.event(event); }
  catch {
    if(event.hook_event_name==='PreToolUse')return {hookSpecificOutput:{
      hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'Outside the requested read'
    }};
    return {continue:false,suppressOutput:true};
  }
}
async function hook() {
  const chunks=[];
  let size=0;
  for await (const chunk of process.stdin) {
    if ((size+=chunk.length)>max) throw Error();
    chunks.push(chunk);
  }
  const client=net.createConnection(process.env.GIGACM_MCP_SOCKET);
  client.setTimeout(10000,()=>client.destroy(Error()));
  client.end(Buffer.concat(chunks));
  let response='';
  for await (const chunk of client) response+=chunk;
  if (!response) throw Error();
  process.stdout.write(response);
}

async function invoke(job, executable=process.env.GIGACM_CLAUDE||'claude') {
  const record=capture(job);
  const dir=fs.mkdtempSync('/tmp/gigacm-mcp-');
  const socket=path.join(dir,'hook');
  const server=net.createServer({allowHalfOpen:true},conn=>{
    conn.on('error',()=>{});
    conn.setTimeout(10000,()=>conn.destroy());
    const chunks=[];
    let size=0;
    conn.on('data',chunk=>{ if((size+=chunk.length)>max) conn.destroy(); else chunks.push(chunk); });
    conn.on('end',()=>{
      try { conn.end(JSON.stringify(guarded(record,JSON.parse(Buffer.concat(chunks))))); }
      catch { conn.end(JSON.stringify({continue:false,suppressOutput:true})); }
    });
  });
  try {
    await new Promise((resolve,reject)=>server.once('error',reject).listen(socket,resolve));
    const command='node runner/mcp-reader.js --hook';
    const hooks={};
    for (const key of ['PreToolUse','PostToolUse','PostToolUseFailure'])
      hooks[key]=[{matcher:'.*',hooks:[{type:'command',command,timeout:15}]}];
    const prompt='Use ToolSearch to load '+record.tool+'. Call it once with exactly these JSON arguments: '+JSON.stringify(job.args)+'. Do nothing else.';
    const args=['-p',prompt,'--no-session-persistence','--permission-mode','dontAsk',
      '--tools','ToolSearch','--allowedTools','ToolSearch,'+record.tool,'--settings',JSON.stringify({hooks})];
    const child=spawn(executable,args,{cwd:base,stdio:'ignore',timeout:85000,killSignal:'SIGKILL',
      env:{...process.env,MAX_MCP_OUTPUT_TOKENS:'100000',GIGACM_MCP_SOCKET:socket}});
    await new Promise((resolve,reject)=>child.once('error',reject).once('close',resolve));
    if (!record.result()) throw Error('No matching MCP result');
    return record.result();
  } finally {
    server.close();
    try { fs.unlinkSync(socket); } catch {}
    fs.rmdirSync(dir);
  }
}
async function worker() {
  const portal=new URL(process.env.GIGACM_PORTAL||'https://gigca-cm-portal-production.up.railway.app');
  if (portal.protocol!=='https:') throw Error('HTTPS required');
  const token=fs.readFileSync(path.join(os.homedir(),'.gigacm','runner_token'),'utf8').trim();
  if(!/^[A-Za-z0-9_-]{16,}$/.test(token)) throw Error('Runner credential unavailable');
  async function post(method,body) {
    const r=await fetch(new URL('/api/runner/mcp/'+method,portal),{method:'POST',redirect:'error',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      signal:AbortSignal.timeout(12000),body:JSON.stringify(body)});
    if(r.status===409 && method==='result'){console.error('Late or duplicate MCP response discarded'); return r;}
    if(!r.ok) throw Error('Portal unavailable');
    return r;
  }
  async function run(lane) {
    for (;;) {
      try {
        const {job}=await (await post('claim',{lane})).json();
        if (!job) { await delay(4000); continue; }
        const data=await invoke(job).catch(()=>null);
        await post('result',{id:job.id,data});
        if(!data) { console.error('Launchpoint read failed:',lane); await delay(5000); }
      } catch { console.error('Portal unavailable:',lane); await delay(15000); }
    }
  }
  await Promise.all([run('messages'),run('analytics')]);
}
async function check() {
  const campaignId='ad9ce1e9-4ec7-470a-a8f0-5ff9f415cdf6';
  const end=Date.now();
  const result=await invoke({name:discord,args:{activity:'messages',campaignId,
    from:new Date(end-300000).toISOString(),to:new Date(end).toISOString(),limit:40,offset:0}});
  if(result.campaignId!==campaignId || result.guildId!=='1569756845319520387') throw Error();
  console.log('CapCut MCP read succeeded. Matching Discord server. No portal update.');
}
module.exports={capture,invoke,clean,guarded};
if(require.main===module){
  const action=new Map([['--hook',hook],['--check',check],['--worker',worker]]).get(process.argv[2]);
  if (!action) process.exit(1);
  action().catch(()=>{ console.error('Launchpoint reader failed'); process.exitCode=2; });
}
