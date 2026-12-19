// Only the signed-in runner can start or complete pairing. No browser-facing portal callbacks.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { registerClient, startAuthorization, exchangeAuthorization, refreshAuthorization } =
  require('@modelcontextprotocol/sdk/client/auth.js');
const issuer = 'https://dashboard.launchpointhq.com';
const endpoint = issuer + '/api/internal/mcp';
// Pin Launchpoint's advertised endpoints so OAuth credentials cannot follow discovery redirects.
const metadata = {
  registration_endpoint: issuer + '/api/mcp/oauth/register',
  authorization_endpoint: issuer + '/mcp/authorize',
  token_endpoint: issuer + '/api/mcp/oauth/token',
  response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none']
};
const options = { metadata, fetchFn: (url, init) =>
  fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) }) };

function oauthStore(dir, runnerKey, now = Date.now) {
  if (!dir || !runnerKey || runnerKey.length < 16) throw Error('Missing private runner configuration');
  const file = path.join(dir, 'launchpoint-oauth.bin');
  const key = crypto.hkdfSync('sha256', runnerKey, '', 'GigaCM Launchpoint OAuth v1', 32);
  let grant, pending, refreshing, pairing = false, problem = null;
  try {
    const buf = fs.readFileSync(file);
    const dec = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
    dec.setAuthTag(buf.subarray(12, 28));
    grant = JSON.parse(Buffer.concat([dec.update(buf.subarray(28)), dec.final()]));
  } catch (err) {
    if (err.code !== 'ENOENT') problem = 'reauthorize';
  }
  function save(client, tokens) {
    if (!tokens.access_token || !tokens.refresh_token || !/^bearer$/i.test(tokens.token_type))
      throw Error('Incomplete grant');
    const next = { client, access: tokens.access_token, refresh: tokens.refresh_token,
      expires: tokens.expires_in == null ? null : now() + tokens.expires_in * 1000 };
    const iv = crypto.randomBytes(12);
    const enc = crypto.createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([enc.update(JSON.stringify(next)), enc.final()]);
    const tmp = file + '.' + crypto.randomUUID();
    try {
      fs.writeFileSync(tmp, Buffer.concat([iv, enc.getAuthTag(), body]), { mode: 0o600, flag: 'wx' });
      fs.renameSync(tmp, file);
    } finally { fs.rmSync(tmp, {force:true}); }
    grant = next;
    problem = null;
  }
  async function begin(port) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || pairing) throw Error('Invalid pairing');
    const redirect = 'http://127.0.0.1:' + port + '/callback';
    const client = await registerClient(issuer, { ...options, clientMetadata: {
      client_name: 'GigaCM Railway reader', redirect_uris: [redirect], response_types: ['code'],
      grant_types: ['authorization_code','refresh_token'], token_endpoint_auth_method: 'none'
    }});
    if (client.client_secret || !client.client_id) throw Error('Expected public registration');
    const state = crypto.randomBytes(32).toString('base64url');
    const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
      metadata, clientInformation: client, redirectUrl: redirect, state, scope: 'mcp'
    });
    pending = { state, client: {client_id:client.client_id}, redirect, codeVerifier, until:now()+600000 };
    return { url: String(authorizationUrl) };
  }
  async function finish({state, code}, verify) {
    const p = pending;
    if (pairing || !p || p.until <= now() || state !== p.state || typeof code !== 'string' || !code || code.length > 4096)
      throw Error('Invalid callback');
    pending = null;
    pairing = true;
    try {
      const tokens = await exchangeAuthorization(issuer, { ...options, clientInformation:p.client,
        authorizationCode:code, codeVerifier:p.codeVerifier, redirectUri:p.redirect });
      if (!tokens.refresh_token) throw Error('Refresh unavailable');
      await verify(tokens.access_token);
      save(p.client, tokens);
    } finally { pairing = false; }
  }
  async function access(rejected) {
    const current = grant;
    if (!current) throw Error('Pairing required');
    if (refreshing) return refreshing;
    if (rejected ? rejected !== current.access : !current.expires || current.expires > now()+60000)
      return current.access;
    refreshing = refreshAuthorization(issuer, { ...options, clientInformation:current.client, refreshToken:current.refresh })
      .then(tokens => {
        if (grant === current) save(current.client, tokens);
        return grant.access;
      }).catch(() => {
        if (grant !== current) return grant.access;
        problem = 'refresh failed';
        throw Error('Launchpoint refresh failed');
      }).finally(() => { refreshing = null; });
    return refreshing;
  }
  return { begin, finish, access, active: () => !!grant, status: () => problem || (grant ? 'connected' : 'unpaired') };
}
module.exports = { oauthStore, endpoint };
