const {test}=require('node:test'),assert=require('node:assert/strict');
const {record,visibleOps,page,approvedTask}=require('../decision-history');
const at='2026-12-25T12:00:00Z';
test('review snapshots survive edits and a repeated save adds no extra decision',()=>{
 const ops={},first={decision_a:{ref:'first',who:'Sample',campaign:'capcut',outcome:'Excused',note:'reason'}};
 record(ops,'reviewNotes',first,at);ops.reviewNotes=first;
 record(ops,'reviewNotes',first,at);
 first.decision_a.note='later';
 assert.equal(ops.decisionHistory.length,1);assert.equal(ops.decisionHistory[0].note,'reason');
 assert.equal(visibleOps(ops).decisionHistory,undefined);
 assert.equal(visibleOps(ops).reviewNotes.decision_a,undefined);
 ops.reviewNotes={};record(ops,'reviewNotes',first,at);assert.equal(ops.decisionHistory.length,1);
});
test('approval evidence cannot become an external approval through a log entry',()=>{
 const ops={},row={id:'a',action:'sample',yes:'example',camp:'capcut'};
 record(ops,'gated',[row],at);assert.equal(ops.decisionHistory,undefined);
 record(ops,'gated',[{...row,doneAt:at}],at);
 assert.match(ops.decisionHistory[0].note,/unverified/);
});
test('strike and reversal are separate decisions and filtered pages are bounded',()=>{
 const ops={},row={id:'1',who:'Sample',camp:'capcut'};
 record(ops,'strikes',[row],at);ops.strikes=[row];
 record(ops,'strikes',[{...row,void:true}],at);
 const policy=Array.from({length:30},()=>({kind:'quota',at,campaign:'test'}));
 assert.equal(page(ops,policy,[],{}).items.length,25);
 assert.equal(page(ops,policy,[],{campaign:'test',offset:'25'}).items.length,5);
 const strikes=page(ops,policy,[],{kind:'strike'});assert.equal(strikes.total,2);
 assert.match(strikes.items[0].title,/overturned/);
});
test('offboard requires both steps and never exposes the message body',()=>{
 const job={type:'offboard',status:'done',finishedAt:at,text:'private',steps:{kick:'done'}};
 const run=()=>page({},[],[job],{}).items[0];
 assert.match(run().title,/incomplete/);assert.equal(run().text,undefined);
 job.steps.launchpoint='done';assert.match(run().title,/Offboarded/);
});
test('approved task retains the original details even after deletion',()=>{
 const task={id:'a',task:'example',due:'2026-12-26',approvedAt:at};
 const ops={actions:[task],decisionHistory:[approvedTask(task)]};
 task.task='later';assert.equal(page(ops,[],[],{}).total,1);
 ops.actions=[];assert.match(page(ops,[],[],{}).items[0].note,/example/);
});
test('a timed-out job separates the owner request from an absent runner report',()=>{
 const job={type:'offboard',status:'failed',createdAt:at,finishedAt:'2026-12-25T12:20:00Z',
  removalPreview:{programName:'Sample'},detail:'No report after 20 minutes. Check manually.'};
 const [outcome,request]=page({},[],[job],{}).items;
 assert.equal(request.actor,'Portal owner');assert.equal(request.at,at);
 assert.match(outcome.title,/timed out/);assert.match(outcome.note,/No Discord runner report received/);
 assert.match(outcome.note,/20 minutes/);assert.equal(outcome.actor,'Portal job history');
});
test('a reversal labels prior evidence and never represents it as the reason',()=>{
 const row={id:'a',note:'original trigger',who:'Sample'};
 const ops={strikes:[row]};
 record(ops,'strikes',[{...row,void:true,note:'edited'}],at);
 assert.match(ops.decisionHistory[0].note,/No reversal reason recorded · Original strike · original trigger/);
});
test('cancelled jobs preserve cancellation detail without inventing a timestamp',()=>{
 const job={type:'offboard',status:'cancelled',createdAt:at,detail:'Stopped before execution'};
 const rows=()=>page({},[],[job],{}).items;
 assert.match(rows()[0].note,/Cancellation time unknown/);
 job.finishedAt='2026-12-25T12:01:00Z';
 assert.equal(rows().length,2);assert.match(rows()[0].note,/Stopped before execution/);
});
test('task changes retain the approved deadline and hide private meeting links from decision pages',()=>{
 const task={id:'1',owner:'Example',task:'Review',camp:'capcut',due:'2026-12-27',approvedAt:at,
  source:'https://notes.granola.ai/d/12345678-1234-1234-1234-123456789012'};
 const ops={actions:[task],decisionHistory:[approvedTask(task)]};
 const save=rows=>{record(ops,'actions',rows,at);ops.actions=rows};
 const done={...task,due:'2026-12-29',done:true,proof:'https://www.notion.so/result'};
 save([done]);save([done]);
 assert.equal(ops.decisionHistory.length,2);
 assert.equal(ops.decisionHistory[1].proof,done.proof);
 assert.match(ops.decisionHistory[1].title,/Deadline .*Marked done.*Proof attached/);
 assert.deepEqual(visibleOps(ops,'capcut').originalDeadlines,[{id:'1',camp:'capcut',due:task.due}]);
 save([{...done,done:false,proof:'javascript:alert(1)'}]);
 save([]);
 const results=page(ops,[],[],{kind:'followup'});
 assert.equal(results.total,4);
 assert.match(results.items[0].title,/Removed/);
 assert.match(results.items[1].title,/Reopened.*Proof removed/);
 assert.doesNotMatch(JSON.stringify(results),/granola|javascript/);
 assert.equal(ops.decisionHistory[0].source,task.source);
});
