const test=require('node:test'),assert=require('node:assert/strict');
const {progressGroups}=require('../public/creator-progress');
test('eligible denominators exclude missing data and paused campaigns suspend escalations',()=>{
 const now=Date.now(),at=new Date(now).toISOString();
 const c={scannedAt:at,messageCheckedAt:at,creators:[{daysOnCampaign:8,everPosted:false,postsToday:0},
  {daysOnCampaign:7,postsToday:1,postsYesterday:0,postsAllTime:4,channelId:'a'},{}],
  discord:{channels:{a:{lastStaffMsgAt:new Date(now-49*3600000).toISOString()}}}};
 const groups=progressGroups(c,now);
 assert.equal(groups.posted.total,2);
 for(const k of ['posted','missed','quiet','onboarding'])assert.equal(groups[k].items.length,1);
 assert.equal(progressGroups({...c,paused:true}).missed,undefined);
 assert.deepEqual(progressGroups(c,now+2*86400000),{});
});
