// Security and behaviour tests for supabase/schema.sql, run against the real
// Supabase project through the Management API (same token as scripts/db.mjs).
//
// Safe to run on the live project: every check runs inside ONE request that
// always ends by raising an error, so Postgres rolls back everything the test
// did (test rows, tables, settings, queued HTTP calls) and nothing is sent.
// The results travel back inside that final error message.
//
// Skipped when SUPABASE_ACCESS_TOKEN is not available.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validPhones, invalidPhones, validEmails, invalidEmails } from './fixtures.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);
const token = process.env.SUPABASE_ACCESS_TOKEN;
const ref = readFileSync(`${root}js/config.js`, 'utf8').match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];

// ---------- SQL building blocks ----------
const lit = (s) => (s === null ? 'null' : `'${String(s).replace(/'/g, "''")}'`);
const q = (sql) => `$q$${sql}$q$`;

const ADMIN = 'db-test-admin@example.invalid';
const USER = 'db-test-user@example.invalid';
const HOOK = 'https://example.invalid/hook?secret=db-test';
const GUEST = 'zz-db-test guest';

const checks = [];
// Runs `sql` as a role; `expect` is 'ok' or the start of "SQLSTATE message".
const run = (label, role, email, sql, expect) => checks.push(
  `select pg_temp.expect(${lit(label)}, pg_temp.run_as(${lit(role)}, ${lit(email)}, ${q(sql)}), ${lit(expect)});`);
// Runs `sql` as a role and compares its single value (as text) to `expectSql`.
const value = (label, role, email, sql, expectSql) => checks.push(
  `select pg_temp.expect(${lit(label)}, pg_temp.value_as(${lit(role)}, ${lit(email)}, ${q(sql)}), (${expectSql})::text);`);
// Evaluates `sql` as the test owner (bypasses RLS) and expects 'true'.
// Errors are caught and reported, so one broken check can't hide the others.
const fact = (label, sql) => checks.push(
  `select pg_temp.expect(${lit(label)}, pg_temp.value_as(null, null, ${q(`select (${sql})::text`)}), 'true');`);
const asOwner = (sql) => checks.push(sql);

const insertRsvp = ({ name = GUEST, phone = '0501234567', email = 'guest@example.com', count = 2, extra = '' } = {}) =>
  `insert into public.rsvps (full_name, phone, email, guest_count${extra ? ', table_id' : ''})
   values (${lit(name)}, ${lit(phone)}, ${lit(email)}, ${count}${extra ? `, ${extra}` : ''})`;

const lastQueued = (type) => `(select convert_from(body, 'utf8')::jsonb from net.http_request_queue
   where id > (select q from pg_temp.base) and convert_from(body, 'utf8')::jsonb ->> 'type' = ${lit(type)}
   order by id desc limit 1)`;

// ---------- Guests (anon) ----------
run('guest can RSVP with phone and email', 'anon', null, insertRsvp(), 'ok');
run('guest RSVP without email is refused', 'anon', null, insertRsvp({ email: null }), '42501');
run('guest RSVP without phone is refused', 'anon', null, insertRsvp({ phone: null }), '42501');
run('guest cannot choose a table', 'anon', null, insertRsvp({ extra: '1' }), '42501');
run('guest cannot read RSVPs', 'anon', null, 'select * from public.rsvps', '42501');
run('guest cannot update RSVPs', 'anon', null, 'update public.rsvps set table_id = null', '42501');
run('guest cannot delete RSVPs', 'anon', null, 'delete from public.rsvps', '42501');
run('guest cannot read tables', 'anon', null, 'select * from public.seating_tables', '42501');
run('guest cannot create tables', 'anon', null, 'insert into public.seating_tables (number, capacity) values (999, 5)', '42501');
run('guest cannot read admins', 'anon', null, 'select * from public.admins', '42501');
run('guest cannot send table emails', 'anon', null, 'select public.send_table_emails()', '42501');
run('guest cannot send a test email', 'anon', null, 'select public.send_test_table_email()', '42501');
run('guest cannot call private functions', 'anon', null, 'select private.post_table_emails()', '42501');
value('guest can ping (keep-alive)', 'anon', null, 'select public.ping()', `'ok'`);

