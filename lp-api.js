// LaunchPoint Public API sync (https://docs.launchpointhq.com). When LAUNCHPOINT_API_KEY is set on the server, the portal
// pulls each campaign's creators and posts straight from LaunchPoint every 15 minutes, with no Chrome or Mac Mini involved,
// and builds the same fields the Chrome scan (scan/lp.js) produced. Discord still comes from the Mac Mini.
// Only the fields the portal uses are kept (no phone numbers, no pay amounts beyond what CPM needs).
const BASE = process.env.LAUNCHPOINT_API_BASE || 'https://dashboard.launchpointhq.com/api/v1';
const KEY = () => process.env.LAUNCHPOINT_API_KEY || '';
const SCOPE = () => (process.env.LAUNCHPOINT_SCOPE === 'agency' ? 'agency' : 'company');
const TZ = 'America/Chicago';
// Saved program ids (same as the Chrome scan). YRI, or any id that stops working, is looked up by name.
const CAMPAIGNS = [
  { id: 'ad9ce1e9-4ec7-470a-a8f0-5ff9f415cdf6', name: 'CapCut', cid: 'capcut', role: 'cm', re: /\bcap\s?cut\b/i },
  { id: '4caad8fb-2d1d-4207-86c6-0386a84418bc', name: 'Artlist', cid: 'artlist', role: 'oversight', re: /\bartlist\b/i },
  { id: 'a54e33c7-1fef-48bb-8afd-f7e7212225ab', name: 'Creatify', cid: 'creatify', role: 'oversight', re: /\bcreatify\b/i },
  { id: '82b90bac-8d38-4d08-b101-39702efb9b1c', name: 'Melius', cid: 'melius', role: 'oversight', re: /\bmelius\b/i },
  { id: '4d4f15ec-c5e9-4d04-ba12-4d4026c0eeef', name: 'Stash', cid: 'stash', role: 'oversight', re: /\bstash\b/i }, // LaunchPoint program "STASH"
  { id: '0cd3c8ac-45b3-4f9d-810d-c20347098807', name: 'Atria', cid: 'atria', role: 'oversight', re: /\batria\b/i }, // "Atria AI"
  { id: '08b71f85-e21e-42bf-955d-f12fc274bb8d', name: 'Astrocade', cid: 'astrocade', role: 'oversight', re: /\bastrocade\b/i }, // the active one (there are also empty drafts)
  { id: null, name: 'YRI', cid: 'yri', role: 'cm', re: /\bYRI\b/i },
];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const chiDate = t => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
const addDay = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const cpm = (cents, views) => (views && cents ? +((cents / 100) / views * 1000).toFixed(2) : null);
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-');

