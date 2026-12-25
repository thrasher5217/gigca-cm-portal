function capDate(day){
 const d=+day.slice(8);return d<=28?day.slice(0,8)+(d<=14?'14':'28'):new Date(Date.UTC(+day.slice(0,4),+day.slice(5,7),14)).toISOString().slice(0,10);
}
if(typeof module!=='undefined')module.exports={capDate};