run('name of 1 character is refused', 'anon', null, insertRsvp({ name: 'a' }), '23514');
run('name of 81 characters is refused', 'anon', null, insertRsvp({ name: 'a'.repeat(81) }), '23514');
run('name of only spaces is refused', 'anon', null, insertRsvp({ name: '     ' }), '23514');
run('0 guests is refused', 'anon', null, insertRsvp({ count: 0 }), '23514');
run('21 guests is refused', 'anon', null, insertRsvp({ count: 21 }), '23514');
run('20 guests is accepted', 'anon', null, insertRsvp({ name: 'zz-db-test 20', count: 20 }), 'ok');

for (const [, email] of validEmails) {
  run(`DB accepts email ${email}`, 'anon', null, insertRsvp({ name: 'zz-db-test email', email }), 'ok');
}
for (const email of invalidEmails) {
  run(`DB refuses email ${JSON.stringify(email.length > 40 ? `${email.slice(0, 20)}…(${email.length})` : email)}`,
    'anon', null, insertRsvp({ name: 'zz-db-test email', email }), '23514');
}
for (const phone of new Set(validPhones.map(([, p]) => p))) {
  run(`DB accepts phone ${phone}`, 'anon', null, insertRsvp({ name: 'zz-db-test phone', phone }), 'ok');
}
for (const phone of invalidPhones) {
  run(`DB refuses phone ${JSON.stringify(phone)}`, 'anon', null, insertRsvp({ name: 'zz-db-test phone', phone }), '23514');
}

fact('new RSVP is queued for the Google Sheet',
  `${lastQueued('INSERT')} -> 'record' ->> 'full_name' like 'zz-db-test%'`);

// ---------- Logged in, but not an organizer ----------
value('non-admin is not admin', 'authenticated', USER, 'select public.is_admin()', `'false'`);
value('non-admin sees no RSVPs', 'authenticated', USER, 'select count(*) from public.rsvps', '0');
value('non-admin deletes nothing', 'authenticated', USER,
  'with d as (delete from public.rsvps returning 1) select count(*) from d', '0');
value('non-admin updates nothing', 'authenticated', USER,
  'with u as (update public.rsvps set table_id = null returning 1) select count(*) from u', '0');
value('non-admin sees no tables', 'authenticated', USER, 'select count(*) from public.seating_tables', '0');
run('non-admin cannot create tables', 'authenticated', USER,
  'insert into public.seating_tables (number, capacity) values (998, 5)', '42501');
run('non-admin cannot send table emails', 'authenticated', USER, 'select public.send_table_emails()', '42501');
run('non-admin cannot send a test email', 'authenticated', USER, 'select public.send_test_table_email()', '42501');
run('non-admin cannot call private functions', 'authenticated', USER, 'select private.post_table_emails()', '42501');

// ---------- Organizer ----------
value('admin is admin', 'authenticated', ADMIN, 'select public.is_admin()', `'true'`);
value('admin sees all RSVPs', 'authenticated', ADMIN, 'select count(*) from public.rsvps',
  'select count(*) from public.rsvps');

run('admin creates a table', 'authenticated', ADMIN,
  `insert into public.seating_tables (number, capacity, x, y) values (901, 4, 10, 10), (902, 10, 50, 50)`, 'ok');
run('duplicate table number is refused', 'authenticated', ADMIN,
  'insert into public.seating_tables (number, capacity) values (901, 4)', '23505');
run('table with 0 seats is refused', 'authenticated', ADMIN,
  'insert into public.seating_tables (number, capacity) values (903, 0)', '23514');
run('table with 31 seats is refused', 'authenticated', ADMIN,
  'insert into public.seating_tables (number, capacity) values (903, 31)', '23514');
run('table number 0 is refused', 'authenticated', ADMIN,
  'insert into public.seating_tables (number, capacity) values (0, 5)', '23514');
