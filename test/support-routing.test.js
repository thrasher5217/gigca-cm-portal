const test = require('node:test');
const assert = require('node:assert/strict');
const {config,claim} = require('../support-routing');
const channel = '#devin-questions';

test('support settings ignore stale user or channel overrides',()=>{
  assert.deepEqual(config(),{to:channel,enabled:true});
  assert.deepEqual(config({enabled:false,to:'Devin'}),{to:channel,enabled:false});
  assert.equal(config({to:'#other'}).to,channel);
});
test('queued support and explicit test jobs require a channel-aware runner',()=>{
  for (const testJob of [null,{channel:'general'}]) {
    const other={type:'slack_msg',to:'Devin',status:'pending'};
    const job={id:'fixture',type:'tech_support',status:'pending',to:'Devin',test:testJob,items:[]};
    const queue=[other,job];
    for (const old of [undefined,'Devin','#wrong']) assert.equal(claim(queue,old,'now'),null);
    assert.equal(job.status,'pending');
    assert.deepEqual(claim(queue,channel,'now'),{id:'fixture',to:channel,items:[],test:testJob});
    assert.equal(job.to,channel);
    assert.equal(job.status,'running');
    assert.equal(claim(queue,channel,'now'),null);
    assert.deepEqual(other,{type:'slack_msg',to:'Devin',status:'pending'});
  }
});
