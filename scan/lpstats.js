// Runs inside a dashboard.launchpointhq.com tab (Ty's Mac Mini Chrome, signed in to Launchpoint Agency).
// Reads the dashboard's own analytics numbers (views, posts, total spend) for each program over several windows.
// Read-only: GET requests only. Input: window.__lpIds = [{cid, name, id}]. Output: window.__lps.
(() => {
  const S = window.__lps = { done: false, progress: '', items: [], errors: [], at: new Date().toISOString() };
  const tz = 'America/Chicago', day = t => new Date(t).toLocaleDateString('en-CA', { timeZone: tz });
  const today = day(Date.now()), back = n => day(Date.now() - n * 864e5);
  const W = { lifetime: ['2024-01-01', today], d30: [back(29), today], d7: [back(6), today], yesterday: [back(1), back(1)] };
  const cur = x => (x && typeof x === 'object' ? (x.current != null ? +x.current : null) : x != null ? +x : null);
  const prev = x => (x && typeof x === 'object' && x.previous != null ? +x.previous : null);
  const cpm = (c, v) => (c != null && v ? +((c / 100) / v * 1000).toFixed(2) : null);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function get(u) {
    for (let i = 0; i < 4; i++) {
      const r = await fetch(u, { credentials: 'include', headers: { accept: 'application/json' } });
      if (r.status === 429) { await sleep(4000 * (i + 1)); continue; }
      if (r.status === 401 || r.status === 403) throw new Error('signed out of LaunchPoint (' + r.status + ')');
      if (!r.ok) throw new Error(r.status + ' ' + (await r.text()).slice(0, 120));
      return r.json();
    }
    throw new Error('rate limited');
  }
  (async () => {
    for (const p of (window.__lpIds || [])) {
      const it = { cid: p.cid, name: p.name, id: p.id, windows: {} };
      for (const [k, [a, b]] of Object.entries(W)) {
        S.progress = p.name + ' ' + k;
        try {
          const j = await get(`/api/buy/analytics/stats?startDate=${a}&endDate=${b}&offerIds=${encodeURIComponent(p.id)}`);
          const s = j.summary || {}, v = cur(s.views), c = cur(s.spendCents);
          it.windows[k] = { start: a, end: b, views: v, posts: cur(s.posts), spendCents: c, cpm: cpm(c, v), creators: cur(j.uniqueCreators),
            prevViews: prev(s.views), prevSpendCents: prev(s.spendCents), prevCpm: cpm(prev(s.spendCents), prev(s.views)) };
        } catch (e) { it.windows[k] = { start: a, end: b, error: String(e.message || e).slice(0, 160) }; S.errors.push(p.name + ' ' + k + ': ' + String(e.message || e).slice(0, 120)); if (/signed out/.test(e.message)) { S.items.push(it); S.done = true; return; } }
        await sleep(400);
      }
      S.items.push(it);
    }
    S.progress = 'done'; S.done = true;
  })().catch(e => { S.errors.push(String(e.message || e)); S.done = true; });
})();
