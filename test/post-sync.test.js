const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { syncPosts } = require('../post-sync');
const { clean } = require('../runner/mcp-reader');

const start = '2026-12-22T19:30:00.000Z';
const next = '2026-12-22T13:45:00-06:00';
const post = (id, views) => ({id, programId:'program', views, uploadedAt:1000});
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'post-sync-'));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  return (time, since, responses) => syncPosts(async (name, id, args) => {
    assert.equal(name,'list_posts');
    assert.equal(id,'program');
    assert.deepEqual(args,{ page:args.page, limit:500, ...(since ? {changed_since:since} : {}) });
    const result = responses[args.page - 1];
    if (result instanceof Error) throw result;
    return clean(name, { page:args.page, totalPages:responses.length,
      total:responses.reduce((n,r)=>n+(r.data?.length || 0),0), ...result });
  }, 'program', dir, Date.parse(time));
}

test('full start, fixed window across pages, page one cursor, empty delta and Central daily replacement', async t => {
  const run = fixture(t);
  const full = await run(start,null,[{data:[post('a',1),post('b',2)], nextChangedSince:next}]);
  full.save();
  const update = await run('2026-12-22T19:45:00Z',start,[
    {data:[post('a',3)],nextChangedSince:next},
    {data:[post('c',4)],nextChangedSince:'2026-12-22T19:46:00Z'}
  ]);
  assert.deepEqual(update.posts.map(p=>p.views),[3,2,4]);
  update.save();
  const empty = await run('2026-12-23T05:59:00Z',next,[{data:[],nextChangedSince:'2026-12-23T05:59:00Z'}]);
  assert.deepEqual(empty.posts.map(p=>p.views),[3,2,4]);
  empty.save();
  const daily = await run('2026-12-23T06:00:00Z',null,[{data:[{...post('a',3),payment:{earnedCents:45}}]}]);
  assert.equal(daily.posts.length,1);
  assert.equal(daily.posts[0].payment.earnedCents,45);
});

test('failed pages, uncommitted updates and missing cursor leave a replayable window',async t=>{
  const run = fixture(t);
  (await run(start,null,[{data:[post('a',1)]}])).save();
  const now = '2026-12-22T20:00:00Z';
  await assert.rejects(run(now,start,[{data:[post('a',9)],nextChangedSince:next},Error('offline')]),/offline/);
  await run(now,start,[{data:[post('b',2)],nextChangedSince:next}]);
  (await run(now,start,[{data:[]}])).save();
  const retry = await run(now,start,[{data:[],nextChangedSince:next}]);
  assert.deepEqual(retry.posts.map(p=>p.views),[1]);
  retry.save();
  await run('2026-12-22T20:15:00Z',next,[{data:[]}]);
  await run('2027-02-01T20:00:00Z',null,[{data:[]}]);
});

test('follows a response-size continuation at its actual page size',async()=>{
  const calls=[];
  const result=await syncPosts(async(name,id,args)=>{
    calls.push(args);
    return args.page===1?{page:1,total:3,totalPages:2,data:[post('a',1),post('b',2)],answerLimit:{next:{limit:2,page:2}}}:
      {page:2,total:3,totalPages:2,data:[post('c',3)]};
  },'program',null,Date.parse(start));
  assert.deepEqual(calls,[{page:1,limit:500},{page:2,limit:2}]);
  assert.equal(result.posts.length,3);
});
test('misaligned page cannot advance the saved watermark',async()=>{
  await assert.rejects(syncPosts(async()=>({page:1,total:5,totalPages:3,data:[post('a',1)],answerLimit:{next:{limit:2,page:3}}}),'program',null,Date.parse(start)),/Misaligned/);
});
test('Mini retains server pagination and cursor without copying arbitrary fields',()=>{
  const response=clean('list_posts',{data:[post('a',1)],page:1,total:2,totalPages:2,
    nextChangedSince:next,answerLimit:{next:{limit:1,page:2,extra:'ignored'}}});
  assert.deepEqual(response.answerLimit,{next:{limit:1,page:2}});
  assert.equal(response.nextChangedSince,next);
  assert.throws(()=>clean('list_posts',{data:[],answerLimit:{next:{limit:0,page:2}}}));
});
