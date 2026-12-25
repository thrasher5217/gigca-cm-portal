const {isDeepStrictEqual}=require('node:util');
const tool='internal_dashboard_read_crm';
function requests(now){
  const month=new Date(now).toLocaleDateString('sv-SE',{timeZone:'America/New_York'}).slice(0,7);
  const period={from:month,to:month};
  return [
    {read:'accounting_summary',...period,fields:['deliveredChargedCents','deliveredGrossProfitCents','deliveryRefreshedAt']},
    {read:'accounting_clients',...period,fields:['clients.clientName','clients.deliveredChargedCents','clients.deliveredGrossProfitCents']},
    {read:'accounting_receivable',fields:['unpaidInvoices.clientName','unpaidInvoices.amountCents','unpaidInvoices.dueOn','unpaidInvoices.daysOverdue']}
  ];
}
const permitted=(name,args)=>name===tool&&requests(Date.now()).some(a=>isDeepStrictEqual(a,args));
function gross(row){
  const revenue=row.deliveredChargedCents,profit=row.deliveredGrossProfitCents;
  if(![revenue,profit].every(Number.isSafeInteger))throw Error('Incomplete accounting');
  return {revenue,profit,cost:revenue-profit,margin:revenue>0?profit/revenue:null};
}
function operationsTotal(call,now=Date.now){
  let pending,expires=0;
  return ()=>{
    const start=now();
    if(pending&&start<expires)return pending;
    expires=Infinity;
    const args=requests(start);
    pending=(async()=>{
      const summary=await call(tool,args[0]);
      const totals=gross(summary);
      const result={...totals,at:new Date(start).toISOString(),period:args[0].from,
        deliveredAt:Number.isFinite(Date.parse(summary.deliveryRefreshedAt))?summary.deliveryRefreshedAt:null};
      try{
        const {clients}=await call(tool,args[1]);
        result.fires=clients.map(c=>({name:c.clientName,...gross(c)}))
          .filter(c=>c.profit<0||(c.margin!==null&&c.margin<0.10)).sort((a,b)=>a.profit-b.profit);
      }catch{result.fires=null}
      try{
        const {unpaidInvoices}=await call(tool,args[2]);
        result.invoices=unpaidInvoices.map(i=>{
          if(!Number.isSafeInteger(i.amountCents)||!Number.isFinite(i.daysOverdue))throw Error('Incomplete invoice');
          return {name:i.clientName,balance:i.amountCents,due:i.dueOn,overdue:i.daysOverdue>0};
        }).filter(i=>i.balance>0&&(i.overdue||i.balance>=1000000))
          .sort((a,b)=>b.overdue-a.overdue||b.balance-a.balance);
      }catch{result.invoices=null}
      return result;
    })().finally(()=>{expires=Math.max(start+55000,now()+1000)});
    return pending;
  };
}
module.exports={operationsTotal,permitted};
