const crypto=require('node:crypto');
const digest=s=>crypto.createHash('sha256').update(s).digest();
const HOUR=3600000;
function workerRequest(req){
  return req.path.startsWith('/api/runner/')||
    (req.method==='POST'&&req.path==='/api/ops-work/answer')||
    (req.method==='GET'&&req.path==='/api/ops-work/snapshot');
}
function portalSessions(password,now=Date.now){
  const sessions=new Map(),attempts=new Map();
  const prune=()=>{for(const map of [sessions,attempts])for(const [k,v] of map)if(v.until<=now())map.delete(k)};
  const id=req=>req.cookies?.gk||req.headers.cookie?.match(/(?:^|;\s*)gk=([a-f0-9]{64})(?:;|$)/)?.[1];
  const cookie=(token,seconds)=>'gk='+token+'; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age='+seconds;
  function login(req,res){
    if(!password)return res.sendStatus(403);
    prune();
    const ip=req.ip;
    const entry=attempts.get(ip)||{count:0,until:now()+900000};
    if(entry.count>=8)return res.set('Retry-After',String(Math.ceil((entry.until-now())/1000))).sendStatus(429);
    if(typeof req.body?.p!=='string'||!crypto.timingSafeEqual(digest(req.body.p),digest(password))){
      entry.count++;attempts.set(ip,entry);return res.redirect('/');
    }
    attempts.delete(ip);sessions.delete(id(req));
    const token=crypto.randomBytes(32).toString('hex');
    sessions.set(token,{until:now()+24*HOUR});
    res.setHeader('Set-Cookie',cookie(token,86400));
    res.redirect('/');
  }
  function active(req){prune();return sessions.has(id(req))}
  function logout(req,res){
    sessions.delete(id(req));res.setHeader('Set-Cookie',cookie('',0));res.redirect('/');
  }
  function guard(req,res,next){
    res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'same-origin',
      'Content-Security-Policy':"base-uri 'self'; frame-ancestors 'none'; form-action 'self'; object-src 'none'",
      'Permissions-Policy':'camera=(), microphone=(), geolocation=()','Cache-Control':'private, no-store'});
    if(req.secure)res.set('Strict-Transport-Security','max-age=31536000');
    if(workerRequest(req))return next();
    if(!['GET','HEAD','OPTIONS'].includes(req.method)){
      const origin=req.get('origin');
      if(req.get('sec-fetch-site')==='cross-site'||(password||origin)&&origin!==req.protocol+'://'+req.get('host'))
        return res.sendStatus(403);
    }
    return next();
  }
  return {active,login,logout,guard,workerRequest};
}
module.exports={portalSessions};
