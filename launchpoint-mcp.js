// Server-only Streamable HTTP client. No REST credentials or automatic write retries.
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const mini = process.env.LAUNCHPOINT_MCP_MODE === 'mini' ? require('./mini-bridge').bridge() : null;
const enabled = () => mini ? !!process.env.RUNNER_TOKEN : !!(process.env.LAUNCHPOINT_MCP_URL && process.env.LAUNCHPOINT_MCP_TOKEN);
const writes = () => !mini && enabled() && process.env.LAUNCHPOINT_MCP_WRITES === 'enabled';
let connection;
function release(session) {
  if (--session.users === 0 && connection !== session)
    session.client.then(c => c.close()).catch(() => {});
}

async function connect() {
  const url = new URL(process.env.LAUNCHPOINT_MCP_URL);
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid MCP endpoint');
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { redirect: 'error', headers: { Authorization: 'Bearer ' + process.env.LAUNCHPOINT_MCP_TOKEN } },
    fetch: (url, init) => fetch(url, { ...init, redirect: 'error' })
  });
  const client = new Client({ name: 'gigacm', version: '1.0.0' });
  try { await client.connect(transport, { timeout: 20000 }); }
  catch { await client.close().catch(() => {}); throw Error('MCP connection failed'); }
  return client;
}

async function request(name, args) {
  const session = connection ||= { client:connect(), users:0 };
  session.users++;
  let result;
  try {
    const client = await session.client;
    result = await client.callTool({name, arguments:args}, undefined, {timeout:30000});
  } catch (e) {
    // Retire a broken session only when concurrent requests have finished.
    if (connection === session) connection = null;
    throw failure(name, e.code ?? e.status);
  } finally { release(session); }
  let data;
  try { data = result.structuredContent ?? JSON.parse(result.content[0].text); }
  catch { throw failure(name); }
  if (result.isError || !data || data.error || data.ok === false || data.success === false || data.partial || data.truncated)
    throw failure(name, data?.error?.status ?? data?.status);
  return data;
}
function failure(name, code) {
  const status = Number.isInteger(code) ? code : null;
  return Object.assign(Error('Launchpoint MCP failed: '+name+(status?' ('+status+')':'')), {status});
}
async function call(name, args) {
  if (!enabled()) throw Error('Launchpoint MCP not configured');
  if (mini) return mini.request(name,args);
  const readOnly = /^(list_|get_|preview_|internal_dashboard_list_)/.test(name);
  for (let attempt=0; ; attempt++) {
    try { return await request(name,args); }
    catch(e) {
      if (!readOnly || e.status !== 429 || attempt >= 2) throw e;
      await new Promise(resolve => setTimeout(resolve, 2000 * (attempt+1)));
    }
  }
}

async function pages(read, limit = 100) {
  const rows = [];
  for (let page = 1; page <= 500; page++) {
    const r = await read({ page, limit });
    if (!Array.isArray(r.data) || r.page !== page || !Number.isInteger(r.totalPages) ||
        !Number.isInteger(r.total) || (!r.data.length && r.total)) throw Error('Invalid MCP page');
    rows.push(...r.data);
    if (page >= r.totalPages) {
      if (rows.length !== r.total) throw Error('Incomplete MCP result');
      return rows;
    }
  }
  throw Error('MCP pagination limit reached');
}

function workspace(programs, invoke = call) {
  const cache = new Map();
  async function brand(programId) {
    const search = programs.find(p => p.id && p.id === programId)?.name;
    if (!search) throw Error('Unverified MCP program');
    if (cache.get(programId)?.expires > Date.now()) return cache.get(programId).brand;
    const found = await pages(p => invoke('list_programs_across_brands', { ...p, search }));
    const matches = found.filter(p => p.programId === programId && p.brandId);
    if (matches.length !== 1) throw Error('No unique MCP workspace for program');
    cache.set(programId, { brand:matches[0].brandId, expires:Date.now()+3600000 });
    return matches[0].brandId;
  }
  async function read(name, programId, args = {}) {
    const brand_id = await brand(programId);
    const program = name === 'list_posts' ? { program_ids: [programId] } : { program_id: programId };
    return invoke(name, { ...args, ...program, brand_id });
  }
  async function write(name, programId, args) {
    if (!writes() || !['approve_onboarding_proof','remove_creator'].includes(name)) throw Error('MCP writes disabled');
    const request = { ...args, brand_id: await brand(programId) };
    const preview = await invoke(name, request);
    const token = preview.confirm_token || preview.confirmToken;
    if (typeof token !== 'string' || !token || preview.error) throw Error('Missing MCP confirmation');
    const result = await invoke(name, { ...request, confirm_token: token });
    if (result.confirm_token || result.confirmToken) throw Error('Unconfirmed MCP operation');
    return result;
  }
  return { read, write };
}
module.exports = { mini, enabled, writes, pages, call, workspace };
