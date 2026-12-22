const test=require('node:test'),assert=require('node:assert/strict');
const {senderNames,markSection}=require('../coaches-inbox');
const id=n=>'12345678901234'+n+'0000';
const items=()=>[1,2,3].map(n=>({channelId:id(9),messageId:id(n),channel:'#general',from:'Discord · 0000',category:n===3?'Artlist':'Stash'}));
const active=[{id:'stash',name:'Stash'}];
const programs=[{cid:'stash',name:'Stash',id:'program'},{cid:'artlist',name:'Artlist',id:'skip'}];
const authorIds={[id(1)]:id(4),[id(2)]:id(5),[id(3)]:id(6)};
test('full Discord IDs distinguish identical suffixes and directory reads are limited',async()=>{
  const rows=items();let calls=0;
  const resolve=senderNames({programs,rosters:()=>[{creators:[{name:'Sam',discordUserId:id(4)}]}],call:async(tool,args)=>{
    calls++;
    assert.equal(tool,'internal_dashboard_get_discord_context');
    assert.equal(args.campaignId,'program');
    assert.deepEqual(args.fields,['connected','messages.authorId','messages.authorName']);
    return {connected:true,messages:[{authorId:id(5),authorName:'Taylor'},{authorId:id(7),authorName:'Other'}]};
  }});
  await resolve(rows,authorIds,active);
  await resolve(rows,authorIds,active);
  assert.equal(calls,1);
  assert.deepEqual(rows.map(x=>x.from),['Sam','Taylor','Discord · 0000']);
});
test('missing directory cannot erase known names or prevent inbox reads',async()=>{
  const rows=items();rows[0].from='Alex';
  const resolve=senderNames({programs,rosters:()=>[],call:async()=>{throw Error('offline')}});
  await resolve(rows,authorIds,active);
  assert.deepEqual(rows.map(x=>x.from),['Alex','Discord · 0000','Discord · 0000']);
});
test('mark read is scoped to visible IDs, idempotent and rejects mixed campaigns atomically',()=>{
  const c={source:'mcp',items:items()},read={},at=new Date().toISOString();
  const mark=(section,ids)=>markSection(c,read,section,ids,at);
  assert.equal(mark('Stash',[id(1),id(3)]),null);
  assert.equal(mark('all',[id(1),id(8)]),null);
  assert.deepEqual(read,{});
  assert.equal(mark('Stash',[id(1)]),1);
  assert.equal(mark('Stash',[id(1)]),0);
  assert.deepEqual(Object.keys(read),['co:'+id(9)+':'+id(1)]);
  assert.equal(mark('all',[id(1),id(2),id(3)]),2);
  assert.equal(Object.keys(read).length,3);
  assert.ok(Object.values(read).every(m=>!m.c&&!m.start));
});
