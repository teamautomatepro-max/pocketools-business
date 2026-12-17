// POST /api/payment?token=... : Gumroad "Ping" for every sale.
// The ping itself is not trusted: the sale is looked up again with the Gumroad API before
// anything happens. Needs GUMROAD_PING_TOKEN, GUMROAD_ACCESS_TOKEN, optional GUMROAD_SELLER_ID.
import { json, callBackend } from '../_lib/backend.js';

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  if (!env.GUMROAD_PING_TOKEN || url.searchParams.get('token') !== env.GUMROAD_PING_TOKEN) {
    return json({ ok: false, error: 'unauthorized' }, 401);
  }
  if (!env.GUMROAD_ACCESS_TOKEN) return json({ ok: false, error: 'not_configured' }, 503);

  let form;
  try {
    form = await request.formData();
  } catch (e) {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  const saleId = String(form.get('sale_id') || '');
  if (!/^[A-Za-z0-9_=-]{4,80}$/.test(saleId)) return json({ ok: false, error: 'bad_sale' }, 400);

  const res = await fetch(`https://api.gumroad.com/v2/sales/${encodeURIComponent(saleId)}`, {
    headers: { authorization: `Bearer ${env.GUMROAD_ACCESS_TOKEN}` },
  });
  const body = await res.json().catch(() => ({}));
  const sale = body && body.success && body.sale;
  if (!sale) return json({ ok: false, error: 'sale_not_found' }, 400);
  if (sale.refunded || sale.chargedback) return json({ ok: true, ignored: 'refunded' });
  if (env.GUMROAD_SELLER_ID && sale.seller_id && sale.seller_id !== env.GUMROAD_SELLER_ID) {
    return json({ ok: false, error: 'wrong_seller' }, 400);
  }

  const result = await callBackend(env, 'recordPayment', {
    saleId: sale.id || saleId,
    email: sale.email || sale.purchase_email || '',
    name: sale.full_name || '',
    product: sale.product_permalink || sale.permalink || '',
    amount: sale.formatted_display_price || sale.price || '',
  });
  if (!result.ok) return json({ ok: false, error: result.error || 'failed' }, 502);
  return json({ ok: true });
}
