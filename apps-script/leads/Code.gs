/**
 * Pocketools Business: lead backend.
 *
 * Bound to the "Pocketools Business Leads" Google Sheet and deployed as a web app.
 * The Cloudflare functions on business.getpocketools.com call it with a shared secret:
 *   - /api/lead      -> createLead      (public signup forms)
 *   - /api/admin/*   -> listLeads, updateStage, addNote, updateLead (private dashboard)
 *   - /api/payment   -> recordPayment   (Gumroad sale ping, verified with Gumroad first)
 *   - /api/license   -> checkLicense    (tool libraries check, or on first install activate, a licence)
 *
 * Automatic flow: form -> New. Buy form (intent=buy) -> New + email with the tool's Gumroad payment link.
 * Payment -> In progress + copy link email.
 * First install of the copy (licence activation) -> Done + "you're live" email.
 *
 * Every email goes out from the Google account that deploys this script.
 * Email wording lives in the Templates tab, so it can be changed without code.
 */

var SHEETS = { LEADS: 'Leads', TOOLS: 'Tools', TEMPLATES: 'Templates', SETTINGS: 'Settings', LOG: 'Log' };

var LEAD_COLS = [
  'id', 'createdAt', 'name', 'email', 'company', 'niche', 'tool', 'message', 'source', 'page',
  'stage', 'stageChangedAt', 'licenseKey', 'licenseStatus', 'notes', 'lastEmailAt', 'reviewAskedAt',
  'saleId', 'paidAt', 'amount', 'installedAt', 'marketingConsent'
];
var STAGES = ['New', 'In progress', 'Done', 'Lost'];
var LICENSE_STATUSES = ['active', 'cancelled'];
var EDITABLE_FIELDS = ['name', 'company', 'niche', 'tool', 'licenseStatus'];
var MAX_LEN = { name: 80, email: 120, company: 120, niche: 60, tool: 60, message: 2000, source: 120, page: 200 };

/* ------------------------------------------------------------------ */
/* Menu and one-time setup                                             */
/* ------------------------------------------------------------------ */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Pocketools')
    .addItem('Set up sheets and timers', 'setup')
    .addItem('Show the shared secret', 'showSecret')
    .addItem('Send me a test alert', 'sendTestAlert')
    .addItem('Refresh the marketing list', 'refreshMarketingList')
    .addToUi();
}

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet_(ss, SHEETS.LEADS, LEAD_COLS, []);
  ensureSheet_(ss, SHEETS.TOOLS, ['slug', 'name', 'price', 'copyLink', 'guideLink', 'paymentLink', 'gumroadPermalink'], seedTools_());
  ensureSheet_(ss, SHEETS.TEMPLATES, ['key', 'enabled', 'subject', 'body'], seedTemplates_());
  ensureSheet_(ss, SHEETS.SETTINGS, ['key', 'value', 'note'], seedSettings_());
  ensureSheet_(ss, SHEETS.LOG, ['time', 'action', 'detail'], []);

  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('LEADS_SHARED_SECRET')) {
    props.setProperty('LEADS_SHARED_SECRET', newSecret_());
  }
  installTriggers_();
  log_('setup', 'Sheets and timers ready');
  try {
    SpreadsheetApp.getUi().alert('Ready. Next: Deploy > New deployment > Web app, then use "Show the shared secret".');
  } catch (e) { /* no UI when run from the editor or a test */ }
}

function showSecret() {
  var secret = PropertiesService.getScriptProperties().getProperty('LEADS_SHARED_SECRET') || 'Run "Set up sheets and timers" first.';
  SpreadsheetApp.getUi().alert('Paste this into Cloudflare as LEADS_SHARED_SECRET:\n\n' + secret);
}

function sendTestAlert() {
  var lead = {
    id: 'TEST', name: 'Test Lead', email: setting_('ADMIN_EMAIL'), company: 'Example Co',
    niche: 'Remodelers', tool: 'job-portal', message: 'This is a test alert.', source: 'test', page: '/'
  };
  sendAdminAlert_(lead);
}

