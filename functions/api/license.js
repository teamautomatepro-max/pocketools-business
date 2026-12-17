// POST /api/license : called by each tool copy (Apps Script UrlFetchApp).
// Body: { key, tool, activate?, accountEmail? }. Returns { valid }.
import { json, callBackend, backendReady } from '../_lib/backend.js';

export async function onRequestPost({ request, env }) {
  let data;
  try {
    data = await request.json();
  } catch (e) {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  const key = String(data.key || '').toUpperCase().slice(0, 40);
  if (key && !/^PT-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key)) return json({ ok: true, valid: false });
  if (!key && !(data.activate && data.accountEmail)) return json({ ok: true, valid: false });
  if (!backendReady(env)) return json({ ok: false, error: 'not_configured' }, 503);

  const result = await callBackend(env, 'checkLicense', {
    key,
    tool: String(data.tool || '').slice(0, 60),
    activate: Boolean(data.activate),
    accountEmail: String(data.accountEmail || '').slice(0, 120),
  });
  if (!result.ok) return json({ ok: false, error: result.error || 'failed' }, 502);
  return json({ ok: true, valid: Boolean(result.valid), key: result.key || '' });
}
