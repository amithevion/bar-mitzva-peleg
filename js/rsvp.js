import { supabase, isConfigured } from './db.js';

const MAX_GUESTS = 12;

const form = document.getElementById('rsvp-form');
const nameInput = document.getElementById('full-name');
const phoneInput = document.getElementById('phone');
const emailInput = document.getElementById('email');
const countSelect = document.getElementById('guest-count');
const errorEl = document.getElementById('form-error');
const submitBtn = form.querySelector('button[type="submit"]');
const thanks = document.getElementById('thanks');

for (let i = 1; i <= MAX_GUESTS; i++) {
  countSelect.add(new Option(i === 1 ? 'אורח/ת אחד/ת' : `${i} אורחים`, i));
}
countSelect.value = '1';

// Returns the phone as 05XXXXXXXX (Israeli) or +<digits> (abroad), or null if invalid.
// Must match the rsvps_phone_format check in supabase/schema.sql.
function normalizePhone(raw) {
  let p = raw.replace(/[\s\-().]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (p.startsWith('+972')) p = '0' + p.slice(4);
  if (/^0\d{8,9}$/.test(p)) return p;
  if (/^\+\d{8,15}$/.test(p)) return p;
  return null;
}

// Returns the email trimmed and lowercased, or null if invalid.
// Must match the rsvps_email_format check in supabase/schema.sql.
function normalizeEmail(raw) {
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

function showError(msg) {
  errorEl.textContent = msg;
  errorEl.hidden = false;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorEl.hidden = true;

  const fullName = nameInput.value.trim().replace(/\s+/g, ' ');
  const guestCount = Number(countSelect.value);

  if (fullName.length < 2) {
    showError('נא להזין שם מלא');
    nameInput.focus();
    return;
  }
  const phone = normalizePhone(phoneInput.value);
  if (!phone) {
    showError('נא להזין מספר טלפון תקין, לדוגמה 050-1234567');
    phoneInput.focus();
    return;
  }
  const email = normalizeEmail(emailInput.value);
  if (!email) {
    showError('נא להזין כתובת אימייל תקינה, לדוגמה name@example.com');
    emailInput.focus();
    return;
  }
  if (!isConfigured) {
    showError('המערכת עדיין לא הוגדרה (חסרים פרטי Supabase ב-js/config.js)');
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = 'שולח…';

  const { error } = await supabase
    .from('rsvps')
    .insert({ full_name: fullName, phone, email, guest_count: guestCount });

  if (error) {
    console.error(error);
    showError('משהו השתבש, נסו שוב בעוד רגע');
    submitBtn.disabled = false;
    submitBtn.textContent = 'אישור הגעה';
    return;
  }

  document.getElementById('thanks-name').textContent = fullName;
  document.getElementById('thanks-email').textContent = email;
  document.getElementById('thanks-text').textContent =
    guestCount === 1 ? 'אישרת הגעה של אורח/ת אחד/ת' : `אישרתם הגעה של ${guestCount} אורחים`;
  form.hidden = true;
  thanks.hidden = false;
  thanks.focus();
});
