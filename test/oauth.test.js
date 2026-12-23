const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {oauthStore,endpoint} = require('../launchpoint-oauth');
const {reads,discord} = require('../mini-bridge');
const key = 'synthetic-test-key-only';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'gigacm-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const stats = {refresh:0, calls:0, reject:false, wrongGuild:false};
  t.mock.method(global,'fetch',async (url,init)=>{
    assert.equal(init.redirect,'error');
    if (String(url).endsWith('/oauth/register')) {
      const client = JSON.parse(init.body);
      assert.equal(client.token_endpoint_auth_method,'none');
      return Response.json({...client,client_id:'public-test'});
    }
    if (String(url).endsWith('/oauth/token')) {
      const form = new URLSearchParams(init.body);
      assert.equal(form.get('client_id'),'public-test');
      assert(!form.has('resource'));
      if (form.has('refresh_token')) {
        stats.refresh++;
        if (stats.reject) return Response.json({error:'invalid_grant'},{status:400});
        return Response.json({token_type:'Bearer',access_token:'renewed',expires_in:600});
      }
      assert(form.get('code_verifier').length>=43);
      return Response.json({token_type:'Bearer',access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:600});
    }
    assert.equal(String(url),endpoint);
    if (init.method==='GET') return new Response(null,{status:405});
    const auth = new Headers(init.headers).get('authorization');
    if (stats.expired && auth==='Bearer synthetic-access') return new Response(null,{status:401});
    assert.equal(auth,stats.expired?'Bearer renewed':'Bearer synthetic-access');
    const {method,id,params} = JSON.parse(init.body);
    if (method==='notifications/initialized') return new Response(null,{status:202});
    let result;
    if (method==='initialize') result={protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'test',version:'1'}};
    else if (method==='tools/list') result={tools:[...reads].map(name=>({name,inputSchema:{type:'object'}}))};
    else {
      assert.equal(method,'tools/call');
      stats.calls++;
      const args=params.arguments;
      if (params.name==='list_posts') assert.equal(args.limit,500);
      if (stats.deny && params.name==='list_posts' && args.program_ids[0]==='second')
        return Response.json({jsonrpc:'2.0',id,result:{isError:true,content:[]}});
      const data=params.name===discord ? {campaignId:args.campaignId,connected:true,guildId:stats.wrongGuild?'wrong':'1569756845319520387',rows:[]} :
        {data:[{programId:args.search,brandId:'fixture'}],page:1,totalPages:1,total:1};
      result={content:[{type:'text',text:JSON.stringify(data)}]};
    }
    return Response.json({jsonrpc:'2.0',id,result});
  });
  return {dir,stats};
}
async function begin(store) {
  const u = new URL((await store.begin(42345)).url);
  assert.equal(u.searchParams.get('code_challenge_method'),'S256');
  assert.equal(u.searchParams.get('redirect_uri'),'http://127.0.0.1:42345/callback');
  assert(!u.searchParams.has('resource'));
  return {code:'fixture',state:u.searchParams.get('state')};
}
test('one-use pairing, encrypted restart, refresh coalescing and recovery',async t=>{
  const {dir,stats}=fixture(t);
  let now=0;
  const s=oauthStore(dir,key,()=>now);
  await assert.rejects(s.begin(0));
  const first=await begin(s);
  await assert.rejects(s.finish({...first,state:'bad'},assert.fail));
  now+=600001;
  await assert.rejects(s.finish(first,assert.fail));
  const second=await begin(s);
  await s.finish(second,async()=>{});
  await assert.rejects(s.finish(second,assert.fail));
  const file=path.join(dir,'launchpoint-oauth.bin');
  assert.equal(fs.statSync(file).mode & 0o777,0o600);
  assert(!fs.readFileSync(file).includes('synthetic'));
  assert.equal(oauthStore(dir,key+'x').status(),'reauthorize');
  const restored=oauthStore(dir,key,()=>now);
  assert.equal(await restored.access(),'synthetic-access');
  now+=600000;
  stats.reject=true;
  await assert.rejects(restored.access(),/refresh failed/);
  assert.equal(restored.status(),'refresh failed');
  stats.reject=false;
  assert.deepEqual(await Promise.all([restored.access(),restored.access()]),['renewed','renewed']);
  assert.equal(stats.refresh,2);
  assert.equal(restored.status(),'connected');
});
test('only verified pairing replaces Mini, 401 renews once and writes stay blocked',async t=>{
  const {dir,stats}=fixture(t);
  process.env.LAUNCHPOINT_MCP_MODE='mini';
  process.env.RUNNER_TOKEN=key;
  process.env.LAUNCHPOINT_MCP_WRITES='enabled';
  const mcp=require('../launchpoint-mcp');
  const s=mcp.setupOAuth(dir,key);
  const programs=['test','second'].map(id=>({id,name:id,cid:id}));
  stats.wrongGuild=true;
  await assert.rejects(mcp.pair(await begin(s),programs),/Discord check failed/);
  assert(!mcp.direct());
  stats.wrongGuild=false;
  stats.deny=true;
  await assert.rejects(mcp.pair(await begin(s),programs),/list_posts/);
  assert(!mcp.direct());
  stats.deny=false;
  stats.calls=0;
  await mcp.pair(await begin(s),programs);
  assert(mcp.direct());
  assert(!mcp.writes());
  await assert.rejects(mcp.call('remove_creator',{}));
  stats.expired=true;
  await mcp.call('list_creators',{});
  assert.equal(stats.refresh,1);
  assert.equal(stats.calls,2*reads.size+1);
  assert.equal(mcp.mini.claim('messages'),null);
  assert.equal(mcp.mini.claim('analytics'),null);
});
test('a failed re-pair preserves the previously verified grant',async t=>{
  const {dir}=fixture(t);
  const store=oauthStore(dir,key);
  await store.finish(await begin(store),async()=>{});
  const second=await begin(store);
  await assert.rejects(store.finish(second,async()=>{throw Error('Missing tool')}),/Missing tool/);
  await assert.rejects(store.finish(second,assert.fail));
  assert.equal(store.status(),'connected');
  assert.equal(await oauthStore(dir,key).access(),'synthetic-access');
});
