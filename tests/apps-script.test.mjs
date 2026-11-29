// Runs google-sheets/Code.gs in a Node VM with in-memory fakes of the Google
// services it uses (SpreadsheetApp, PropertiesService, MailApp, …).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../google-sheets/Code.gs', import.meta.url), 'utf8');
const SECRET = 'test-secret';

// ---------- Fakes ----------
class FakeRange {
  constructor(sheet, row, col, numRows = 1, numCols = 1) {
    Object.assign(this, { sheet, row, col, numRows, numCols });
  }
  setValues(values) {
    values.forEach((r, i) => r.forEach((v, j) => this.sheet.set(this.row + i, this.col + j, v)));
    return this;
  }
  setValue(v) { this.sheet.set(this.row, this.col, v); return this; }
  getValue() { return this.sheet.get(this.row, this.col); }
  getValues() {
    return Array.from({ length: this.numRows }, (_, i) =>
      Array.from({ length: this.numCols }, (_, j) => this.sheet.get(this.row + i, this.col + j)));
  }
  setFontWeight() { return this; }
  setNumberFormat() { return this; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.rows = []; this.maxRows = 1000; }
  set(r, c, v) {
    while (this.rows.length < r) this.rows.push([]);
    this.rows[r - 1][c - 1] = v;
  }
  get(r, c) { return this.rows[r - 1]?.[c - 1] ?? ''; }
  getLastRow() {
    for (let i = this.rows.length; i > 0; i--) {
      if (this.rows[i - 1].some((v) => v !== '' && v !== undefined)) return i;
    }
    return 0;
  }
  getRange(a, b, c, d) {
    return typeof a === 'string' ? new FakeRange(this, 1, 1) : new FakeRange(this, a, b, c, d);
  }
  appendRow(values) { this.rows.splice(this.getLastRow(), 0, [...values]); }
  deleteRow(n) { this.rows.splice(n - 1, 1); }
  deleteRows(start, count) {
    if (count >= this.maxRows - 1) throw new Error('cannot delete all non-frozen rows');
    this.rows.splice(start - 1, count);
  }
  insertRowAfter() { this.maxRows += 1; }
  setFrozenRows() {}
  setRightToLeft() {}
  dataRows() { return this.rows.slice(1, this.getLastRow()); }
}

function makeEnv({ quota = 100, sendError = null } = {}) {
  const sheets = new Map();
  const props = new Map([['SECRET', SECRET]]);
  const sent = [];
  let remaining = quota;
  const ctx = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (n) => sheets.get(n) ?? null,
        insertSheet: (n) => { const s = new FakeSheet(n); sheets.set(n, s); return s; },
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => { props.set(k, String(v)); },
        deleteProperty: (k) => { props.delete(k); },
        getProperties: () => Object.fromEntries(props),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    MailApp: {
      getRemainingDailyQuota: () => remaining,
      sendEmail: (msg) => {
        if (sendError) throw new Error(sendError);
        remaining -= 1;
        sent.push(msg);
      },
    },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => ({ setMimeType: () => ({ text }) }),
    },
  };
  vm.createContext(ctx);
  const gs = vm.runInContext(`${code}\n;({ doPost, setup, resetData, escapeHtml, formatPhone, mailHtml, mailText })`, ctx);
  const post = (payload, secret = SECRET) =>
    JSON.parse(gs.doPost({ parameter: { secret }, postData: { contents: JSON.stringify(payload) } }).text);  return { gs, post, sheets, props, sent };
}

const rsvp = (over = {}) => ({
  id: 1, full_name: 'משפחת כהן', phone: '0501234567', email: 'cohen@example.com',
  guest_count: 3, created_at: '2026-11-29T10:00:00Z', ...over,
});
const recipient = (over = {}) => ({
  id: 1, full_name: 'משפחת כהן', email: 'cohen@example.com', guest_count: 3, table_number: 4, ...over,
});

// ---------- Sheets sync ----------
test('doPost rejects a wrong or missing secret', () => {
  const { post, sheets } = makeEnv();
  assert.deepEqual(post({ type: 'INSERT', record: rsvp() }, 'wrong'), { ok: false, error: 'unauthorized' });
  assert.deepEqual(post({ type: 'INSERT', record: rsvp() }, ''), { ok: false, error: 'unauthorized' });
  assert.deepEqual(post({ type: 'TABLE_EMAILS', recipients: [recipient()] }, 'wrong'), { ok: false, error: 'unauthorized' });
  assert.equal(sheets.size, 0);
});

