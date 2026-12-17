// Talks to the Apps Script lead backend with the shared secret.
// Needs Pages secrets LEADS_WEBHOOK_URL and LEADS_SHARED_SECRET.

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

export function backendReady(env) {
  return Boolean(env.LEADS_WEBHOOK_URL && env.LEADS_SHARED_SECRET);
}

export async function callBackend(env, action, payload = {}) {
  if (!backendReady(env)) return { ok: false, error: 'not_configured' };
  let res;
  try {
    res = await fetch(env.LEADS_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, action, secret: env.LEADS_SHARED_SECRET }),
      redirect: 'follow',
    });
  } catch (e) {
    return { ok: false, error: 'backend_unreachable' };
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch (e) {
    return { ok: false, error: 'backend_bad_response' };
  }
}
