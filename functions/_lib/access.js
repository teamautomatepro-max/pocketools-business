// Verifies the Cloudflare Access login token so only the admin's own Google/Gmail login
// reaches the dashboard API. Needs env ACCESS_TEAM_DOMAIN (e.g. pocketools.cloudflareaccess.com),
// ACCESS_AUD (the Access application's audience tag) and ADMIN_EMAIL.

let certCache = { at: 0, keys: [] , team: '' };

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodePart(s) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
}

async function getKeys(team, fetchImpl) {
  const now = Date.now();
  if (certCache.team === team && now - certCache.at < 3600_000 && certCache.keys.length) return certCache.keys;
  const res = await fetchImpl(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('certs_unavailable');
  const body = await res.json();
  certCache = { at: now, keys: body.keys || [], team };
  return certCache.keys;
}

export function resetAccessCache() {
  certCache = { at: 0, keys: [], team: '' };
}

function tokenFrom(request) {
  const header = request.headers.get('cf-access-jwt-assertion');
  if (header) return header;
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? m[1] : '';
}

/** Returns the verified admin email, or null. */
export async function verifyAdmin(request, env, fetchImpl = fetch) {
  const team = (env.ACCESS_TEAM_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const admin = (env.ADMIN_EMAIL || '').toLowerCase();
  if (!team || !env.ACCESS_AUD || !admin) return null;
  const token = tokenFrom(request);
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  let header, payload;
  try {
    header = decodePart(parts[0]);
    payload = decodePart(parts[1]);
  } catch (e) {
    return null;
  }
  if (header.alg !== 'RS256') return null;

  let keys;
  try {
    keys = await getKeys(team, fetchImpl);
  } catch (e) {
    return null;
  }
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;

  const key = await crypto.subtle.importKey(
    'jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
  );
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]),
    new TextEncoder().encode(parts[0] + '.' + parts[1]),
  );
  if (!ok) return null;

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < now) return null;
  if (payload.nbf && payload.nbf > now + 60) return null;
  if (payload.iss !== `https://${team}`) return null;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) return null;
  const email = String(payload.email || '').toLowerCase();
  if (email !== admin) return null;
  return email;
}
