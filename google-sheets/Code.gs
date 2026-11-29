/**
 * Google Sheets copy of the RSVPs.
 *
 * Supabase calls this web app on every new or deleted RSVP (see the
 * "Google Sheets copy" section of supabase/schema.sql). New RSVPs are appended;
 * deleted ones are removed by id. Columns after F are yours: add notes etc. –
 * they are never overwritten.
 *
 * It also sends the table-number emails from this Google account when
 * Supabase posts a TABLE_EMAILS request (a button on seating.html),
 * and logs every email in the "שליחת מיילים" tab.
 *
 * Setup: see google-sheets/README.md.
 */

const SHEET_NAME = 'אישורי הגעה';
const HEADERS = ['מזהה', 'שם מלא', 'טלפון', 'מספר אורחים', 'תאריך אישור', 'אימייל'];
const MAIL_SHEET_NAME = 'שליחת מיילים';
const MAIL_HEADERS = ['זמן', 'שם', 'אימייל', 'שולחן', 'תוצאה'];
const MAIL_SUBJECT = 'מספר השולחן שלכם · בר מצווה פלג';
const MAIL_SENDER_NAME = 'משפחת חביון';

/** Run once from the editor (▶ Run) to create the sheets and grant permissions. */
function setup() {
  getSheet();
  getMailSheet();
  MailApp.getRemainingDailyQuota(); // asks for the "send email" permission
}

/**
 * Run from the editor to start over: clears the data rows of both tabs (the
 * headers stay) and forgets which table emails were already sent. Supabase
 * is not touched – clear it separately.
 */
function resetData() {
  [getSheet(), getMailSheet()].forEach(function (sheet) {
    const last = sheet.getLastRow();
    if (last > 1) {
      // Sheets refuses to delete every non-frozen row, so keep one empty row.
      sheet.insertRowAfter(last);
      sheet.deleteRows(2, last - 1);
    }
  });
  const props = PropertiesService.getScriptProperties();
  Object.keys(props.getProperties()).forEach(function (key) {
    if (key.indexOf('sent_') === 0) props.deleteProperty(key);
  });
}

