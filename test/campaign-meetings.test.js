const test=require('node:test'),assert=require('node:assert/strict');
const {candidates,resolve,cards}=require('../campaign-meetings');
const event={title:'Granola note: Example audit',id:'a',occurredAt:'2026-01-01T00:01:00Z',
  body:'Reviewed the new format\nNext steps\nReview results on Tuesday\ntest@example.invalid\n$1000'};
const x={title:'Example / Example audit',source:'calls',at:event.occurredAt,open:{arguments:{clientId:'c'}},
  link:'https://notes.granola.ai/d/12345678-0000-0000-0000-000000000000'};
test('campaign names need a whole word or repeated body evidence',()=>{
  const p={name:'Example'};
  const intro={...event,title:'Examples',body:'Example'};
  assert.deepEqual(candidates([event,intro],p,true),[event]);
  assert.equal(candidates([{...intro,body:'Example Example Example'}],p,true).length,1);
});
test('matching uses client, exact date and title and a direct Granola link',async()=>{
  for(const bad of [{at:'other'},{open:null},{title:'Other'},{link:x.link+'?redirect=foo'},{link:x.link.replace('.ai','.ai.evil')}])
    assert.equal((await resolve(async()=>({results:[{...x,...bad}]}),'c',[event])).size,0);
  const links=await resolve(async()=>({results:[x,x]}),'c',[event]);
  assert.equal(links.get('a'),x.link);
  assert.deepEqual(await resolve(null,'c',[event],links),links);
  assert.equal((await resolve(async()=>{throw Error()},'c',[event])).size,0);
  const [card]=cards([event],links);
  assert.deepEqual(card.points,['Reviewed the new format']);
  assert.deepEqual(card.actions,['Review results on Tuesday']);
  assert.equal(card.body,undefined);
});
test('private lines stay out of previews and conflicting links fail closed',async()=>{
  const body=['Creator payouts are late','Salaries and contracts are changing','We pay creators 500 dollars per video','Internal CPM is 0.80','Call 555-1234 today'].join('\n');
  assert.deepEqual(cards([{...event,body}],new Map())[0].points,[]);
  assert.equal((await resolve(async()=>({results:[x,{...x,link:x.link.replace('1234','0000')}]}),'c',[event])).size,0);
  assert.equal((await resolve(async()=>({results:[{...x,title:x.title+' '}]}),'c',[event])).size,1);
});
test('limit query sizes, rotate misses and surface search failures',async()=>{
  const events=Array.from({length:16},(_,i)=>({...event,id:String(i),title:i+'a'.repeat(350)}));
  const state={},args=[];
  const read=async(_,a)=>{args.push(a);return {results:[]}};
  await resolve(read,'c',events,new Map(),state,1);
  assert.ok(args.every(a=>a.query.length<=300&&a.alternatives.every(x=>x.length<=120)));
  assert.equal(state.retry.size,5);
  await resolve(read,'c',events,new Map(),state,2);
  assert.equal(state.retry.size,10);
  await resolve(async()=>{throw Error()},'c',events,new Map(),state,3);
  assert.equal(state.failed,true);
});
test('non-audit program reads paginated CRM, reuses links and retains last scan on failure',async()=>{
  const {portfolio}=require('../portfolio-sync');
  let now=Date.now(),searches=0,fail=false;
  const call=async(name,args)=>{
    if(name.endsWith('list_campaigns'))return {rows:[{id:'p',name:'Example',clientId:'c'}],totalRows:1};
    if(name.endsWith('get_crm_client_timeline')){
      if(fail)throw Error();
      return args.before?{events:[{...event,source:'granola'}]}:{events:[{...event,source:'manual'}],nextCursor:'more'};
    }
    if(name.endsWith('search_company')){searches++;return {results:[x]}}
    throw Error();
  };
  const sync=portfolio({call,clock:()=>now,enabled:()=>true,audits:()=>[],programs:()=>[{id:'p',cid:'demo',name:'Example'}]});
  await sync.refresh();
  assert.equal(sync.meetingHistory().demo.rows[0].url,x.link);
  now+=16*60000;await sync.refresh();assert.equal(searches,1);
  fail=true;now+=16*60000;await sync.refresh();
  assert.equal(sync.meetingHistory().demo.failed,true);
  assert.equal(sync.meetingHistory().demo.rows.length,1);
});
test('one unavailable query does not block later searches',async()=>{
  const state={},events=[...Array.from({length:4},(_,i)=>({...event,id:'bad'+i,title:'Bad title '+i})),event];
  const result=await resolve(async(_,a)=>{
    if(a.query.startsWith('Bad'))throw Error();
    return {results:[x]};
  },'c',events,new Map(),state);
  assert.equal(result.get(event.id),x.link);
  assert.equal(state.failed,true);
  assert.equal(state.retry.size,4);
});
test('retain links with private titles, allow dates and omit sensitive preview text',()=>{
  const body=['Payment to the creator is late','Invoice for five thousand is outstanding','We offer 500 per video','Paying wages this week','This pays enough for everyone'].join('\n');
  const events=['Example budget','Example @ weekly','Example sync 2026-01-15'].map(title=>({...event,title,body}));
  const rows=cards(candidates(events,{name:'Example'},false),new Map([['a',x.link]]));
  assert.deepEqual(rows.map(r=>r.title),['Campaign meeting','Campaign meeting','Example sync 2026-01-15']);
  assert.ok(rows.every(r=>r.url===x.link&&!r.points.length&&!r.actions.length));
});
