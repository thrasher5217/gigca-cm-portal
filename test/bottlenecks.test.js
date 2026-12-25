const test=require('node:test'),assert=require('node:assert/strict');
const {signals}=require('../bottlenecks');
test('scope to latest coach report in one campaign, never assume old data is current',()=>{
 const now=Date.now(),at=new Date(now).toISOString(),old=new Date(now-3*86400000).toISOString();
 const r={campaign:'Example',coach:'Sample',at:old,notes:{flags:['sample'],actions:[]}};
 const c={name:'Example',cpm:6,targetCpm:5,scannedAt:old};
 assert.equal(signals(c,null,{rows:[r]},now).evidence.filter(x=>x.stale).length,2);
 const rows=[r,{...r,campaign:'Other'},{...r,at,notes:{flags:[],actions:[]}}];
 assert.equal(signals({...c,paused:true},null,{rows},now).evidence.length,0);
});
