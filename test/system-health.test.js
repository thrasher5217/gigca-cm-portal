const test=require('node:test'),assert=require('node:assert/strict');
const {syncRows}=require('../public/system-health');
test('MCP success is independent of Mini batches, and failed checks retain their last good date',()=>{
 const at=new Date().toISOString(),id='fixture';
 const state={mcpConfigured:true,campaigns:[{id,name:'Example',messageCheckedAt:at,scannedAt:at}],scanStatus:{lpFailures:[id],lp:'partial: list_programs_across_brands'},messageSync:{[id]:'ok'}};
 const rows=syncRows(state);
 assert.equal(rows.find(r=>r.name==='Example · Messages').issue,'');
 const a=rows.find(r=>r.name==='Example · Analytics');
 assert.match(a.issue,/workspace/);assert.equal(a.success,at);
 assert.ok(syncRows(state,Date.now()+900000).find(r=>r.name==='Example · Messages').issue);
});
