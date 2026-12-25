const {test}=require('node:test'),assert=require('node:assert/strict');
const audit=require('../public/weekly-audit');
const {visibleOps,approvedTask}=require('../decision-history');
const week={from:'2026-12-14',to:'2026-12-20'};
const task={camp:'sample',owner:'Example',id:'1',task:'Review',due:week.to};
const review=(rows,originals=[])=>audit.commitments(rows,originals,'sample',week,'2026-12-24');
test('original due dates survive edits and are projected only for the campaign',()=>{
 const snapshot=approvedTask(task);
 const ops={actions:[{...task,due:'2026-12-31'}],decisionHistory:[snapshot]};
 assert.equal(visibleOps(ops).originalDeadlines,undefined);
 assert.deepEqual(visibleOps(ops,'other').originalDeadlines,[]);
 for(const version of [snapshot,{...snapshot,originalDue:undefined}]){
  ops.decisionHistory=[version];const view=visibleOps(ops,'sample');
  assert.deepEqual(view.originalDeadlines,[{id:'1',camp:'sample',due:week.to}]);
  const [t]=review(view.actions,view.originalDeadlines);
  assert.equal(t.deadline,'Originally 2026-12-20 → 2026-12-31');assert.equal(t.status,'Open');
 }
});
test('completion time uses ET and proof remains separate from the original promise',()=>{
 const done={...task,done:true,doneAt:'2026-12-21T04:58:00Z',source:'https://example.slack.com/archives/1'};
 const [r]=review([done]);assert.equal(r.status,'Marked done · needs proof');
 assert.equal(r.late,false);assert.equal(r.doneAt,week.to);
 const [s]=review([{...done,doneAt:'2026-12-21T05:00:00Z',proof:'https://docs.google.com/document/d/test'}]);
 assert.equal(s.late,true);assert.equal(s.status,'Marked done · proof attached');
 for(const proof of ['https://discord.com.attacker.test/link','https://name@notion.so/x','javascript:alert(1)','https://notes.granola.ai/d/private'])assert.equal(audit.proof(proof),'');
});
test('only open carryovers and relevant completions are included, scoped to the campaign',()=>{
 const list=review([{...task,camp:'other'},{...task,due:'2026-11-30',done:true},{...task,due:'2026-12-25'},{...task,due:''},{...task,due:'2026-12-12'}]);
 assert.deepEqual(list.map(x=>x.status),['Overdue','Needs deadline']);
});
test('partial or stale weeks do not substitute for the requested week, zero is measured',()=>{
 const data={start:week.from,end:week.to,posts:0};
 assert.equal(audit.period({lastWeek:data},week),data);
 assert.equal(audit.period({lastWeek:{...data,end:'2026-12-19'}},week),null);
 assert.equal(audit.change(null,3),'');assert.equal(audit.change(0,3),'−3');
 assert.equal(audit.change(0,0),'unchanged');assert.equal(audit.change(3.01,3,'$'),'+$0.01');
});
test('coach prep includes upcoming commitments omitted from the last week review',()=>{
 const later={...task,due:'2027-01-01'};
 assert.equal(review([later]).length,0);
 assert.equal(audit.commitments([later],[],'sample',week,'2026-12-24',true).length,1);
});
