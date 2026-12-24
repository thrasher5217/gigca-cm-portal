const test=require('node:test'),assert=require('node:assert/strict');
const {classify,analyze,tracker}=require('../sentiment');
const now=Date.parse('2026-12-24T15:00:00Z'),day=86400000;
const message=(content,t=now,user='U1')=>({content,channel_name:'example',message_ts:String(t/1000),
  author_user_id:user,permalink:'https://example.slack.com/archives/ABC/p'+t});
test('requests, greetings and silence do not imply sentiment',()=>{
  for(const text of ['Thanks!', 'Can we get an update on views?', 'No concerns about results', '> We are worried','No issues here']){
    assert.equal(analyze([message(text)],now).label,'Insufficient evidence');
  }
  assert.equal(classify('not happy with our results').kind,'Concerned');
  assert.equal(classify('Looks much better').kind,'Positive');
  assert.ok(!classify('Great work <@user> $1234 https://example.com').excerpt.includes('1234'));
});
test('recent explicit feedback takes priority and conflicting signals stay visible',()=>{
  const positive=message('Great progress'),negative=message('Still waiting for posts',now-day);
  const mixed=analyze([positive,negative,negative],now);
  assert.equal(mixed.label,'Mixed');assert.equal(mixed.reasons.length,2);
  assert.equal(analyze([positive,message('worried about performance',now-day*5)],now).label,'Positive');
  assert.equal(analyze([message('worried about performance',now-8*day)],now).label,'Insufficient evidence');
});
test('CRM scoped daily history excludes bots, staff and other channels, and fails closed on refresh error',async()=>{
  let t=now,store={},fail=false;
  const call=async(name,args)=>{
    if(name.endsWith('client_summary'))return {clientId:'client',slackChannel:'#example',campaigns:[{campaignId:'a'},{campaignId:'b'}]};
    const {action,user}=args.request;
    if(action==='person')return {user:{id:user,is_bot:user==='U2',team_id:user==='U3'?'T09CKD8UKCH':'T123'}};
    if(fail)throw Error();
    return {results:{messages:[message('Great work',t),message('worried about performance',t-1,'U2'),message('unhappy with views',t-2,'U3'),
      {...message('worried about performance',t-3),channel_name:'elsewhere'}]}};
  };
  const context={programs:[{cid:'test',id:'a'}],list:[{id:'a',clientId:'client'}],extras:new Map(),healthy:true};
  const engine=tracker({call,load:()=>store,save:x=>{store=x},clock:()=>t});
  await engine.sync(context);
  assert.equal(engine.view('test').label,'Positive');
  assert.equal(engine.view('test').count,1);
  assert.equal(engine.view('test').shared,true);
  t+=7*3600000;await engine.sync(context);
  assert.equal(engine.view('test').history.length,1);
  t+=day;assert.equal(engine.view('test').stale,true);
  await engine.sync(context);
  assert.equal(engine.view('test').history.length,2);
  assert.ok(!JSON.stringify(store).includes('Great work'));
  fail=true;t+=day;await engine.sync(context);
  assert.equal(engine.view('test').failed,true);
  assert.equal(engine.view('test').label,undefined);
});
test('negated feedback, hypotheticals and unrelated praise',()=>{
  for(const text of ["We aren't happy with the results","I don't love the hooks","This isn't great",
    "Performance has been poor","We want to pause the campaign","We haven't been happy with the quality"]){
    assert.equal(classify(text)?.kind,'Concerned',text);
  }
  for(const text of ['Are we on track?', "I'm not sure we're on track",'Once we are on track we can scale',
    'This would look great if the hook was shorter','Great news: our office is moving','No need to be concerned',
    "We're no longer concerned about performance",'happy with it? not really']){
    assert.equal(classify(text),undefined,text);
  }
});
test('direct complaints survive polite phrasing and reassurance is not a complaint',()=>{
  assert.equal(classify('We are very disappointed. Great work though').kind,'Mixed');
  assert.equal(classify('I am disappointed, great work though').kind,'Mixed');
  for(const text of ['We are unhappy with views, can you help?', 'We are concerned but would love a call','We are unhappy','We are concerned about views and would like a call',
    'I am worried. Can you share why views dropped?', 'Views are not looking good']){
    assert.equal(classify(text)?.kind,'Concerned',text);
  }
  for(const text of ["We're not frustrated with performance","Don't pause the campaign",
    "Please don't stop the campaign, love it",'No updates needed on creators',
    'Great job on your new role, team','Sorry I missed the deadline on our side',"Our competitor's content is poor"]){
    assert.equal(classify(text),undefined,text);
  }
});
