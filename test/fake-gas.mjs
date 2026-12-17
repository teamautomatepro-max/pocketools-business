// Minimal in-memory stand-ins for the Apps Script services Code.gs uses.
import vm from 'node:vm';
import fs from 'node:fs';
import crypto from 'node:crypto';

class Range {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = this.sheet.rows[this.r - 1 + i] || [];
      out.push(Array.from({ length: this.nc }, (_, j) => (row[this.c - 1 + j] ?? '')));
    }
    return out;
  }
  setValues(vals) {
    vals.forEach((v, i) => {
      const idx = this.r - 1 + i;
      this.sheet.rows[idx] = this.sheet.rows[idx] || [];
      v.forEach((x, j) => { this.sheet.rows[idx][this.c - 1 + j] = x; });
    });
    return this;
  }
  setFontWeight() { return this; }
}

class Sheet {
  constructor(name) { this.name = name; this.rows = []; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return Math.max(0, ...this.rows.map((r) => r.length)); }
  getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
  appendRow(row) { this.rows.push(row.slice()); }
  setFrozenRows() {}
  clearContents() { this.rows = []; return this; }
}

export function makeGas({ adminEmail = 'owner@example.com' } = {}) {
  const sheets = {};
  const sent = [];
  const props = {};
  const triggers = [];
  const ss = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => (sheets[n] = new Sheet(n)),
  };
  const ctx = {
    console,
    Date, JSON, Math, String, Number, Array, Object, RegExp,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, getUi: () => { throw new Error('no ui'); } },
    MailApp: { sendEmail: (o) => sent.push(o), getRemainingDailyQuota: () => 100 },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (s) => ({ content: s, setMimeType() { return this; } }),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      getUuid: () => crypto.randomUUID(),
      computeDigest: (alg, s) => Array.from(crypto.createHash('sha256').update(s).digest()).map((b) => (b > 127 ? b - 256 : b)),
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => adminEmail }) },
    ScriptApp: {
      WeekDay: { MONDAY: 'MONDAY' },
      getProjectTriggers: () => triggers,
      deleteTrigger: () => {},
      newTrigger: (fn) => {
        const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, onWeekDay: () => b, create: () => triggers.push({ getHandlerFunction: () => fn }) };
        return b;
      },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL('../apps-script/leads/Code.gs', import.meta.url), 'utf8'), ctx);

  function post(body) {
    ctx.setting_._cache = null;
    const out = ctx.doPost({ postData: { contents: JSON.stringify({ secret: props.LEADS_SHARED_SECRET, ...body }) } });
    return JSON.parse(out.content);
  }
  function setTool(slug, fields) {
    const sh = sheets.Tools;
    const head = sh.rows[0];
    const row = sh.rows.find((r, i) => i > 0 && r[0] === slug);
    Object.entries(fields).forEach(([k, v]) => { row[head.indexOf(k)] = v; });
  }
  function setSetting(key, value) {
    const row = sheets.Settings.rows.find((r) => r[0] === key);
    row[1] = value;
  }
  return { ctx, sheets, sent, props, triggers, post, setTool, setSetting };
}
