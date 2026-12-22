const fs = require('node:fs');
const path = require('node:path');
const { pages } = require('./launchpoint-mcp');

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
  const changes = await pages(async args => {
    const result = await read('list_posts', programId, since ? { ...args, changed_since: since } : args);
    if (args.page === 1) next = result.nextChangedSince;
    return result;
  }, 500);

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
