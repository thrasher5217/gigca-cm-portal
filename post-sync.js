const fs = require('node:fs');
const path = require('node:path');


const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' });
function timestamp(value) {
  return typeof value === 'string' && /T.*(Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
}

function load(file, programId, start) {
  if (!file) return null;
  try {
    const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
    const full = timestamp(snapshot.fullStart), cursor = timestamp(snapshot.cursor);
    if (full <= start && day.format(full) === day.format(start) &&
        cursor >= full && cursor <= start && start - cursor <= 31 * 86400000 &&
        Array.isArray(snapshot.posts) && snapshot.posts.every(p => p.id && p.programId === programId))
      return snapshot;
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  return null;
}

// Keep only fields used by analytics. Never put the raw post cache in browser state.
function project({ id, programId, creatorId, crossPostGroupId, title, uploadedAt, views, platform, url, earnings, payment }) {
  return { id, programId, creatorId, crossPostGroupId, title, uploadedAt, views, platform, url, earnings,
    payment: { earnedCents: payment?.earnedCents } };
}

async function syncPosts(read, programId, dir, start) {
  const file = dir && path.join(dir, 'posts-' + programId + '.json');
  const previous = load(file, programId, start);
  const since = previous?.cursor;
  let next;
  const changes=[];
  // Launchpoint can reduce a requested page to fit its response-size cap.
  // Its next.page then refers to the smaller limit, not the original 500.
  let page=1,limit=500,total;
  for(;;){
    const result=await read('list_posts',programId,{page,limit,...(since?{changed_since:since}:{})});
    if(!changes.length) {next=result.nextChangedSince;total=result.total;}
    const more=result.answerLimit?.next;
    const size=more?.limit??limit;
    if(!Number.isInteger(total)||total<0||!Number.isInteger(result.page)||result.page<1||
       !Number.isInteger(result.totalPages)||result.totalPages<0||!Array.isArray(result.data)||
       result.data.length>size||(!more&&page!==result.page)||result.partial||result.truncated||
       !Number.isInteger(size)||size<1||size>limit)throw Error('Invalid post page');
    if(more&&((result.page-1)*size!==changes.length||more.page!==result.page+1||result.data.length!==size))
      throw Error('Misaligned post continuation');
    changes.push(...result.data);
    if(result.page>=result.totalPages){
      if(changes.length<total||changes.length<result.total)throw Error('Incomplete post history');
      break;
    }
    if(!result.data.length||result.page>=10000)throw Error('Missing post page');
    // The Mini may omit the continuation but retains the effective page count.
    limit=more?size:page===1&&total>limit&&Math.ceil(total/result.data.length)===result.totalPages&&
      Math.ceil(total/limit)!==result.totalPages?result.data.length:limit;
    page=result.page+1;
  }
  if(new Set(changes.map(p=>p.id)).size<total)throw Error('Duplicate or missing posts');

  const byId = new Map(previous?.posts.map(p => [p.id, p]));
  for (const post of changes) {
    if (!post.id || post.programId !== programId) throw Error('Unexpected MCP post identity');
    byId.set(post.id, project(post));
  }
  const posts = [...byId.values()].sort((a,b) => b.uploadedAt - a.uploadedAt);
  const fullStart = previous?.fullStart ?? new Date(start).toISOString();
  // Older Mini readers omit the cursor. Replay the same window rather than skip changes.
  const cursor = since && timestamp(next) >= timestamp(since) ? next : since ?? fullStart;
  function save() {
    if (!file) return;
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ fullStart, cursor, posts }), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  return { posts, save };
}

module.exports = { syncPosts };
