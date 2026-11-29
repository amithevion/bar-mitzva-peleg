// Input normalization shared by the pages. No DOM or Supabase here, so it can
// be unit-tested in Node (tests/validation.test.mjs).

// Returns the phone as 05XXXXXXXX (Israeli) or +<digits> (abroad), or null if invalid.
// Must match the rsvps_phone_format check in supabase/schema.sql.
export function normalizePhone(raw) {
  let p = String(raw ?? '').replace(/[\s\-().]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (p.startsWith('+972')) p = '0' + p.slice(4);
  if (/^0\d{8,9}$/.test(p)) return p;
  if (/^\+\d{8,15}$/.test(p)) return p;
  return null;
}

// Returns the email trimmed and lowercased, or null if invalid.
// Must match the rsvps_email_format check in supabase/schema.sql.
export function normalizeEmail(raw) {
  const e = String(raw ?? '').trim().toLowerCase();
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

// 0501234567 → 050-1234567; other formats are shown as stored.
export function formatPhone(p) {
  return /^05\d{8}$/.test(p) ? `${p.slice(0, 3)}-${p.slice(3)}` : p;
}
