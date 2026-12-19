// Short-lived, read-only requests. No runner token, tool result, or prompt in the queue on disk.
const {randomUUID} = require('node:crypto');
const discord = 'internal_dashboard_list_discord_activity';
const reads = new Set([discord, 'list_programs_across_brands', 'list_creators', 'list_posts',
  'list_applications', 'get_program', 'list_relay_formats']);

function bridge({now=Date.now, timeout=120000}={}) {
  const jobs = new Map();
  let seen = null;
  function request(name,args) {
    if (!reads.has(name) || jobs.size >= 32) return Promise.reject(Error('Mini read unavailable'));
    const id=randomUUID();
    return new Promise((resolve,reject)=>{
      const expire=()=>{
        jobs.delete(id);
        reject(Error('Mini read timed out'));
      };
      jobs.set(id,{id,name,args,resolve,reject,expire,timer:setTimeout(expire,timeout)});
    });
  }
  function claim(lane) {
    seen=now();
    for (const job of jobs.values()) {
      if (job.claimed || (job.name===discord)!==(lane==='messages')) continue;
      job.claimed=true;
      clearTimeout(job.timer);
      job.timer=setTimeout(job.expire,timeout);
      return {id:job.id,name:job.name,args:job.args};
    }
    return null;
  }
  function finish({id,data}) {
    const job=jobs.get(id);
    if (!job?.claimed) return false;
    jobs.delete(id);
    clearTimeout(job.timer);
    if (!data || typeof data!=='object' || data.error || data.partial || data.truncated || data.isError ||
        data.success===false || data.ok===false) job.reject(Error('Mini read failed: '+job.name));
    else job.resolve(data);
    return true;
  }
  return {request,claim,finish,online:()=>seen!==null && now()-seen<150000};
}
module.exports={bridge,discord,reads};
