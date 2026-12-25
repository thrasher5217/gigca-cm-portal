const test=require('node:test'), assert=require('node:assert/strict');
const P=require('../portfolio'),{signals,portfolio}=require('../portfolio-sync');
const work=require('../ops-work');
const today='2026-12-23',now=Date.parse(today+'T12:00:00Z');
test('signed time boxes, drains and missing budgets',()=>{
  const terms={startsOn:'2026-01-01',endsOn:'2026-03-31',committedCents:60000,targetCpmCents:300};
  assert.equal(P.target(terms).monthly,20000);
  assert.equal(P.target({...terms,endsOn:null}).drain,true);
  assert.equal(P.target({...terms,endsOn:null}).monthly,60000);
  assert.equal(P.target({...terms,endsOn:'2025-01-01'}).monthly,null);
  assert.equal(P.target({}).target,null);
});
test('completed windows compute weighted CPM, not a mean of daily rates',()=>{
  const rows=Array.from({length:60},(_,i)=>({posts:1,views:i,spendCents:10,cpmTotals:{views:i,spendCents:10}}));
  const w=P.trends(rows);
  assert.equal(w[1].current.views,59);
  assert.equal(w[7].previous.posts,7);
  assert.equal(w[30].current.cpm,300000/1335);
  assert.equal(w[30].previous.views,435);
  assert.equal(P.trends([{}])[1].current.cpm,null);
});
const list=['a','b','c'].map((id,i)=>({id,name:id,clientId:i===2?'other':'shared',campaignKind:'ugc','opsOwner.clientUserId':id,'opsOwner.name':id}));
test('weighted peer rankings suppress incomplete kinds and honor ties',()=>{
  const reads=new Map([['a',{posts:8,creators:1}],['b',{posts:4,creators:4}]]);
  assert.deepEqual(P.ranks(list,reads).rows,[]);
  reads.set('c',{posts:4,creators:4});
  assert.deepEqual(P.ranks(list,reads).rows.map(x=>x.rank),[1,2,2]);
});
test('never credit a partial shared account, deduplicate full accounts and expire prior month',()=>{
  const input={list,accounts:{month:'2026-12',clients:[{clientId:'shared',deliveredGrossProfitCents:-1500}]},
    crm:new Map([['shared',{related:['a','b'],targets:[{id:'a'},{id:'b'}]}]]),notes:new Map(),series:new Map(),asOf:today};
  const partial=P.build({...input,audits:list.slice(0,1)});
  assert.equal(partial.auditProfit,null);
  assert.equal(partial.rows[0].shared,true);
  assert.equal(P.build({...input,audits:list}).auditProfit,-1500);
  assert.equal(P.build({...input,audits:list,asOf:'2027-01-01'}).auditProfit,null);
});
test('scoped reads close on truncation and never accept arbitrary requests',async()=>{
  const read=P.reader(async(name,args)=>{
    assert.ok(P.permit(name,args));
    assert.ok(!P.permit(name,{...args}));
    return {partial:true};
  });
  await assert.rejects(read('list_campaigns',{}));
});
test('channel-specific questions, Slack matches and EOD lines filter answered messages',()=>{
  const m={category:'Demo',watch:true,channelId:'123456789012345678',messageId:'111111111111111111',text:'Can you help?',lastAt:new Date(now).toISOString()};
  const inbox={items:[m],authorIds:{[m.messageId]:'123456789012345678'}};
  const input={reports:{rows:[{campaign:'Demo',at:m.lastAt,notes:{flags:['blocked'],actions:[]}}]},inbox,
    slack:[{channel:'#demo',text:'test'},{channel:'#demo2',text:'other'}],issues:[],sends:[],now};
  const get=()=>signals([{name:'Demo',channel:'demo'}],input)[0];
  assert.equal(get().questions.length,1);assert.equal(get().waiting.length,1);
  assert.equal(get().highlights.length,1);
  input.sends=[{campaign:'coaches',replyItem:m.messageId,status:'pending'}];
  assert.equal(get().questions.length,0);
});
test('connection is read-only, revocable, and excludes raw text and contract terms',()=>{
  const routes={},app={get:(path,h)=>routes[path]=h,post:(path,h)=>routes[path]=h};
  let config={},code;
  const value=work.summary({rows:[{questions:[{text:'PRIVATE'}],waiting:[],highlights:[],work:[],terms:{private:'PRIVATE'}}]},[]);
  assert.ok(!JSON.stringify(value).includes('PRIVATE'));
  const opts={enabled:()=>true,load:()=>config,save:c=>config=c,read:()=>value};
  work.routes(app,opts);work.manage(app,opts);
  const key=require('crypto').randomBytes(32).toString('base64url');
  const req={is:()=>true,body:{key},get:()=>'Bearer '+key};
  const res={sendStatus:n=>code=n,set:()=>res,json:v=>code=v};
  const run=name=>routes['/api/ops-work/'+name](req,res);
  run('snapshot');assert.equal(code,401);
  run('pair');assert.equal(code,204);assert.ok(!JSON.stringify(config).includes(key));
  run('snapshot');assert.equal(code,value);
  run('revoke');run('snapshot');assert.equal(code,401);
});
test('Granola only, stable request identities and no auto completion',()=>{
  const data=[{source:'granola',id:'1',body:'Client requested three new clips.'},{source:'manual',body:'We want other things.'}];
  assert.equal(P.requests(data).length,1);
  assert.equal(P.requests(data)[0].id,P.requests(data)[0].id);
});
test('verified replies require the exact audited question, author, channel and no other mentions',()=>{
  const {verifiedReply}=require('../portfolio-sync');
  const author='123456789012345678',replyItem='111111111111111111',channelId='222222222222222222';
  const audits=[{name:'Demo'}];
  const inbox={items:[{category:'Demo',watch:true,channel:'#test',channelId,messageId:replyItem}],authorIds:{[replyItem]:author}};
  const a={replyItem,channelId,channel:'#test',guildId:require('../coaches-messages').GUILD,text:'<@'+author+'> test'};
  assert.equal(verifiedReply(a,inbox,audits),true);
  for(const patch of [{text:'hey'},{text:a.text+' @here'},{text:a.text+' <@123>'},{channelId:'999'},{replyItem:'222'}])
    assert.equal(verifiedReply({...a,...patch},inbox,audits),false);
  assert.equal(verifiedReply(a,inbox,[]),false);
  assert.equal(verifiedReply(a,{...inbox,replied:{[replyItem]:true}},audits),false);
});
test('short and unsigned windows do not extrapolate higher than the commitment',()=>{
  assert.equal(P.target({committedCents:10000,startsOn:'2026-05-01',endsOn:'2026-05-14'}).monthly,10000);
  assert.equal(P.target({committedCents:10000}).monthly,null);
  assert.equal(P.target({targetCpmStatus:'pending',targetCpmCents:300}).target,null);
});
test('full portfolio refresh reconciles CRM, ads, notes, a paused audit and performance without any write tools',async()=>{
  const call=async(name,a)=>{
    assert.equal(P.permit(name,a),true);
    switch(name.slice('internal_dashboard_'.length)){
      case 'read_crm':return a.read==='accounting_summary'?{deliveredGrossProfitCents:900}:
        {clients:[{clientId:'cx',deliveredGrossProfitCents:900,deliveredChargedCents:1100}]};
      case 'list_campaigns':return {totalRows:1,rows:[a.status==='live'?{name:'Paused',id:'p',clientId:'cx',lifecycleState:'paused'}:list[0]]};
      case 'get_crm_client_summary':return {clientId:'cx',campaigns:[{campaignId:'p',contractId:'one',state:'paused'}],slackChannel:'client',
        contracts:[{contractId:'one',committedCents:1200,startsOn:'2026-12-01',endsOn:null,signedOn:'2026-12-01'}]};
      case 'get_crm_client_timeline':return {events:[{id:'x',source:'granola',body:'Client requested an update by Friday.'}]};
      case 'read_slack':return {results:{messages:[]}};
      case 'get_campaign_performance':return {stats:{uniqueCreators:{current:4},series:Array.from({length:a.includeCpm?61:30},(_,i)=>({date:P.shift(a.startDate,i),posts:2,views:100}))}};
      default:throw Error('unexpected read');
    }
  };
  const sync=portfolio({call,enabled:()=>true,clock:()=>now,sleep:async()=>{},audits:()=>[{id:'p',cid:'test',name:'Paused'}],
    signalsInput:()=>({reports:{rows:[]},issues:[],sends:[],slack:[]})});
  await sync.refresh();
  const v=sync.view();
  assert.equal(v.auditProfit,900);
  assert.equal(v.rows[0].state,'paused');
  assert.equal(v.rows[0].terms.monthly,1200);
  assert.equal(v.rows[0].notes.requests.length,1);
  assert.equal(v.rows[0].series.data[7].current.posts,14);
  assert.equal(v.ranking.rows[0].rank,1);
});
test('CPM uses lifetime endpoints and separate rolling daily totals through today',async()=>{
  const rows=Array.from({length:61},(_,i)=>({date:P.shift(today,i-60),posts:1,views:100,spendCents:i===60?101:1,
    cpmTotals:{views:10000,spendCents:1000+i}}));
  const read=async()=>({stats:{series:rows}});
  const {periods,data}=await P.cpmPeriods(read,'campaign',today);
  assert.equal(periods.monthSpend,123);
  assert.equal(periods.today,106);assert.equal(periods.yesterday,105.9);
  assert.equal(periods.previousWeek,10);
  assert.equal(periods.week,107000/700);assert.equal(periods.month,130000/3000);
  assert.equal(data[7].current.cpm,10);
  rows[59].cpmTotals.views=0;
  assert.equal((await P.cpmPeriods(read,'campaign',today)).periods.yesterday,null);
  rows.pop();await assert.rejects(P.cpmPeriods(read,'campaign',today));
});
test('monthly spend starts on the first even in 31-day months, incomplete spend is not zero',async()=>{
  const day='2026-12-31';
  const series=Array.from({length:61},(_,i)=>({date:P.shift(day,i-60),views:1,posts:1,spendCents:i<30?500:10}));
  const read=async()=>({stats:{series}});
  assert.equal((await P.cpmPeriods(read,'test',day)).periods.monthSpend,310);
  series[30].spendCents=null;
  assert.equal((await P.cpmPeriods(read,'test',day)).periods.monthSpend,null);
});
