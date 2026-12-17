import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './fake-gas.mjs';

function ready() {
  const g = makeGas();
  g.ctx.setup();
  g.setTool('job-portal', { copyLink: 'https://docs.google.com/spreadsheets/d/TEMPLATE/copy', guideLink: 'https://example.com/guide', gumroadPermalink: 'jobportal' });
  g.setSetting('BOOKING_LINK', 'https://example.com/book');
  return g;
}

test('setup creates sheets, secret and two timers', () => {
  const g = ready();
  for (const n of ['Leads', 'Tools', 'Templates', 'Settings', 'Log']) assert.ok(g.sheets[n], n);
  assert.equal(g.props.LEADS_SHARED_SECRET.length, 40);
  assert.deepEqual(g.triggers.map((t) => t.getHandlerFunction()).sort(), ['dailyJob', 'mondaySummary']);
});

test('wrong secret is refused', () => {
  const g = ready();
  const out = JSON.parse(g.ctx.doPost({ postData: { contents: JSON.stringify({ secret: 'nope', action: 'listLeads' }) } }).content);
  assert.equal(out.error, 'unauthorized');
});

test('new lead: row saved, admin alerted, lead thanked', () => {
  const g = ready();
  const r = g.post({ action: 'createLead', name: 'Dana Reyes', email: 'Dana@Example.com', tool: 'job-portal', source: 'linkedin-job-portal-tue', message: '=HYPERLINK("x")' });
  assert.equal(r.ok, true);
  const leads = g.post({ action: 'listLeads' }).leads;
  assert.equal(leads.length, 1);
  assert.equal(leads[0].email, 'dana@example.com');
  assert.equal(leads[0].stage, 'New');
  assert.equal(leads[0].message, '=HYPERLINK("x")', 'message round-trips');
  assert.ok(g.sheets.Leads.rows[1].some((c) => String(c).startsWith("'=")), 'formula is neutralised in the sheet');
  assert.equal(g.sent.length, 2);
  assert.equal(g.sent[0].subject, '\u{1F4BC} LEAD ADDED TO BUSINESS PRODUCT LIST');
  assert.match(g.sent[0].body, /Dana Reyes/);
  assert.equal(g.sent[0].to, 'owner@example.com');
  assert.equal(g.sent[1].to, 'dana@example.com');
  assert.match(g.sent[1].body, /https:\/\/example.com\/book/);
});

test('bad email is rejected and repeat lead is merged', () => {
  const g = ready();
  assert.equal(g.post({ action: 'createLead', email: 'not-an-email' }).error, 'bad_email');
  g.post({ action: 'createLead', name: 'A', email: 'a@example.com' });
  const r = g.post({ action: 'createLead', name: 'A', email: 'a@example.com', message: 'again' });
  assert.equal(r.duplicate, true);
  const leads = g.post({ action: 'listLeads' }).leads;
  assert.equal(leads.length, 1);
  assert.match(leads[0].notes, /Asked again/);
});