/** Called by Supabase – not meant to be run from the editor. */
function doPost(e) {
  if (!e || !e.postData) {
    throw new Error('doPost runs only when Supabase calls the web app. To set up, run "setup" instead.');
  }
  const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!secret || e.parameter.secret !== secret) {
    return json({ ok: false, error: 'unauthorized' });
  }

  const payload = JSON.parse(e.postData.contents);
  if (payload.type === 'TABLE_EMAILS') {
    return json(sendTableEmails(payload.recipients || [], payload.test === true));
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getSheet();
    if (payload.type === 'INSERT' && payload.record) {
      const r = payload.record;
      if (findRow(sheet, r.id) === -1) {
        sheet.appendRow([r.id, r.full_name, formatPhone(r.phone), r.guest_count, new Date(r.created_at), r.email || '']);
      }
    } else if (payload.type === 'DELETE' && payload.old_record) {
      const row = findRow(sheet, payload.old_record.id);
      if (row !== -1) sheet.deleteRow(row);
    }
    return json({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function getSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  // (Re)write the header while the sheet has no data rows yet.
  if (sheet.getLastRow() <= 1) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.getRange('A:A').setNumberFormat('0');
    sheet.getRange('C:C').setNumberFormat('@'); // keep the leading 0 of phone numbers
    sheet.getRange('D:D').setNumberFormat('0');
    sheet.getRange('E:E').setNumberFormat('dd/MM/yyyy HH:mm');
    sheet.setRightToLeft(true);
  }
  // Sheets created before the email column was added.
  if (sheet.getRange(1, HEADERS.length).getValue() === '') {
    sheet.getRange(1, HEADERS.length).setValue(HEADERS[HEADERS.length - 1]).setFontWeight('bold');
  }
  return sheet;
}

function getMailSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(MAIL_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(MAIL_SHEET_NAME);
    sheet.getRange(1, 1, 1, MAIL_HEADERS.length).setValues([MAIL_HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.getRange('A:A').setNumberFormat('dd/MM/yyyy HH:mm:ss');
    sheet.setRightToLeft(true);
  }
  return sheet;
}

/**
 * Sends each recipient an email with their table number. Real sends are
 * remembered per RSVP and table, so sending again only reaches people who
 * haven't got one yet or whose table changed. Test emails are always sent.
 */
function sendTableEmails(recipients, isTest) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const props = PropertiesService.getScriptProperties();
    const log = getMailSheet();
    const counts = { sent: 0, skipped: 0, failed: 0 };
    recipients.forEach(function (r) {
      const key = 'sent_' + r.id;
      if (!isTest && props.getProperty(key) === String(r.table_number)) {
        counts.skipped++;
        return;
      }
      let status;
      if (MailApp.getRemainingDailyQuota() < 1) {
        status = 'נכשל: נגמרה מכסת המיילים היומית של Gmail';
        counts.failed++;
      } else {
        try {
          MailApp.sendEmail({
            to: r.email,
            subject: (isTest ? '[בדיקה] ' : '') + MAIL_SUBJECT,
            name: MAIL_SENDER_NAME,
            body: mailText(r),
            htmlBody: mailHtml(r),
          });
          if (!isTest) props.setProperty(key, String(r.table_number));
          status = isTest ? 'נשלח (בדיקה)' : 'נשלח';
          counts.sent++;
        } catch (err) {
          status = 'נכשל: ' + err.message;
          counts.failed++;
        }
      }
      log.appendRow([new Date(), r.full_name, r.email, r.table_number, status]);
    });
    return { ok: true, sent: counts.sent, skipped: counts.skipped, failed: counts.failed };
  } finally {
    lock.releaseLock();
  }
}

function mailText(r) {
  return 'שלום ' + r.full_name + ',\n\n' +
    'מחכים לראותכם היום בבר המצווה של פלג!\n' +
    'מספר השולחן שלכם: ' + r.table_number + '\n\n' +
    'בית סמואלי, פרדס משותף 94, רעננה · 10:00\n\n' +
    MAIL_SENDER_NAME;
}

function mailHtml(r) {
  return '<div dir="rtl" style="font-family:Arial,sans-serif;text-align:center;color:#0f172a;max-width:420px;margin:0 auto;padding:24px">' +
    '<p style="font-size:18px;margin:0 0 8px">שלום ' + escapeHtml(r.full_name) + ',</p>' +
    '<p style="font-size:16px;margin:0 0 20px">מחכים לראותכם היום בבר המצווה של פלג!</p>' +
    '<p style="font-size:15px;color:#64748b;margin:0">מספר השולחן שלכם</p>' +
    '<p style="font-size:64px;font-weight:800;color:#1d4ed8;margin:0 0 20px;line-height:1.1">' +
      escapeHtml(String(r.table_number)) + '</p>' +
    '<p style="font-size:14px;color:#64748b;margin:0 0 20px">בית סמואלי, פרדס משותף 94, רעננה · 10:00</p>' +
    '<p style="font-size:16px;margin:0">' + MAIL_SENDER_NAME + ' 💙</p>' +
    '</div>';
}

// Guest names are untrusted: escape them before putting them in HTML.
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// 0501234567 → 050-1234567; empty for older RSVPs that have no phone.
function formatPhone(p) {
  if (!p) return '';
  return /^05\d{8}$/.test(p) ? p.slice(0, 3) + '-' + p.slice(3) : p;
}

/** Returns the 1-based row number holding this RSVP id, or -1. */
function findRow(sheet, id) {
  const last = sheet.getLastRow();
  if (last < 2) return -1;
  const ids = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) return i + 2;
  }
  return -1;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
