// Run with playwright-core and a server started by the local fixture wrapper.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'chrome'});
 try{
  for(const width of [390,1440]){
   const page=await browser.newPage({viewport:{width,height:900}});
   page.setDefaultTimeout(5000);
   const errors=[];
   page.on('pageerror',()=>errors.push('script error'));
   await page.route('**/*',r=>{
    const req=r.request();
    if(new URL(req.url()).hostname!=='127.0.0.1')return r.abort();
    if(req.method()!=='GET')return r.fulfill({status:204});
    return r.continue();
   });
   await page.goto('http://127.0.0.1:'+(Number(process.argv[2])||3010)+'/#campaigns');
   await page.waitForSelector('.paceCards .moneyCard');
   assert.equal(await page.locator('.compare').isVisible(),false);
   await page.click('#campaignList summary');
   await page.waitForSelector('.compare');
   await page.evaluate(()=>render());
   assert.ok(await page.locator('.compare').isVisible());
   assert.ok(await page.evaluate(()=>document.querySelector('.paceCards').compareDocumentPosition(document.querySelector('#campaignList'))&Node.DOCUMENT_POSITION_FOLLOWING));
   const result=await page.evaluate(()=>{
    if(!S.sample)throw Error('Sample state required');
    live=false;S.sample=false;
    const template=S.campaigns[0];
    S.campaigns=CAMPS.map(id=>{
      const c=structuredClone(template);
      c.id=id;c.name=NAMES[id];c.discord={channels:{},coachStats:{}};c.coachNames=['Example'];c.lpId=id==='yri'?null:'fixture';
      c.creators=[{...c.creators[0],channelId:null,coach:'Example',daysOnCampaign:1}];
      c.unanswered=[];c.tagged=[];WHO[id]='';
      return c;
    });
    const paths=new Set([...VIEWS.map(([v])=>v),...OTABS.map(([k])=>'ops/'+k)]);
    for(const id of CAMPS){
      for(const group of ['insights','summary','posts','inbox','responses',MINE.includes(id)?'reply':'inbox']){
        window.history.replaceState(null,'','#'+id+'/'+group);render();
        paths.add(id+'/'+group);
        for(const opt of document.querySelectorAll('[data-campaign-view] option'))paths.add(opt.value.slice(1));
      }
    }
    const failed=[];
    for(const path of paths){
      window.history.replaceState(null,'','#'+path);
      try{renderPage();if(!document.querySelector('#view').textContent.trim())failed.push([path,'empty'])}
      catch(e){failed.push([path,e.name,e.stack.split('\n')[1]?.match(/at (\w+)/)?.[1]])}
    }
    window.history.replaceState(null,'','#capcut/insights');render();
    return {count:paths.size,failed};
   });
   console.log(width,result.count,'views');
   assert.deepEqual(result.failed,[]);
   await page.locator('.campaignBar a').filter({hasText:'Team'}).click();
   await page.waitForSelector('[data-campaign-view] option:checked[value="#capcut/summary"]',{state:'attached'});
   assert.equal(await page.locator('#retryView').count(),0);
   // No outbound requests. Simulate a lost confirmation response in the browser.
   await page.evaluate(()=>{
    const m={id:'fixture',messageId:'3'.repeat(18),channelId:'2'.repeat(18),from:'Example',text:'Question?',channel:'sample',kind:'mention',lastAt:new Date().toISOString()};
    live=true;S.coaches={guildId:'1'.repeat(18)};S.coachItems=[m];
    document.querySelector('#view').insertAdjacentHTML('afterbegin',coachMessageRow(m));
   });
   let confirmations=0;
   await page.route('**/api/discord-reply/*',r=>{
    if(r.request().url().endsWith('/review'))return r.fulfill({json:{id:'fixture',channel:'Example',sender:'Sample',latest:'Question?',text:'Test',url:'https://discord.com/channels/1/2/3'}});
    confirmations++;
    return r.fulfill({status:502,json:{error:'Unverified'}});
   });
   await page.fill('#d_fixture','Test');
   await page.click('[data-sendcoach="fixture"]');
   await page.click('[data-cancel-reply]');
   assert.equal(confirmations,0);
   await page.click('[data-sendcoach="fixture"]');
   await page.click('[data-confirm-reply]');
   await page.waitForSelector('[data-reply-warning]:has-text("Delivery unverified")');
   assert.equal(confirmations,1);
   await page.route('**/api/decisions?*',r=>{
    const query=new URL(r.request().url()).searchParams;
    const n=query.get('kind')==='strike'?1:query.get('offset')==='25'?3:25;
    return r.fulfill({json:{total:n===1?1:28,items:Array.from({length:n},()=>({
      at:'2026-12-21T12:00:00Z',kind:'strike',campaign:'capcut',actor:'Sample',title:'Sample review',note:'<img src=x>'
    }))}});
   });
   await page.evaluate(()=>{live=false;window.history.replaceState(null,'','#audits');render()});
   await page.click('#decisionLog summary');
   const logs=page.locator('[data-log-results] article');
   await logs.first().waitFor();
   assert.equal(await logs.count(),25);
   assert.equal(await logs.locator('img').count(),0);
   await page.click('[data-log-step="25"]');await logs.first().waitFor();
   assert.equal(await logs.count(),3);
   await page.selectOption('[data-log-filter="kind"]','strike');await logs.first().waitFor();
   assert.equal(await logs.count(),1);
   assert.ok(await page.locator('#decisionLog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   await page.route('**/api/format-evidence/*',r=>r.fulfill({json:{at:Date.now(),pages:[{title:'Fixture',url:'https://www.notion.so/example'}]}}));
   await page.evaluate(()=>{window.history.replaceState(null,'','#formats');render()});
   await page.locator('[data-quota]').first().click();
   await page.fill('.policyEditor [name=count]','7');
   await page.click('[data-find-pages]');await page.click('[data-page-index]');
   assert.equal(await page.inputValue('.policyEditor [name=count]'),'7');
   assert.equal(await page.inputValue('.policyEditor [name=source]'),'https://www.notion.so/example');
   await page.keyboard.press('Escape');
   await page.evaluate(()=>followUp({source:'EOD',person:'Example',at:'2026-12-25T03:00:00Z',actions:['Review today','I will check tomorrow'],m:{category:'CapCut'}}));
   await page.selectOption('#followForm [name=choice]','1');
   assert.equal(await page.inputValue('#followForm [name=owner]'),'Example');
   assert.equal(await page.inputValue('#followForm [name=due]'),'2026-12-25');
   assert.equal(await page.inputValue('#followForm [name=camp]'),'capcut');
   assert.ok(await page.locator('dialog[open]').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
   await page.keyboard.press('Escape');
   assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
