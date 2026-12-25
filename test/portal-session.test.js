const test=require('node:test'),assert=require('node:assert/strict');
const {portalSessions}=require('../portal-session');
test('random sessions rotate, expire and revoke; attempts throttled and reset',()=>{
 let now=0;
 const password=require('node:crypto').randomUUID(),s=portalSessions(password,()=>now);
 const req={ip:'fixture',headers:{},body:{p:password}};
 const res={setHeader(k,v){req.headers.cookie=v},sendStatus(n){return n},redirect(){},set(){return this}};
 s.login(req,res);const old=req.headers.cookie;
 assert.ok(s.active(req));s.login(req,res);assert.notEqual(req.headers.cookie,old);
 assert.equal(s.active({...req,headers:{cookie:old}}),false);
 now+=86400000;assert.equal(s.active(req),false);s.login(req,res);s.logout(req,res);assert.equal(s.active(req),false);
 req.body={};for(let i=0;i<8;i++)s.login(req,res);
 req.body={p:password};assert.equal(s.login(req,res),429);now+=900001;s.login(req,res);assert.ok(s.active(req));
});
test('write origin required while runner keeps separate auth',()=>{
 const s=portalSessions(true);
 function check(origin,path='/api/actions'){return s.guard({path,method:'POST',protocol:'https',get:k=>({origin,host:'example.org'})[k]},{set(){},sendStatus:x=>x},()=>200)}
 assert.equal(check('https://example.org'),200);assert.equal(check('https://other.example'),403);assert.equal(check(),403);assert.equal(check(null,'/api/runner/claim'),200);
});
test('only worker endpoints use their own bearer checks',()=>{
 const {workerRequest}=portalSessions(true);
 assert.equal(workerRequest({method:'POST',path:'/api/ops-work/answer'}),true);
 assert.equal(workerRequest({method:'GET',path:'/api/ops-work/snapshot'}),true);
 for(const path of ['/api/ops-work/answer-pair','/api/ops-work/revoke','/api/videos/approve-now'])assert.equal(workerRequest({method:'POST',path}),false);
});
