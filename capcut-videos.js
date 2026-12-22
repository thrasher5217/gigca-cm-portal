// Discord activity omits Launchpoint bot cards. Use the actual review queue
// so a decision or replacement removes the previous alert on the next poll.
const tool='internal_dashboard_list_review_drafts';
const campaignId='ad9ce1e9-4ec7-470a-a8f0-5ff9f415cdf6';
const fields=['id','revisionId','offerId','creatorName','coach.name','mediaType','submittedAt','discordMessageUrl','formatTitle','taskTitle'];
const request=()=>({campaignId,tab:'needs_review',limit:100,query:{fields:[...fields],limit:500,pages:5}});
const isVideoRead=(name,args)=>name===tool && JSON.stringify(args)===JSON.stringify(request());

function parseQueue(result){
  if(!Array.isArray(result?.rows)||result.partial||result.truncated||result.next||result.nextResultCursor||
      result.totalRows!==result.rows.length) throw Error('Incomplete CapCut review queue');
  const videos=new Map();
  for(const item of result.rows){
    if(item.offerId!==campaignId||!item.id||!item.mediaType) throw Error('Unexpected draft');
    if(item.mediaType!=='video') continue;
    if(!Number.isFinite(Date.parse(item.submittedAt))) throw Error('Missing submission date');
    const link=/^https:\/\/discord\.com\/channels\/1569756845319520387\/(\d{15,22})\/(\d{15,22})$/.exec(item.discordMessageUrl);
    const coach=String(item['coach.name']||'Unassigned');
    const video={id:item.id,revision:item.revisionId,creator:String(item.creatorName||'Creator'),
      coach,mine:coach==='Ty McGuire',submittedAt:item.submittedAt,
      title:String(item.formatTitle||item.taskTitle||'Video submission').slice(0,180),
      channelId:link?.[1],messageId:link?.[2]};
    const prior=videos.get(video.id);
    if(!prior||Date.parse(prior.submittedAt)<Date.parse(video.submittedAt)) videos.set(video.id,video);
  }
  return [...videos.values()].sort((a,b)=>Date.parse(a.submittedAt)-Date.parse(b.submittedAt));
}

function videoInbox({call,active,now=Date.now}){
  let current=null,failed=false,running;
  async function refresh(){
    try {
      const items=parseQueue(await call(tool,request()));
      current={items,at:new Date(now()).toISOString()};
      failed=false;
    } catch { failed=true; }
  }
  return {
    poll(){
      if(!active()) return Promise.resolve();
      return running ||= refresh().finally(()=>{running=null;});
    },
    view(){
      if(!active()) return null;
      if(!current) return {failed};
      // Partition at read time, including while the next MCP check is delayed.
      // The current revision's submission time starts a new 72-hour window.
      const time=now(),cutoff=time-72*3600000,items=[],archive=[];
      for(const v of current.items) (Date.parse(v.submittedAt)<=cutoff?archive:items).push(v);
      return {at:current.at,items,archive,failed:failed||time-Date.parse(current.at)>600000};
    }
  };
}
module.exports={videoInbox,isVideoRead};
