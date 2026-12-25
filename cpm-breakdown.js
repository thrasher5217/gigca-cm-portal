'use strict';
const {postLink}=require('./public/cpm-diagnosis');
function windowStats(){return {posts:0,views:0,spend:0}}
function add(row,p,amount,url){
 row.posts++;
 if(Number.isFinite(amount)&&amount>=0)row.spend+=amount;
 else row.missingSpend=true;
 if(Number.isFinite(p.views)&&p.views>=0)row.views+=p.views;
 else row.missingViews=true;
 if(!row.example||p.views>row.example.views){

  if(url)row.example={url,views:p.views};
 }
}
function summarize(row){
 const views=row.missingViews?null:row.views,spend=row.missingSpend?null:row.spend;
 return {posts:row.posts,views,spend,url:row.example?.url,rate:views>0&&spend!==null?10*spend/views:null};
}
const rounded=n=>n==null?null:Math.round(n*100)/100;
function breakdown(creators,posts,day,earned,start,boundary,end){
 const byId=new Map(creators.map(x=>[x.id,x]));
 const groups={Creator:new Map(),Coach:new Map(),Format:new Map(),Platform:new Map()};
 const totals=[windowStats(),windowStats()];
 for(const p of posts){
  const x=byId.get(p.creatorId);
  if(!x||p.uploadedAt==null)continue;
  const date=day(p.uploadedAt);
  if(!date||date<start||date>end)continue;
  const amount=earned(p),index=date<boundary?0:1;
  const url=postLink(p.url);
  add(totals[index],p,amount,url);
  for(const [kind,label] of Object.entries({Creator:x.name,Coach:x.coach,Format:p.title,Platform:p.platform})){
   const group=groups[kind],name=String(label||'').trim()||'Unknown',key=kind==='Creator'?x.id:name;
   if(!group.has(key))group.set(key,{name,windows:[windowStats(),windowStats()]});
   add(group.get(key).windows[index],p,amount,url);
  }
 }
 const [prior,current]=totals.map(summarize);
 const comparable=prior.rate!=null&&current.rate!=null;
 const rows={};
 for(const [kind,group] of Object.entries(groups))rows[kind]=[...group.values()].map(({name,windows})=>{
  const [a,b]=windows.map(summarize),before=rounded(a.rate),after=rounded(b.rate);
  // Spend is in cents. Center each change in spend on the old campaign
  // rate at the new volume. Within any one dimension the effects sum to
  // current CPM minus prior CPM, including entrants and zero-view spend.
  const impact=comparable?(10*(b.spend-a.spend)-prior.rate*(b.views-a.views))/current.views:null;
  const rateEffect=comparable&&a.rate!=null&&b.rate!=null?(b.rate-a.rate)*b.views/current.views:null;
  const mixEffect=rateEffect==null?null:impact-rateEffect;
  return {name,before,after,delta:before==null||after==null?null:rounded(after-before),
   impact,rateEffect,mixEffect,prior:a,current:b};
 }).sort((a,b)=>Math.abs(b.impact)-Math.abs(a.impact)||(b.delta??-Infinity)-(a.delta??-Infinity));
 return {start,boundary,end,prior,current,change:comparable?current.rate-prior.rate:null,rows};
}
module.exports={breakdown};
