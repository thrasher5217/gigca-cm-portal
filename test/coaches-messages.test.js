const test=require('node:test'), assert=require('node:assert/strict');
const {coachesMessages,inboxCampaigns}=require('../coaches-messages');
const guildId='1552479657566142566', ty='582823252120829958';
const id=n=>n===20?'1567923552735203449':'1234567890123456'+String(n).padStart(2,'0');
const active=['Artlist','Creatify','Melius','Stash','Atria','Astrocade'].map(name=>({id:name.toLowerCase(),name}));
function setup(onRead,resolveNames,watched=active){
  let time=Date.now(), state, support, reportChannels, calls=0;
  const iso=()=>new Date(time).toISOString();
  const map={guildId,at:iso(),parents:{}}, channels=[];
  function add(n,name,parent){
    channels.push({id:id(n),name,type:parent?0:4});
    if(parent) map.parents[id(n)]=id(parent);
  }
  active.forEach((p,i)=>{add(i+1,p.name);add(i+11,'general-'+p.id,i+1);});
  add(7,'Ops');add(8,'Polymarket');add(9,'Other');
  add(20,'👥-ops-general',7);add(21,'ops-announcement',7);add(22,'private',8);
  add(23,'hotline',9);add(24,'other',9);add(25,'personal-channel',6);
  const message=(n,ch,content='Hello',authorId=id(90))=>({messageId:id(n),channelId:id(ch),sentAt:iso(),authorId,content});
  const pages={server:'coaches',guildId,view:'messages',channels,messages:[],nextOffset:null};
  const sync=coachesMessages({onRead,resolveNames,mapping:()=>map,load:()=>state,now:()=>time,campaigns:()=>watched,
    save:(s,q,r)=>{state=s;support=q;reportChannels=r;},call:async(name,args)=>{
      calls++;assert.equal(name,'internal_dashboard_get_discord_server_audit');
      assert.equal(args.server,'coaches');assert.equal(args.view,'messages');
      return args.offset?pages.more:pages;
    }});
  return {message,pages,map,sync,advance:(ms=300000)=>time+=ms,read:()=>({state,support,calls,reportChannels})};
}
test('all audit children and ops-general, only direct tags elsewhere, exclusions always win',async()=>{
  const {message:m,pages,sync,read,advance}=setup(), ping='<@!'+ty+'>';
  pages.messages=[m(31,20),m(32,21),m(33,22,ping),m(34,23,ping),m(35,24,ping),m(36,25),
    m(37,25,'',ty),m(38,25,''),m(39,14,'<@'+ty+'> dashboard broken?'),m(40,24,'@everyone @Ty'),
    m(41,24,ping+' dashboard broken?'),m(42,99,ping)];
  advance();
  await Promise.all([sync.poll(),sync.poll()]);
  const {state,support,calls}=read();
  assert.equal(calls,1);
  assert.equal(state.unmapped,1);
  assert.deepEqual(state.items.map(m=>m.messageId),[31,35,36,38,39,41].map(id));
  assert.deepEqual(support.map(x=>x.id),[id(39)]);
  assert.equal(state.summaries.length,7);
  assert.equal(state.summaries[6].name,'Ops');
  assert.equal(state.summaries[6].count,1);
  assert.deepEqual(state.missingCategories,[]);
  assert.equal(state.summaries[3].mentions,1);
  assert.equal(state.summaries[5].count,2);
  assert.equal(state.summaries[1].count,0);
  assert.equal(state.summaries[5].channels,2);
  assert.equal(state.items[1].watch,false);
  assert.match(state.items[3].text,/attachment/);
});
test('paging, retries and overlap preserve independent messages and reject incomplete reads',async()=>{
  const {message:m,pages,sync,read,advance,map}=setup();
  const a=m(30,11),b=m(31,11);
  pages.more={...pages,messages:[b,a]};
  pages.messages=[a];pages.nextOffset=1;
  advance(); await sync.poll(); advance(); await sync.poll();
  const {state}=read();
  assert.equal(state.items.length,2);
  pages.more.nextOffset=1;
  await assert.rejects(sync.poll());
  assert.equal(read().state,state);
  pages.more.guildId='wrong';await assert.rejects(sync.poll());
  pages.nextOffset=null;pages.messages=[];advance();await sync.poll();
  assert.equal(read().state.items.length,0);
  map.at=null;await assert.rejects(sync.poll());
});
test('sidebar mode never reads chat messages or navigates into a Coaches channel',async()=>{
  const script=require('node:fs').readFileSync(require.resolve('../scan/discord.js'),'utf8');
  const visits=[], window={__discScope:{mode:'coaches'}},location={};
  const nodes=['Ops','ops-general'].map((name,i)=>({getAttribute:k=>({'data-list-item-id':'channels___'+id(i+1),'aria-label':name,href:i?'link':null})[k],getBoundingClientRect:()=>({top:i})}));
  const sc={scrollTop:0,clientHeight:0,querySelectorAll:()=>nodes};
  require('node:vm').runInNewContext(script,{window,location,history:{pushState:(a,b,p)=>{visits.push(p);location.pathname=p;}},
    document:{querySelector:s=>s==='#channels'?sc:null},dispatchEvent(){},PopStateEvent:class{},setTimeout:fn=>fn()});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(visits,['/channels/'+guildId]);
  assert.equal(window.__disc.coachMap.parents[id(2)],id(1));
  assert.equal(window.__disc.coaches,undefined);
});
test('clearing the queue cannot resend a completed reply or remove other alerts',async()=>{
  const source=require('node:fs').readFileSync(require.resolve('../server.js'),'utf8');
  const routes={}, data={queue:[],state:{coaches:{source:'mcp',items:[{messageId:id(31),channelId:id(25)},{messageId:id(32),channelId:id(26)}]}}};
  for(const route of ['/api/actions','/api/runner/actions/:id','/api/actions/clear']){
    const start=source.indexOf("app.post('"+route+"'");
    require('node:vm').runInNewContext(source.slice(start,source.indexOf('\n});',start)+4),{
      app:{post:(path,...args)=>routes[path]=args.at(-1)},runnerAuth(){},crypto:require('node:crypto'),
      receipts:{reserved:()=>false},discordReply:require('../discord-reply'),replyTarget:a=>require('../discord-reply').target(data.state,a),
      QUEUE:'queue',STATE:'state',RUNNER:'runner',getQueue:()=>data.queue,readJson:k=>data[k],
      writeJson:(k,v)=>data[k]=v,SENDABLE:['coaches'],MINE:[]});
  }
  async function post(route,body,params={}){
    const res={code:200,status(n){this.code=n;return this;},json(){}};
    await routes[route]({body,params},res);
    return res.code;
  }
  const job={type:'discord_send',campaign:'coaches',live:true,guildId,channelId:id(25),channel:'#sample',replyItem:id(31),text:'Sample'};
  assert.equal(await post('/api/actions',[job,job]),409);
  assert.equal(await post('/api/actions',job),200);
  assert.equal(await post('/api/runner/actions/:id',{status:'done'},{id:data.queue[0].id}),200);
  assert.equal(await post('/api/actions/clear',{kind:'messages'}),200);
  assert.equal(data.queue.length,0);
  assert.equal(await post('/api/actions',job),409);
  assert.equal(await post('/api/actions',{...job,channelId:id(26),replyItem:id(32)}),200);
  assert.equal(data.state.coaches.items.length,2);
});
test('missing campaign reported even when both directories omit its channels',async()=>{
  const {pages,map,sync,read,advance}=setup();
  delete map.parents[id(14)];
  pages.channels=pages.channels.filter(c=>![id(4),id(14)].includes(c.id));
  advance(); await sync.poll();
  assert.deepEqual(read().state.missingCategories,['Stash']);
});
test('verified access is distinct from a completed inbox sync',async()=>{
  const reads=[];
  const {message,pages,sync,advance,read}=setup(at=>reads.push(at));
  pages.messages=[message(31,11)];
  advance();
  pages.guildId='wrong';
  await assert.rejects(sync.poll());
  assert.equal(reads.length,0);
  pages.guildId=guildId;
  pages.nextOffset=1;
  pages.more={...pages,guildId:'wrong'};
  await assert.rejects(sync.poll());
  assert.equal(reads.length,1);
  assert.equal(read().state,undefined);
  advance(); pages.nextOffset=null;
  await sync.poll();
  assert.equal(read().state.readAt,reads[1]);
  assert.ok(Date.parse(read().state.completedAt)>=Date.parse(reads[1]));
});
test('manual MCP button only runs Railway, joins an active read and requires a recent map',async()=>{
  const source=require('node:fs').readFileSync(require.resolve('../server.js'),'utf8');
  const coachesStatus={},transport={direct:()=>true};
  let handler,finish,calls=0;
  require('node:vm').runInNewContext(source.slice(source.indexOf('async function tickCoaches'),source.indexOf('const messages = campaignMessages')),{
    coachesStatus,transport,app:{post:(path,fn)=>{assert.equal(path,'/api/coaches/refresh');handler=fn;}},
    coachesSync:{poll:()=>{calls++;return new Promise(r=>finish=r);}}
  });
  const post=()=>handler({is:()=>true},{status(code){return {json:()=>code}}});
  assert.equal(post(),409);
  assert.equal(calls,0);
  coachesStatus.sidebarAt=new Date().toISOString();
  assert.equal(post(),202);assert.equal(post(),202);
  assert.equal(calls,1);
  finish();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(post(),429);
  assert.equal(calls,1);
  const ingest=source.slice(source.indexOf("app.post('/api/runner/ingest-form'"),source.indexOf('// --- user API'));
  assert.match(ingest,/writeJson\(COACH_MAP/);
  assert.doesNotMatch(ingest,/tickCoaches|coachesSync/);
});
test('failed page retries once after a pause at the same offset',async()=>{
  const source=require('node:fs').readFileSync(require.resolve('../server.js'),'utf8');
  const coachesStatus={pages:10}, offsets=[];
  const call=require('node:vm').runInNewContext('('+source.slice(source.indexOf('async(name,args)=>{',source.indexOf('const coachesSync=')),source.indexOf(', mapping:()=>readJson(COACH_MAP'))+')',{
    coachesStatus,transport:{call:async(_,args)=>{offsets.push(args.offset);throw Error('busy');}},
    setTimeout:(done,ms)=>{assert.equal(ms,65000);done();}
  });
  await assert.rejects(call('read',{offset:500}),/busy/);
  assert.deepEqual(offsets,[500,500]);
  assert.equal(coachesStatus.retryAt,null);
});
test('sender enrichment stays out of tech support and a later overlap preserves the name',async()=>{
  let first=true;
  const {pages,message,advance,sync,read}=setup(undefined,async(rows,authors)=>{
    assert.equal(authors[id(41)],id(90));
    if(first)rows[0].from='Sample Sender';
    first=false;
  });
  pages.messages=[message(41,14,'Is the dashboard broken?')];
  for(let i=0;i<2;i++){
    advance();await sync.poll();
    assert.equal(read().state.items[0].from,'Sample Sender');
    assert.equal(read().support[0].author,'Discord · '+id(90).slice(-4));
    assert.ok(!JSON.stringify(read().support).includes('Sample Sender'));
  }
});

test('CapCut CM receives all Coaches messages without changing audit and support scope',async()=>{
  const settings=active.map(c=>({...c,active:true,role:'GigaCM'}));
  const cap={id:'capcut',name:'CapCut',role:'CM',active:true};
  const watched=inboxCampaigns([...settings,cap,{...cap,id:'other',name:'Other'}]);
  assert.deepEqual(inboxCampaigns([...settings,{...cap,active:false}]),active);
  const {pages,map,message,sync,read,advance}=setup(undefined,undefined,watched);
  pages.channels.push({id:id(45),type:4,name:'CapCut'});
  for(const n of [46,47]){
    pages.channels.push({id:id(n),type:0,name:n===46?'general-capcut':'sample-coach'});
    map.parents[id(n)]=id(45);
  }
  pages.messages=[message(51,46,'Is the dashboard broken?'),message(52,47),message(53,47,'<@'+ty+'> hi'),
    message(54,24),message(55,46,'my reply',ty),message(56,11,'Is the dashboard broken?')];
  advance();await sync.poll();
  const {state,support,reportChannels}=read();
  const capSummary=state.summaries.find(s=>s.name==='CapCut');
  assert.equal(capSummary.channels,2);
  assert.equal(capSummary.count,3);
  assert.equal(capSummary.mentions,1);
  assert.deepEqual(state.items.filter(m=>m.category==='CapCut'&&m.watch).map(m=>m.messageId),[51,52,53].map(id));
  assert.equal(state.items.length,4);
  assert.deepEqual(support.map(s=>s.id),[id(56)]);
  assert.ok(!reportChannels.some(c=>c.endsWith(':CapCut')));
  assert.equal(reportChannels.length,7);
});
test('weekly format bot and bot tags stay out of counts, support and cached previews, human questions stay linked',async()=>{
  const {message:m,pages,sync,read,advance}=setup();
  const bot='**Example, week of Dec 20**\n🟩 **1 of 10** submitted · ✅ 1 approved\nDue Saturday 11:59 PM EST';
  pages.messages=[m(51,11,'Can you check this format?'),m(52,11,bot),{...m(53,11,'<@'+ty+'> platform issue?'),authorIsBot:true},m(54,11,bot,'1516872874512613446')];
  advance();await sync.poll();
  const {state,support}=read(),first=state.summaries[0];
  assert.equal(first.count,1);assert.equal(first.mentions,0);
  assert.equal(first.messageId,id(51));assert.equal(first.channelId,id(11));
  assert.equal(state.summaries[6].channelId,id(20));
  assert.equal(support.length,1);
  const cached=require('../coaches-messages').humanInbox({...state,items:[{...state.items[0],text:bot},...state.items]});
  assert.equal(cached.items.length,1);
});

test('YRI coaching alerts are notification-only while active',()=>{
  const yri={id:'yri',name:'YRI',role:'Coach',active:true};
  assert.deepEqual(inboxCampaigns([yri]),[{id:'yri',name:'YRI',notificationsOnly:true}]);
  assert.deepEqual(inboxCampaigns([{...yri,active:false}]),[]);
});

test('only a direct reply from Ty in the same channel resolves a coaching alert',async()=>{
  const {message:m,pages,sync,read,advance}=setup();
  pages.messages=[m(31,11),m(32,11),{...m(33,11,'ok',ty),replyToMessageId:id(31)},
    {...m(34,12,'ok',ty),replyToMessageId:id(32)}];
  advance();await sync.poll();
  assert.deepEqual(read().state.items.map(m=>!!m.answered),[true,false]);
});
