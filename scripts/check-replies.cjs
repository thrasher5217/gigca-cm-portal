// Local fixture only. Intercept all writes, including the private voice worker.
const {chromium}=require('playwright-core'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'chrome'});
 try{
  for(const width of [390,1440]){
   const page=await browser.newPage({viewport:{width,height:950}});
   page.setDefaultTimeout(6000);
   const origin='http://127.0.0.1:'+(Number(process.argv[2])||3010);
   const writes=[],errors=[];
   page.on('pageerror',()=>errors.push('script error'));
   await page.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url());
    if(u.origin!==origin)return r.abort();
    if(u.pathname==='/api/discord-reply/draft')return r.fulfill({json:{answer:'sample draft'}});
    if(req.method()!=='GET'){writes.push(u.pathname);return r.fulfill({status:204})}
    if(u.pathname!=='/api/views/inbox')return r.continue();
    const data=await (await r.fetch()).json();
    assert.ok(data.sample);
    data.coaches={source:'mcp',items:[{id:'fixture',kind:'mention',watch:true,from:'Sample',category:'Sample',
      messageId:'2'.repeat(18),channelId:'3'.repeat(18),lastAt:new Date().toISOString(),text:'sample'}]};
    return r.fulfill({json:data});
   });
   await page.goto(origin+'/#inbox?show=Coaches');
   await page.evaluate(()=>Object.defineProperty(globalThis,'LanguageModel',{value:undefined}));
   page.once('dialog',d=>d.accept());
   await page.locator('[data-voice]').click();
   await page.locator('input[aria-label="Voice guide"]').setInputFiles({name:'sample.md',mimeType:'text/markdown',buffer:Buffer.from('Use short sentences.')});
   await page.waitForFunction(()=>document.querySelector('.tri textarea')?.value==='sample draft');
   await page.evaluate(()=>render());
   assert.equal(await page.inputValue('.tri textarea'),'sample draft');
   await page.evaluate(()=>{S.coachItems[0].messageId='4'.repeat(18);render()});
   assert.equal(await page.inputValue('.tri textarea'),'');
   await page.click('#followUp');await page.waitForSelector('#followForm');await page.keyboard.press('Escape');
   assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
   console.log(width,'draft refresh and cancelled follow-up passed');
   await page.close();
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
