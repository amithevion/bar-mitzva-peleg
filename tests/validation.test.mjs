import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, normalizeEmail, formatPhone } from '../js/validation.js';
import { validPhones, invalidPhones, validEmails, invalidEmails } from './fixtures.mjs';

test('normalizePhone accepts and normalizes valid phones', () => {
  for (const [raw, expected] of validPhones) {
    assert.equal(normalizePhone(raw), expected, `input: ${JSON.stringify(raw)}`);
  }
});

test('normalizePhone rejects invalid phones', () => {
  for (const raw of invalidPhones) {
    assert.equal(normalizePhone(raw), null, `input: ${JSON.stringify(raw)}`);
  }
});

test('normalizePhone tolerates null and undefined', () => {
  assert.equal(normalizePhone(null), null);
  assert.equal(normalizePhone(undefined), null);
});

test('normalizeEmail trims, lowercases and accepts valid emails', () => {
  for (const [raw, expected] of validEmails) {
    assert.equal(normalizeEmail(raw), expected, `input: ${JSON.stringify(raw)}`);
  }
});

test('normalizeEmail rejects invalid emails', () => {
  for (const raw of invalidEmails) {
    assert.equal(normalizeEmail(raw), null, `input: ${JSON.stringify(raw)}`);
  }
});

test('normalizeEmail accepts exactly 254 characters', () => {
  const email = `${'a'.repeat(248)}@x.com`;
  assert.equal(email.length, 254);
  assert.equal(normalizeEmail(email), email);
});

test('formatPhone adds a dash to Israeli mobiles only', () => {
  assert.equal(formatPhone('0501234567'), '050-1234567');
  assert.equal(formatPhone('031234567'), '031234567');
  assert.equal(formatPhone('+14155552671'), '+14155552671');
});
