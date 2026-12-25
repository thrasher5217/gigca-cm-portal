const {test}=require('node:test'),assert=require('node:assert/strict');
const {tasks,due,source}=require('../public/follow-suggestions');
test('suggests distinct promises without saving commentary',()=>{
 assert.deepEqual(tasks('Thanks. I’ll check tomorrow. Please review by Monday.\nI’ll check tomorrow.'),['I’ll check tomorrow.','Please review by Monday.']);
 assert.deepEqual(tasks('No changes.'),[]);
});
test('resolve due dates relative to original Eastern timestamp, leaving ambiguity blank',()=>{
 const at='2026-12-25T03:00:00Z';
 assert.equal(due('Tomorrow',at),'2026-12-25');
 assert.equal(due('by Monday',at),'2026-12-28');
 for(const s of ['missing','today or tomorrow','by Thursday','2026-02-30'])assert.equal(due(s,at),'');
 assert.equal(due('by 2026-12-28'),'2026-12-28');
 assert.equal(due('tomorrow',null),'');
});
test('restrict meeting links to verified Granola note URL shape',()=>{
 const link='https://notes.granola.ai/d/12345678-1234-1234-1234-123456789012';
 assert(source(link));assert(!source(link+'/other'));assert(!source(link.replace('.ai/','.ai.invalid/')));
 assert(source('https://example.slack.com/archives/abc'));assert(!source('https://example.slack.com.evil/'));
});
