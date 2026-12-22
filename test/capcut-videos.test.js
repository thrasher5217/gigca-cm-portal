const test=require('node:test'),assert=require('node:assert/strict');
const {videoInbox,isVideoRead}=require('../capcut-videos');
const campaign='ad9ce1e9-4ec7-470a-a8f0-5ff9f415cdf6';
const channel='222222222222222222',message='333333333333333333';
const sample={offerId:campaign,id:'v1',revisionId:'r1',mediaType:'video',creatorName:'Sample',
  'coach.name':'Ty McGuire',formatTitle:'First post',submittedAt:'2026-12-21T12:00:00Z',
  discordMessageUrl:'https://discord.com/channels/1569756845319520387/'+channel+'/'+message};
const page=rows=>({totalRows:rows.length,rows,partial:false,truncated:false,next:null,nextResultCursor:null});
test('only pending CapCut videos, all coaches visible, only mine counted, and fixed read scope',async()=>{
  const videos=videoInbox({now:()=>Date.parse(sample.submittedAt)+7200000,active:()=>true,call:async(name,args)=>{
    assert.equal(name,'internal_dashboard_list_review_drafts');
    assert.equal(args.tab,'needs_review');
    assert.equal(args.campaignId,campaign);
    assert.equal(isVideoRead(name,args),true);
    assert.equal(isVideoRead(name,{...args,tab:'history'}),false);
    assert.equal(isVideoRead(name,{...args,campaignId:'other'}),false);
    return page([sample,{...sample,id:'v2','coach.name':'Another coach',discordMessageUrl:'https://example.org'},
      {...sample,id:'v3',mediaType:'carousel'}]);
  }});
  await videos.poll();
  const {items}=videos.view();
  assert.equal(items.length,2);
  assert.equal(items.filter(x=>x.mine).length,1);
  assert.equal(items[0].messageId,message);
  assert.equal(items[0].channelId,channel);
  assert.equal(items[1].channelId,undefined);
});
test('a replacement counts once, partial failure keeps alerts, decision removes them',async()=>{
  let result=page([sample,{...sample,revisionId:'r2',submittedAt:'2026-12-21T13:00:00Z'}]),calls=0;
  const videos=videoInbox({now:()=>Date.parse(sample.submittedAt)+7200000,active:()=>true,call:async()=>{calls++;return result}});
  await Promise.all([videos.poll(),videos.poll()]);
  assert.equal(calls,1);
  assert.deepEqual(videos.view().items.map(x=>x.revision),['r2']);
  for(result of [{...page([]),partial:true},{...page([]),nextResultCursor:'more'},page([{...sample,offerId:'other'}])]){
    await videos.poll();
    assert.equal(videos.view().failed,true);
    assert.equal(videos.view().items.length,1);
  }
  result=page([]);await videos.poll();
  assert.equal(videos.view().failed,false);
  assert.deepEqual(videos.view().items,[]);
});
test('a paused portal makes no draft requests',async()=>{
  let calls=0;
  const videos=videoInbox({active:()=>false,call:async()=>{calls++}});
  await videos.poll();
  assert.equal(calls,0);assert.equal(videos.view(),null);
});
test('archive starts at exactly 72 hours, without another poll, and resets on resubmission',async()=>{
  let time=Date.parse(sample.submittedAt)+72*3600000-1, result=page([sample]);
  const inbox=videoInbox({now:()=>time,active:()=>true,call:async()=>result});
  await inbox.poll();
  assert.equal(inbox.view().items.length,1);
  assert.equal(inbox.view().archive.length,0);
  time++;
  assert.equal(inbox.view().items.length,0);
  assert.equal(inbox.view().archive.length,1);
  result=page([{...sample,revisionId:'new',submittedAt:new Date(time).toISOString()},sample]);
  await inbox.poll();
  assert.equal(inbox.view().archive.length,0);
  assert.equal(inbox.view().items[0].revision,'new');
  time+=72*3600000;
  result=page([]);await inbox.poll();
  assert.equal(inbox.view().archive.length,0);
});
