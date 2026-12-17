import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { onRequestPost as lead } from '../functions/api/lead.js';
import { onRequestPost as payment } from '../functions/api/payment.js';
import { onRequestPost as license } from '../functions/api/license.js';
import { onRequest as admin } from '../functions/api/admin/[[route]].js';
import { resetAccessCache } from '../functions/_lib/access.js';

const ENV = { LEADS_WEBHOOK_URL: 'https://script.example/exec', LEADS_SHARED_SECRET: 's3cret', ADMIN_EMAIL: 'owner@example.com',
  ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com', ACCESS_AUD: 'aud123', GUMROAD_PING_TOKEN: 'ping1', GUMROAD_ACCESS_TOKEN: 'gr' };
let calls;
let backendReply;
let gumroadSale;
let jwks;

beforeEach(() => {
  calls = [];
  backendReply = { ok: true };
  gumroadSale = null;
  resetAccessCache();
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith('https://script.example')) return new Response(JSON.stringify(backendReply));
    if (String(url).startsWith('https://api.gumroad.com')) return new Response(JSON.stringify(gumroadSale ? { success: true, sale: gumroadSale } : { success: false }));
    if (String(url).endsWith('/cdn-cgi/access/certs')) return new Response(JSON.stringify(jwks));
    throw new Error('unexpected fetch ' + url);
  };
});
const sent = () => JSON.parse(calls.findLast((c) => c.url.startsWith('https://script.example')).init.body);

const post = (url, body, headers = {}) => new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('lead: valid JSON lead is forwarded with the secret', async () => {
  const res = await lead({ request: post('https://business.getpocketools.com/api/lead', { name: 'Dana', email: 'dana@example.com', tool: 'job-portal', source: 'linkedin-x' }, { origin: 'https://business.getpocketools.com' }), env: ENV });
  assert.equal(res.status, 200);
  const b = sent();
  assert.equal(b.secret, 's3cret');
  assert.equal(b.action, 'createLead');
  assert.equal(b.email, 'dana@example.com');
});

test('lead: cross-origin, bad email, honeypot, not configured', async () => {
  let res = await lead({ request: post('https://business.getpocketools.com/api/lead', { email: 'a@example.com' }, { origin: 'https://evil.example' }), env: ENV });
  assert.equal(res.status, 403);
  res = await lead({ request: post('https://business.getpocketools.com/api/lead', { email: 'nope' }), env: ENV });
  assert.equal(res.status, 400);
  res = await lead({ request: post('https://business.getpocketools.com/api/lead', { email: 'a@example.com', website: 'spam' }), env: ENV });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 0, 'honeypot never reaches the sheet');
  res = await lead({ request: post('https://business.getpocketools.com/api/lead', { email: 'a@example.com' }), env: {} });
  assert.equal(res.status, 503);
});

test('lead: plain form post redirects back with thanks', async () => {
  const fd = new FormData();
  fd.set('email', 'f@example.com'); fd.set('page', '/tools/job-portal');
  const res = await lead({ request: new Request('https://business.getpocketools.com/api/lead', { method: 'POST', body: fd }), env: ENV });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), 'https://business.getpocketools.com/tools/job-portal?thanks=1');
  const fd2 = new FormData(); fd2.set('email', 'f@example.com'); fd2.set('page', '//evil.example');
  const res2 = await lead({ request: new Request('https://business.getpocketools.com/api/lead', { method: 'POST', body: fd2 }), env: ENV });
  assert.equal(res2.headers.get('location'), 'https://business.getpocketools.com/?thanks=1', 'no open redirect');
});

test('payment: needs the ping token and a sale Gumroad confirms', async () => {
  const fd = () => { const f = new FormData(); f.set('sale_id', 'SALE_1'); f.set('email', 'forged@example.com'); return f; };
  let res = await payment({ request: new Request('https://b.example/api/payment?token=wrong', { method: 'POST', body: fd() }), env: ENV });
  assert.equal(res.status, 401);
  res = await payment({ request: new Request('https://b.example/api/payment?token=ping1', { method: 'POST', body: fd() }), env: ENV });
  assert.equal(res.status, 400, 'unknown sale');
  gumroadSale = { id: 'SALE_1', email: 'real@example.com', product_permalink: 'jobportal', formatted_display_price: '$100', full_name: 'Real Buyer', seller_id: 'me' };
  res = await payment({ request: new Request('https://b.example/api/payment?token=ping1', { method: 'POST', body: fd() }), env: ENV });
  assert.equal(res.status, 200);
  const g = calls.find((c) => c.url.startsWith('https://api.gumroad.com'));
  assert.equal(g.init.headers.authorization, 'Bearer gr');
  const b = sent();
  assert.equal(b.action, 'recordPayment');
  assert.equal(b.email, 'real@example.com', 'email comes from Gumroad, not the ping');
  assert.equal(b.product, 'jobportal');
});