test('doPost refuses everything while no SECRET is configured', () => {
  const { post, props } = makeEnv();
  props.delete('SECRET');
  assert.deepEqual(post({ type: 'INSERT', record: rsvp() }, ''), { ok: false, error: 'unauthorized' });
  assert.deepEqual(post({ type: 'INSERT', record: rsvp() }, 'null'), { ok: false, error: 'unauthorized' });
});

test('doPost throws a helpful error when run from the editor', () => {
  const { gs } = makeEnv();
  assert.throws(() => gs.doPost(), /run "setup"/);
});

test('INSERT appends a row with formatted phone and email', () => {
  const { post, sheets } = makeEnv();
  assert.deepEqual(post({ type: 'INSERT', record: rsvp() }), { ok: true });
  const sheet = sheets.get('אישורי הגעה');
  assert.deepEqual(sheet.rows[0], ['מזהה', 'שם מלא', 'טלפון', 'מספר אורחים', 'תאריך אישור', 'אימייל']);
  const [row] = sheet.dataRows();
  assert.equal(row[0], 1);
  assert.equal(row[1], 'משפחת כהן');
  assert.equal(row[2], '050-1234567');
  assert.equal(row[3], 3);
  assert.ok(row[4] instanceof Date || Object.prototype.toString.call(row[4]) === '[object Date]');
  assert.equal(row[5], 'cohen@example.com');
});

test('INSERT of an existing id is ignored (retries are safe)', () => {
  const { post, sheets } = makeEnv();
  post({ type: 'INSERT', record: rsvp() });
  post({ type: 'INSERT', record: rsvp() });
  assert.equal(sheets.get('אישורי הגעה').dataRows().length, 1);
});

test('INSERT of an old RSVP without phone or email leaves those cells empty', () => {
  const { post, sheets } = makeEnv();
  post({ type: 'INSERT', record: rsvp({ phone: null, email: null }) });
  const [row] = sheets.get('אישורי הגעה').dataRows();
  assert.equal(row[2], '');
  assert.equal(row[5], '');
});

test('DELETE removes the matching row only', () => {
  const { post, sheets } = makeEnv();
  post({ type: 'INSERT', record: rsvp({ id: 1 }) });
  post({ type: 'INSERT', record: rsvp({ id: 2, full_name: 'משפחת לוי' }) });
  post({ type: 'DELETE', old_record: { id: 1 } });
  const rows = sheets.get('אישורי הגעה').dataRows();
  assert.deepEqual(rows.map((r) => r[0]), [2]);
  post({ type: 'DELETE', old_record: { id: 99 } }); // unknown id: no-op
  assert.equal(sheets.get('אישורי הגעה').dataRows().length, 1);
});

test('getSheet adds the email header to a sheet made before it existed', () => {
  const { gs, post, sheets } = makeEnv();
  gs.setup();
  const sheet = sheets.get('אישורי הגעה');
  sheet.rows = [['מזהה', 'שם מלא', 'טלפון', 'מספר אורחים', 'תאריך אישור'], [5, 'x', '', 1, new Date()]];
  post({ type: 'INSERT', record: rsvp({ id: 6 }) });
  assert.equal(sheet.rows[0][5], 'אימייל');
});

test('setup creates both tabs', () => {
  const { gs, sheets } = makeEnv();
  gs.setup();
  assert.deepEqual([...sheets.keys()].sort(), ['אישורי הגעה', 'שליחת מיילים'].sort());
  assert.deepEqual(sheets.get('שליחת מיילים').rows[0], ['זמן', 'שם', 'אימייל', 'שולחן', 'תוצאה']);
});

// ---------- Table emails ----------
test('TABLE_EMAILS sends one email per recipient and logs it', () => {
  const { post, sent, sheets } = makeEnv();
  const res = post({ type: 'TABLE_EMAILS', test: false, recipients: [recipient(), recipient({ id: 2, email: 'levi@example.com', table_number: 7 })] });
  assert.deepEqual(res, { ok: true, sent: 2, skipped: 0, failed: 0 });
  assert.deepEqual(sent.map((m) => m.to), ['cohen@example.com', 'levi@example.com']);
  assert.equal(sent[0].subject, 'מספר השולחן שלכם · בר מצווה פלג');
  assert.equal(sent[0].name, 'משפחת חביון');
  assert.match(sent[0].htmlBody, /dir="rtl"/);
  assert.match(sent[0].htmlBody, />4</);
  assert.match(sent[0].body, /מספר השולחן שלכם: 4/);
  const log = sheets.get('שליחת מיילים').dataRows();
  assert.equal(log.length, 2);
  assert.deepEqual(log[1].slice(1), ['משפחת כהן', 'levi@example.com', 7, 'נשלח']);
});

