function breakdown(creators,posts,day,earned,start,boundary,end){
 const byId=new Map(creators.map(x=>[x.id,x]));
 const groups={Creator:new Map(),Coach:new Map(),Format:new Map(),Platform:new Map()};
 for(const p of posts){
  const date=day(p.uploadedAt),x=byId.get(p.creatorId);
  if(!x||!date||date<start||date>end)continue;
  const amount=earned(p);
  for(const [kind,label] of Object.entries({Creator:x.name,Coach:x.coach,Format:p.title,Platform:p.platform})){
   const group=groups[kind],name=String(label||'Unknown'),key=kind==='Creator'?x.id:name;
   if(!group.has(key))group.set(key,{name,windows:[{views:0,spend:0},{views:0,spend:0}]});
   const row=group.get(key).windows[date<boundary?0:1];
   if(!Number.isFinite(amount)||!Number.isFinite(p.views))row.partial=true;
   else {row.views+=p.views;row.spend+=amount}
  }
 }
 const rate=x=>x.partial||!x.views?null:Math.round(1000*x.spend/x.views)/100;
 const rows={};
 for(const [kind,group] of Object.entries(groups))rows[kind]=[...group.values()].map(({name,windows})=>{
  const [before,after]=windows.map(rate);
  return {name,before,after,delta:before==null||after==null?null:Math.round((after-before)*100)/100};
 }).sort((a,b)=>(b.delta??-Infinity)-(a.delta??-Infinity));
 return {start,end,rows};
}
module.exports={breakdown};
