// Run once on the signed-in Mini. Only Railway receives and stores the OAuth grant.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const portal = 'https://gigca-cm-portal-production.up.railway.app';

async function connect() {
  const token = fs.readFileSync(path.join(os.homedir(), '.gigacm', 'runner_token'), 'utf8').trim();
  async function post(action, body) {
    const r = await fetch(portal + '/api/runner/mcp/oauth/' + action, {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(120000),
      headers:{Authorization:'Bearer '+token, 'Content-Type':'application/json'}, body:JSON.stringify(body)
    });
    if (!r.ok) throw Error();
    return r.json();
  }
  let state, used = false;
  const server = http.createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Type','text/plain; charset=utf-8');
    const host = '127.0.0.1:' + server.address().port;
    let u;
    try { u = new URL(req.url, 'http://'+host); } catch { res.writeHead(400).end(); return; }
    if (req.method !== 'GET' || req.headers.host !== host || u.pathname !== '/callback' ||
        !state || used || u.searchParams.get('state') !== state) { res.writeHead(404).end(); return; }
    used = true;
    clearTimeout(timer);
    try {
      const code = u.searchParams.get('code');
      if (!code || !(await post('finish',{code,state})).connected) throw Error();
      res.end('Railway verified Launchpoint. You can close this tab.');
      console.log('Railway verified Launchpoint.');
    } catch {
      res.writeHead(400).end('Pairing failed or cancelled. The prior connection is unchanged.');
      console.error('Pairing failed. Check the internal dashboard and workspace read permissions.');
      process.exitCode = 1;
    } finally { server.close(); server.closeIdleConnections?.(); }
  });
  const timer = setTimeout(() => { server.close(); process.exitCode = 1; }, 600000);
  try {
    await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
    const port = server.address().port;
    const url = new URL((await post('begin',{port})).url);
    state = url.searchParams.get('state');
    if (url.origin !== 'https://dashboard.launchpointhq.com' || url.pathname !== '/mcp/authorize' ||
        !state || url.searchParams.get('redirect_uri') !== 'http://127.0.0.1:'+port+'/callback') throw Error();
    execFileSync('/usr/bin/open',[String(url)],{stdio:'ignore'});
    console.log('Approve Launchpoint read access in the Mini browser within ten minutes.');
  } catch { clearTimeout(timer); server.close(); throw Error(); }
}
if (require.main === module) connect().catch(() => {
  console.error('Could not start pairing. Check the Railway deployment and runner configuration.');
  process.exitCode = 1;
});
