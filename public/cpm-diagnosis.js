'use strict';
const cpmDiagnosis=(()=>{
function postLink(value){
 if(typeof value!=='string'||value.length>700)return null;
 try{
  const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.pathname==='/'||
   !/(^|\.)(tiktok\.com|instagram\.com|youtube\.com|youtu\.be|facebook\.com|threads\.net|x\.com)$/i.test(u.hostname))return null;
  const video=u.searchParams.get('v');
  u.hash='';u.search='';
  if(video&&u.pathname==='/watch')u.searchParams.set('v',video);
  return u.href;
 }catch{return null}
}
 const dimensions=['Creator','Coach','Format','Platform'];
 const amount=n=>Number.isFinite(n)?'$'+n.toFixed(2):'Unavailable';
 const signed=n=>!Number.isFinite(n)?'Unavailable':Math.abs(n)<1e-9?'$0.00':(n<0?'−':'+')+(Math.abs(n)<.005?'<$0.01':amount(Math.abs(n)));
 function status(data,week){
  if(!data?.prior||!data?.current||!data.rows)return 'Waiting for the next Launchpoint post sync.';
  if(Date.parse(data.start)!==Date.parse(week.from)-7*86400000||data.boundary!==week.from||data.end!==week.to)return 'The last sync covers an older period. Waiting for both completed weeks.';
  for(const [name,w] of [['prior week',data.prior],['last week',data.current]]){
   if(!w.posts)return 'No posts recorded for the '+name+'.';
   if(w.views==null||w.spend==null)return 'Incomplete '+(w.views==null?'view':'spend')+' data for the '+name+'.';
   if(w.views===0)return 'Zero recorded views for the '+name+'. CPM cannot be calculated.';
  }
  return Number.isFinite(data.change)?'':'The two weeks cannot be compared.';
 }
 function insight(row){
  if(!row||!Number.isFinite(row.impact)||Math.abs(row.impact)<1e-9)return null;
  const a=row.prior,b=row.current;
  const actual=row.name+' contributed '+signed(row.impact)+' to the campaign CPM change.';
  const result=(hypothesis,test)=>({actual,hypothesis,test});
  if(!a.posts||!b.posts)return result(!a.posts?'New activity may have shifted the mix of views.':'The loss of this group’s activity may have shifted the mix of views.',
   'Compare the next complete week with and without this group.');
  if(row.rateEffect==null)return result('Spend and views may be landing in different reporting periods.',
   'Check post dates and earnings on the zero-view side before changing allocation.');
  if(Math.abs(row.mixEffect)>Math.abs(row.rateEffect))
   return result('The shift in views relative to the prior campaign rate had more impact than this group’s own rate change.',
    'Hold this group’s CPM fixed and compare delivery across the two weeks.');
  if(b.rate>a.rate)return result(b.views<a.views?'Lower reach may be pushing up cost per view.':'Additional spend may be outpacing reach.',
   'Compare matched posts at the same age and check earnings per post.');
  return result(b.views>a.views?'Higher reach may be spreading spend across more views.':'Lower spend may explain the improvement.',
   'Compare similar posts at the same age to see if the improvement repeats.');
 }
 function leader(data,kind){
  const list=data.rows[kind]||[];
  return list.find(x=>Math.abs(x.impact)>1e-9&&Math.sign(x.impact)===Math.sign(data.change))||list[0];
 }
 function audit(data,week,lw){
  const issue=status(data,week);
  if(issue)return {issue};
  const matches=(rate,reported)=>Number.isFinite(reported)&&Math.abs(rate-reported)<=.00500001;
  if(!lw||lw.views!==data.current.views||lw.prevViews!==data.prior.views||
    !matches(data.current.rate,lw.cpm)||!matches(data.prior.rate,lw.prevCpm))
   return {issue:'Weekly metrics and post evidence do not match. Refresh Launchpoint before drawing conclusions.'};
  const items=[];
  for(const kind of ['Format','Platform']){
   const row=leader(data,kind),finding=insight(row);
   if(!finding||row.name==='Unknown')continue;
   const links=[['Prior week example',postLink(row.prior.url)],['Last week example',postLink(row.current.url)]].filter(x=>x[1]);
   items.push({kind,...finding,links});
  }
  return items.length?{items}:{issue:'No measurable contribution from a named format or platform.'};
 }
 return {postLink,dimensions,amount,signed,status,insight,leader,audit};
})();
if(typeof module!=='undefined')module.exports=cpmDiagnosis;