async function get(path, params = {}) {
  const u = new URL(BASE + path);
  for (const [k, v] of Object.entries({ scope: SCOPE(), ...params })) (Array.isArray(v) ? v : [v]).forEach(x => x != null && u.searchParams.append(k, String(x)));
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(u, { headers: { 'x-api-key': KEY(), accept: 'application/json' } });
    if (r.status === 429) { const reset = +r.headers.get('x-ratelimit-reset') || 0; await sleep(Math.min(60000, Math.max(2000, reset > 1e9 ? reset * (reset < 1e12 ? 1000 : 1) - Date.now() : 15000))); continue; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${path} ${r.status}${j.error ? ': ' + j.error : ''}`);
    return j;
  }
  throw new Error(`${path}: rate limited`);
}
// Removing a creator (offboarding): always preview first, then remove with the exact names the preview returned.
async function previewRemoval(programId, creatorId) { return get(`/programs/${encodeURIComponent(programId)}/creators/${encodeURIComponent(creatorId)}/remove`); }
async function removeCreator(programId, creatorId, reason) {
  const pv = await previewRemoval(programId, creatorId), body = { reason: String(reason || 'Offboarded').slice(0, 500), paymentAction: 'keep', creatorName: pv.creatorName, programName: pv.programName };
  if ((pv.sameNameCreators || []).length) { const other = new Set(pv.sameNameCreators.flatMap(c => (c.handles || []).map(h => String(h.handle).toLowerCase()))), mine = (pv.handles || []).find(h => !other.has(String(h.handle).toLowerCase()));
    if (!mine) throw new Error('another creator on the program has the same name and no unique handle'); body.creatorHandle = mine.handle; }
  const u = new URL(BASE + `/programs/${encodeURIComponent(programId)}/creators/${encodeURIComponent(creatorId)}/remove`); u.searchParams.set('scope', SCOPE());
  const r = await fetch(u, { method: 'POST', headers: { 'x-api-key': KEY(), accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 404) return { removed: true, already: true }; // already removed
  if (!r.ok) throw new Error(`LaunchPoint ${r.status}${j.error ? ': ' + j.error : ''}`);
  return j;
}
async function all(path, params, limit) {
  const out = []; let page = 1;
  for (;;) {
    const j = await get(path, { ...params, page, limit });
    out.push(...(j.data || []));
    const pages = j.totalPages || Math.ceil((j.total || 0) / limit) || 1;
    if (page >= pages || !(j.data || []).length || page > 200) break; page++;
  }
  return out;
}
// A program's formats (its briefs). LaunchPoint has no "added" date for a format, so the portal keeps the date it first
// saw each one (formats that already existed when tracking began keep that start date, marked as "before").
async function programFormats(programId) {
  try { const j = await get(`/programs/${encodeURIComponent(programId)}`); const d = j.data || j, b = d.briefs || d.formats || [];
    return Array.isArray(b) ? b.map(x => ({ id: x.id, name: String(x.title || x.name || '').trim(), createdAt: x.createdAt ? new Date(x.createdAt).toISOString() : null, activeFrom: x.activeFrom ? new Date(x.activeFrom).toISOString() : null, activeUntil: x.activeUntil ? new Date(x.activeUntil).toISOString() : null })).filter(x => x.name) : null; }
  catch (e) { return null; }
}
async function findProgram(re) {
  for (const term of ['YRI', 'Artlist', 'CapCut', 'Creatify', 'Melius', 'Stash', 'Atria', 'Astrocade']) {
    if (!re.test(term)) continue;
    const j = await get('/programs', { search: term, limit: 25 }).catch(() => null);
    const hit = (j && j.data || []).find(p => re.test(p.name) && p.status !== 'archived' && p.status !== 'draft') || (j && j.data || []).find(p => re.test(p.name));
    if (hit) return hit.id;
  }
  return null;
}

// Build one campaign in the portal's shape from LaunchPoint's creators and posts.
// Views by format: LaunchPoint titles each video with the format it was made for. One video = one cross-post group
// (its views summed over every platform). Top formats per window, the rest grouped as "Other formats".
function formatStats(posts, today, ids) {
  const groups = new Map();
  for (const p of posts) { if (ids && !ids.has(p.creatorId)) continue; const g = p.crossPostGroupId || p.id, cur = groups.get(g) || { t: null, v: 0, d: chiDate(p.uploadedAt), c: p.creatorId };
    cur.t = cur.t || String(p.title || '').trim() || null; cur.v += p.views || 0; if (p.uploadedAt && chiDate(p.uploadedAt) < cur.d) cur.d = chiDate(p.uploadedAt); groups.set(g, cur); }
  const vids = [...groups.values()], win = from => vids.filter(v => !from || v.d >= from);
  const agg = list => { const m = new Map(), tot = list.reduce((a, v) => a + v.v, 0);
    for (const v of list) { const k = v.t || '(no format)', e = m.get(k) || { name: k, views: 0, videos: 0, cr: new Set(), first: v.d }; e.views += v.v; e.videos++; e.cr.add(v.c); if (v.d && (!e.first || v.d < e.first)) e.first = v.d; m.set(k, e); }
    const out = [...m.values()].sort((a, b) => b.views - a.views).map(e => ({ name: e.name, views: e.views, videos: e.videos, creators: e.cr.size, first: e.first || null, share: tot ? +(e.views / tot * 100).toFixed(1) : 0 }));
    return { totalViews: tot, videos: list.length, formats: out }; };
  return { d7: agg(win(addDay(today, -6))), d30: agg(win(addDay(today, -29))), all: agg(win(null)) };
}
function build(camp, programId, creators, posts, prev) {
  const now = Date.now(), today = chiDate(now), yday = addDay(today, -1);
  const days7 = Array.from({ length: 7 }, (_, i) => addDay(today, i - 6)), days30 = Array.from({ length: 30 }, (_, i) => addDay(today, i - 29));
  const lwEnd = addDay(today, -(((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1)), lwStart = addDay(lwEnd, -6), pwStart = addDay(lwStart, -7), pwEnd = addDay(lwStart, -1);
  const prevBy = new Map(((prev && prev.creators) || []).map(x => [x.name, x]));
  const chans = Object.entries(((prev && prev.discord) || {}).channels || {}).filter(([, v]) => !v.general);
  const chanOf = name => { const p = prevBy.get(name); if (p && p.channelId) return [p.channelId, p.channel]; const s = slug(name); const hit = chans.find(([, v]) => v.name === s) || chans.find(([, v]) => s && (v.name.startsWith(s) || s.startsWith(v.name))); return hit ? [hit[0], '#' + hit[1].name] : [null, '']; };
  // posts per creator; a "video" is one cross-post group (the strip counts unique videos per day)
  const by = new Map();
  for (const p of posts) { if (!p.creatorId) continue; (by.get(p.creatorId) || by.set(p.creatorId, []).get(p.creatorId)).push({ g: p.crossPostGroupId || p.id, d: chiDate(p.uploadedAt), t: p.uploadedAt, v: p.views || 0, c: (p.payment && p.payment.earnedCents) || Math.round((p.earnings || 0) * 100), p }); }
  const win = (list, from, to) => list.filter(x => x.d >= from && x.d <= to);
  const sum = (list, k) => list.reduce((a, x) => a + x[k], 0), uniq = list => new Set(list.map(x => x.g)).size;
  const rng = list => ({ v: sum(list, 'v'), posts: uniq(list), cpm: cpm(sum(list, 'c'), sum(list, 'v')) });
  const out = [];
  for (const cr of creators) {
    const ca = (cr.campaigns || []).find(x => x.programId === programId && x.contractStatus === 'active'); if (!ca) continue;
    const ps = by.get(cr.id) || [], p = prevBy.get(cr.name) || {}, [mCh, mName] = chanOf(cr.name), linked = ca.discordChannelId && /^\d{15,22}$/.test(String(ca.discordChannelId)) ? String(ca.discordChannelId) : null,
      // LaunchPoint's linked Discord channel wins over matching channel names
      channelId = linked || mCh, channel = linked ? ((chans.find(([id]) => id === linked) || [])[1] ? '#' + chans.find(([id]) => id === linked)[1].name : (linked === mCh ? mName : '')) : mName, w7 = win(ps, days7[0], today), last = ps.reduce((m, x) => Math.max(m, x.t || 0), 0);
    const daily = days7.map(d => uniq(ps.filter(x => x.d === d))), d30 = days30.map(d => uniq(ps.filter(x => x.d === d)));
    out.push({
      id: cr.id, name: cr.name || 'Unknown', handle: ((ca.handles || []).find(h => h.platform !== 'discord') || {}).handle || '', discordHandle: ((ca.handles || []).find(h => h.platform === 'discord') || {}).handle || null, discordUserId: ((ca.handles || []).find(h => h.platform === 'discord') || {}).userId || null, channelLinked: !!linked,
      coach: (ca.coach && ca.coach.name) || 'Unassigned', lpCoach: ca.coach ? ca.coach.name : null, lpCoachId: ca.coach ? ca.coach.id || null : null, coachSince: ca.coach && ca.coach.assignedAt ? new Date(ca.coach.assignedAt).toISOString() : null, coachChannelId: ca.coach ? ca.coach.discordChannelId || null : null, channel, channelId,
      postsToday: daily[6], postsYesterday: daily[5], posts7d: uniq(w7), views7d: sum(w7, 'v'), cpm: cpm(sum(w7, 'c'), sum(w7, 'v')),
      viewsAllTime: sum(ps, 'v'), postsAllTime: uniq(ps), cpmAllTime: cpm(sum(ps, 'c'), sum(ps, 'v')),
      daily, d30, rng: { t: rng(win(ps, today, today)), y: rng(win(ps, yday, yday)), m: rng(win(ps, days30[0], today)), w: rng(win(ps, lwStart, lwEnd)) },
      expectedPerDay: p.expectedPerDay || (prev && prev.expectedPerDay) || 3,
      inDiscord: !!channelId || (ca.handles || []).some(h => h.platform === 'discord'), responseRate: null,
      daysOnCampaign: ca.joinedAt ? Math.max(1, Math.round((now - ca.joinedAt) / 864e5)) : (p.daysOnCampaign || null), joinedAt: ca.joinedAt || null,
      step: ca.step ? ca.step.name : null, everPosted: ps.length > 0 || !!ca.firstPostAt, firstPostAt: ca.firstPostAt ? new Date(ca.firstPostAt).toISOString() : null,
      warmup: ca.warmup ? { submitted: !!ca.warmup.submitted, at: ca.warmup.submittedAt ? new Date(ca.warmup.submittedAt).toISOString() : null } : null, trialSkip: ca.trialSkipReason || null, lastPostAt: last ? new Date(last).toISOString() : null,
      trial: ca.trial ? { state: ca.trial.state, posts: (ca.trial.progress || {}).postCount ?? null, best: (ca.trial.progress || {}).bestPostViews ?? null, target: ((ca.trial.goal || {}).targetViews) ?? null, limit: ca.trial.limit || null, endsAt: ca.trial.endsAt || null } : null,
      accounts: (ca.handles || []).filter(h => h.platform !== 'discord').map(h => ({ platform: h.platform[0].toUpperCase() + h.platform.slice(1), handle: h.handle, followers: h.followers ?? null, health: null, posts: null })),
    });
  }
  const P = posts.filter(p => out.some(x => x.id === p.creatorId)), pw = list => ({ v: list.reduce((a, p) => a + (p.views || 0), 0), c: list.reduce((a, p) => a + ((p.payment && p.payment.earnedCents) || 0), 0), n: new Set(list.map(p => p.crossPostGroupId || p.id)).size });
  const inR = (from, to) => P.filter(p => { const d = chiDate(p.uploadedAt); return d >= from && d <= to; });
  const w7 = pw(inR(days7[0], today)), lw = pw(inR(lwStart, lwEnd)), prw = pw(inR(pwStart, pwEnd)), at = pw(P);
  return {
    formatViews: formatStats(posts, today, new Set(out.map(x => x.id))),
    id: camp.cid, lpId: programId, name: camp.name, role: camp.role, targetCpm: (prev && prev.targetCpm) || 4, expectedPerDay: (prev && prev.expectedPerDay) || 3,
    cpm: cpm(w7.c, w7.v), views7d: w7.v, cpmAllTime: cpm(at.c, at.v), viewsAllTime: at.v,
    days7, days30, postsByDay: days7.map(d => ({ date: d, posts: out.reduce((a, x) => a + x.daily[days7.indexOf(d)], 0) })),
    lastWeek: { start: lwStart, end: lwEnd, views: lw.v, prevViews: prw.v, posts: lw.n, prevPosts: prw.n, cpm: cpm(lw.c, lw.v), prevCpm: cpm(prw.c, prw.v),
      creators: new Set(inR(lwStart, lwEnd).map(p => p.creatorId)).size, top: inR(lwStart, lwEnd).sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 5).map(p => ({ creator: (out.find(x => x.id === p.creatorId) || {}).name || p.contractorName || '', platform: p.platform, views: p.views || 0, url: p.url || null })) },
    scannedAt: new Date().toISOString(), source: 'api', creators: out,
  };
}

let running = null;
// Pull every campaign and merge it into the portal's state. Returns a short summary; never throws.
async function sync({ readState, mergeState, log = console.log } = {}) {
  if (!KEY()) return { ok: false, error: 'no LAUNCHPOINT_API_KEY' };
  if (running) return running;
  running = (async () => {
    const t0 = Date.now(), cur = readState() || { campaigns: [] }, done = [], errs = {}, notes = {};
    for (const camp of CAMPAIGNS) {
      try {
        let pid = camp.id;
        if (!pid) { pid = await findProgram(camp.re); if (!pid) { notes[camp.cid] = `${camp.name} not found in LaunchPoint`; continue; } }
        let creators;
        try { creators = await all('/creators', { programId: pid }, 100); }
        catch (e) { const alt = await findProgram(camp.re); if (!alt || alt === pid) throw e; pid = alt; notes[camp.cid] = `saved program id failed; found ${camp.name} by name`; creators = await all('/creators', { programId: pid }, 100); }
        const posts = await all('/posts', { program: pid }, 500);
        const prevC = (cur.campaigns || []).find(c => c.id === camp.cid), briefs = await programFormats(pid), built = build(camp, pid, creators, posts, prevC);
        if (briefs) { const seen = { ...((prevC && prevC.formatSeen) || {}) }, start = (prevC && prevC.formatSeenStart) || new Date().toISOString(), first = !(prevC && prevC.formatSeenStart);
          for (const b of briefs) if (!seen[b.id]) seen[b.id] = first ? 'before' : new Date().toISOString();
          Object.assign(built, { formatCatalog: briefs.map(b => ({ ...b, seen: seen[b.id] })), formatSeen: seen, formatSeenStart: start }); }
        else if (prevC && prevC.formatCatalog) Object.assign(built, { formatCatalog: prevC.formatCatalog, formatSeen: prevC.formatSeen, formatSeenStart: prevC.formatSeenStart });
        done.push(built);
      } catch (e) { errs[camp.cid] = String(e.message || e).slice(0, 200); }
    }
    const status = Object.keys(errs).length ? 'partial: ' + Object.entries(errs).map(([k, v]) => `${k} ${v}`).join('; ') : 'ok';
    if (done.length) mergeState({ campaigns: done, scanStatus: { lp: status, lpAt: new Date().toISOString(), lpSource: 'api' } });
    else mergeState({ scanStatus: { lp: status, lpSource: 'api', lpError: new Date().toISOString() } });
    const r = { ok: !Object.keys(errs).length, campaigns: done.map(c => `${c.name} ${c.creators.length}`), errs, notes, ms: Date.now() - t0 };
    log('launchpoint api sync', JSON.stringify(r));
    return r;
  })().finally(() => { running = null; });
  return running;
}
// Approve every warm-up proof waiting for review in one program (Ty's standing instruction for CapCut). Only warm_up
// proofs: custom account requirement proofs are left for a person. Approving the same proof twice is safe.
async function approveWarmups(programId) {
  const pending = await all('/onboarding/proofs', { programId, status: 'pending_review', type: 'warm_up' }, 100), out = [];
  for (const p of pending) {
    const u = new URL(BASE + `/onboarding/proofs/${encodeURIComponent(p.id)}/approve`); u.searchParams.set('scope', SCOPE());
    let ok = false, error = null;
    try { const r = await fetch(u, { method: 'POST', headers: { 'x-api-key': KEY(), accept: 'application/json' } }); const j = await r.json().catch(() => ({}));
      ok = r.ok; if (!r.ok) error = r.status === 409 ? 'already reviewed by someone else' : r.status === 403 ? 'the API key is read-only for this campaign' : `LaunchPoint ${r.status}${j.error ? ': ' + j.error : ''}`; }
    catch (e) { error = String(e.message || e).slice(0, 160); }
    out.push({ proofId: p.id, creatorId: p.creatorId, platform: (p.account || {}).platform || null, username: (p.account || {}).username || null, submittedAt: p.submittedAt ? new Date(p.submittedAt).toISOString() : null, ok, error });
    await sleep(250);
  }
  return out;
}
// Application queue for one program: pending applications (Recommended pool, plus All applicants when the workspace may
// see it), and the latest accept / reject decisions. Brief-based programs approve per brief and return nothing here.
async function applications(programId) {
  const pageAll = async (params, maxPages) => { const out = []; let page = 1, total = 0;
    for (;;) { const j = await get('/applications', { programId, ...params, page, limit: 100 }); total = j.total || 0; out.push(...(j.data || []));
      if (page >= (j.totalPages || Math.ceil(total / 100) || 1) || page >= maxPages || !(j.data || []).length) break; page++; }
    return { list: out, total }; };
  const slim = a => ({ name: a.creatorName || 'Unknown', creatorId: a.creatorId, handles: (a.handles || []).filter(h => h.platform !== 'discord').slice(0, 3).map(h => h.platform + ' @' + h.handle),
    submittedAt: a.submittedAt ? new Date(a.submittedAt).toISOString() : null, decidedAt: a.decidedAt ? new Date(a.decidedAt).toISOString() : null, video: a.applicationVideoUrl || null });
  const pend = await pageAll({ status: 'pending' }, 10);
  let pendAll = null; try { pendAll = (await get('/applications', { programId, status: 'pending', pool: 'all', limit: 1 })).total ?? null; } catch (e) { pendAll = null; } // 403 when the workspace can't see All applicants
  const appr = await pageAll({ status: 'approved' }, 10), rej = await pageAll({ status: 'rejected' }, 10), wk = Date.now() - 7 * 864e5;
  const newest = l => l.filter(a => a.decidedAt).sort((a, b) => b.decidedAt - a.decidedAt);
  const A = newest(appr.list), R = newest(rej.list), P = pend.list.slice().sort((a, b) => (a.submittedAt || 0) - (b.submittedAt || 0));
  return { checkedAt: new Date().toISOString(), pending: pend.total, pendingAll: pendAll, oldestPendingAt: P[0] && P[0].submittedAt ? new Date(P[0].submittedAt).toISOString() : null,
    newestPendingAt: P.length && P[P.length - 1].submittedAt ? new Date(P[P.length - 1].submittedAt).toISOString() : null,
    lastApproved: A[0] ? slim(A[0]) : null, lastRejected: R[0] ? slim(R[0]) : null, approvedTotal: appr.total, rejectedTotal: rej.total,
    approved7d: A.filter(a => a.decidedAt >= wk).length, rejected7d: R.filter(a => a.decidedAt >= wk).length,
    queue: P.slice(0, 25).map(slim), recent: [...A.slice(0, 8).map(a => ({ ...slim(a), status: 'approved' })), ...R.slice(0, 8).map(a => ({ ...slim(a), status: 'rejected' }))].sort((a, b) => (a.decidedAt < b.decidedAt ? 1 : -1)).slice(0, 10) };
}
// Approve every video waiting in a program's Media review queue from the given creators (Ty's own CapCut creators,
// once a day). Sends the revision it saw, so a newer upload is never approved blind. Approving twice is safe.
async function approveMedia(programId, creatorIds) {
  const pending = await all('/media', { programId, status: 'pending_review' }, 100), out = [];
  const why = (st, j) => st === 402 ? 'over the program budget' : st === 422 ? "the program's pay setup blocks approval" : st === 403 ? (j.code === 'agency_key_not_supported' ? 'agency API keys cannot approve; a brand key is needed' : 'the API key is read-only for this campaign')
    : st === 409 ? (j.code === 'media_newer_revision' ? 'the creator sent a newer version; left for the next run' : j.code === 'media_already_reviewed' ? 'already reviewed by someone else' : 'no longer in the review queue') : `LaunchPoint ${st}${j.error ? ': ' + j.error : ''}`;
  for (const m of pending) {
    if (!creatorIds.has(m.creatorId)) continue;
    const u = new URL(BASE + `/media/${encodeURIComponent(m.id)}/approve`); u.searchParams.set('scope', SCOPE());
    let ok = false, error = null;
    try { const r = await fetch(u, { method: 'POST', headers: { 'x-api-key': KEY(), accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(m.revisionId ? { revisionId: m.revisionId } : {}) });
      const j = await r.json().catch(() => ({})); ok = r.ok; if (!r.ok) error = why(r.status, j); }
    catch (e) { error = String(e.message || e).slice(0, 160); }
    out.push({ mediaId: m.id, creatorId: m.creatorId, kind: (m.media || {}).kind || 'video', submittedAt: m.submittedAt ? new Date(m.submittedAt).toISOString() : null, ok, error });
    await sleep(250);
  }
  return { checked: pending.length, results: out };
}
// Relay formats for each campaign (GET /programs/{id}/relay-formats): status, setup issues, delivery counts and each clip's brief.
async function relayFormats(programs) {
  const out = { fetchedAt: new Date().toISOString(), campaigns: {} };
  for (const { cid, name, programId } of programs) {
    if (!programId) { out.campaigns[cid] = { name, error: 'no LaunchPoint program id yet' }; continue; }
    try {
      const list = await all(`/programs/${encodeURIComponent(programId)}/relay-formats`, {}, 100);
      out.campaigns[cid] = { name, formats: list.map(f => {
        const ae = f.layout && f.layout.autoEdit, inc = f.included || {};
        return { id: f.id, name: f.name || '(untitled format)', status: f.status, shownInApp: !!f.shownInApp, setupComplete: f.setupComplete, setupIssues: f.setupIssues || [],
          delivered: f.deliveredPackageCount || 0, verified: f.verifiedPostCount || 0, editedAt: f.lastEditedAt ? new Date(f.lastEditedAt).toISOString() : null,
          editedBy: f.lastEditedBy ? f.lastEditedBy.name || (f.lastEditedBy.type === 'api_key' ? 'API key' : f.lastEditedBy.type === 'system' ? 'System' : null) : null,
          mode: f.layout ? f.layout.editingMode || null : null, canvas: ae && ae.canvas ? `${ae.canvas.width}×${ae.canvas.height}` : null,
          blocks: ae ? (ae.blocks || []).length : 0, layers: ae ? (ae.layers || []).length : 0, captions: ae ? !!ae.captions : null,
          clips: (inc.clips || []).map(c => ({ n: c.position, input: c.inputKind, capture: c.captureMethod, bg: c.backgroundMode || null,
            script: String(c.script || '').slice(0, 1500), directions: String(c.directions || '').slice(0, 1500), introScript: String(c.introScript || '').slice(0, 800), introDirections: String(c.introDirections || '').slice(0, 800),
            minAssets: c.minAssetCount || 1, workflows: c.workflowCount || 0, demoSteps: c.demoStepCount || 0 })),
          examples: (inc.exampleVideoUrls || []).slice(0, 6) }; }) };
    } catch (e) { out.campaigns[cid] = { name, error: /404/.test(String(e.message)) ? 'LaunchPoint has not turned on Relay formats in the API for this campaign yet' : String(e.message || e).slice(0, 200) }; }
  }
  return out;
}
// Just the number of pending applications (one tiny request), for the near-real-time count.
async function pendingCount(programId) { const j = await get('/applications', { programId, status: 'pending', limit: 1 }); return j.total ?? (j.data || []).length; }
module.exports = { programs: () => CAMPAIGNS.filter(c => c.id).map(c => ({ cid: c.cid, name: c.name, id: c.id })), sync, previewRemoval, removeCreator, relayFormats, approveWarmups, approveMedia, applications, pendingCount, enabled: () => !!KEY() };
