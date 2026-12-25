const transport=require('./launchpoint-mcp');
const {oldestApplications}=require('./application-inbox');
const { enabled, writes, workspace, pages, mini } = transport;

const { syncPosts } = require('./post-sync');
const TZ = 'America/Chicago';
// Pin exact program identities. YRI stays on Discord pending a verified program match.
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
const earned=p=>Number.isFinite(p.payment?.earnedCents)?p.payment.earnedCents:
  Number.isFinite(p.earnings)?Math.round(p.earnings*100):null;
const cpm = (cents, views) => (views && cents ? +((cents / 100) / views * 1000).toFixed(2) : null);
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-');

const { read, write } = workspace(CAMPAIGNS);
const capcut = CAMPAIGNS[0].id;
async function previewRemoval(programId, creatorId) {
  if (programId !== capcut || !creatorId) throw Error('Invalid offboarding target');
  const result = await read('preview_creator_removal', programId, { creator_id: creatorId });
  const p = result.data || result;
  if (!p.creatorName || !p.programName || (p.creatorId && p.creatorId !== creatorId) ||
      (p.programId && p.programId !== programId) || p.sameNameCreators?.length) throw Error('Verify this removal in Launchpoint');
  return p;
}
async function removeCreator(programId, creatorId, reason, expected) {
  const p = await previewRemoval(programId, creatorId);
  if (p.creatorName !== expected?.creatorName || p.programName !== expected.programName) throw Error('Removal preview changed');
  const result = await write('remove_creator', programId, {
    creator_id: creatorId, program_id: programId, creator_name: p.creatorName,
    program_name: p.programName, reason, payment_action: 'keep'
  });
  const r = result.data || result;
  if (r.creatorName !== p.creatorName || r.programName !== p.programName || r.paymentAction !== 'keep')
    throw Error('Removal not verified. Check Launchpoint before retrying');
  return r;
}
// A program's formats (its briefs). LaunchPoint has no "added" date for a format, so the portal keeps the date it first
// saw each one (formats that already existed when tracking began keep that start date, marked as "before").
async function programFormats(programId) {
  try { const j = await read("get_program",programId); const d = j.data || j, b = d.briefs || d.formats || [];
    return Array.isArray(b) ? b.map(x => ({ id: x.id, name: String(x.title || x.name || '').trim(), createdAt: x.createdAt ? new Date(x.createdAt).toISOString() : null, activeFrom: x.activeFrom ? new Date(x.activeFrom).toISOString() : null, activeUntil: x.activeUntil ? new Date(x.activeUntil).toISOString() : null })).filter(x => x.name) : null; }
  catch (e) { return null; }
}
// Build one campaign in the portal's shape from LaunchPoint's creators and posts.
// Views by format: LaunchPoint titles each video with the format it was made for. One video = one cross-post group
// (its views summed over every platform). Top formats per window, the rest grouped as "Other formats".
function formatStats(posts, today, ids) {
  const groups = new Map();
  for (const p of posts) { if (ids && !ids.has(p.creatorId)) continue; const g = p.crossPostGroupId || p.id, cur = groups.get(g) || { t: null, v: 0, d: chiDate(p.uploadedAt), c: p.creatorId };
    cur.t = cur.t || String(p.title || '').trim() || null; cur.v += p.views || 0;
    if(!Number.isFinite(p.views))cur.incomplete=true;
    else cur.peak=Math.max(cur.peak||0,p.views); if (p.uploadedAt && chiDate(p.uploadedAt) < cur.d) cur.d = chiDate(p.uploadedAt); groups.set(g, cur); }
  const vids = [...groups.values()], win = from => vids.filter(v => !from || v.d >= from);
  const agg = list => { const m = new Map(), tot = list.reduce((a, v) => a + v.v, 0);
    for (const v of list) { const k = v.t || '(no format)', e = m.get(k) || { name: k, views: 0, videos: 0, cr: new Set(), first: v.d }; e.views += v.v; e.videos++; e.incomplete ||= v.incomplete; e.peak=Math.max(e.peak||0,v.peak||0); e.cr.add(v.c); if (v.d && (!e.first || v.d < e.first)) e.first = v.d; m.set(k, e); }
    const out = [...m.values()].sort((a, b) => b.views - a.views).map(e => ({ name: e.name, views: e.views, videos: e.videos, peak:e.incomplete?null:e.peak, creators: e.cr.size, first: e.first || null, share: tot ? +(e.views / tot * 100).toFixed(1) : 0 }));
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
  for (const p of posts) { if (!p.creatorId) continue; (by.get(p.creatorId) || by.set(p.creatorId, []).get(p.creatorId)).push({ g: p.crossPostGroupId || p.id, d: chiDate(p.uploadedAt), t: p.uploadedAt, v: p.views || 0, c: earned(p), p }); }
  const win = (list, from, to) => list.filter(x => x.d >= from && x.d <= to);
  const sum = (list, k) => list.some(x=>!Number.isFinite(x[k]))?null:list.reduce((a, x) => a + x[k], 0), uniq = list => new Set(list.map(x => x.g)).size;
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
  const P = posts.filter(p => out.some(x => x.id === p.creatorId)), pw = list => ({ v: list.reduce((a, p) => a + (p.views || 0), 0), c: sum(list.map(p=>({c:earned(p)})),'c'), n: new Set(list.map(p => p.crossPostGroupId || p.id)).size });
  const inR = (from, to) => P.filter(p => { const d = chiDate(p.uploadedAt); return d >= from && d <= to; });
  const w7 = pw(inR(days7[0], today)), lw = pw(inR(lwStart, lwEnd)), prw = pw(inR(pwStart, pwEnd)), at = pw(P);
  return {
    cpmBreakdown:require('./cpm-breakdown').breakdown(out,P,chiDate,earned,pwStart,lwStart,lwEnd),
    formatViews: formatStats(posts, today, new Set(out.map(x => x.id))),
    id: camp.cid, lpId: programId, name: camp.name, role: camp.role, targetCpm: prev?.targetCpm??null, expectedPerDay: (prev && prev.expectedPerDay) || 3,
    cpm: cpm(w7.c, w7.v), views7d: w7.v, cpmAllTime: cpm(at.c, at.v), viewsAllTime: at.v, postsAllTime:at.n,
    days7, days30, postsByDay: days7.map(d => ({ date: d, posts: out.reduce((a, x) => a + x.daily[days7.indexOf(d)], 0) })),
    lastWeek: { start: lwStart, end: lwEnd, views: lw.v, prevViews: prw.v, posts: lw.n, prevPosts: prw.n, cpm: cpm(lw.c, lw.v), prevCpm: cpm(prw.c, prw.v),
      creators: new Set(inR(lwStart, lwEnd).map(p => p.creatorId)).size, top: inR(lwStart, lwEnd).sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 5).map(p => ({ creator: (out.find(x => x.id === p.creatorId) || {}).name || p.contractorName || '', platform: p.platform, views: p.views || 0, url: p.url || null })) },
    scannedAt: new Date().toISOString(), source: 'mcp', creators: out,
  };
}