/**
 * Rebuilds the "Marketing list" tab: one row per email that opted in to marketing emails
 * (newsletter signups and forms with the consent box ticked). Export it as CSV for any email tool.
 * Runs daily too, from dailyJob.
 */
function refreshMarketingList() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var name = 'Marketing list';
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var seen = {};
  var rows = [];
  readLeads_().forEach(function (l) {
    if (!l.marketingConsent || seen[l.email]) return;
    seen[l.email] = true;
    rows.push([l.email, l.name, l.company, l.niche, l.tool, l.source, l.marketingConsent, l.stage]);
  });
  sh.clearContents();
  var header = ['email', 'name', 'company', 'niche', 'tool', 'source', 'consentGivenAt', 'stage'];
  sh.getRange(1, 1, 1, header.length).setValues([header]);
  if (rows.length) sh.getRange(2, 1, rows.length, header.length).setValues(rows.map(function (r) { return r.map(cellIn_); }));
  return rows.length;
}

function installTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var fn = t.getHandlerFunction();
    if (fn === 'dailyJob' || fn === 'mondaySummary') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyJob').timeBased().everyDays(1).atHour(9).create();
  ScriptApp.newTrigger('mondaySummary').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).create();
}

/* ------------------------------------------------------------------ */
/* Web app entry points                                                */
/* ------------------------------------------------------------------ */

