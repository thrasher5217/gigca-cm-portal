// Server-only Streamable HTTP client. No REST credentials or automatic write retries.
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const mini = process.env.LAUNCHPOINT_MCP_MODE === 'mini' ? require('./mini-bridge').bridge() : null;
const enabled = () => mini ? !!process.env.RUNNER_TOKEN : !!(process.env.LAUNCHPOINT_MCP_URL && process.env.LAUNCHPOINT_MCP_TOKEN);
const writes = () => !mini && enabled() && process.env.LAUNCHPOINT_MCP_WRITES === 'enabled';
const { oauthStore, endpoint } = require('./launchpoint-oauth');
const { reads, discord } = require('./mini-bridge');
let connection, oauth;
const {feedReader,errorStatus,feeds}=require('./mcp-feed');
const feedRead=feedReader();
const direct = () => !!oauth?.active();
function setupOAuth(dir, key) {
  if (mini && key && key.length >= 16) oauth = oauthStore(dir, key);
  return oauth;
}
function release(session) {
  if (--session.users === 0 && connection !== session)
    session.client.then(c => c.close()).catch(() => {});
}

async function connect(provider = direct() ? oauth : null) {
  const url = new URL(provider ? endpoint : process.env.LAUNCHPOINT_MCP_URL);
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid MCP endpoint');
  const transport = new StreamableHTTPClientTransport(url, {
    fetch: async (target, init) => {
      if (String(target) !== url.href) throw Error('Unexpected MCP destination');
      const send = token => {
        const headers = new Headers(init.headers);
        headers.set('Authorization', 'Bearer ' + token);
        return fetch(target, { ...init, headers, redirect:'error' });
      };
      if (!provider) return send(process.env.LAUNCHPOINT_MCP_TOKEN);
      const token = await provider.access();
      const response = await send(token);
      if (response.status !== 401) return response;
      await response.body?.cancel();
      return send(await provider.access(token));
    }
  });
  const client = new Client({ name: 'gigacm', version: '1.0.0' });
  try { await client.connect(transport, { timeout: 20000 }); }
  catch { await client.close().catch(() => {}); throw Error('MCP connection failed'); }
  return client;
}

async function pair(body, programs) {
  await oauth.finish(body, async token => {
    const client = await connect({access:async rejected => {
      if (rejected) throw Error('Unauthorized');
      return token;
    }});
    try {
      const missing = new Set(reads);
      let cursor;
      for (let i=0; i<20; i++) {
        const page = await client.listTools({cursor}, {timeout:15000});
        for (const tool of page.tools) missing.delete(tool.name);
        cursor = page.nextCursor;
        if (!cursor || !missing.size) break;
      }
      if (missing.size) throw Error('Missing Launchpoint tools');
      const invoke = async (name,args) => unpack(name, await client.callTool(
        {name, arguments:args}, undefined, {timeout:20000}));
      if (!programs.length) throw Error('No campaigns to verify');
      const {read} = workspace(programs, invoke);
      const end = Date.now();
      for (const {id, cid, guildId} of programs) {
        const result = await invoke(discord,{campaignId:id, activity:'messages',limit:1,offset:0,
          from:new Date(end-300000).toISOString(),to:new Date(end).toISOString()});
        const expected = cid === 'capcut' ? '1569756845319520387' : guildId;
        if (!result.connected || result.campaignId !== id || !/^\d{15,22}$/.test(result.guildId) ||
            (expected && result.guildId !== expected) || !Array.isArray(result.rows))
          throw Error('Discord check failed');
        // Exercise the same scoped calls as a sync. Discard the responses after validation.
        await read('get_program',id);
        for (const name of ['list_creators','list_posts','list_applications','list_relay_formats']) {
          const args = {limit:name === 'list_posts' ? 500 : 1,page:1};
          if (name === 'list_applications') args.status = 'pending';
          const page = await read(name,id,args);
          if (!Array.isArray(page.data)) throw Error('Missing campaign access');
        }
      }
    } finally { await client.close().catch(()=>{}); }
  });
  const old = connection;
  connection = null;
  if (old && !old.users) old.client.then(c => c.close()).catch(()=>{});
}

