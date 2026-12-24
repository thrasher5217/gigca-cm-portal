'use strict';
const crypto=require('node:crypto');
const digest=s=>crypto.createHash('sha256').update(s).digest();
function matches(key,config){
  if(!/^[A-Za-z0-9_-]{43}$/.test(key)||!config||!/^[0-9a-f]{64}$/.test(config.digest))return false;
  return crypto.timingSafeEqual(digest(key),Buffer.from(config.digest,'hex'));
}
// No message bodies, member identities, contract terms, access keys or write actions.
function summary(view,issues){
  return {running:view.running,enabled:view.enabled,discordAt:view.discordAt,slackAt:view.slackAt,reportsAt:view.reportsAt,month:view.month,asOf:view.summary?.deliveryRefreshedAt,health:view.health,
    deliveredGrossProfitCents:view.summary?.deliveredGrossProfitCents,auditProfitCents:view.auditProfit,clientsCovered:view.covered,
    campaigns:view.rows.map(r=>({id:r.id,name:r.name,questions:view.discordAt?r.questions.length:null,unansweredSlack:view.slackAt?r.waiting.length:null,
      recentFlags:view.reportsAt?r.highlights.length:null,clientRequests:(r.slackRequests||[]).length+(r.notes?.requests||[]).length,openIssues:r.work.length,trend:r.series,sharedClient:r.shared,
      grossProfitCents:r.shared?null:r.account?.deliveredGrossProfitCents})),
    queue:issues.filter(i=>!i.cleared).map(i=>({campaign:i.campaign,condition:i.title,role:i.role||i.level,due:i.due,first:i.first}))};
}
function routes(app,{enabled,load,save,read}){
  app.get('/api/ops-work/snapshot',(req,res)=>{
    const bearer=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('authorization')||'');
    if(!enabled()||!bearer||!matches(bearer[1],load()))return res.sendStatus(401);
    res.set('Cache-Control','no-store').json(read());
  });
}
// Mount only after the portal's password middleware.
function manage(app,{enabled,load,save}){
  app.get('/api/ops-work/status',(req,res)=>res.json({pairedAt:load()?.at||null}));
  app.post('/api/ops-work/pair',(req,res)=>{
    if(!enabled()||!req.is('application/json'))return res.sendStatus(403);
    const key=req.body?.key;
    if(typeof key!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(key))return res.sendStatus(400);
    save({digest:digest(key).toString('hex'),at:Date.now()});
    res.sendStatus(204);
  });
  app.post('/api/ops-work/revoke',(req,res)=>{
    if(!enabled()||!req.is('application/json'))return res.sendStatus(403);
    save({});res.sendStatus(204);
  });
}
module.exports={routes,manage,summary,matches};