run('table outside the hall is refused', 'authenticated', ADMIN,
  'insert into public.seating_tables (number, capacity, x) values (903, 5, 101)', '23514');
run('unknown table shape is refused', 'authenticated', ADMIN,
  `insert into public.seating_tables (number, capacity, shape) values (903, 5, 'square')`, '23514');
value('admin moves a table', 'authenticated', ADMIN,
  'with u as (update public.seating_tables set x = 20, y = 30 where number = 901 returning 1) select count(*) from u', '1');

value('admin seats a guest', 'authenticated', ADMIN,
  `with u as (update public.rsvps set table_id = (select id from public.seating_tables where number = 901)
     where full_name = ${lit(GUEST)} returning 1) select count(*) from u`, '1');
// ---------- Table lookup for guests (find.html) ----------
value('guest finds their table by part of the name', 'anon', null,
  `select table_number from public.find_table('db-test gu')`, '901');
value('lookup ignores upper/lower case', 'anon', null,
  `select table_number from public.find_table('ZZ-DB-TEST GUEST')`, '901');
value('lookup ignores extra spaces', 'anon', null,
  `select table_number from public.find_table('  zz-db-test    guest  ')`, '901');
value('lookup returns the guest count', 'anon', null,
  `select guest_count from public.find_table('db-test gu')`, '2');
value('lookup shows an unseated guest without a table', 'anon', null,
  `select coalesce(table_number::text, 'none') from public.find_table('zz-db-test 20')`, `'none'`);
value('lookup needs at least 2 characters', 'anon', null,
  `select count(*) from public.find_table('z')`, '0');
value('lookup with an empty search returns nothing', 'anon', null,
  `select count(*) from public.find_table('   ')`, '0');
value('lookup with a null search returns nothing', 'anon', null,
  `select count(*) from public.find_table(null)`, '0');
value('lookup returns at most 5 matches', 'anon', null,
  `select count(*) from public.find_table('zz-db-test')`, '5');
value('lookup treats % and _ literally', 'anon', null,
  `select count(*) from public.find_table('%%')`, '0');
value('lookup with a very long search returns nothing', 'anon', null,
  `select count(*) from public.find_table(repeat('z', 81))`, '0');
value('logged-in users can use the lookup too', 'authenticated', USER,
  `select table_number from public.find_table('db-test gu')`, '901');
fact('lookup returns name, count, table, phone and email only',
  `pg_get_function_result('public.find_table(text)'::regprocedure)
     = 'TABLE(full_name text, guest_count integer, table_number integer, phone text, email text)'`);
value('lookup shows the phone', 'anon', null,
  `select phone from public.find_table('db-test gu')`, `'0501234567'`);
value('lookup shows the email', 'anon', null,
  `select email from public.find_table('db-test gu')`, `'guest@example.com'`);
asOwner(`insert into public.rsvps (full_name, phone, email, guest_count)
  values ('zz-db-test lookup', '0547654321', 'Lookup.Person@Example.com', 1);`);
value('lookup by full phone', 'anon', null,
  `select full_name from public.find_table('0547654321')`, `'zz-db-test lookup'`);
value('lookup by phone with dashes', 'anon', null,
  `select full_name from public.find_table('054-765-4321')`, `'zz-db-test lookup'`);
value('lookup by phone in +972 format', 'anon', null,
  `select full_name from public.find_table('+972 54 765 4321')`, `'zz-db-test lookup'`);
value('lookup by part of the phone', 'anon', null,
  `select full_name from public.find_table('7654321')`, `'zz-db-test lookup'`);
value('lookup by email ignores case', 'anon', null,
  `select full_name from public.find_table('LOOKUP.PERSON@')`, `'zz-db-test lookup'`);
value('lookup puts name matches first', 'anon', null,
  `select full_name from public.find_table('zz-db-test lookup') limit 1`, `'zz-db-test lookup'`);
value('phone search ignores names and emails', 'anon', null,
  `select count(*) from public.find_table('99999999')`, '0');

value('admin can fix a guest email', 'authenticated', ADMIN,
  `with u as (update public.rsvps set email = 'fixed@example.com' where full_name = ${lit(GUEST)} returning 1)
   select count(*) from u`, '1');
