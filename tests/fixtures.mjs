// Input cases shared by the JS validation tests and the DB tests, so the
// browser checks (js/validation.js) and the DB checks (supabase/schema.sql)
// are proven to agree.

// [raw input, normalized value]
export const validPhones = [
  ['0501234567', '0501234567'],
  ['050-1234567', '0501234567'],
  ['050 123 4567', '0501234567'],
  ['(050) 123-4567', '0501234567'],
  ['+972501234567', '0501234567'],
  ['00972501234567', '0501234567'],
  ['+972 50-123-4567', '0501234567'],
  ['031234567', '031234567'],          // landline, 9 digits
  ['+14155552671', '+14155552671'],    // abroad
  ['0014155552671', '+14155552671'],
  ['+447911123456', '+447911123456'],
];

// Rejected by normalizePhone, and (being already free of separators) also by
// the rsvps_phone_format check if they ever reached the DB.
export const invalidPhones = [
  '',
  '0501234',          // too short
  '05012345678',      // 11 digits
  '1234567890',       // no leading 0 or +
  '+1234567',         // too short abroad
  '+1234567890123456', // too long abroad
  'abcdefghij',
  '05O1234567',       // letter O
];

// [raw input, normalized value]
export const validEmails = [
  ['dana@example.com', 'dana@example.com'],
  ['  Dana.Cohen@Example.CO.IL ', 'dana.cohen@example.co.il'],
  ['a+tag@sub.domain.org', 'a+tag@sub.domain.org'],
  ['x@y.co', 'x@y.co'],
];

// Rejected by normalizeEmail and by the rsvps_email_format check.
export const invalidEmails = [
  '',
  'no-at-sign',
  'a@b',
  '@example.com',
  'dana@',
  'dana@.com',
  'da na@example.com',
  'dana@@example.com',
  `${'a'.repeat(250)}@x.co`, // longer than 254
];
