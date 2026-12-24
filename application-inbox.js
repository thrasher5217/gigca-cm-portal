// A pending queue can be read without walking brand discovery or decision history.
// Only permit exact, server-created reads for a configured campaign.
const tool='internal_dashboard_list_review_applications';
const reads=new WeakSet();
function isApplicationRead(name,args){
  return name===tool && reads.has(args);
}
async function oldestApplications(call,program,limit=1){
  const args=Object.freeze({campaignId:program.id,tab:'recommended',sort:'oldest',limit});
  reads.add(args);
  const response=await call(tool,args);
  const inbox=response?.reviewInbox, filters=inbox?.filters;
  if(!inbox || inbox.kind!=='applications' || filters?.campaignId!==program.id ||
     filters.tab!=='recommended' || filters.sort!=='oldest' || filters.offset!==0 ||
     response.partial || response.truncated || response.answerLimit || inbox.answerLimit ||
     !Number.isInteger(inbox.totalCount) || inbox.totalCount<0 || !Array.isArray(inbox.items) ||
     inbox.items.length!==Math.min(limit,inbox.totalCount))
    throw Error('Incomplete recommended application inbox');
  let last=-Infinity;
  const queue=inbox.items.map(x=>{
    const applied=Date.parse(x.appliedAt);
    if(x.campaignId!==program.id || !Number.isFinite(applied) || applied<last)
      throw Error('Invalid application order or scope');
    last=applied;
    return {name:x.creatorName||'Unknown',creatorId:x.creatorUid,submittedAt:new Date(applied).toISOString(),
      handles:(x.socials||[]).filter(h=>h.platform && h.platform!=='discord' && h.username)
        .slice(0,3).map(h=>h.platform+' @'+h.username)};
  });
  return {pending:inbox.totalCount,oldestPendingAt:queue[0]?.submittedAt??null,queue};
}
module.exports={oldestApplications,isApplicationRead};
