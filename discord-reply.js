const {GUILD,TY}=require('./coaches-messages');
const snow=id=>typeof id==='string'&&/^\d{15,22}$/.test(id);
function target(state,{campaign,channelId,replyItem,guildId}){
 if(![channelId,replyItem,guildId].every(snow))return null;
 const coaches=campaign==='coaches',feed=state.coaches;
 const c=state.campaigns?.find(x=>x.id===campaign);
 if(coaches?guildId!==GUILD||feed?.replied?.[replyItem]:
    !['capcut','yri'].includes(campaign)||!c||c.paused||c.guildId!==guildId)return null;
 const list=(coaches?feed?.items||[]:[...c.unanswered||[],...c.tagged||[]])
   .filter(x=>x.channelId===channelId&&snow(x.messageId))
   .sort((a,b)=>a.messageId.length-b.messageId.length||a.messageId.localeCompare(b.messageId));
 const channel=c?.discord?.channels?.[channelId];
 if(!coaches&&!list.length&&channel?.lastStaffId===replyItem&&!channel.general&&
    Date.parse(channel.lastStaffMsgAt)>(Date.parse(channel.lastCreatorMsgAt)||0)&&
    c.creators?.some(x=>x.channelId===channelId))
   return {audience:'creator',context:[],author:null};
 const last=list.at(-1);
 if(!last||last.messageId!==replyItem||last.answered)return null;
 const creator=c?.creators?.find(x=>x.channelId===channelId&&x.id&&x.id===last.creatorId);
 const author=coaches?feed.authorIds?.[replyItem]:creator?.discordUserId;
 if(author===TY)return null;
 const context=[last.context,...list.slice(-5).map(x=>x.text||x.message)].filter(Boolean).map(x=>String(x).slice(-1500));
 return {audience:coaches?'coach':'creator',context,author:snow(author)?author:null};
}
function conflict(q,a){
 return q.some(x=>x.type==='discord_send'&&x.live&&x.channelId===a.channelId&&
  (['running','pending'].includes(x.status)||(x.replyItem===a.replyItem&&x.status==='done')));
}
module.exports={target,conflict};
