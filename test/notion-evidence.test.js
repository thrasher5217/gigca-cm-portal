const {test}=require('node:test'),assert=require('node:assert/strict');
const {lookup,permitted}=require('../notion-evidence');
test('Notion suggestions are campaign scoped, deduplicated, and expose no snippets or counts',async()=>{
 let calls=0;
 const row={title:'CapCut formats',snippet:'private',link:'https://www.notion.so/example'};
 const search=lookup(async(name,args)=>{
  calls++;
  assert(permitted(name,args));
  assert(!permitted(name,{...args,id:'other'}));
  assert(!permitted(name,{...args,app:'granola'}));
  assert(!permitted(name,{...args,query:'other'}));
  return {items:[row,{...row,link:row.link+'?view=one'},{...row,title:'Atria formats'},{...row,link:'https://notion.so.example.com/page'}]};
 },()=>1);
 const [a,b]=await Promise.all([search('capcut'),search('capcut')]);
 assert.deepEqual(a,{at:1,pages:[{title:row.title,url:row.link}]});
 assert.deepEqual(a,b);await search('capcut');assert.equal(calls,1);
 await assert.rejects(search('unknown'));assert.equal(calls,1);
});
test('Notion failures do not become a zero or a cached empty result',async()=>{
 let calls=0;
 const search=lookup(async()=>++calls===1?{}:{items:[]});
 await assert.rejects(search('atria'));assert.deepEqual((await search('atria')).pages,[]);
});
