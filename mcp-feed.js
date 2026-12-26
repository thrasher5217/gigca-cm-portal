'use strict';
// Only these background reads can be replayed. No action, preview or confirmation calls.
const feeds=new Set(['list_creators','list_posts','internal_dashboard_list_discord_activity','internal_dashboard_read_messages']);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function feedReader({wait=sleep,now=Date.now,random=Math.random}={}){
 let active=0;
 const blockedUntil=new Map();
 const pending=[];
 async function run(name,request){
  // A full-history post limit must not pause Discord. Wait outside the slots.
  while(blockedUntil.get(name)>now())await wait(blockedUntil.get(name)-now());
  if(active>=2)await new Promise(resolve=>pending.push(resolve));
  else active++;
  try{
   if(blockedUntil.get(name)>now())return run(name,request);
   return await request();
  }catch(e){
   if(e.status===429)blockedUntil.set(name,now()+61000);
   throw e;
  }finally{
   if(pending.length)pending.shift()();
   else active--;
  }
 }
 return async function read(name,request){
  if(!feeds.has(name))return request();
  for(let attempt=0;;attempt++){
   try{return await run(name,request)}
   catch(e){
    const code=e.status;
    const limited=code===429;
    if(attempt>=2||(!limited&&code!=null&&![408,502,503,504,500,-32001,-32000,-32603].includes(code)))throw e;
    await wait((limited?61000:1500*3**attempt)+Math.floor(random()*900));
   }
  }
 };
}
function errorStatus(data){
 const code=data?.error?.status??data?.status??data?.error?.code;
 if(typeof code==='number'&&Number.isInteger(code))return code;
 if(typeof code==='string'&&/^[45]\d\d$/.test(code))return Number(code);
 const reason=[code,data?.error?.message,typeof data?.error==='string'?data.error:'',data?.message].join(' ');
 if(/rate[ _-]?limit|too many requests|\b429\b/i.test(reason))return 429;
 if(/unauthorized|\b401\b/i.test(reason))return 401;
 if(/forbidden|permission denied|\b403\b/i.test(reason))return 403;
 return null;
}
module.exports={feedReader,errorStatus,feeds};
