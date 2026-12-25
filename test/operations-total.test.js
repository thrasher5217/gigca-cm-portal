const test=require('node:test'),assert=require('node:assert/strict');
const {operationsTotal,permitted}=require('../operations-total');
const row=(r,p)=>({clientName:'Sample',deliveredChargedCents:r,deliveredGrossProfitCents:p});
test('only projected accounting reads, weighted gross margin and separate invoice alerts',async()=>{
  let calls=0;
  const load=operationsTotal(async(name,a)=>{
    calls++;
    assert.ok(permitted(name,a));
    assert.ok(!permitted(name,{...a,fields:['contracts']}));
    if(a.read==='accounting_summary')return row(10000,1800);
    if(a.read==='accounting_clients')return {clients:[row(100,10),row(0,-50),row(100,9),row(0,0)]};
    return {unpaidInvoices:[1000000,999999,10].map(amountCents=>({amountCents,daysOverdue:amountCents===10?1:0,description:'omit'}))};
  });
  const [d,e]=await Promise.all([load(),load()]);
  assert.equal(d,e);assert.equal(calls,3);
  assert.equal(d.margin,0.18);assert.equal(d.cost,8200);
  assert.deepEqual(d.fires.map(x=>x.profit),[-50,9]);
  assert.deepEqual(d.invoices.map(x=>x.balance),[10,1000000]);
  assert.ok(!JSON.stringify(d).includes('omit'));
});
test('missing sources stay unknown, retries after a minute and handles ET month boundary',async()=>{
  let now=Date.parse('2026-03-01T03:00Z'),month;
  const load=operationsTotal(async(_,a)=>{
    if(a.read==='accounting_summary'){month=a.from;return month==='2026-02'?{}:row(0,0)}
    throw Error();
  },()=>now);
  await assert.rejects(load());assert.equal(month,'2026-02');
  now+=3*3600000;
  const d=await load();
  assert.equal(month,'2026-03');assert.equal(d.margin,null);assert.equal(d.invoices,null);assert.equal(d.fires,null);
});