function doGet() {
  return json_({ ok: true, service: 'pocketools-business-leads' });
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad_json' });
  }
  var secret = PropertiesService.getScriptProperties().getProperty('LEADS_SHARED_SECRET');
  if (!secret || body.secret !== secret) return json_({ ok: false, error: 'unauthorized' });

  var actions = {
    createLead: createLead_,
    listLeads: listLeads_,
    updateStage: updateStage_,
    addNote: addNote_,
    updateLead: updateLead_,
    recordPayment: recordPayment_,
    checkLicense: checkLicense_
  };
  var fn = actions[body.action];
  if (!fn) return json_({ ok: false, error: 'unknown_action' });

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return json_({ ok: false, error: 'busy' });
  }
  try {
    return json_(fn(body));
  } catch (err) {
    log_('error', body.action + ': ' + err.message);
    return json_({ ok: false, error: 'server_error' });
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

function createLead_(p) {
  var lead = {};
  ['name', 'email', 'company', 'niche', 'tool', 'message', 'source', 'page'].forEach(function (k) {
    lead[k] = clean_(p[k], MAX_LEN[k]);
  });
  lead.email = lead.email.toLowerCase();
  if (!isEmail_(lead.email)) return { ok: false, error: 'bad_email' };
  if (!lead.name) lead.name = lead.email.split('@')[0];

  var wantsToBuy = String(p.intent || '') === 'buy';
  // Email marketing opt-in: the form's consent box, or a newsletter signup. Stored as the date it was given.
  var consent = String(p.consent || '') === 'yes' ? new Date().toISOString() : '';
  if (wantsToBuy) lead.message = ('[Buy request] ' + lead.message).trim();

  var now = new Date();
  var existing = readLeads_().filter(function (l) {
    return l.email === lead.email && (l.stage === 'New' || l.stage === 'In progress');
  })[0];
  if (existing) {
    var note = stamp_(now) + ' Asked again from ' + (lead.source || 'site') + (lead.message ? ': ' + lead.message : '');
    existing.notes = note + (existing.notes ? '\n' + existing.notes : '');
    if (wantsToBuy && lead.tool && !existing.tool) existing.tool = lead.tool;
    if (consent && !existing.marketingConsent) existing.marketingConsent = consent;
    writeLead_(existing);
    sendAdminAlert_(lead, existing);
    var sentAgain = wantsToBuy ? sendBuyLink_(existing.tool ? existing : lead) : false;
    if (sentAgain) touchEmail_(existing);
    log_('createLead', 'repeat ' + existing.id + (wantsToBuy ? ' buy' : ''));
    return { ok: true, duplicate: true, paymentLinkSent: sentAgain };
  }

  lead.id = newId_();
  lead.createdAt = now.toISOString();
  lead.stage = 'New';
  lead.stageChangedAt = lead.createdAt;
  lead.licenseKey = '';
  lead.licenseStatus = '';
  lead.notes = '';
  lead.lastEmailAt = '';
  lead.reviewAskedAt = '';
  lead.marketingConsent = consent;
  appendLead_(lead);

  sendAdminAlert_(lead);
  var linkSent = false;
  if (wantsToBuy) {
    linkSent = sendBuyLink_(lead);
    if (linkSent) touchEmail_(lead);
  } else if (sendTemplate_('ack', lead)) {
    touchEmail_(lead);
  }
  log_('createLead', lead.id + ' ' + lead.email + (wantsToBuy ? ' buy' : ''));
  return { ok: true, id: lead.id, paymentLinkSent: linkSent };
}

/**
 * Buy form: emails the tool's Gumroad payment link (Tools tab, paymentLink column).
 * No link set yet: sends the normal "thanks" email and warns the admin, so nobody is left waiting.
 */
function sendBuyLink_(lead) {
  var tool = toolFor_(lead.tool);
  if (tool && tool.paymentLink) return sendTemplate_('buy', lead);
  sendAdmin_('[Action needed] No payment link for ' + (lead.tool || 'unknown tool'),
    lead.email + ' asked to buy ' + (lead.tool || 'a tool') + ', but the Tools tab has no paymentLink for it. ' +
    'They got the normal thanks email. Add the Gumroad link, then send it to them by hand.', lead.email);
  return sendTemplate_('ack', lead) && false;
}

function listLeads_() {
  var leads = readLeads_().map(publicLead_);
  leads.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  return { ok: true, leads: leads, tools: readTools_(), stages: STAGES };
}

function updateStage_(p) {
  var lead = findLead_(p.id);
  if (!lead) return { ok: false, error: 'not_found' };
  if (STAGES.indexOf(p.stage) < 0) return { ok: false, error: 'bad_stage' };
  if (lead.stage === p.stage) return { ok: true, lead: publicLead_(lead), emailed: false };

  var now = new Date();
  var emailed = false;
  var warning = '';
  lead.stage = p.stage;
  lead.stageChangedAt = now.toISOString();

  if (p.stage === 'In progress') {
    if (!lead.licenseKey) {
      lead.licenseKey = newLicenseKey_();
      lead.licenseStatus = 'active';
    }
    var tool = toolFor_(lead.tool);
    if (!tool || !tool.copyLink) {
      warning = 'No copy link in the Tools tab for "' + (lead.tool || 'no tool') + '", so the setup email was not sent.';
    } else if (p.sendEmail !== false) {
      emailed = sendTemplate_('in_progress', lead);
    }
  } else if (p.stage === 'Done' && p.sendEmail !== false) {
    emailed = sendTemplate_('done', lead);
  }
  if (emailed) lead.lastEmailAt = now.toISOString();
  lead.notes = stamp_(now) + ' Moved to ' + p.stage + (emailed ? ' (email sent)' : '') +
    (lead.notes ? '\n' + lead.notes : '');
  writeLead_(lead);
  log_('updateStage', lead.id + ' -> ' + p.stage + (warning ? ' | ' + warning : ''));
  return { ok: true, lead: publicLead_(lead), emailed: emailed, warning: warning };
}

function addNote_(p) {
  var lead = findLead_(p.id);
  if (!lead) return { ok: false, error: 'not_found' };
  var text = clean_(p.text, 1000);
  if (!text) return { ok: false, error: 'empty_note' };
  lead.notes = stamp_(new Date()) + ' ' + text + (lead.notes ? '\n' + lead.notes : '');
  writeLead_(lead);
  return { ok: true, lead: publicLead_(lead) };
}

function updateLead_(p) {
  var lead = findLead_(p.id);
  if (!lead) return { ok: false, error: 'not_found' };
  var fields = p.fields || {};
  Object.keys(fields).forEach(function (k) {
    if (EDITABLE_FIELDS.indexOf(k) < 0) return;
    var v = clean_(fields[k], MAX_LEN[k] || 60);
    if (k === 'licenseStatus' && LICENSE_STATUSES.indexOf(v) < 0) return;
    lead[k] = v;
  });
  writeLead_(lead);
  return { ok: true, lead: publicLead_(lead) };
}

/**
 * Gumroad sale -> lead. The Cloudflare function has already confirmed the sale with Gumroad.
 * Matches the lead by email (or creates one), then moves it to In progress, which issues the
 * licence key and emails the copy link.
 */
function recordPayment_(p) {
  var saleId = clean_(p.saleId, 80);
  var email = clean_(p.email, MAX_LEN.email).toLowerCase();
  if (!saleId || !isEmail_(email)) return { ok: false, error: 'bad_sale' };
  var leads = readLeads_();
  if (leads.some(function (l) { return l.saleId === saleId; })) return { ok: true, duplicate: true };

  var tool = toolForPermalink_(clean_(p.product, 80)) || toolFor_(clean_(p.product, 80));
  var now = new Date();
  var lead = leads.filter(function (l) {
    return l.email === email && !l.saleId && (!tool || !l.tool || l.tool === tool.slug);
  })[0];
  if (!lead) {
    lead = {
      id: newId_(), createdAt: now.toISOString(), name: clean_(p.name, MAX_LEN.name) || email.split('@')[0],
      email: email, company: '', niche: '', tool: tool ? tool.slug : '', message: '', source: 'gumroad', page: '',
      stage: 'New', stageChangedAt: now.toISOString(), licenseKey: '', licenseStatus: '', notes: '',
      lastEmailAt: '', reviewAskedAt: '', saleId: '', paidAt: '', amount: '', installedAt: '', marketingConsent: ''
    };
    appendLead_(lead);
    lead = findLead_(lead.id);
  }
  if (!lead.tool && tool) lead.tool = tool.slug;
  lead.saleId = saleId;
  lead.paidAt = now.toISOString();
  lead.amount = clean_(p.amount, 20);
  lead.notes = stamp_(now) + ' Paid ' + (lead.amount || '') + ' (sale ' + saleId + ')' + (lead.notes ? '\n' + lead.notes : '');
  writeLead_(lead);

  var res = updateStage_({ id: lead.id, stage: 'In progress' });
  sendAdmin_('[Paid] ' + lead.name + ' · ' + (lead.tool || 'unknown tool') + (lead.amount ? ' · ' + lead.amount : ''),
    'Payment received from ' + lead.email + '.\n' +
    (res.emailed ? 'The copy link and licence key were emailed automatically.' : 'The setup email was NOT sent: ' + (res.warning || 'check the Templates tab.')) +
    '\n\nDashboard: ' + setting_('DASHBOARD_URL'), lead.email);
  log_('recordPayment', lead.id + ' sale ' + saleId);
  return { ok: true, id: lead.id, emailed: res.emailed };
}

/**
 * Called by a tool copy. Plain check: is this key active?
 * With activate=true (first Install): finds the licence by key, or by the Google account the copy
 * runs under when the key cell is blank, and moves an In progress lead to Done.
 */
function checkLicense_(p) {
  var key = clean_(p.key, 40).toUpperCase();
  var account = clean_(p.accountEmail, MAX_LEN.email).toLowerCase();
  var leads = readLeads_();
  var lead = null;
  if (key) {
    lead = leads.filter(function (l) { return l.licenseKey === key; })[0] || null;
  } else if (p.activate && isEmail_(account)) {
    lead = leads.filter(function (l) {
      return l.email === account && l.licenseStatus === 'active' && (!p.tool || l.tool === p.tool);
    })[0] || null;
  }
  if (!lead) return { ok: true, valid: false };
  var toolOk = !p.tool || !lead.tool || lead.tool === p.tool;
  var valid = lead.licenseStatus === 'active' && toolOk;

  if (valid && p.activate && !lead.installedAt) {
    lead.installedAt = new Date().toISOString();
    writeLead_(lead);
    if (lead.stage === 'In progress') updateStage_({ id: lead.id, stage: 'Done' });
    sendAdmin_('[Installed] ' + lead.name + ' · ' + (lead.tool || ''),
      lead.email + ' installed their copy' + (account ? ' on ' + account : '') + '. Marked Done.', lead.email);
  }
  return { ok: true, valid: valid, status: lead.licenseStatus, key: valid ? lead.licenseKey : '' };
}

/* ------------------------------------------------------------------ */
/* Timed jobs                                                          */
/* ------------------------------------------------------------------ */

function dailyJob() {
  try { refreshMarketingList(); } catch (err) { log_('error', 'marketing list: ' + err.message); }
  var now = new Date();
  var leads = readLeads_();

  var staleHours = Number(setting_('STALE_HOURS')) || 24;
  var stale = leads.filter(function (l) {
    return l.stage === 'New' && now - new Date(l.stageChangedAt) > staleHours * 3600 * 1000;
  });
  if (stale.length) {
    var lines = stale.map(function (l) {
      return '- ' + l.name + ' (' + l.email + '), ' + (l.tool || 'no tool') + ', waiting ' +
        Math.round((now - new Date(l.createdAt)) / 3600000) + 'h';
    });
    sendAdmin_(stale.length + ' lead' + (stale.length > 1 ? 's' : '') + ' waiting for a reply',
      'These leads are still New:\n\n' + lines.join('\n') + '\n\nOpen the dashboard: ' + setting_('DASHBOARD_URL'));
  }

  var reviewDays = Number(setting_('REVIEW_DAYS')) || 7;
  if (setting_('REVIEW_LINK')) {
    leads.forEach(function (l) {
      if (l.stage !== 'Done' || l.reviewAskedAt) return;
      if (now - new Date(l.stageChangedAt) < reviewDays * 86400000) return;
      if (sendTemplate_('review', l)) {
        l.reviewAskedAt = now.toISOString();
        l.lastEmailAt = l.reviewAskedAt;
        writeLead_(l);
      }
    });
  }
  log_('dailyJob', stale.length + ' stale');
}

function mondaySummary() {
  var now = new Date();
  var weekAgo = new Date(now - 7 * 86400000);
  var leads = readLeads_();
  var count = {};
  STAGES.forEach(function (s) { count[s] = 0; });
  leads.forEach(function (l) { count[l.stage] = (count[l.stage] || 0) + 1; });
  var newThisWeek = leads.filter(function (l) { return new Date(l.createdAt) >= weekAgo; });
  var doneThisWeek = leads.filter(function (l) { return l.stage === 'Done' && new Date(l.stageChangedAt) >= weekAgo; });
  var inProgress = leads.filter(function (l) { return l.stage === 'In progress'; });

  var bySource = {};
  newThisWeek.forEach(function (l) { var s = l.source || 'direct'; bySource[s] = (bySource[s] || 0) + 1; });

  var body = [
    'Pipeline today: ' + STAGES.map(function (s) { return s + ' ' + count[s]; }).join(', ') + '.',
    '',
    'Last 7 days: ' + newThisWeek.length + ' new, ' + doneThisWeek.length + ' delivered.',
    '',
    'Where new leads came from:',
    Object.keys(bySource).length ? Object.keys(bySource).map(function (s) { return '- ' + s + ': ' + bySource[s]; }).join('\n') : '- none',
    '',
    'In progress now:',
    inProgress.length ? inProgress.map(function (l) { return '- ' + l.name + ', ' + (l.tool || 'no tool') + ', since ' + l.stageChangedAt.slice(0, 10); }).join('\n') : '- none',
    '',
    'Dashboard: ' + setting_('DASHBOARD_URL')
  ].join('\n');
  sendAdmin_('Monday summary: ' + newThisWeek.length + ' new leads this week', body);
}

/* ------------------------------------------------------------------ */
/* Email                                                               */
/* ------------------------------------------------------------------ */

function leadListUrl_() {
  try { return SpreadsheetApp.getActiveSpreadsheet().getUrl(); } catch (e) { return '-'; }
}

function sendAdminAlert_(lead, existing) {
  // Fixed subject so Gmail filters can catch every form submission.
  var subject = 'LEAD ADDED TO BUSINESS PRODUCT LIST';
  var body = [
    (existing ? 'Repeat lead (already in the list)' : 'New lead') + (/^\[Buy request\]/.test(lead.message) ? ', asked to buy' : ''),
    '',
    'Name: ' + lead.name,
    'Email: ' + lead.email,
    'Company: ' + (lead.company || '-'),
    'Niche: ' + (lead.niche || '-'),
    'Tool: ' + (lead.tool || '-'),
    'Source: ' + (lead.source || 'direct') + (lead.page ? ' (' + lead.page + ')' : ''),
    '',
    'Message:',
    lead.message || '-',
    '',
    'Lead list: ' + leadListUrl_(),
    'Open the dashboard: ' + setting_('DASHBOARD_URL')
  ].join('\n');
  sendAdmin_(subject, body, lead.email, setting_('ADMIN_CC'));
}

function sendAdmin_(subject, body, replyTo, cc) {
  var to = setting_('ADMIN_EMAIL');
  if (!to || MailApp.getRemainingDailyQuota() < 1) return false;
  var opts = { to: to, subject: subject, body: body, name: 'Pocketools Leads' };
  if (cc) opts.cc = cc;
  if (replyTo && isEmail_(replyTo)) opts.replyTo = replyTo;
  MailApp.sendEmail(opts);
  return true;
}

/** Sends a Templates-tab email to the lead. Returns true when sent. */
function sendTemplate_(key, lead) {
  var t = readTemplates_()[key];
  if (!t || !t.enabled) return false;
  if (MailApp.getRemainingDailyQuota() < 2) {
    log_('email', 'quota low, skipped ' + key + ' to ' + lead.email);
    return false;
  }
  var vars = templateVars_(lead);
  var opts = {
    to: lead.email,
    subject: fill_(t.subject, vars),
    body: fill_(t.body, vars),
    name: setting_('SENDER_NAME') || 'Pocketools Business'
  };
  var replyTo = setting_('REPLY_TO');
  if (replyTo) opts.replyTo = replyTo;
  MailApp.sendEmail(opts);
  log_('email', key + ' to ' + lead.email);
  return true;
}

function templateVars_(lead) {
  var tool = toolFor_(lead.tool) || {};
  return {
    name: lead.name,
    firstName: String(lead.name || '').split(' ')[0],
    company: lead.company || 'your business',
    tool: lead.tool || '',
    toolName: tool.name || 'your tool',
    price: tool.price || '',
    copyLink: tool.copyLink || '',
    guideLink: tool.guideLink || '',
    paymentLink: tool.paymentLink || '',
    licenseKey: lead.licenseKey || '',
    bookingLink: setting_('BOOKING_LINK'),
    reviewLink: setting_('REVIEW_LINK'),
    businessName: setting_('BUSINESS_NAME') || 'Pocketools Business',
    senderName: setting_('SENDER_NAME') || 'Pocketools Business'
  };
}

function fill_(text, vars) {
  return String(text || '').replace(/\{\{\s*(\w+)\s*\}\}/g, function (m, k) {
    return vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : '';
  });
}

function touchEmail_(lead) {
  lead.lastEmailAt = new Date().toISOString();
  writeLead_(lead);
}

/* ------------------------------------------------------------------ */
/* Sheet access                                                        */
/* ------------------------------------------------------------------ */

function sheet_(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
}

function readLeads_() {
  var sh = sheet_(SHEETS.LEADS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var values = sh.getRange(2, 1, last - 1, LEAD_COLS.length).getValues();
  return values.map(function (row, i) {
    var o = { _row: i + 2 };
    LEAD_COLS.forEach(function (c, j) { o[c] = cellOut_(row[j]); });
    return o;
  }).filter(function (o) { return o.id; });
}

function findLead_(id) {
  id = String(id || '');
  if (!id) return null;
  return readLeads_().filter(function (l) { return l.id === id; })[0] || null;
}

function appendLead_(lead) {
  sheet_(SHEETS.LEADS).appendRow(LEAD_COLS.map(function (c) { return cellIn_(lead[c]); }));
}

function writeLead_(lead) {
  var row = LEAD_COLS.map(function (c) { return cellIn_(lead[c]); });
  sheet_(SHEETS.LEADS).getRange(lead._row, 1, 1, LEAD_COLS.length).setValues([row]);
}

function publicLead_(l) {
  var o = {};
  LEAD_COLS.forEach(function (c) { o[c] = l[c]; });
  return o;
}

function readTools_() {
  return readTable_(SHEETS.TOOLS).filter(function (t) { return t.slug; });
}

function toolForPermalink_(permalink) {
  if (!permalink) return null;
  return readTools_().filter(function (t) { return t.gumroadPermalink && t.gumroadPermalink === permalink; })[0] || null;
}

function toolFor_(slug) {
  return readTools_().filter(function (t) { return t.slug === slug; })[0] || null;
}

function readTemplates_() {
  var out = {};
  readTable_(SHEETS.TEMPLATES).forEach(function (t) {
    if (!t.key) return;
    out[t.key] = { enabled: String(t.enabled).toUpperCase() !== 'FALSE', subject: t.subject, body: t.body };
  });
  return out;
}

function setting_(key) {
  var cache = setting_._cache;
  if (!cache) {
    cache = {};
    readTable_(SHEETS.SETTINGS).forEach(function (r) { cache[r.key] = r.value; });
    setting_._cache = cache;
  }
  return cache[key] || '';
}

function readTable_(name) {
  var sh = sheet_(name);
  if (!sh || sh.getLastRow() < 2) return [];
  var values = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var head = values[0];
  return values.slice(1).map(function (row) {
    var o = {};
    head.forEach(function (h, i) { o[h] = cellOut_(row[i]); });
    return o;
  });
}

function ensureSheet_(ss, name, header, seedRows) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (seedRows.length) sh.getRange(2, 1, seedRows.length, header.length).setValues(seedRows);
  }
  return sh;
}