let running = null;
// Pull every campaign and merge it into the portal's state. Returns a short summary; never throws.
async function sync({ readState, mergeState, dataDir, log = console.log } = {}) {
  if (!enabled()) return { ok: false, error: 'Launchpoint MCP not configured' };
  if (running) return running;
  running = (async () => {
    const t0 = Date.now(), cur = readState() || { campaigns: [] }, done = [], checkpoints = [], errs = {}, notes = {};
    for (const camp of CAMPAIGNS) {
      try {
        const pid = camp.id;
        if (!pid) { notes[camp.cid] = 'No verified MCP program'; continue; }
        const creators = await pages(p => read('list_creators', pid, { ...p, compact: false }), mini ? 40 : 100);
        const { posts, save } = await syncPosts(read, pid, dataDir, t0);
        if (creators.some(x => !Array.isArray(x.campaigns)))
          throw Error('Unexpected MCP campaign data');
        const prevC = (cur.campaigns || []).find(c => c.id === camp.cid), briefs = await programFormats(pid), built = build(camp, pid, creators, posts, prevC);
        if (briefs) { const seen = { ...((prevC && prevC.formatSeen) || {}) }, start = (prevC && prevC.formatSeenStart) || new Date().toISOString(), first = !(prevC && prevC.formatSeenStart);
          for (const b of briefs) if (!seen[b.id]) seen[b.id] = first ? 'before' : new Date().toISOString();
          Object.assign(built, { formatCatalog: briefs.map(b => ({ ...b, seen: seen[b.id] })), formatSeen: seen, formatSeenStart: start }); }
        else if (prevC && prevC.formatCatalog) Object.assign(built, { formatCatalog: prevC.formatCatalog, formatSeen: prevC.formatSeen, formatSeenStart: prevC.formatSeenStart });
        done.push(built);
        checkpoints.push(save);
      } catch (e) { errs[camp.cid] = String(e.message || e).slice(0, 200); }
    }
    const status = Object.keys(errs).length ? 'partial: ' + Object.entries(errs).map(([k, v]) => `${k} ${v}`).join('; ') : 'ok';
    if (done.length) mergeState({ campaigns: done, scanStatus: { lp:status, lpAttempt:new Date(t0).toISOString(), lpFailures:Object.keys(errs), lpAt: new Date().toISOString(), lpSource: 'mcp' } });
    else mergeState({ scanStatus: { lp:status, lpAttempt:new Date(t0).toISOString(), lpFailures:Object.keys(errs), lpSource: 'mcp', lpError: new Date().toISOString() } });
    for (const save of checkpoints) save();
    const r = { ok: !Object.keys(errs).length, campaigns: done.map(c => `${c.name} ${c.creators.length}`), errs, notes, ms: Date.now() - t0 };
    log('launchpoint mcp sync', JSON.stringify(r));
    return r;
  })().finally(() => { running = null; });
  return running;
}
// Approve every warm-up proof waiting for review in one program (Ty's standing instruction for CapCut). Only warm_up
// proofs: custom account requirement proofs are left for a person. Approving the same proof twice is safe.
async function approveWarmups(programId) {
  if (programId !== capcut || !writes()) throw Error('MCP warm-up approval disabled');
  const pending = await pages(p => read('list_onboarding_proofs', programId, { ...p, status:'pending_review', type:'warm_up' }));
  if (pending.some(p=>!p.id || !p.programId || !p.type || !p.status)) throw Error('Missing MCP proof identity or status');
  const out = [], seen = new Set();
  for (const p of pending) {
    if (!p.id || p.programId !== programId || p.type !== 'warm_up' || p.status !== 'pending_review' || seen.has(p.id)) continue;
    seen.add(p.id);
    let ok = false, error = null;
    try {
      const result = await write('approve_onboarding_proof', programId, { proof_id:p.id });
      const proof = result.data || result;
      ok = (proof.proofId || proof.id) === p.id && (proof.approved === true || proof.status === 'approved');
      if (!ok) error = 'Check approval in Launchpoint';
    } catch (e) { error = e.message; }
    out.push({ proofId: p.id, creatorId: p.creatorId, platform: (p.account || {}).platform || null, username: (p.account || {}).username || null, submittedAt: p.submittedAt ? new Date(p.submittedAt).toISOString() : null, ok, error });
    await sleep(250);
  }
  return out;
}
// Application queue for one program: pending applications (Recommended pool, plus All applicants when the workspace may
// see it), and the latest accept / reject decisions. Brief-based programs approve per brief and return nothing here.
async function applicationPage(id, params) {
  const r = await read('list_applications', id, params);
  if (!Array.isArray(r.data) || !Number.isInteger(r.total) || r.data.some(x=>x.programId !== id)) throw Error('Invalid applications response');
  return r;
}
async function applications(programId,previous={}) {
  const pageAll = async (params, maxPages) => { const out = []; let page = 1, total = 0;
    for (;;) { const j = await applicationPage(programId, { ...params, page, limit: mini ? 50 : 100 }); total = j.total || 0; out.push(...(j.data || []));
      if (page >= (j.totalPages || Math.ceil(total / (mini?50:100)) || 1) || page >= maxPages*(mini?2:1) || !(j.data || []).length) break; page++; }
    return { list: out, total }; };
  const slim = a => ({ name: a.creatorName || 'Unknown', creatorId: a.creatorId, handles: (a.handles || []).filter(h => h.platform !== 'discord').slice(0, 3).map(h => h.platform + ' @' + h.handle),
    submittedAt: a.submittedAt ? new Date(a.submittedAt).toISOString() : null, decidedAt: a.decidedAt ? new Date(a.decidedAt).toISOString() : null, video: a.applicationVideoUrl || null });
  const pend = await pageAll({ status: 'pending' }, 10);
  let pendAll = null; try { pendAll = (await applicationPage(programId, { status: 'pending', pool: 'all', limit: 1 })).total ?? null; } catch (e) { pendAll = null; } // 403 when the workspace can't see All applicants
  const P=pend.list.slice().sort((a,b)=>(a.submittedAt||0)-(b.submittedAt||0));
  if(pend.total && (!P.length || !P[0].submittedAt)) throw Error('Missing pending application date');
  const pending={checkedAt:new Date().toISOString(),pending:pend.total,pendingAll:pendAll,
    pendingIncomplete:P.length!==pend.total,oldestPendingAt:P.length?new Date(P[0].submittedAt).toISOString():null,
    newestPendingAt:P.length?new Date(P[P.length-1].submittedAt).toISOString():null,queue:P.map(slim)};
  let appr,rej;
  try {
    appr=await pageAll({status:'approved'},10);
    rej=await pageAll({status:'rejected'},10);
  } catch {
    return withCachedDecisions(pending,previous);
  }
  const wk=Date.now()-7*864e5;
  const newest = l => l.filter(a => a.decidedAt).sort((a, b) => b.decidedAt - a.decidedAt);
  const A = newest(appr.list), R = newest(rej.list);
  return { ...pending,decisionsAt:new Date().toISOString(),
    lastApproved: A[0] ? slim(A[0]) : null, lastRejected: R[0] ? slim(R[0]) : null, approvedTotal: appr.total, rejectedTotal: rej.total,
    approved7d: A.filter(a => a.decidedAt >= wk).length, rejected7d: R.filter(a => a.decidedAt >= wk).length,
    recent: [...A.slice(0, 8).map(a => ({ ...slim(a), status: 'approved' })), ...R.slice(0, 8).map(a => ({ ...slim(a), status: 'rejected' }))].sort((a, b) => (a.decidedAt < b.decidedAt ? 1 : -1)).slice(0, 10) };
}
async function syncApplications(program,previous,api=transport){
  if(!CAMPAIGNS.some(c=>c.id && c.id===program.id && c.cid===program.cid))throw Error('Unverified program');
  try{
    return await applications(program.id,previous);
  }catch(error){
    // The internal review inbox requires a direct connection, not the Mini CLI.
    if(api.mini && !api.direct())throw error;
    const pending=await oldestApplications(api.call,program,25);
    return withCachedDecisions({...pending,checkedAt:new Date().toISOString(),inboxOnly:true},previous);
  }
}
function withCachedDecisions(pending,previous={}){
  const result={...pending,historyStale:true,decisionsAt:previous.decisionsAt||(!previous.historyStale&&previous.checkedAt)||null};
  for(const k of ['lastApproved','lastRejected','approvedTotal','rejectedTotal','approved7d','rejected7d','recent'])
    if(previous[k]!=null)result[k]=previous[k];
  return result;
}
// Relay formats for each campaign: status, setup issues, delivery counts and each clip's brief.
async function relayFormats(programs) {
  const out = { fetchedAt: new Date().toISOString(), campaigns: {} };
  for (const { cid, name, programId } of programs) {
    if (!programId) { out.campaigns[cid] = { name, error: 'no LaunchPoint program id yet' }; continue; }
    try {
      const list = await pages(p => read('list_relay_formats', programId, p), mini ? 10 : 100);
      out.campaigns[cid] = { name, formats: list.map(f => {
        const ae = f.layout && f.layout.autoEdit, inc = f.included || {};
        return { id: f.id, name: f.name || '(untitled format)', status: f.status, shownInApp: f.shownInApp??null, notionStatus:f.notionStatus??null, setupComplete: f.setupComplete, setupIssues: f.setupIssues || [],
          delivered: f.deliveredPackageCount || 0, verified: f.verifiedPostCount || 0, editedAt: f.lastEditedAt ? new Date(f.lastEditedAt).toISOString() : null,
          editedBy: f.lastEditedBy ? f.lastEditedBy.name || (f.lastEditedBy.type === 'api_key' ? 'API key' : f.lastEditedBy.type === 'system' ? 'System' : null) : null,
          mode: f.layout ? f.layout.editingMode || null : null, canvas: ae && ae.canvas ? `${ae.canvas.width}×${ae.canvas.height}` : null,
          blocks: ae ? (ae.blocks || []).length : 0, layers: ae ? (ae.layers || []).length : 0, captions: ae ? !!ae.captions : null,
          clips: (inc.clips || []).map(c => ({ n: c.position, input: c.inputKind, capture: c.captureMethod, bg: c.backgroundMode || null,
            script: String(c.script || '').slice(0, 1500), directions: String(c.directions || '').slice(0, 1500), introScript: String(c.introScript || '').slice(0, 800), introDirections: String(c.introDirections || '').slice(0, 800),
            minAssets: c.minAssetCount || 1, workflows: c.workflowCount || 0, demoSteps: c.demoStepCount || 0 })),
          examples: (inc.exampleVideoUrls || []).slice(0, 6) }; }) };
    } catch (e) { out.campaigns[cid] = { name, error: /404/.test(String(e.message)) ? 'LaunchPoint has not turned on Relay formats in MCP for this campaign yet' : String(e.message || e).slice(0, 200) }; }
  }
  return out;
}
// Just the number of pending applications (one tiny request), for the near-real-time count.
async function pendingCount(programId) { const j = await applicationPage(programId, { status: 'pending', limit: 1 }); return j.total ?? (j.data || []).length; }
module.exports = { build, earned, programs: () => CAMPAIGNS.filter(c => c.id).map(c => ({ cid: c.cid, name: c.name, id: c.id })), sync, previewRemoval, removeCreator, relayFormats, approveWarmups, applications, syncApplications, pendingCount, enabled, writes };
