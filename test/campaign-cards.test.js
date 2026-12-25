const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {financialCard}=require('../portfolio-sync');
const {clientTargets}=require('../portfolio');
function cards(finance){
  return vm.runInNewContext(fs.readFileSync(require.resolve('../public/campaign-cards.js'),'utf8')+';campaignCards',{
    document:{addEventListener(){}},campaignDetail:{read:()=>({finance}),money:n=>(n/100).toFixed(2)},waitingOn:()=>[],esc:String
  });
}
const card=(terms={},spend=2500,shared=false)=>financialCard({cost:320,account:{deliveredChargedCents:99999},terms:{monthly:10000,target:400,...terms},shared},'2026-12','2026-12-23',false,'2026-12-24',spend);
const c={id:'sample',name:'Example'};
test('amounts use cents and comparable spend, including zero and overage',()=>{
  for (const [spend,percent] of [[0,'0%'],[2500,'25%'],[15000,'150%'],[null,'—']]){
    const api=cards({...card({},spend),periods:{today:320}}),m=api.metric(c);
    assert.equal(api.percent(m.ratio),percent);assert.equal(m.charged,99999);assert.equal(m.spend,spend);
    const html=api.card(m);
    assert.match(html,/3\.20/);assert.match(html,/4\.00/);assert.match(html,/100\.00/);
    if(spend===15000)assert.match(html,/stroke-dasharray="100 100"/);
  }
});
test('shared or invalid monthly scopes never yield percentages',()=>{
  for(const f of [card({},100,true),card({otherContracts:true},100)])assert.equal(cards(f).metric(c).ratio,1);
  for(const f of [card({shared:true}),card({end:'2026-11-30'}),card({start:'2027-01-01'}),card({monthly:null})])
    assert.equal(cards(f).metric(c).ratio,null);
  const p=clientTargets({campaigns:[{campaignId:'one',contractId:'a'},{campaignId:'two',state:'ended',contractId:'b'}],
    contracts:[{contractId:'b',endsOn:'2026-12-03'}]},'2026-12-24');
  assert.equal(p.targets[0].otherContracts,true);
});
test('default is lifetime through today, never substitute a shorter window',()=>{
  const api=cards({cost:900,periods:{today:250,yesterday:240,day:'2026-12-24'}}),m=api.metric(c);
  assert.equal(m.cost,250);assert.match(api.card(m),/All time · today CPM/);assert.match(api.card(m),/CPM through Dec 24/);
  assert.equal(cards({cost:120}).metric({...c,cpm:1,views7d:100}).cost,null);
});
test('four groups retain deep links, urgent counts and secondary tools',()=>{
  const api=cards({}),tabs=['insights','reply','videos','summary','coach:Example','apps','cuts','mass'].map(k=>[k,k,k==='videos'?5:0,k==='videos']);
  const html=api.group('sample',tabs,'mass');
  assert.equal(html.match(/<a href/g).length,4);
  assert.match(html,/#sample\/videos/);assert.match(html,/class="hot"/);assert.match(html,/#sample\/cuts/);
  assert.match(api.group('sample',tabs,'summary'),/#sample\/coach%3AExample/);
});
test('an independent CRM failure cannot invalidate audited client Slack coverage',async()=>{
  const {portfolio}=require('../portfolio-sync');
  const a={id:'a',cid:'a',name:'Audit',clientId:'client'},b={id:'b',cid:'b',name:'Other',clientId:'other'};
  const api=portfolio({enabled:()=>true,programs:()=>[a,b],audits:()=>[a],sleep:async()=>{},
    signalsInput:()=>({reports:{rows:[]},slack:[],issues:[],sends:[]}),call:async(name,args)=>{
      if(name.endsWith('list_campaigns'))return {rows:[a,b],totalRows:2};
      if(name.endsWith('get_crm_client_summary')&&args.clientId==='client')return {clientId:'client',campaigns:[{campaignId:'a',state:'active'}],contracts:[],slackChannel:'example'};
      throw Error('Unavailable');
    }});
  await api.refresh();
  assert.equal(api.view().health['CRM · Other'].failed,true);
  assert.equal(api.view().clientMappingReady,true);
  assert.equal(api.financials().b.delayed,true);
  assert.equal(api.view().rows.length,1);
});
test('original campaign dashboard uses only a verified program identifier',()=>{
  const api=cards({});
  assert.equal(api.dashboard(null),'');
  assert.equal(api.dashboard('invalid" onclick="alert(1)'), '');
  const id='11111111-2222-3333-4444-555555555555';
  assert.ok(api.dashboard(id).includes('https://dashboard.launchpointhq.com/campaigns/'+id+'"'));
});

test('Team always opens the coach summary even with individual strike alerts',()=>{
  const nav=cards({}).group('sample',[['summary','Coach audit'],['coach:Example','Example',2,true]],'insights');
  assert.match(nav,/href="#sample\/summary"[^>]*>Team/);
});