function log_(action, detail) {
  var sh = sheet_(SHEETS.LOG);
  if (sh) sh.appendRow([new Date().toISOString(), action, cellIn_(detail)]);
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function clean_(v, max) {
  return String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u0008\u000B-\u001F]/g, '').trim().slice(0, max || 200);
}

/** Stops public form text from being run as a spreadsheet formula. */
function cellIn_(v) {
  var s = v === undefined || v === null ? '' : String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function cellOut_(v) {
  if (v instanceof Date) return v.toISOString();
  var s = v === undefined || v === null ? '' : String(v);
  return s.charAt(0) === "'" ? s.slice(1) : s;
}

function isEmail_(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || ''));
}

function stamp_(d) {
  return '[' + d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC]';
}

function randomChars_(n, alphabet) {
  var out = '';
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid());
  for (var i = 0; out.length < n; i++) {
    if (i >= bytes.length) {
      bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid());
      i = 0;
    }
    out += alphabet.charAt((bytes[i] + 256) % alphabet.length);
  }
  return out;
}

function newId_() {
  return 'L' + new Date().getTime().toString(36).toUpperCase() + randomChars_(4, 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
}

function newLicenseKey_() {
  var a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return 'PT-' + randomChars_(4, a) + '-' + randomChars_(4, a) + '-' + randomChars_(4, a);
}

function newSecret_() {
  return randomChars_(40, 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789');
}

/* ------------------------------------------------------------------ */
/* Starting content (edit it in the Sheet, not here)                   */
/* ------------------------------------------------------------------ */

function seedTools_() {
  return [
    ['owner-tenant-portal', 'Owner & Tenant Portal', '$100', '', '', '', ''],
    ['job-portal', 'Job Portal', '$100', '', '', '', ''],
    ['document-collector', 'Document Collector', '$100', '', '', '', ''],
    ['rent-repairs', 'Rent & Repairs Portal', '$100', '', '', '', ''],
    ['job-cards', 'Job Cards', '$100', '', '', '', '']
  ];
}

function seedSettings_() {
  var me = '';
  try { me = Session.getEffectiveUser().getEmail(); } catch (e) { /* not available in tests */ }
  return [
    ['ADMIN_EMAIL', me, 'Where new-lead alerts and summaries go'],
    ['ADMIN_CC', '', 'Also copied on every new-lead email (comma-separated)'],
    ['SENDER_NAME', 'Fahim at Pocketools', 'The "from" name on emails to leads'],
    ['REPLY_TO', me, 'Where lead replies go'],
    ['BUSINESS_NAME', 'Pocketools Business', 'Used in email templates'],
    ['DASHBOARD_URL', 'https://business.getpocketools.com/admin/', 'Linked in alert emails'],
    ['BOOKING_LINK', '', 'Your call booking page'],
    ['REVIEW_LINK', '', 'Where clients leave a review. Blank = no review emails'],
    ['STALE_HOURS', '24', 'Remind me about New leads older than this'],
    ['REVIEW_DAYS', '7', 'Days after Done before the review request']
  ];
}

function seedTemplates_() {
  return [
    ['buy', 'TRUE', 'Your {{toolName}} checkout link',
      'Hi {{firstName}},\n\nThanks for choosing {{toolName}}. Here is your secure checkout link ({{price}}, one-time, no monthly fees):\n{{paymentLink}}\n\nPayment is handled by Gumroad. As soon as it goes through, you will get a second email with your copy link, your licence key and the setup steps.\n\nWant it set up for you instead? Just reply to this email.\n\n{{senderName}}\n{{businessName}}'],
    ['ack', 'TRUE', 'Thanks, {{firstName}}. Here is what happens next',
      'Hi {{firstName}},\n\nThanks for your interest in {{toolName}}. I have your message and I will reply personally within one working day.\n\nIf you would like to talk it through, you can book a 15-minute call here: {{bookingLink}}\n\n{{senderName}}\n{{businessName}}'],
    ['in_progress', 'TRUE', 'Your {{toolName}} setup: step 1',
      'Hi {{firstName}},\n\nGreat to be working with you. Here is how we get {{toolName}} running for {{company}}:\n\n1. Open this link and click "Make a copy". The copy goes into your own Google Drive:\n{{copyLink}}\n\n2. In your copy, open the Settings tab and fill in your business name, logo link and brand colors.\n\n3. Paste this licence key into the LICENSE_KEY cell:\n{{licenseKey}}\n\n4. Click Pocketools > Install in your copy and approve the Google permission screen.\n\nThat is it. You will get a confirmation email as soon as your copy is installed. If you get stuck, just reply to this email.\n\n{{senderName}}'],
    ['done', 'TRUE', '{{toolName}} is live for {{company}}',
      'Hi {{firstName}},\n\nYour {{toolName}} is set up and ready. Your guide is here: {{guideLink}}\n\nYour licence key, in case you need it: {{licenseKey}}\n\nIf anything looks off, just reply to this email.\n\n{{senderName}}'],
    ['review', 'TRUE', 'Quick favour, {{firstName}}?',
      'Hi {{firstName}},\n\nI hope {{toolName}} is saving you some time. If it has been useful, a short review would help other small businesses find it:\n{{reviewLink}}\n\nThank you,\n{{senderName}}']
  ];
}
