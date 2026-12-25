const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {capDate}=require('../public/payout-date');
const ui={document:{addEventListener(){}},hh:k=>k};
for(const file of ['workspace','triage'])vm.runInNewContext(fs.readFileSync(require.resolve('../public/'+file+'.js'),'utf8'),ui);
test('CapCut uses inclusive 14 and 28 dates and rolls to the next month',()=>{
 for(const [day,target] of [[1,14],[14,14],[15,28],[28,28]])assert.equal(capDate('2026-12-'+String(day).padStart(2,'0')),'2026-12-'+target);
 assert.equal(capDate('2026-12-31'),'2027-01-14');
 assert.equal(capDate('2028-02-29'),'2028-03-14');
});
test('human draft questions stay visible and bot notices do not obscure them',()=>{
 const t='We submitted a video, can you check?';
 assert.equal(ui.triageKind(t,'update'),'Questions');
 assert.equal(ui.visibleBody('🎬 <@123> submitted a video\n'+t),t);
 assert.equal(ui.triageKind('Just replied!'),'FYI');
 assert.equal(ui.triageKind('EOD summary'),'Reports');
 assert.equal(ui.triageKind('Notice','bot'),'Bots');
});
test('calendar normalizes cloned calls, preserves join link, flags overlap and excludes audit calls',()=>{
 const e={title:'Sample audit',start:'2027-01-01T15:00Z',end:'2027-01-01T16:00Z'};
 const rows=ui.scheduleView([e,{...e,title:' Sample audit (Clone)',link:'join'},{...e,title:'Demo'}]);
 assert.equal(rows.length,2);assert.equal(rows[0].type,'Audit');assert.equal(rows[0].link,'join');assert.ok(rows.every(r=>r.conflict));
});
test('archive takes priority and historic delivery alone cannot establish visibility',()=>{
 assert.equal(ui.relayState({status:'active',notionStatus:'Do Not Create',shownInApp:true,delivered:3}),'archived');
 assert.equal(ui.relayState({shownInApp:true,delivered:3,setupComplete:false}),'live');
 assert.equal(ui.relayState({delivered:3}),'unknown');
 assert.equal(ui.relayState({setupIssues:['no_clips']}),'issues');
});