run('admin cannot set an invalid email', 'authenticated', ADMIN,
  `update public.rsvps set email = 'nope' where full_name = ${lit(GUEST)}`, '23514');
run('admin cannot rename a guest', 'authenticated', ADMIN,
  `update public.rsvps set full_name = 'x' || full_name where full_name = ${lit(GUEST)}`, '42501');
run('admin cannot change a guest count', 'authenticated', ADMIN,
  `update public.rsvps set guest_count = 1 where full_name = ${lit(GUEST)}`, '42501');
run('admin cannot read admins list directly', 'authenticated', ADMIN, 'select * from public.admins', '42501');

// An older RSVP with no email, seated too: it must not be emailed.
asOwner(`insert into public.rsvps (full_name, phone, guest_count, table_id)
  values ('zz-db-test old', '0521111111', 1, (select id from public.seating_tables where number = 902));`);
value('admin can seat an older RSVP that has no email', 'authenticated', ADMIN,
  `with u as (update public.rsvps set table_id = (select id from public.seating_tables where number = 901)
     where full_name = 'zz-db-test old' returning 1) select count(*) from u`, '1');

value('send now returns the number of seated guests with email', 'authenticated', ADMIN,
  'select public.send_table_emails()',
  `select count(*) from public.rsvps r join public.seating_tables t on t.id = r.table_id where r.email is not null`);
fact('send now posts to the Apps Script URL',
  `(select url from net.http_request_queue where id > (select q from pg_temp.base) order by id desc limit 1) = ${lit(HOOK)}`);
fact('send now is a real (not test) send', `${lastQueued('TABLE_EMAILS')} ->> 'test' = 'false'`);
fact('send now includes the seated guest with the table number',
  `${lastQueued('TABLE_EMAILS')} -> 'recipients' @> '[{"full_name": "${GUEST}", "email": "fixed@example.com", "table_number": 901, "guest_count": 2}]'`);
fact('send now skips RSVPs without an email',
  `not (${lastQueued('TABLE_EMAILS')} -> 'recipients' @> '[{"full_name": "zz-db-test old"}]')`);
fact('send now skips unseated guests',
  `not (${lastQueued('TABLE_EMAILS')} -> 'recipients' @> '[{"full_name": "zz-db-test 20"}]')`);

value('test email returns 1', 'authenticated', ADMIN, 'select public.send_test_table_email()', '1');
fact('test email is marked as a test', `${lastQueued('TABLE_EMAILS')} ->> 'test' = 'true'`);
fact('test email goes only to the logged-in admin',
  `jsonb_array_length(${lastQueued('TABLE_EMAILS')} -> 'recipients') = 1
   and ${lastQueued('TABLE_EMAILS')} -> 'recipients' -> 0 ->> 'email' = ${lit(ADMIN)}`);
fact('test email uses a real seated guest as the example',
  `(${lastQueued('TABLE_EMAILS')} -> 'recipients' -> 0 ->> 'table_number')::int = 901`);

value('deleting a table un-seats its guests', 'authenticated', ADMIN,
  `with d as (delete from public.seating_tables where number = 901 returning 1) select count(*) from d`, '1');
fact('un-seated guest has no table', `(select table_id is null from public.rsvps where full_name = ${lit(GUEST)})`);

value('admin deletes an RSVP', 'authenticated', ADMIN,
  `with d as (delete from public.rsvps where full_name = ${lit(GUEST)} returning 1) select count(*) from d`, '1');
fact('deleted RSVP is queued for removal from the Google Sheet',
  `${lastQueued('DELETE')} -> 'old_record' ->> 'full_name' = ${lit(GUEST)}`);

asOwner(`delete from private.settings where key = 'sheets_webhook_url';`);
run('sending without an Apps Script URL fails clearly', 'authenticated', ADMIN,
  'select public.send_table_emails()', 'P0001 sheets_webhook_url is not set');
run('RSVPs still work without an Apps Script URL', 'anon', null, insertRsvp({ name: 'zz-db-test no hook' }), 'ok');

