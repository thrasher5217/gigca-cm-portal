const {isDeepStrictEqual} = require('node:util');
const portfolio = 'internal_dashboard_get_portfolio_health';
const report = 'internal_dashboard_get_campaign_performance';
const rosterArgs = offset => ({
  campaignKind:'ugc', limit:100, offset,
  fields:['periods','totals.campaigns','nextOffset','priorities.campaignId',
    'priorities.campaignName','priorities.campaignKind']
});
const reportArgs = (campaignId,startDate,endDate) => ({
  campaignId, startDate, endDate, includeCpm:true, attribution:'view',
  fields:['stats.summary.views.current','stats.summary.posts.current',
    'stats.summary.spendCents.current','stats.uniqueCreators.current','showsSpend']
});
const day = x => typeof x==='string' && /^\d{4}-\d\d-\d\d$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10)===x;
const validRange=(a,b)=>day(a)&&day(b)&&b>=a&&Date.parse(b)-Date.parse(a)<=365*86400000;
function rangeFor(query,now){
  if(!query||!Object.keys(query).length)return null;
  const today=new Date(now).toLocaleDateString('sv-SE',{timeZone:'America/New_York'});
  const offset=n=>new Date(Date.parse(today)+n*86400000).toISOString().slice(0,10);
  const {window:w,from,through}=query;
  if(w==='custom'&&validRange(from,through)&&through<=today)return {from,through};
  if(w==='today')return {from:today,through:today};
  if(w==='month')return {from:today.slice(0,7)+'-01',through:today};
  if(['1','7','14','30','90'].includes(w))return {from:offset(-Number(w)),through:offset(-1)};
  throw new RangeError('Invalid ranking dates');
}
const uuid = x => typeof x==='string' && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(x);
function rankRead(name, a) {
  if (!a) return false;
  if (name===portfolio) return Number.isSafeInteger(a.offset) && a.offset>=0 && isDeepStrictEqual(a,rosterArgs(a.offset));
  return name===report && uuid(a.campaignId) && day(a.startDate) && day(a.endDate) &&
    validRange(a.startDate,a.endDate) &&
    isDeepStrictEqual(a,reportArgs(a.campaignId,a.startDate,a.endDate));
}

async function roster(call) {
  const ids=new Set(), rows=[];
  let offset=0, period, count;
  do {
    const page=await call(portfolio,rosterArgs(offset));
    const {from,through}=page.periods.current;
    period ??= {from,through};
    count ??= page.totals.campaigns;
    if (!Number.isSafeInteger(count) || count!==page.totals.campaigns ||
        page.periods.timeZone!=='America/New_York' || !day(from) || !day(through) ||
        Date.parse(through)-Date.parse(from)!==6*86400000 || from!==period.from || through!==period.through)
      throw Error('Inconsistent portfolio');
    for (const {campaignId:id,campaignName:name,campaignKind} of page.priorities) {
      if (!uuid(id) || ids.has(id) || campaignKind!=='ugc' || !name) throw Error('Invalid campaign');
      ids.add(id);
      rows.push({id,name});
    }
    const next=page.nextOffset;
    if (next!=null && (!Number.isSafeInteger(next) || next<=offset || next>=count)) throw Error('Invalid continuation');
    offset=next;
  } while(offset!=null);
  if (rows.length!==count) throw Error('Incomplete portfolio');
  return {...period,rows};
}

const amount = n => Number.isFinite(n) && n>=0 ? n : null;
function metrics({stats,showsSpend}) {
  const views=amount(stats.summary.views.current), posts=amount(stats.summary.posts.current);
  const creators=amount(stats.uniqueCreators.current);
  const spend=showsSpend===true ? amount(stats.summary.spendCents?.current) : null;
  return {views,posts,creators,cpm:views && spend ? spend*10/views : null,
    perPost:posts && views!=null ? views/posts : null,
    perCreator:creators && views!=null ? views/creators : null};
}

// Shared across open tabs. Never publish ranks while part of the roster is still loading.
function rankings({call,programs,now=Date.now}) {
  const local=new Map(programs.map(p=>[p.id,p.cid]));
  const cache=new Map();
  let active=false;
  return query=>{
    const range=rangeFor(query,now()),key=JSON.stringify(range);
    const entry=cache.get(key);
    if(entry&&entry.expires>now())return entry.state;
    if(active)return {status:'loading'};
    active=true;
    const state={status:'loading',done:0};
    const current={state,expires:Infinity};
    cache.set(key,current);
    if(cache.size>12)cache.delete(cache.keys().next().value);
    refresh().finally(()=>{active=false});
    return state;

  async function refresh() {
    try {
      const result=await roster(call);
      const {from,through}=range||result, {rows}=result;
      state.total=rows.length;
      let index=0, failures=0;
      async function worker() {
        while(index<rows.length) {
          const row=rows[index++];
          row.cid=local.get(row.id);
          try {
            Object.assign(row,metrics(await call(report,reportArgs(row.id,from,through))));
          } catch {
            row.failed=true;
            failures++;
          }
          state.done++;
        }
      }
      await Promise.all([worker(),worker()]);
      if (rows.length && failures===rows.length) throw Error('Reports unavailable');
      current.state={status:'ready',from,through,rows,failures,at:now()};
      current.expires=now()+(failures?5:60)*60000;
    } catch {
      current.state={status:'error'};
      current.expires=now()+60000;
    }
  }
  };
}
module.exports={rankRead,rankings,metrics,roster,rangeFor};
