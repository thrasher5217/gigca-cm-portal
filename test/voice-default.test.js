const test=require('node:test');
const assert=require('node:assert/strict');
const prompt=require('../public/voice-prompt');
test('local and cloud prompts default to the audience style without an upload',()=>{
  for(const build of [prompt,require('../voice-draft').prompt]){
    const context=[{speaker:'other',text:'Can you help?'}];
    const creator=build(undefined,{audience:'creator',context});
    const coach=build(undefined,{audience:'coach',context});
    assert.match(creator.system,/For creators/);
    assert.match(coach.system,/For staff/);
    assert.match(coach.system,/lmk/);
    assert.equal(creator.input,coach.input);
    const custom=build('Custom tone',{audience:'coach',context});
    assert.match(custom.system,/Custom tone/);
    assert.doesNotMatch(custom.system,/For staff/);
    assert.throws(()=>build('  ',{audience:'creator',context}),/Invalid guide/);
  }
});