// ---------- Structure ----------
fact('RLS is on for every public table',
  `(select bool_and(relrowsecurity) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r')`);
fact('every security definer function pins search_path',
  `not exists (select 1 from pg_proc where prosecdef and pronamespace in ('public'::regnamespace, 'private'::regnamespace)
     and not exists (select 1 from unnest(coalesce(proconfig, '{}')) c where c like 'search_path=%'))`);
fact('live updates are on for RSVPs and tables',
  `(select count(*) = 2 from pg_publication_tables where pubname = 'supabase_realtime'
     and schemaname = 'public' and tablename in ('rsvps', 'seating_tables'))`);
fact('automatic email scheduling is gone',
  `to_regprocedure('public.schedule_table_emails(timestamptz)') is null
   and not exists (select 1 from cron.job where jobname = 'table-emails')`);
fact('anon has no access to the private schema', `not has_schema_privilege('anon', 'private', 'usage')`);

// ---------- The whole script ----------
const MARKER = 'DB_TEST_RESULTS:';
const script = `
create temp table t (n serial, label text, ok boolean, detail text);
create temp table base as select coalesce(max(id), 0) as q from net.http_request_queue;

create function pg_temp.expect(p_label text, p_actual text, p_expected text) returns void
language sql as $f$
  insert into pg_temp.t (label, ok, detail)
  values (p_label, coalesce(p_actual like p_expected || '%', false),
          'expected ' || coalesce(p_expected, 'null') || ', got ' || coalesce(p_actual, 'null'));
$f$;

create function pg_temp.claims(p_role text, p_email text) returns void
language sql as $f$
  select set_config('request.jwt.claims',
    case when p_email is null then json_build_object('role', p_role)
         else json_build_object('role', p_role, 'email', p_email) end::text, true);
$f$;

create function pg_temp.run_as(p_role text, p_email text, p_sql text) returns text
language plpgsql as $f$
begin
  perform pg_temp.claims(p_role, p_email);
  execute format('set local role %I', p_role);
  begin
    execute p_sql;
  exception when others then
    reset role;
    return sqlstate || ' ' || sqlerrm;
  end;
  reset role;
  return 'ok';
end $f$;

-- With a null role, runs as the test owner (bypassing RLS).
create function pg_temp.value_as(p_role text, p_email text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  if p_role is not null then
    perform pg_temp.claims(p_role, p_email);
    execute format('set local role %I', p_role);
  end if;
  begin
    execute p_sql into strict v;
  exception when others then
    reset role;
    return 'ERROR ' || sqlstate || ' ' || sqlerrm;
  end;
  reset role;
  return v;
end $f$;

insert into private.settings (key, value) values ('sheets_webhook_url', ${lit(HOOK)})
  on conflict (key) do update set value = excluded.value;
insert into public.admins (email) values (${lit(ADMIN)}) on conflict do nothing;

${checks.join('\n')}

do $f$ begin
  raise exception '${MARKER}%', (select json_agg(json_build_object('label', label, 'ok', ok, 'detail', detail) order by n) from pg_temp.t);
end $f$;
`;

test('database security and behaviour', { skip: !token && 'SUPABASE_ACCESS_TOKEN not set (see scripts/db.mjs)' }, async (t) => {
  assert.ok(ref, 'project ref not found in js/config.js');
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: script }),
  });
  const text = await res.text();
  const at = text.indexOf(MARKER);
  if (at === -1) assert.fail(`The test script itself failed (HTTP ${res.status}): ${text.slice(0, 800)}`);
  // The JSON is inside a JSON string in the API response; unescape it first.
  const message = JSON.parse(text).message;
  // Postgres appends a "CONTEXT: …" line after the message; keep the first line.
  const results = JSON.parse(message.slice(message.indexOf(MARKER) + MARKER.length).split('\n')[0]);
  assert.equal(results.length, checks.filter((c) => c.includes('pg_temp.expect(')).length, 'every check reported');
  for (const r of results) {
    await t.test(r.label, () => assert.ok(r.ok, r.detail));
  }
});
