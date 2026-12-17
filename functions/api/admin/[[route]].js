// /api/admin/* : the private dashboard's API. Every request must carry a valid
// Cloudflare Access login for ADMIN_EMAIL, checked here as well as at the edge.
import { json, callBackend } from '../../_lib/backend.js';
import { verifyAdmin } from '../../_lib/access.js';

const ROUTES = {
  'GET leads': (b, env) => callBackend(env, 'listLeads'),
  'POST stage': (b, env) => callBackend(env, 'updateStage', { id: b.id, stage: b.stage, sendEmail: b.sendEmail !== false }),
  'POST note': (b, env) => callBackend(env, 'addNote', { id: b.id, text: b.text }),
  'POST lead': (b, env) => callBackend(env, 'updateLead', { id: b.id, fields: b.fields || {} }),
};

export async function onRequest({ request, env, params }) {
  const admin = await verifyAdmin(request, env);
  if (!admin) return json({ ok: false, error: 'unauthorized' }, 401);

  const route = Array.isArray(params.route) ? params.route.join('/') : String(params.route || '');
  const handler = ROUTES[`${request.method} ${route}`];
  if (!handler) return json({ ok: false, error: 'not_found' }, 404);

  let body = {};
  if (request.method === 'POST') {
    const origin = request.headers.get('origin');
    if (origin && new URL(origin).host !== new URL(request.url).host) return json({ ok: false, error: 'bad_origin' }, 403);
    try {
      body = await request.json();
    } catch (e) {
      return json({ ok: false, error: 'bad_request' }, 400);
    }
  }
  const result = await handler(body, env);
  const status = result.ok ? 200 : result.error === 'not_found' ? 404 : result.error === 'not_configured' ? 503 : 400;
  return json(result, status);
}
