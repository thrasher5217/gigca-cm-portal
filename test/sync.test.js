const test=require('node:test');
const assert=require('node:assert/strict');
const mcp=require('../launchpoint-mcp');

test('analytics use scoped MCP reads and do not overwrite a failed campaign',async t=>{
  process.env.LAUNCHPOINT_MCP_URL='https://example.invalid';
  process.env.LAUNCHPOINT_MCP_TOKEN='fake';
  // Exercise the Mini route, which previously requested smaller post pages.
  const originalMini=mcp.mini;
  mcp.mini={};
  t.after(()=>{mcp.mini=originalMini;});
  const lookups=[];
  t.mock.method(mcp,'workspace',()=>({
    read:async(name,id,args)=>{
      const page=data=>({page:1,total:data.length,totalPages:1,data});
      lookups.push([name,id]);
      if(name==='get_program')return {data:{briefs:[]}};
      if(name==='list_posts'){
        assert.equal(args.limit,500);
        if(id===lp.programs()[0].id){
          const data=Array.from({length:args.page===1?500:1},(_,i)=>({
            id:args.page+'-'+i,programId:id,creatorId:'example',uploadedAt:Date.now(),views:1
          }));
          return require('../runner/mcp-reader').clean(name,{page:args.page,total:501,totalPages:2,data});
        }
        return page([]);
      }
      if(name==='list_creators'){
        if(id===lp.programs().find(p=>p.cid==='atria').id)throw Error('unavailable');
        return page([{id:'example',name:'Test',campaigns:[{contractStatus:'active',programId:id,handles:[]}]}]);
      }
      if(name==='list_applications')return page([]);
      if(name==='list_relay_formats')return page([]);
      throw Error('unexpected tool');
    }
  }));
  const lp=require('../lp-mcp');
  let state;
  const result=await lp.sync({readState:()=>null,mergeState:s=>state=s,log:()=>{}});
  assert.deepEqual(Object.keys(result.errs),['atria']);
  assert.equal(state.campaigns.length,6);
  assert.equal(state.campaigns.find(c=>c.id==='capcut').viewsAllTime,501);
  assert.equal(state.scanStatus.lpSource,'mcp');
  assert.equal(state.campaigns.some(c=>c.id==='atria'),false);
  const id=lp.programs()[0].id;
  assert.equal((await lp.applications(id)).pending,0);
  assert.equal(await lp.pendingCount(id),0);
  assert.deepEqual((await lp.relayFormats([{cid:'capcut',programId:id}])).campaigns.capcut.formats,[]);
  assert.equal(lookups.some(([,id])=>!id),false);
});
