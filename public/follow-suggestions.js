'use strict';
const followSuggestions=(()=>{
 function tasks(body){
  const lines=String(body||'').split(/\n+|(?<=[.!?])\s+/).map(s=>s.replace(/^[\s•*-]+/,'').trim());
  return [...new Set(lines.filter(s=>/\b(?:i['’]ll|i will|we['’]ll|we will|agreed to|will (?:share|send|review|check|post|update|follow)|please|can you|could you|follow[ -]?up)\b/i.test(s)))].slice(0,12);
 }
 function due(text,at){
  const matches=String(text).match(/\b(?:\d{4}-\d\d-\d\d|today|tomorrow|(?:by |on )(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/gi)||[];
  if(matches.length!==1)return '';
  const word=matches[0].toLowerCase();
  if(/^\d/.test(word))return Number.isFinite(Date.parse(word))&&new Date(word).toISOString().slice(0,10)===word?word:'';
  if(!at||!Number.isFinite(+new Date(at)))return '';
  const date=new Date(at).toLocaleDateString('en-CA',{timeZone:'America/New_York'});
  const day=new Date(date+'T12:00:00Z');
  const dow=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'].indexOf(word.split(' ')[1]);
  const delta=word==='today'?0:word==='tomorrow'?1:(dow-day.getUTCDay()+7)%7;
  if(dow!==-1&&!delta)return '';
  day.setUTCDate(day.getUTCDate()+delta);return day.toISOString().slice(0,10);
 }
 function source(value){
  return typeof value==='string'&&value.length<=1000&&/^https:\/\/(?:discord\.com\/channels\/|calendar\.google\.com\/calendar\/|(?:[\w-]+\.)*slack\.com\/|notes\.granola\.ai\/d\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$)/i.test(value)&&!/[\s\\]/.test(value);
 }
 const sharedSource=value=>source(value)&&!/^https:\/\/notes\.granola\.ai\//i.test(value);
 return {tasks,due,source,sharedSource};
})();
if(typeof module!=='undefined')module.exports=followSuggestions;
