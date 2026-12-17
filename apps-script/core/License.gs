/**
 * Pocketools core library: licence checks for every tool.
 * Lives in the shared library; each tool library calls PtCore.requireLicense(toolSlug).
 *
 * - The key is read from the client's Settings tab (LICENSE_KEY).
 * - A good answer is cached for 24 hours, so the site is asked at most once a day.
 * - If the site cannot be reached, a copy that was valid in the last 7 days keeps working
 *   (no lock-outs because of a network blip).
 */
var PT_LICENSE_URL = 'https://business.getpocketools.com/api/license';

function readSetting(key) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Settings');
  if (!sh) return '';
  var rows = sh.getDataRange().getValues();
  for (var i = 0; i < rows.length; i++) if (rows[i][0] === key) return String(rows[i][1] || '').trim();
  return '';
}

function writeSetting(key, value) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Settings');
  var rows = sh.getDataRange().getValues();
  for (var i = 0; i < rows.length; i++) {
    if (rows[i][0] === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  }
  sh.appendRow([key, value, '']);
}

/** First run of Install: activates the copy (by key, or by this Google account's email). */
function activateLicense(toolSlug) {
  var res = askLicense_({ key: readSetting('LICENSE_KEY'), tool: toolSlug, activate: true, accountEmail: Session.getEffectiveUser().getEmail() });
  if (res && res.valid) {
    if (res.key && !readSetting('LICENSE_KEY')) writeSetting('LICENSE_KEY', res.key);
    remember_(true);
    return true;
  }
  return false;
}

/** Every page load: true when this copy is licensed. */
function isLicensed(toolSlug) {
  var props = PropertiesService.getDocumentProperties();
  var last = Number(props.getProperty('PT_LIC_OK_AT') || 0);
  var now = Date.now();
  if (now - last < 24 * 3600 * 1000) return true;
  var res = askLicense_({ key: readSetting('LICENSE_KEY'), tool: toolSlug });
  if (res === null) return now - last < 7 * 24 * 3600 * 1000; // site unreachable: grace period
  remember_(res.valid);
  return res.valid;
}

function requireLicense(toolSlug) {
  if (!isLicensed(toolSlug)) {
    throw new Error('This copy is not licensed. Check LICENSE_KEY in the Settings tab, or reply to your setup email.');
  }
}

function askLicense_(body) {
  try {
    var r = UrlFetchApp.fetch(PT_LICENSE_URL, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true
    });
    if (r.getResponseCode() !== 200) return null;
    var j = JSON.parse(r.getContentText());
    return j.ok ? j : null;
  } catch (e) {
    return null;
  }
}

function remember_(ok) {
  PropertiesService.getDocumentProperties().setProperty('PT_LIC_OK_AT', ok ? String(Date.now()) : '0');
}

/**
 * Branding from the Settings tab, for every web app page.
 * Blank logo -> the business name is shown. Bad hex -> default colour.
 */
function branding(defaults) {
  defaults = defaults || {};
  var cache = CacheService.getDocumentCache();
  var hit = cache.get('pt_brand');
  if (hit) return JSON.parse(hit);
  var hex = function (v, d) { return /^#[0-9a-fA-F]{6}$/.test(v) ? v : d; };
  var b = {
    name: readSetting('BUSINESS_NAME') || defaults.name || 'Your Business',
    tagline: readSetting('TAGLINE') || '',
    logoUrl: driveImageUrl_(readSetting('LOGO_URL')),
    brandColor: hex(readSetting('BRAND_COLOR'), defaults.brandColor || '#0E1A2B'),
    accentColor: hex(readSetting('ACCENT_COLOR'), defaults.accentColor || '#EA3639'),
    replyTo: readSetting('REPLY_TO_EMAIL')
  };
  cache.put('pt_brand', JSON.stringify(b), 300);
  return b;
}

/** Turns a Google Drive share link into a link an <img> can show. Other https links pass through. */
function driveImageUrl_(url) {
  url = String(url || '').trim();
  if (!/^https:\/\//.test(url)) return '';
  var m = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{20,})/);
  return m ? 'https://lh3.googleusercontent.com/d/' + m[1] : url;
}
