// Serialize count checks with full refreshes. A scheduled refresh arriving
// during a count check must run even if the counts haven't changed.
function applicationSync({lp,programs,load,save}){
  let active,fullRequested=false;
  async function run(){
    const cache=load();
    if(!fullRequested){
      for(const p of programs()){
        const old=cache[p.cid];
        if(!old || old.inboxOnly || old.error)continue;
        let count;
        try{count=await lp.pendingCount(p.id)}catch{continue}
        if(count!==old.pending){
          old.pendingIncomplete=true;
          fullRequested=true;
        }
        old.pending=count;
        old.countAt=new Date().toISOString();
      }
      save(cache);
    }
    if(fullRequested){
      for(const p of programs()){
        try{cache[p.cid]=await lp.syncApplications(p,cache[p.cid])}
        catch{
          cache[p.cid]={...cache[p.cid],error:'Application refresh unavailable',errorAt:new Date().toISOString()};
        }
        save(cache);
      }
    }
  }
  function start(full){
    if(!lp.enabled())return Promise.resolve();
    if(full)fullRequested=true;
    if(!active)active=Promise.resolve().then(run).finally(()=>{active=null;fullRequested=false});
    return active;
  }
  return {refresh:()=>start(true),counts:()=>start(false)};
}
module.exports={applicationSync};
