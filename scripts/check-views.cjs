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
   const people=Array.from({length:16},(_,id)=>({id,name:'Example '+id,coach:'Sample coach'}));
   const posts=people.flatMap(({id})=>[1,2].map(uploadedAt=>({creatorId:id,uploadedAt,views:100,
    spend:10+uploadedAt*id,title:'Demo',platform:'Video',url:'https://youtu.be/example?tracking=1'})));
   const sample=require('../cpm-breakdown').breakdown(people,posts,x=>x,p=>p.spend,1,2,2);
   await page.evaluate(d=>{
    const w=lastWeek();
    d.start=addDay(w.from,-7);d.boundary=w.from;d.end=w.to;
    camp('capcut').cpmBreakdown=d;render();
   },sample);
   const panel=page.locator('[data-diagnose]');
   await panel.locator('summary').first().click();
   assert.equal(await panel.locator('[data-impact]').count(),12);
   await panel.locator('[data-impact-page="12"]').click();
   assert.equal(await panel.locator('[data-impact]').count(),4);
   await panel.locator('[data-show-impact]').click();
   assert.equal(await panel.locator('[data-impact="0"][open] a').first().getAttribute('href'),'https://youtu.be/example');
   assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   for(const dim of ['Coach','Format','Platform','Creator']){
    await panel.locator('[data-dim="'+dim+'"]').click();
    assert.equal(await panel.locator('[data-impact]').count(),dim==='Creator'?12:1);
   }
   await page.evaluate(()=>{
    const c=camp('capcut');
    window.savedRoster=c.creators;
    c.paused=false;
    c.creators=Array.from({length:23},(_,i)=>({name:'Preview '+i,cpm:3.5,coach:'Example'}));
    c.formatViews={all:{formats:[{name:'Sample repeated',peak:850,videos:5},{name:'Unknown peak',peak:null,videos:7}]}};
    S.policyEvents=[{kind:'rules',date:addDay(etDate(Date.now()),2),campaign:'capcut',rules:{...campaignRules.defaults,fast:3,breakout:1000}}];
    render();
   });
   const rules=page.locator('[data-rule-panel="capcut"]');
   await rules.locator('summary').first().click();
   await rules.locator('[data-effective]').click();
   const form=page.locator('.policyEditor');
   assert.equal(await form.locator('[name=fast]').inputValue(),'3');
   assert.match(await form.innerText(),/23 creators with a changed/);
   await form.locator('[name=fast]').fill('4');
   assert.match(await form.innerText(),/0 creators with a changed/);
   await form.locator('[name=fast]').fill('3');
   assert.match(await form.innerText(),/23 creators with a changed/);
   const changed=form.locator('.ruleRows').first();
   await changed.locator('summary').click();
   assert.equal(await changed.locator('article').count(),20);
   await changed.locator('[data-more-rules]').click();
   assert.equal(await changed.locator('article').count(),3);
   await changed.locator('[data-prev-rules]').click();
   assert.match(await changed.innerText(),/5\/day → 3\/day/);
   assert.match(await form.innerText(),/1 below threshold · 1 with incomplete/);
   assert.ok(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   await page.keyboard.press('Escape');
   await page.evaluate(()=>{camp('capcut').creators=window.savedRoster;S.policyEvents=[];render()});
   await page.locator('.campaignBar a').filter({hasText:'Team'}).click();
   await page.waitForSelector('[data-campaign-view] option:checked[value="#capcut/summary"]',{state:'attached'});
   assert.equal(await page.locator('#retryView').count(),0);
   await page.evaluate(()=>{
    const c=camp('capcut'),w=lastWeek();
    c.paused=false;
    S.policyEvents=[{campaign:c.id,kind:'quota',date:w.from,count:7,owner:'Sample CM',at:w.to+'T18:00:00Z',source:'https://www.notion.so/example'}];
    c.lastWeek={start:w.from,end:w.to,posts:0,views:800,prevViews:1000,cpm:4,prevCpm:4.5};
    S.policyEvents.push({kind:'rules',date:w.from,campaign:c.id,rules:{...campaignRules.defaults,breakout:1000}});
    OPS.actions=[{camp:c.id,owner:'Sample',task:'Review a result',due:w.to,done:true,source:'https://example.slack.com/archives/test'}];
    window.history.replaceState(null,'','#capcut/caudit');render();
   });
   await page.click('[data-audit-week] summary');
   const editor=page.locator('#auditPrep');
   assert.match(await editor.inputValue(),/Marked done · needs proof/);
   assert.ok((await editor.inputValue()).includes('Source <https://example.slack.com/archives/test>'));
   assert.match(await editor.inputValue(),/Sample repeated · 5 runs · best post 850 views/);
   assert.match(await editor.inputValue(),/−\$0\.50/);
   assert.match(await editor.inputValue(),/Final count needed · 7\/10 · Sample CM/);
   await page.click('[data-audit-quota] button');
   assert.match(await page.locator('.policyEditor').innerText(),/final count/);
   await page.keyboard.press('Escape');
   await page.evaluate(d=>{
    const c=camp('capcut'),w=lastWeek();
    d.start=addDay(w.from,-7);d.boundary=w.from;d.end=w.to;
    c.cpmBreakdown=d;
    Object.assign(c.lastWeek,{views:d.current.views,prevViews:d.prior.views,cpm:d.current.rate,prevCpm:d.prior.rate});
    render();
   },sample);
   assert.match(await editor.inputValue(),/Format · Demo contributed/);
   assert.match(await editor.inputValue(),/Last week example <https:\/\/youtu.be\/example>/);
   await editor.fill('Edited sample');
   await page.fill('.auditWorkspace [data-o]','Next action');
   await page.evaluate(()=>{camp('capcut').lastWeek.views=999;render()});
   assert.equal(await editor.inputValue(),'Edited sample');
   await page.waitForSelector('[data-audit-notice]:not(:empty)');
   assert.ok(await page.locator('.auditWorkspace').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   const download=page.waitForEvent('download');
   await page.click('[data-audit-export="file"]');
   const file=await download;
   assert.match(file.suggestedFilename(),/^internal-audit-capcut-.*\.md$/);
   assert.equal(require('node:fs').readFileSync(await file.path(),'utf8'),'Edited sample\n\n## New commitments\nNext action');
   await file.delete();
   page.once('dialog',dialog=>dialog.accept());
   await page.click('[data-audit-export="reset"]');
   assert.match(await editor.inputValue(),/999/);
   assert.match(await editor.inputValue(),/post evidence do not match/);
   await page.evaluate(()=>{
    const c=camp('capcut');
    c.bottlenecks={evidence:[{source:'Coach EOD',coach:'Example',text:'Review source',at:new Date().toISOString()}]};
    OPS.actions=[{camp:c.id,owner:'Example',task:'Verify next step',due:'2099-01-01',source:'https://notes.granola.ai/d/12345678-1234-1234-1234-123456789012'},
      {camp:'artlist',owner:'Example',task:'Other campaign task',due:'2099-01-01'}];
    window.history.replaceState(null,'','#capcut/coach:Example');render();
   });
   await page.click('[data-coach-prep] summary');
   const prep=page.locator('[data-coach-prep]');
   assert.match(await prep.innerText(),/Verify next step/);
   assert.match(await prep.innerText(),/Review source/);
   assert.doesNotMatch(await prep.innerHTML(),/granola|Other campaign task/);
   assert.ok(await prep.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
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
   await page.evaluate(()=>{
    const today=etDate(Date.now());
    OPS.actions=[{task:'Due now',due:today},{task:'Later deadline',due:addDay(today,-1)},
     {task:'First deadline',due:addDay(today,-2),source:'https://notes.granola.ai/d/12345678-1234-1234-1234-123456789012'}];
    OPS.strikes=Array.from({length:3},()=>({who:'Sample',date:today,trig:'Review sample'}));
    S.today={alerts:{oldest:addDay(today,-2),late:2,strikes:1}};
    window.history.replaceState(null,'','#today');render();
   });
   await page.click('.priorityLink[href="#ops/team?review=overdue"]');
   const review=page.locator('.teamReview');
   await review.waitFor();
   assert.equal(await review.locator('article').count(),2);
   assert.match(await review.locator('article').first().innerText(),/First deadline/);
   assert.equal(await review.locator('a[href*="granola"]').count(),0);
   assert.ok(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   await review.locator('article').first().locator('input[type=checkbox]').check();
   await page.waitForFunction(()=>document.querySelectorAll('.teamReview article').length===1);
   assert.deepEqual(await page.evaluate(()=>OPS.actions.map(x=>!!x.done)),[false,false,true]);
   await review.locator('[href$="review=proofNeeded"]').click();
   await review.locator('[aria-current=page][href$="review=proofNeeded"]').waitFor();
   assert.match(await review.innerText(),/First deadline/);
   await review.locator('[href$="review=strikes"]').click();
   await review.locator('[aria-current=page][href$="review=strikes"]').waitFor();
   assert.match(await review.innerText(),/Sample · 3 strikes/);
   await page.evaluate(()=>{
    const at=new Date(Date.now()-48*3600000).toISOString();
    const m={channel:'example',text:'Question',lastAt:at,url:'https://example.slack.com/archives/test'};
    S.slack=[m];OPS.clients=[{id:'one',name:'Sample',match:'example'},{id:'two',name:'Delegated',cm:true}];
    OPS.cmsgs=[{id:'logged',client:'one',key:slKey(m),at,cpm:true,text:'Example question'},
      {id:'other',client:'two',at},{id:'no-time',client:'one',at:'invalid'}];
    S.today={alerts:{clients:1,earliest:slaDue(Date.parse(at))}};
    window.history.replaceState(null,'','#today');render();
   });
   await page.click('.priorityLink[href="#ops/clients?review=urgent"]');
   const clients=page.locator('.clientFocus');
   await clients.waitFor();
   assert.equal(await page.locator('#configureClient').count(),0);
   assert.equal(await clients.locator('.clientReply').count(),1);
   assert.match(await clients.innerText(),/CPM .* Relay question/);
   assert.match(await clients.innerText(),/Due .* ET/);
   assert.equal(await clients.locator('a[href*="example.slack.com"]').count(),1);
   assert.ok(await clients.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   await clients.locator('[data-opreplied="logged"]').click();
   await clients.locator('.empty').waitFor();
   await clients.locator('a[href="#ops/clients"]').click();
   await page.waitForSelector('#nc_client');
   assert.equal(await page.locator('.clientReply').count(),1);
   assert.match(await page.locator('#view').innerText(),/Missing message time · 1/);
   assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
