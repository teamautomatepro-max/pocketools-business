// POST /api/lead : public signup and contact forms on business.getpocketools.com.
import { json, callBackend, backendReady } from '../_lib/backend.js';

const FIELDS = ['name', 'email', 'company', 'niche', 'tool', 'message', 'source', 'page', 'intent', 'consent'];

async function readBody(request) {
  const type = request.headers.get('content-type') || '';
  if (type.includes('application/json')) return { data: await request.json(), isForm: false };
  const form = await request.formData();
  const data = {};
  for (const [k, v] of form.entries()) data[k] = typeof v === 'string' ? v : '';
  return { data, isForm: true };
}

function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true; // plain form posts from old browsers
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch (e) {
    return false;
  }
}

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ ok: false, error: 'bad_origin' }, 403);

  let body;
  try {
    body = await readBody(request);
  } catch (e) {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  const { data, isForm } = body;
  const back = () => {
    const page = String(data.page || '/');
    const safe = page.startsWith('/') && !page.startsWith('//') ? page : '/';
    return Response.redirect(new URL(safe + (safe.includes('?') ? '&' : '?') + 'thanks=1', request.url).toString(), 303);
  };

  // Honeypot: bots fill every field. Pretend it worked.
  if (data.website) return isForm ? back() : json({ ok: true });

  const lead = {};
  for (const k of FIELDS) lead[k] = String(data[k] || '').trim().slice(0, k === 'message' ? 2000 : 200);
  if (lead.intent !== 'buy') delete lead.intent;
  lead.consent = lead.consent === 'yes' ? 'yes' : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(lead.email)) return json({ ok: false, error: 'bad_email' }, 400);
  if (!lead.source) {
    const ref = request.headers.get('referer');
    lead.source = ref ? 'ref:' + new URL(ref).hostname.replace(/^www\./, '') : 'direct';
  }

  if (!backendReady(env)) return json({ ok: false, error: 'not_configured' }, 503);
  const result = await callBackend(env, 'createLead', lead);
  if (!result.ok) return json({ ok: false, error: result.error || 'failed' }, result.error === 'bad_email' ? 400 : 502);
  return isForm ? back() : json({ ok: true });
}
