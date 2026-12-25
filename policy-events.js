const {validate}=require('./public/campaign-rules');
function policyEvent(input,campaigns,now=new Date()){
 const {kind,campaign,date,note}=input||{};
 if(!campaigns.includes(campaign)||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
    !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||
    typeof note!=='string'||!note.trim()||note.length>500)return null;
 const common={kind,campaign,date,note:note.trim(),at:now.toISOString(),actor:'Portal owner'};
 if(kind==='rules'&&validate(input.rules)){
  const {fast,standard,review,runs,breakout,minimum}=input.rules;
  return {...common,rules:{fast,standard,review,runs,breakout,minimum}};
 }
 if(kind==='quota'){
  const {count,owner,source}=input;
  if(new Date(date).getUTCDay()!==1||date>now.toISOString().slice(0,10)||!Number.isInteger(count)||count<0||count>10000||
     typeof owner!=='string'||!owner.trim()||owner.length>100||typeof source!=='string'||source.length>1000||
     !/^https:\/\/(?:[\w-]+\.)?notion\.(?:so|site|com)\/[^\s]+$/i.test(source))return null;
  return {...common,owner:owner.trim(),count,source};
 }
 return null;
}
module.exports={policyEvent};