test('payment -> In progress with licence key and copy link email', () => {
  const g = ready();
  g.post({ action: 'createLead', name: 'Lee Morgan', email: 'lee@example.com', tool: 'job-portal' });
  g.sent.length = 0;
  const r = g.post({ action: 'recordPayment', saleId: 'SALE1', email: 'LEE@example.com', product: 'jobportal', amount: '$100' });
  assert.equal(r.ok, true);
  assert.equal(r.emailed, true);
  const lead = g.post({ action: 'listLeads' }).leads[0];
  assert.equal(lead.stage, 'In progress');
  assert.match(lead.licenseKey, /^PT-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(lead.licenseStatus, 'active');
  const toLead = g.sent.find((m) => m.to === 'lee@example.com');
  assert.match(toLead.body, /TEMPLATE\/copy/);
  assert.ok(toLead.body.includes(lead.licenseKey));
  assert.ok(g.sent.some((m) => /\[Paid\]/.test(m.subject)));
  assert.equal(g.post({ action: 'recordPayment', saleId: 'SALE1', email: 'lee@example.com', product: 'jobportal' }).duplicate, true);
});

test('payment without a form lead creates one from Gumroad', () => {
  const g = ready();
  g.post({ action: 'recordPayment', saleId: 'S2', email: 'new@example.com', name: 'New Buyer', product: 'jobportal', amount: '$100' });
  const leads = g.post({ action: 'listLeads' }).leads;
  assert.equal(leads.length, 1);
  assert.equal(leads[0].source, 'gumroad');
  assert.equal(leads[0].tool, 'job-portal');
  assert.equal(leads[0].stage, 'In progress');
});

test('no copy link: no setup email, warning returned', () => {
  const g = ready();
  g.post({ action: 'createLead', email: 'x@example.com', tool: 'job-cards' });
  const id = g.post({ action: 'listLeads' }).leads[0].id;
  const r = g.post({ action: 'updateStage', id, stage: 'In progress' });
  assert.equal(r.emailed, false);
  assert.match(r.warning, /No copy link/);
});

test('install activates licence by key or by account email, then Done', () => {
  const g = ready();
  g.post({ action: 'recordPayment', saleId: 'S3', email: 'kim@example.com', product: 'jobportal' });
  const key = g.post({ action: 'listLeads' }).leads[0].licenseKey;
  assert.equal(g.post({ action: 'checkLicense', key, tool: 'job-portal' }).valid, true);
  assert.equal(g.post({ action: 'checkLicense', key, tool: 'document-collector' }).valid, false, 'wrong tool');
  assert.equal(g.post({ action: 'checkLicense', key: 'PT-AAAA-BBBB-CCCC' }).valid, false);
  g.sent.length = 0;
  const act = g.post({ action: 'checkLicense', key: '', activate: true, accountEmail: 'kim@example.com', tool: 'job-portal' });
  assert.equal(act.valid, true);
  assert.equal(act.key, key);
  const lead = g.post({ action: 'listLeads' }).leads[0];
  assert.equal(lead.stage, 'Done');
  assert.ok(lead.installedAt);
  assert.ok(g.sent.some((m) => m.to === 'kim@example.com' && /is live/.test(m.subject)));
  assert.ok(g.sent.some((m) => /\[Installed\]/.test(m.subject)));
  // cancelled licence stops working
  g.post({ action: 'updateLead', id: lead.id, fields: { licenseStatus: 'cancelled', email: 'hacker@example.com' } });
  const after = g.post({ action: 'listLeads' }).leads[0];
  assert.equal(after.licenseStatus, 'cancelled');
  assert.equal(after.email, 'kim@example.com', 'email is not editable');
  assert.equal(g.post({ action: 'checkLicense', key }).valid, false);
});

test('notes, bad stage, unknown action', () => {
  const g = ready();
  g.post({ action: 'createLead', email: 'n@example.com' });
  const id = g.post({ action: 'listLeads' }).leads[0].id;
  assert.match(g.post({ action: 'addNote', id, text: 'Called, wants a demo' }).lead.notes, /Called, wants a demo/);
  assert.equal(g.post({ action: 'updateStage', id, stage: 'Paid' }).error, 'bad_stage');
  assert.equal(g.post({ action: 'nope' }).error, 'unknown_action');
});

test('daily job reminds about stale leads and asks for reviews', () => {
  const g = ready();
  g.setSetting('REVIEW_LINK', 'https://example.com/review');
  g.post({ action: 'createLead', email: 'old@example.com', name: 'Old Lead' });
  g.post({ action: 'recordPayment', saleId: 'S9', email: 'done@example.com', product: 'jobportal' });
  const leads = g.sheets.Leads.rows;
  const head = leads[0];
  const old = new Date(Date.now() - 10 * 86400000).toISOString();
  leads.slice(1).forEach((r) => { r[head.indexOf('stageChangedAt')] = old; r[head.indexOf('createdAt')] = old; r[head.indexOf('lastEmailAt')] = old; });
  const doneRow = leads.find((r) => r[head.indexOf('email')] === 'done@example.com');
  doneRow[head.indexOf('stage')] = 'Done';
  g.sent.length = 0;
  g.ctx.setting_._cache = null;
  g.ctx.dailyJob();
  assert.ok(g.sent.some((m) => /waiting for a reply/.test(m.subject) && /Old Lead/.test(m.body)));
  assert.ok(g.sent.some((m) => m.to === 'done@example.com' && /favour/.test(m.subject)));
  g.sent.length = 0;
  g.ctx.setting_._cache = null;
  g.ctx.dailyJob();
  assert.ok(!g.sent.some((m) => m.to === 'done@example.com'), 'review asked once');
});

test('monday summary counts stages and sources', () => {
  const g = ready();
  g.post({ action: 'createLead', email: 'a@example.com', source: 'linkedin-job-portal-mon' });
  g.post({ action: 'createLead', email: 'b@example.com', source: 'linkedin-job-portal-mon' });
  g.sent.length = 0;
  g.ctx.setting_._cache = null;
  g.ctx.mondaySummary();
  assert.equal(g.sent.length, 1);
  assert.match(g.sent[0].subject, /2 new leads/);
  assert.match(g.sent[0].body, /linkedin-job-portal-mon: 2/);
});

test('buy form emails the Gumroad payment link', () => {
  const g = ready();
  g.setTool('owner-tenant-portal', { paymentLink: 'https://pocketools.gumroad.com/l/owner-tenant-portal' });
  g.sent.length = 0;
  const r = g.post({ action: 'createLead', name: 'Pat Lee', email: 'pat@example.com', tool: 'owner-tenant-portal', intent: 'buy' });
  assert.equal(r.ok, true);
  assert.equal(r.paymentLinkSent, true);
  const mail = g.sent.find((m) => m.to === 'pat@example.com');
  assert.match(mail.subject, /checkout link/);
  assert.match(mail.body, /gumroad\.com\/l\/owner-tenant-portal/);
  const lead = g.post({ action: 'listLeads' }).leads[0];
  assert.match(lead.message, /Buy request/);
  // asking again still re-sends the link
  g.sent.length = 0;
  const r2 = g.post({ action: 'createLead', email: 'pat@example.com', tool: 'owner-tenant-portal', intent: 'buy' });
  assert.equal(r2.paymentLinkSent, true);
  assert.ok(g.sent.some((m) => m.to === 'pat@example.com' && /checkout link/.test(m.subject)));
});

test('buy form without a payment link: thanks email and admin warning', () => {
  const g = ready();
  g.sent.length = 0;
  const r = g.post({ action: 'createLead', email: 'q@example.com', tool: 'job-cards', intent: 'buy' });
  assert.equal(r.paymentLinkSent, false);
  assert.ok(g.sent.some((m) => /No payment link/.test(m.subject)));
  assert.ok(g.sent.some((m) => m.to === 'q@example.com' && /Thanks/.test(m.subject)));
});

test('marketing consent is stored and the marketing list only has opted-in emails', () => {
  const g = ready();
  g.post({ action: 'createLead', email: 'yes@example.com', consent: 'yes', source: 'linkedin-otp-mon' });
  g.post({ action: 'createLead', email: 'no@example.com' });
  g.post({ action: 'createLead', email: 'no@example.com', consent: 'yes' });
  const n = g.ctx.refreshMarketingList();
  assert.equal(n, 2);
  const rows = g.sheets['Marketing list'].rows;
  assert.equal(rows[0][0], 'email');
  assert.deepEqual(rows.slice(1).map((r) => r[0]).sort(), ['no@example.com', 'yes@example.com']);
  g.post({ action: 'createLead', email: 'never@example.com' });
  assert.equal(g.ctx.refreshMarketingList(), 2);
});

test('every form submission emails the admin with the fixed subject and the cc', () => {
  const g = ready();
  g.setSetting('ADMIN_CC', 'partner@example.com');
  g.post({ action: 'createLead', name: 'Lee Park', email: 'lee@example.com', tool: 'job-portal', intent: 'buy' });
  g.post({ action: 'createLead', name: 'Lee Park', email: 'lee@example.com', tool: 'job-portal', intent: 'buy' });
  const alerts = g.sent.filter((m) => m.subject === '\u{1F4BC} LEAD ADDED TO BUSINESS PRODUCT LIST');
  assert.equal(alerts.length, 2);
  assert.ok(alerts.every((m) => m.to === 'owner@example.com' && m.cc === 'partner@example.com'));
  assert.match(alerts[1].body, /Repeat lead/);
});

test('emails are branded HTML, buttons only when the link exists', () => {
  const g = ready();
  g.post({ action: 'createLead', name: 'Ann Lee', email: 'ann@example.com', tool: 'job-portal', message: 'Hi <b>there</b>' });
  const thanks = g.sent.find((m) => m.to === 'ann@example.com');
  assert.match(thanks.htmlBody, /Pocketools Business/);
  assert.match(thanks.htmlBody, /Book a 15-minute call/);
  assert.match(thanks.body, /Book a 15-minute call: https:\/\//);
  const alert = g.sent.find((m) => m.subject === '\u{1F4BC} LEAD ADDED TO BUSINESS PRODUCT LIST');
  assert.ok(!/<b>there<\/b>/.test(alert.htmlBody), 'lead text is escaped');
  const r = g.ctx.renderEmail_('Hi\n\n[button: Pay | {{paymentLink}}]\n\n[code: {{licenseKey}}]', { paymentLink: '', licenseKey: '' });
  assert.ok(!/Pay/.test(r.html) && !/Pay/.test(r.text), 'empty button dropped');
});

test('price shows a dollar sign even when Sheets stores a number', () => {
  const g = ready();
  assert.equal(g.ctx.priceText_(100), '$100');
  assert.equal(g.ctx.priceText_('$100'), '$100');
  assert.equal(g.ctx.priceText_(''), '');
});

test('buyers get a day-2 check-in and day-7 tips, one email a day at most', () => {
  const g = ready();
  g.post({ action: 'recordPayment', saleId: 'S10', email: 'buyer@example.com', product: 'jobportal' });
  const leads = g.sheets.Leads.rows;
  const head = leads[0];
  const row = leads.find((r) => r[head.indexOf('email')] === 'buyer@example.com');
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
  row[head.indexOf('paidAt')] = daysAgo(3);
  row[head.indexOf('lastEmailAt')] = daysAgo(3);
  g.sent.length = 0;
  g.ctx.dailyJob();
  const first = g.sent.filter((m) => m.to === 'buyer@example.com');
  assert.equal(first.length, 1);
  assert.match(first[0].subject, /Need a hand setting up/);
  assert.match(first[0].htmlBody, /Book a setup call/);
  g.sent.length = 0;
  g.ctx.dailyJob();
  assert.equal(g.sent.filter((m) => m.to === 'buyer@example.com').length, 0, 'no second email the same day');
  row[head.indexOf('paidAt')] = daysAgo(8);
  row[head.indexOf('lastEmailAt')] = daysAgo(2);
  g.ctx.dailyJob();
  const tips = g.sent.filter((m) => m.to === 'buyer@example.com');
  assert.equal(tips.length, 1);
  assert.match(tips[0].subject, /Getting the most from|quick wins/);
});
