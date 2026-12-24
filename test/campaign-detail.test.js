const test=require('node:test'),assert=require('node:assert/strict');
const {team,formats,observe,notion,mergeHistory}=require('../campaign-detail');
const now=Date.parse('2026-12-24T12:00:00Z');
test('Pay uses official projections, including zero, and derives only missing units in scope',()=>{
  const a={uid:'a',offerId:'x',cycleStartsAt:'2026-12-01',projectedCents:0,details:{activeCreatorRatio:0}};
  const p={viewerMode:'team',statements:[a,{...a,uid:'b',details:{},projectedCents:999}]};
  const sc={coaches:[{coachUid:'b',seats:[{offerId:'y',activeCreatorRatio:1,podSize:40},{offerId:'x',activeCreatorRatio:.5,podSize:7}]}]};
  const t=team(p,sc,'x','2026-12');
  assert.equal(t.acu,3.5);assert.equal(t.projected,999);assert.equal(t.mixed,true);
  assert.equal(team(p,null,'x','2026-12').acu,null);
  assert.throws(()=>team({...p,viewerMode:'self'},sc,'x','2026-12'));
  assert.throws(()=>team(p,sc,'x','2027-01'));
  assert.throws(()=>team({...p,statements:[a,a]},sc,'x','2026-12'));
});
test('format inventory requires complete pages, counts active only, and never counts the baseline',async()=>{
  const read=async(_,a)=>({selectedCampaignId:'a',formats:[{id:'x'+a.offset,stage:a.offset?'active':'draft'}],nextOffset:a.offset?null:1});
  assert.deepEqual(await formats(read,'a'),['x1']);
  await assert.rejects(formats(read,'b'));
  const base=observe(null,['z'],now),after=observe(base,['z','a'],now+60000);
  assert.deepEqual(base.added,[]);assert.equal(after.added.length,1);
  assert.equal(observe(after,['a','b'],now+86400000).added.length,0);
});
test('Notion links need a page id and a branded title or official channel',()=>{
  const id='a'.repeat(32),content='https://app.notion.com/p/group/Example-Guide-'+id+'?foo=bar';
  assert.equal(notion([{content}],'Example')[0].url,content.split('?')[0]);
  assert.equal(notion([{content}],'Other').length,0);
  assert.equal(notion([{content:content.replace('com','com.evil')}],'Example').length,0);
});
test('review requires evidence, deduplicates links, preserves history across incomplete briefs',()=>{
  const url='https://notes.granola.ai/d/meeting',day='2026-12-22',summary='Review';
  const event={day,kind:'miss',url:'https://example.slack.com/archives/ABC/p123',owner:'Example',what:'Status',basis:'Deadline'};
  const calls=[{url,day,summary,tasks:[{task:'Review',state:'done'}]}];
  const first=mergeHistory({},{x:{calls,events:[{...event,agreement:url,url}]}},['x'],now);
  assert.equal(first.x.events[0].kind,'open');assert.equal(first.x.calls[0].tasks[0].state,'verify');
  const next=mergeHistory(first,{x:{events:[{...event,agreement:url},{...event,url:'javascript:alert()'}]}},['x'],now);
  assert.equal(next.x.events.length,1);assert.equal(next.x.events[0].kind,'miss');assert.equal(next.x.calls.length,1);
  assert.equal(mergeHistory(next,{},['x'],now+31*86400000).x.events.length,0);
});
test('shared call can support distinct outcomes and exclusions persist when evidence updates',()=>{
  const e={owner:'Team member',day:'2026-12-23',agreement:'https://notes.granola.ai/d/start',
    url:'https://notes.granola.ai/d/end',basis:'First task',what:'Delivered',kind:'win'};
  const a=mergeHistory({},{x:{events:[e,{...e,basis:'Second task',kind:'miss'}]}},['x'],now);
  assert.deepEqual(a.x.events.map(x=>x.kind),['win','miss']);
  a.x.events[0].excluded=true;
  const b=mergeHistory(a,{x:{events:[{...e,what:'New wording',url:'https://notes.granola.ai/d/new'}]}},['x'],now);
  assert.equal(b.x.events.length,2);
  assert.equal(b.x.events.find(x=>x.kind==='win').excluded,true);
});
test('coach pay archives exact zero only, preserves totals and isolates the toggle by campaign and month',()=>{
  const listeners=[];
  const detail=require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../public/campaign-detail.js'),'utf8')+';campaignDetail',{
    document:{addEventListener:(type,fn)=>listeners.push(fn)},esc:String
  });
  const people=[{name:'Zero',acu:0,projected:500},{name:'Tiny',acu:.001},{name:'Unknown',acu:null}];
  const show=(id='sample',month='2026-12',rows=people)=>detail.render({finance:{programId:id},pay:{month,projected:500,people:rows}});
  const [main,archive]=show().split('<div class="payArchive">');
  assert.match(main,/Tiny.*&lt;0.01.*Unknown/s);
  assert.doesNotMatch(main,/Zero/);
  assert.match(main,/\$5.00 projected/);
  assert.match(archive,/aria-expanded="false".*hidden.*Zero/s);
  const button={dataset:{payArchive:'sample-2026-12'},getAttribute:()=>String(!button.nextElementSibling.hidden),setAttribute(){},nextElementSibling:{hidden:true}};
  const click=()=>listeners.forEach(fn=>fn({target:{closest:s=>s==='[data-pay-archive]'?button:null}}));
  click();
  assert.match(show(),/aria-expanded="true"/);
  assert.match(show('other'),/aria-expanded="false"/);
  assert.match(show('sample','2027-01'),/aria-expanded="false"/);
  click();
  assert.equal(button.nextElementSibling.hidden,true);
  assert.match(show('a','2026-12',people.slice(0,1)),/All team members have zero/);
  assert.doesNotMatch(show('a','2026-12',people.slice(1)),/data-pay-archive/);
});