test('payment: refunded and wrong seller are ignored', async () => {
  const fd = () => { const f = new FormData(); f.set('sale_id', 'SALE_2'); return f; };
  gumroadSale = { id: 'SALE_2', email: 'r@example.com', refunded: true };
  let res = await payment({ request: new Request('https://b.example/api/payment?token=ping1', { method: 'POST', body: fd() }), env: ENV });
  assert.equal((await res.json()).ignored, 'refunded');
  gumroadSale = { id: 'SALE_2', email: 'r@example.com', seller_id: 'someone-else' };
  res = await payment({ request: new Request('https://b.example/api/payment?token=ping1', { method: 'POST', body: fd() }), env: { ...ENV, GUMROAD_SELLER_ID: 'me' } });
  assert.equal(res.status, 400);
  assert.ok(!calls.some((c) => c.url.startsWith('https://script.example')));
});

test('license: format check, activation passthrough', async () => {
  let res = await license({ request: post('https://b.example/api/license', { key: 'garbage' }), env: ENV });
  assert.equal((await res.json()).valid, false);
  assert.equal(calls.length, 0);
  backendReply = { ok: true, valid: true, key: 'PT-AAAA-BBBB-CCCC' };
  res = await license({ request: post('https://b.example/api/license', { activate: true, accountEmail: 'k@example.com', tool: 'job-portal' }), env: ENV });
  assert.deepEqual(await res.json(), { ok: true, valid: true, key: 'PT-AAAA-BBBB-CCCC' });
  assert.equal(sent().activate, true);
});

/* ---- Cloudflare Access JWT ---- */
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
let keyPair;
async function token(claims, kp = keyPair, kid = 'k1') {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid }));
  const p = b64u(JSON.stringify(claims));
  const sig = await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(h + '.' + p));
  return h + '.' + p + '.' + b64u(sig);
}
async function setupKeys() {
  const algo = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
  keyPair = await webcrypto.subtle.generateKey(algo, true, ['sign', 'verify']);
  const jwk = await webcrypto.subtle.exportKey('jwk', keyPair.publicKey);
  jwks = { keys: [{ ...jwk, kid: 'k1' }] };
  return algo;
}
const good = () => ({ email: 'owner@example.com', aud: ['aud123'], iss: 'https://team.cloudflareaccess.com', exp: Math.floor(Date.now() / 1000) + 600 });
const adminReq = (t, path = 'leads', method = 'GET', body) => ({
  request: new Request('https://business.getpocketools.com/api/admin/' + path, {
    method, headers: { 'cf-access-jwt-assertion': t, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  }),
  env: ENV, params: { route: path.split('/') },
});

test('admin: valid Access token for the owner passes', async () => {
  await setupKeys();
  backendReply = { ok: true, leads: [] };
  const res = await admin(adminReq(await token(good())));
  assert.equal(res.status, 200);
  assert.equal(sent().action, 'listLeads');
  backendReply = { ok: true, lead: {} };
  const res2 = await admin(adminReq(await token(good()), 'stage', 'POST', { id: 'L1', stage: 'Done' }));
  assert.equal(res2.status, 200);
  assert.equal(sent().stage, 'Done');
});

test('admin: wrong email, audience, issuer, expired, forged signature, missing token are refused', async () => {
  const algo = await setupKeys();
  const cases = [
    { ...good(), email: 'someone@example.com' },
    { ...good(), aud: ['other'] },
    { ...good(), iss: 'https://evil.cloudflareaccess.com' },
    { ...good(), exp: Math.floor(Date.now() / 1000) - 10 },
  ];
  for (const c of cases) assert.equal((await admin(adminReq(await token(c)))).status, 401, JSON.stringify(c));
  const otherKeys = await webcrypto.subtle.generateKey(algo, true, ['sign', 'verify']);
  assert.equal((await admin(adminReq(await token(good(), otherKeys)))).status, 401, 'forged signature');
  assert.equal((await admin(adminReq(''))).status, 401, 'no token');
  assert.ok(!calls.some((c) => c.url.startsWith('https://script.example')), 'backend never called');
});

test('admin: unknown route is 404', async () => {
  await setupKeys();
  assert.equal((await admin(adminReq(await token(good()), 'delete-everything', 'POST', {}))).status, 404);
});
