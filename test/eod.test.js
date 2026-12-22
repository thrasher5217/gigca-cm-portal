const test=require('node:test'),assert=require('node:assert/strict');
const {isReport,notes,reports,archive}=require('../eod');
const {GUILD,TY}=require('../coaches-messages');
const start=Number(BigInt(GUILD)>>22n)+1420070400000,day=86400000;
const iso=t=>new Date(t).toISOString();
const channel='111111111111111111',category='222222222222222222',author='333333333333333333';
const messageId='444444444444444444',another='555555555555555555';
const text='**EOD report**\nWhat I worked on\nReviewed videos\nWins\nGoal reached\nBlockers\nWaiting on access\n@Ty can you approve?';
const row={messageId,channelId:channel,from:'Sample',category:'Stash',lastAt:iso(start+5000),text};
test('report headings and template, no ordinary deadline or reminder',()=>{
  assert.ok(isReport(text));assert.ok(isReport('What I worked on\nReviewed drafts\nWins\nGoal reached'));
  for(const t of ['Can you do this by EOD?', 'EOD reminder\nPlease submit today','EOD is the deadline','Planning for tomorrow'])assert.ok(!isReport(t));
});
test('quote requests, wins and risks separately, excluding empty sections',()=>{
  assert.deepEqual(notes(text),{actions:['@Ty can you approve?'],flags:['Waiting on access'],highlights:['Goal reached']});
  assert.deepEqual(notes('Blockers: None\nWins: N/A\nTomorrow\nWrite script'),{actions:[],flags:[],highlights:[]});
});
test('split report stays scoped to one author and channel and links all parts',()=>{
  const b={...row,messageId:another,text:'Tomorrow\nReview content',lastAt:iso(start+10000)};
  const ids={[messageId]:author,[another]:author};
  assert.deepEqual(reports([b,row],ids)[0].parts,[messageId,another]);
  assert.equal(reports([row,b],{...ids,[another]:channel})[0].parts.length,1);
  assert.equal(reports([row,{...b,channelId:category}],ids)[0].parts.length,1);
  assert.equal(reports([row],{[messageId]:TY}).length,0);
});
function setup(){
  let state={},time=start+2*day;
  const map={at:iso(time),guildId:GUILD,parents:{[channel]:category}};
  const channels=[{type:4,name:'Stash',id:category},{type:0,name:'coach',id:channel},{type:0,id:'1567923552735203449',name:'ops-general'}];
  const page={guildId:GUILD,server:'coaches',view:'messages',channels,messages:[{authorId:author,messageId,channelId:channel,sentAt:row.lastAt,content:text}],nextOffset:null};
  const pages=[];
  const app=archive({load:()=>state,save:s=>state=s,call:async()=>pages.shift(),mapping:()=>map,campaigns:()=>[{id:'stash',name:'Stash'}],resolveNames:async()=>{},pause:async()=>{},now:()=>time});
  const snap={items:[],authorIds:{},scannedAt:iso(time),windowStart:iso(start+day)};
  app.live(snap);
  return {app,page,pages,snap,advance:()=>{time+=300001;map.at=iso(time)}};
}
test('do not advance or publish partial history on failed pages, resume to guild creation',async()=>{
  const {app,page,pages,advance}=setup();
  pages.push({...page,nextOffset:1},null);
  await app.step();assert.equal(app.view().cursor,start+day);assert.equal(app.view().rows.length,0);
  advance();pages.push({...page,messages:[]});await app.step();
  assert.equal(app.view().cursor,start+day/2);
  pages.push({...page,nextOffset:1},{...page,messages:[]});await app.step();
  assert.ok(app.view().complete);assert.equal(app.view().rows.length,1);assert.equal(app.view().rows[0].author,undefined);
});
test('only mapped campaign reports, never Ops, deleted messages or own posts',async()=>{
  const {app,page,pages}=setup();
  pages.push({...page,messages:[{...page.messages[0],deletedAt:iso(start)},{...page.messages[0],authorId:TY},{...page.messages[0],channelId:'1567923552735203449'}]});
  await app.step();assert.equal(app.view().rows.length,0);
});
test('live overlap deduplicates, reflects edits and deletions, and keeps older reports',async()=>{
  const {app,page,pages,snap}=setup();
  pages.push(page);await app.step();
  const recent={...row,lastAt:iso(start+day+1000),messageId:another};
  const live={...snap,items:[recent],authorIds:{[another]:author}};
  app.live(live);app.live(live);assert.equal(app.view().rows.length,2);
  app.live({...live,items:[{...recent,text:text+' edited'}]});assert.ok(app.view().rows[0].text.endsWith('edited'));
  app.live(snap);assert.equal(app.view().rows.length,1);
  app.live({...snap,windowStart:iso(start+3*day),scannedAt:iso(start+4*day)});
  assert.ok(app.view().gap);pages.push({...page,messages:[]});await app.step();assert.ok(!app.view().gap);
});
test('newly mapped campaign channels restart historical coverage',async()=>{
  const {app,pages,page,snap}=setup();
  pages.push(page);await app.step();assert.ok(app.view().complete);
  app.live(snap,[channel+':Stash']);assert.equal(app.view().complete,false);
  assert.equal(app.view().cursor,start+day);
});
test('continuation across refresh boundary updates the existing report once',()=>{
  const {app,snap}=setup();
  const t=start+day+5000;
  const a={...row,lastAt:iso(t)},b={...row,messageId:another,lastAt:iso(t+10000),text:'@Ty please check this'};
  const authorIds={[messageId]:author,[another]:author};
  app.live({...snap,items:[a],authorIds});
  app.live({...snap,windowStart:iso(t+1000),items:[a,b],authorIds});
  assert.equal(app.view().rows.length,1);
  assert.deepEqual(app.view().rows[0].parts,[messageId,another]);
  assert.ok(app.view().rows[0].notes.actions.includes(b.text));
  app.live({...snap,windowStart:iso(t+1000),items:[a],authorIds});
  assert.deepEqual(app.view().rows[0].parts,[messageId]);
  assert.ok(!app.view().rows[0].notes.actions.includes(b.text));
});
test('live MCP sync retains late asks and supplies only mapped campaign channels to archive',async()=>{
  const {app,snap}=setup();
  const end=Date.parse(snap.scannedAt);
  const channels=[{type:4,name:'Stash',id:category},{type:0,name:'coach',id:channel},{type:0,id:'1567923552735203449',name:'ops-general'}];
  const messages=[{messageId,channelId:channel,authorId:author,sentAt:iso(end-5000),content:'EOD report\n'+'a'.repeat(4100)+'\n@Ty can you check this?'}];
  const sync=require('../coaches-messages').coachesMessages({
    now:()=>end,load:()=>null,mapping:()=>({guildId:GUILD,parents:{[channel]:category},at:iso(end)}),
    campaigns:()=>[{id:'stash',name:'Stash'}],call:async()=>({server:'coaches',guildId:GUILD,view:'messages',channels,messages,nextOffset:null}),
    save:(s,q,scope)=>{assert.deepEqual(scope,[channel+':Stash']);app.live(s,scope)}
  });
  await sync.poll();
  assert.deepEqual(app.view().rows[0].notes.actions,['@Ty can you check this?']);
});
test('truncated MCP pages split directory and messages and retry the same offset',async()=>{
  const {readPage}=require('../coaches-messages');
  const base={guildId:GUILD,server:'coaches',view:'messages'};
  const channels=[{id:channel}],requests=[];
  const call=async(name,a)=>{
    requests.push(a);
    if(!a.fields)return {...base,channels:[],messages:[],answerLimit:{},nextOffset:50};
    if(a.fields.includes('channels.id'))return {...base,channels};
    if(a.limit===50)return {...base,answerLimit:{},messages:[],nextOffset:50};
    return {...base,messages:[row],nextOffset:null};
  };
  const p=await readPage(call,{limit:50,offset:0});
  assert.deepEqual(p.channels,channels);assert.deepEqual(p.messages,[row]);
  assert.deepEqual(requests.map(r=>[r.offset,r.limit]),[[0,50],[0,1],[0,50],[0,25]]);
  await assert.rejects(readPage(async()=>({...base,answerLimit:{}}),{limit:50,offset:0}),/Incomplete/);
});
test('recent inbox reports show while historical coverage remains pending',()=>{
  const {app,snap}=setup();
  const fresh=archive({load:()=>s0,save:v=>s0=v,campaigns:()=>[{id:'stash',name:'Stash'}]});
  let s0={};
  fresh.live({...snap,items:[row],authorIds:{[messageId]:author}});
  fresh.live({...snap,items:[row],authorIds:{[messageId]:author}});
  const s=fresh.view();
  assert.equal(s.rows.length,1);assert.equal(s.cursor,start+day);
  assert.equal(s.complete,false);
});
test('removing a campaign channel drops its prior credit immediately',()=>{
  const {app,snap}=setup();
  app.live({...snap,items:[{...row,lastAt:iso(start+day+10000)}],authorIds:{[messageId]:author}},[channel+':Stash']);
  assert.equal(app.view().rows.length,1);
  app.live({...snap,windowStart:iso(start+day+20000),items:[{...row,channelId:another}],authorIds:{[messageId]:author}},[another+':Stash']);
  assert.equal(app.view().rows.length,0);
});
