const test = require('node:test');
const assert = require('node:assert/strict');
const {call} = require('../launchpoint-mcp');

test('MCP transport initializes and reads through tools/call only',async t=>{
  process.env.LAUNCHPOINT_MCP_URL='https://example.invalid/mcp';
  process.env.LAUNCHPOINT_MCP_TOKEN='synthetic';
  const requests=[];
  t.mock.method(global,'fetch',async(url,init)=>{
    assert.equal(String(url),process.env.LAUNCHPOINT_MCP_URL);
    assert.equal(new Headers(init.headers).get('authorization'),'Bearer synthetic');
    if(init.method==='GET')return new Response(null,{status:405});
    const {method,id,params}=JSON.parse(init.body);
    requests.push(method);
    if(method==='notifications/initialized')return new Response(null,{status:202});
    if(params?.name==='list_applications')return Response.json({jsonrpc:'2.0',id,result:{
      isError:true,content:[{type:'text',text:JSON.stringify({error:{status:403}})}]}});
    if(params?.name==='list_posts')await new Promise(resolve=>setTimeout(resolve,15));
    const result=method==='initialize'?
      {protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}}:
      {content:[{type:'text',text:JSON.stringify({data:[],page:1,total:0,totalPages:0})}]};
    return Response.json({jsonrpc:'2.0',result,id});
  });
  const r=await call('list_creators',{});
  assert.equal(r.total,0);
  assert.deepEqual(requests,['initialize','notifications/initialized','tools/call']);
  const [read,denied]=await Promise.allSettled([call('list_posts',{}),call('list_applications',{})]);
  assert.equal(read.status,'fulfilled');
  assert.equal(denied.reason.status,403);
  assert.equal(requests.filter(x=>x==='initialize').length,1);
});