async function request(name, args) {
  const session = connection ||= { client:connect(), users:0 };
  session.users++;
  let result;
  try {
    const client = await session.client;
    result = await client.callTool({name, arguments:args}, undefined, {timeout:30000});
  } catch (e) {
    // Retire a broken session only when concurrent requests have finished.
    if (connection === session) connection = null;
    throw failure(name, e.code ?? e.status);
  } finally { release(session); }
  return unpack(name, result);
}
function unpack(name, result) {
  let data;
  try { data = result.structuredContent ?? JSON.parse(result.content[0].text); }
  catch { throw failure(name,errorStatus({message:result?.content?.[0]?.text})); }
  if (result.isError || !data || data.error || data.ok === false || data.success === false || data.partial || data.truncated)
    throw failure(name, errorStatus(data));
  return data;
}
function failure(name, code) {
  const status = Number.isInteger(code) ? code : null;
  return Object.assign(Error('Launchpoint MCP failed: '+name+(status?' ('+status+')':'')), {status});
}
// Leave headroom below the 30/min full-history cap, including retries.
let fullPostSlot=0;
async function pacePosts(){
  const now=Date.now(),slot=Math.max(now,fullPostSlot);
  fullPostSlot=slot+2200;
  if(slot>now)await new Promise(resolve=>setTimeout(resolve,slot-now));
}
async function call(name, args) {
  if (!enabled()) throw Error('Launchpoint MCP not configured');
  if (mini) {
    const coaches = direct() && name==='internal_dashboard_get_discord_server_audit' &&
      args?.server==='coaches' && args.view==='messages';
    const names = direct() && name==='internal_dashboard_get_discord_context' &&
      args?.server==='campaign' && args.limit===50 &&
      JSON.stringify(args.fields)===JSON.stringify(['connected','messages.authorId','messages.authorName']);
    const videos = direct() && require('./capcut-videos').isVideoRead(name,args);
    const roster = direct() && require('./coach-attendance').isRosterRead(name,args);
    const inbox = direct() && require('./discord-inbox').isDiscordInboxRead(name,args);
    const queueRead = direct() && (require('./ops-queue').isQueueRead(name,args) ||
      require('./application-inbox').isApplicationRead(name,args));
    const portfolioRead = direct() && require('./portfolio').permit(name,args);
    const ranks = direct() && require('./campaign-ranks').rankRead(name,args);
    const accounting = direct() && require('./operations-total').permitted(name,args);
    const notionEvidence=direct()&&require('./notion-evidence').permitted(name,args);
    if (!notionEvidence && !ranks && !accounting && !portfolioRead && !queueRead && !coaches && !names && !videos && !roster && !inbox && !reads.has(name)) throw Error('Mini and Railway OAuth only permit reads');
    if (oauth?.status() === 'reauthorize') throw Error('Launchpoint pairing required');
    if (!direct()) {
      if(name==='list_posts'&&!args.changed_since)await pacePosts();
      return mini.request(name,args);
    }
  }
  if(feeds.has(name))return feedRead(name,async()=>{
    if(name==='list_posts'&&!args.changed_since)await pacePosts();
    return request(name,args);
  });
  const readOnly = /^(list_|get_|preview_|internal_dashboard_(list_|get_))/.test(name);
  for (let attempt=0; ; attempt++) {
    if(name==='list_posts'&&!args.changed_since)await pacePosts();
    try { return await request(name,args); }
    catch(e) {
      if (!readOnly || e.status !== 429 || attempt >= 2) throw e;
      await new Promise(resolve => setTimeout(resolve, name==='list_posts'?61000:2000 * (attempt+1)));
    }
  }
}

async function pages(read, limit = 100) {
  const rows = [];
  for (let page = 1; page <= 500; page++) {
    const r = await read({ page, limit });
    if (!Array.isArray(r.data) || r.page !== page || !Number.isInteger(r.totalPages) ||
        !Number.isInteger(r.total) || (!r.data.length && r.total)) throw Error('Invalid MCP page');
    rows.push(...r.data);
    if (page >= r.totalPages) {
      if (rows.length !== r.total) throw Error('Incomplete MCP result');
      return rows;
    }
  }
  throw Error('MCP pagination limit reached');
}

function workspace(programs, invoke = call) {
  const cache = new Map();
  async function brand(programId,readOnly=false) {
    const search = programs.find(p => p.id && p.id === programId)?.name;
    if (!search) throw Error('Unverified MCP program');
    if (cache.get(programId)?.expires > Date.now()) return cache.get(programId).brand;
    let found;
    const last=cache.get(programId);
    for(let n=0;n<3;n++){
      try{
        found=await pages(p=>invoke('list_programs_across_brands',{...p,search}));
        break;
      }catch(e){
        if([400,401,403,404].includes(e.status))throw e;
        if(n===2||e.status===429){
          if(readOnly&&last&&last.expires+23*3600000>Date.now())return last.brand;
          throw e;
        }
        await new Promise(r=>setTimeout(r,500*2**n));
      }
    }
    const matches = found.filter(p => p.programId === programId && p.brandId);
    if (matches.length !== 1) throw Error('No unique MCP workspace for program');
    cache.set(programId, { brand:matches[0].brandId, expires:Date.now()+3600000 });
    return matches[0].brandId;
  }
  async function read(name, programId, args = {}) {
    const brand_id = await brand(programId,true);
    const program = name === 'list_posts' ? { program_ids: [programId] } : { program_id: programId };
    return invoke(name, { ...args, ...program, brand_id });
  }
  async function write(name, programId, args) {
    if (!writes() || !['approve_onboarding_proof','remove_creator'].includes(name)) throw Error('MCP writes disabled');
    const request = { ...args, brand_id: await brand(programId) };
    const preview = await invoke(name, request);
    const token = preview.confirm_token || preview.confirmToken;
    if (typeof token !== 'string' || !token || preview.error) throw Error('Missing MCP confirmation');
    const result = await invoke(name, { ...request, confirm_token: token });
    if (result.confirm_token || result.confirmToken) throw Error('Unconfirmed MCP operation');
    return result;
  }
  return { read, write };
}
module.exports = { mini, setupOAuth, pair, direct, enabled, writes, pages, call, workspace };

// These two fixed calls are separate from generic MCP and the Mini queue.
module.exports.readReplyChannel=channelId=>{
  if(!direct()||!/^\d{17,20}$/.test(channelId))throw Error('Direct Discord connection required');
  return request('internal_dashboard_read_messages',{provider:'discord',chatId:channelId,limit:8});
};
module.exports.sendReviewedReply=({chatId,text,operationId,replyToMessageId,confirm_token})=>{
  if(!direct()||![chatId,replyToMessageId].every(x=>/^\d{17,20}$/.test(x)))throw Error('Invalid Discord target');
  // Only called after the portal confirmation and fresh channel check.
  // Delegated connections otherwise preview only. Preserve this on confirmation.
  return request('internal_dashboard_send_message',{provider:'discord',chatId,text,operationId,replyToMessageId,execute:true,
    ...(confirm_token?{confirm_token}:{})});
};
