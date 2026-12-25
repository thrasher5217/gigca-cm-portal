// Today receives counts and timestamps only. Message bodies stay in the source views.
function smartAlerts(s,{now,today,due,hash}){
  const ops=s.ops||{};
  const {urgent}=require('./public/client-deadlines')(ops,s.slack,{now,due,hash});
  const {strikes,overdue}=require('./public/weekly-audit').teamReview(ops,today);
  const failed=new Set();
  if(s.mcpConfigured){
    if(s.scanStatus?.lpFailures?.length||s.scanStatus?.lpError&&Date.parse(s.scanStatus.lpError)> (Date.parse(s.scanStatus.lpAt)||0))failed.add('Analytics');
    if(s.discordInbox?.failed)failed.add('Discord mentions');
    if(s.coachesStatus?.problem)failed.add('Coaches');
    if(s.capcutVideos?.failed&&!s.capcutPause?.paused)failed.add('Video reviews');
    if(s.campaigns.some(c=>!c.paused&&s.messageSync?.[c.id]&&s.messageSync[c.id]!=='ok'))failed.add('Campaign messages');
  }
  const crossings=s.campaigns.filter(c=>!c.paused&&c.targetCpm>0&&Number.isFinite(c.targetCpm)&&
    Number.isFinite(c.previousRollingCpm)&&c.previousRollingCpm<=c.targetCpm&&Number.isFinite(c.cpm)&&
    c.cpm>c.targetCpm&&!s.scanStatus?.lpFailures?.includes(c.id)).map(c=>c.id);
  return {clients:urgent.length,earliest:urgent[0]?.deadline??null,
    strikes:strikes.length,late:overdue.length,oldest:overdue[0]?.task.due,
    failed:[...failed],crossings,updated:ops.updatedAt};
}
module.exports={smartAlerts};