test('TABLE_EMAILS does not re-send the same table, but does when it changed', () => {
  const { post, sent } = makeEnv();
  post({ type: 'TABLE_EMAILS', recipients: [recipient()] });
  assert.deepEqual(post({ type: 'TABLE_EMAILS', recipients: [recipient()] }), { ok: true, sent: 0, skipped: 1, failed: 0 });
  assert.deepEqual(post({ type: 'TABLE_EMAILS', recipients: [recipient({ table_number: 9 })] }), { ok: true, sent: 1, skipped: 0, failed: 0 });
  assert.equal(sent.length, 2);
});

test('test emails are always sent, marked, and not remembered', () => {
  const { post, sent, props, sheets } = makeEnv();
  post({ type: 'TABLE_EMAILS', test: true, recipients: [recipient()] });
  post({ type: 'TABLE_EMAILS', test: true, recipients: [recipient()] });
  assert.equal(sent.length, 2);
  assert.match(sent[0].subject, /^\[בדיקה\] /);
  assert.equal(props.has('sent_1'), false);
  assert.equal(sheets.get('שליחת מיילים').dataRows()[0][4], 'נשלח (בדיקה)');
  // A real send afterwards still goes out.
  assert.equal(post({ type: 'TABLE_EMAILS', recipients: [recipient()] }).sent, 1);
});

test('stops sending when the Gmail daily quota runs out', () => {
  const { post, sent, sheets } = makeEnv({ quota: 1 });
  const res = post({ type: 'TABLE_EMAILS', recipients: [recipient(), recipient({ id: 2 })] });
  assert.deepEqual(res, { ok: true, sent: 1, skipped: 0, failed: 1 });
  assert.equal(sent.length, 1);
  assert.match(sheets.get('שליחת מיילים').dataRows()[1][4], /מכסת/);
});

test('a failed send is logged and can be retried later', () => {
  const env = makeEnv({ sendError: 'Invalid email' });
  const res = env.post({ type: 'TABLE_EMAILS', recipients: [recipient()] });
  assert.deepEqual(res, { ok: true, sent: 0, skipped: 0, failed: 1 });
  assert.equal(env.sheets.get('שליחת מיילים').dataRows()[0][4], 'נכשל: Invalid email');
  assert.equal(env.props.has('sent_1'), false);
});

test('guest names are HTML-escaped in the email', () => {
  const { gs } = makeEnv();
  const html = gs.mailHtml(recipient({ full_name: '<img src=x onerror=alert(1)> & "co"' }));
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;co&quot;/);
  assert.equal(gs.escapeHtml(`'`), '&#39;');
});

test('TABLE_EMAILS with no recipients sends nothing', () => {
  const { post, sent } = makeEnv();
  assert.deepEqual(post({ type: 'TABLE_EMAILS', recipients: [] }), { ok: true, sent: 0, skipped: 0, failed: 0 });
  assert.equal(sent.length, 0);
});

// ---------- Reset ----------
test('resetData clears both tabs and the sent memory but keeps headers and SECRET', () => {
  const { gs, post, sheets, props } = makeEnv();
  post({ type: 'INSERT', record: rsvp({ id: 1 }) });
  post({ type: 'INSERT', record: rsvp({ id: 2 }) });
  post({ type: 'TABLE_EMAILS', recipients: [recipient()] });
  assert.equal(props.get('sent_1'), '4');

  gs.resetData();
  assert.equal(sheets.get('אישורי הגעה').dataRows().length, 0);
  assert.equal(sheets.get('שליחת מיילים').dataRows().length, 0);
  assert.equal(sheets.get('אישורי הגעה').rows[0][0], 'מזהה');
  assert.equal(props.has('sent_1'), false);
  assert.equal(props.get('SECRET'), SECRET);
});

test('resetData works when the data fills every row of the sheet', () => {
  const { gs, post, sheets } = makeEnv();
  post({ type: 'INSERT', record: rsvp({ id: 1 }) });
  post({ type: 'INSERT', record: rsvp({ id: 2 }) });
  sheets.get('אישורי הגעה').maxRows = 3; // header + 2 data rows, nothing spare
  assert.doesNotThrow(() => gs.resetData());
  assert.equal(sheets.get('אישורי הגעה').dataRows().length, 0);
});

test('resetData on empty tabs is a no-op', () => {
  const { gs, sheets } = makeEnv();
  gs.resetData();
  assert.equal(sheets.get('אישורי הגעה').dataRows().length, 0);
});

test('formatPhone in the script matches the site', () => {
  const { gs } = makeEnv();
  assert.equal(gs.formatPhone('0501234567'), '050-1234567');
  assert.equal(gs.formatPhone(null), '');
  assert.equal(gs.formatPhone('+14155552671'), '+14155552671');
});
