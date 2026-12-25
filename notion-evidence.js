'use strict';
const tool='internal_dashboard_read_work';
const fields=['items.title','items.link','items.snippet'];
const names={capcut:'CapCut',artlist:'Artlist',creatify:'Creatify',melius:'Melius',stash:'Stash',atria:'Atria',astrocade:'Astrocade',yri:'YRI'};
const args=name=>({app:'notion',query:name+' formats',limit:10,fields});
function permitted(name,input){
 return name===tool&&Object.values(names).some(c=>JSON.stringify(input)===JSON.stringify(args(c)));
}
function lookup(call,clock=Date.now){
 const cache=new Map(),pending=new Map();
 return async id=>{
  if(!Object.hasOwn(names,id))throw Error('Unknown campaign');
  const cached=cache.get(id);
  if(cached&&clock()-cached.at<300000)return cached;
  if(pending.has(id))return pending.get(id);
  const search=async()=>{
   const result=await call(tool,args(names[id]));
   if(!Array.isArray(result?.items))throw Error('Incomplete Notion search');
   const pages=new Map();
   for(const row of result.items){
    const match=[row?.title,row?.snippet].join(' ').toLowerCase().split(/[^a-z0-9]+/);
    if(!match.includes(id)||!match.some(x=>x==='format'||x==='formats'))continue;
    if(typeof row.link!=='string'||row.link.length>1000||!/^https:\/\/(?:[\w-]+\.)?notion\.(?:so|site|com)\/[^\s\\]+$/i.test(row.link))continue;
    const link=new URL(row.link);link.hash='';link.search='';
    pages.set(link.href,{url:link.href,title:String(row.title||'Notion page').slice(0,140)});
   }
   const value={at:clock(),pages:[...pages.values()].slice(0,10)};
   cache.set(id,value);return value;
  };
  pending.set(id,search().finally(()=>pending.delete(id)));
  return pending.get(id);
 };
}
module.exports={lookup,permitted};
