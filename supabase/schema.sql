-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.

create table if not exists public.rsvps (
  id          bigint generated always as identity primary key,
  full_name   text not null check (char_length(trim(full_name)) between 2 and 80),
  phone       text,
  guest_count int  not null check (guest_count between 1 and 20),
  created_at  timestamptz not null default now()
);

-- Phone number (added later). Stored normalized: 05XXXXXXXX or +<country><number>.
-- Required for new RSVPs; "not valid" leaves older rows without a phone alone.
alter table public.rsvps add column if not exists phone text;
do $$
begin
  alter table public.rsvps add constraint rsvps_phone_format
    check (phone ~ '^(0[0-9]{8,9}|\+[0-9]{8,15})$') not valid;
exception when duplicate_object then null;
end $$;
-- Email (added later; the table number is emailed to it). Stored trimmed and
-- lowercased. The pattern must match normalizeEmail in js/rsvp.js.
-- Phone and email are both required for new RSVPs. That is enforced in the
-- insert policy below rather than as table checks, because a NOT VALID check
-- still fires when an organizer updates an older row that lacks one of them.
alter table public.rsvps drop constraint if exists rsvps_phone_required;
alter table public.rsvps add column if not exists email text;
do $$
begin
  alter table public.rsvps add constraint rsvps_email_format
    check (char_length(email) <= 254
           and email ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') not valid;
exception when duplicate_object then null;
end $$;

-- Organizers allowed to see the guest list. Add more emails as needed;
-- each must also exist as a user under Authentication → Users.
create table if not exists public.admins (
  email text primary key
);
insert into public.admins (email) values ('amithevion10@gmail.com')
  on conflict do nothing;

alter table public.rsvps  enable row level security;
alter table public.admins enable row level security;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from admins where email = auth.jwt() ->> 'email');
$$;

-- Table privileges. Newer Supabase projects don't grant these to the API
-- roles automatically; RLS policies below still decide which rows apply.
grant usage on schema public to anon, authenticated;
-- Guests may only fill these columns (never table_id).
revoke insert on public.rsvps from anon, authenticated;
grant insert (full_name, phone, email, guest_count) on public.rsvps to anon, authenticated;
grant select, delete on public.rsvps to authenticated;
grant execute on function public.is_admin() to authenticated;

-- Guests (anonymous key): may only add an RSVP, never read the list.
drop policy if exists "guests can rsvp" on public.rsvps;
create policy "guests can rsvp" on public.rsvps
  for insert to anon, authenticated
  with check (phone is not null and email is not null);

-- Organizers: read and delete (e.g. duplicates).
drop policy if exists "admins read" on public.rsvps;
create policy "admins read" on public.rsvps
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admins delete" on public.rsvps;
create policy "admins delete" on public.rsvps
  for delete to authenticated
  using (public.is_admin());

-- Live updates on the dashboard.
do $$
begin
  alter publication supabase_realtime add table public.rsvps;
exception when duplicate_object then null;
end $$;

-- Keep-alive: a harmless call the GitHub Action makes every few days so the
-- free-plan project is never paused for inactivity.
create or replace function public.ping()
returns text
language sql stable
as $$ select 'ok'::text; $$;
grant execute on function public.ping() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Google Sheets copy: every new or deleted RSVP is sent to a Google Apps
-- Script web app (google-sheets/Code.gs), which updates the sheet.
-- The web app URL (with its secret) is stored privately, never in this repo:
--   insert into private.settings (key, value)
--   values ('sheets_webhook_url', 'https://script.google.com/macros/s/.../exec?secret=...')
--   on conflict (key) do update set value = excluded.value;
-- Until it is set, the trigger does nothing.
-- ---------------------------------------------------------------------------
create extension if not exists pg_net with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.settings (
  key   text primary key,
  value text not null
);

create or replace function private.sync_rsvp_to_sheets()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  hook_url text;
begin
  select value into hook_url from private.settings where key = 'sheets_webhook_url';
  if hook_url is null then
    return null;
  end if;

  perform net.http_post(
    url     := hook_url,
    body    := jsonb_build_object(
                 'type',       tg_op,
                 'record',     case when tg_op = 'INSERT' then to_jsonb(new) end,
                 'old_record', case when tg_op = 'DELETE' then to_jsonb(old) end),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 15000
  );
  return null;
exception when others then
  -- Never block an RSVP because the sheet copy failed.
  raise warning 'sheets sync failed: %', sqlerrm;
  return null;
end $$;

drop trigger if exists rsvps_to_sheets on public.rsvps;
create trigger rsvps_to_sheets
  after insert or delete on public.rsvps
  for each row execute function private.sync_rsvp_to_sheets();

-- ---------------------------------------------------------------------------
-- Seating: tables in the hall and which table each RSVP sits at.
-- Only organizers can read or change any of it.
-- ---------------------------------------------------------------------------
create table if not exists public.seating_tables (
  id         bigint generated always as identity primary key,
  number     int  not null unique check (number > 0),
  capacity   int  not null check (capacity between 1 and 30),
  shape      text not null default 'round' check (shape in ('round', 'rect')),
  x          real not null default 50 check (x between 0 and 100),  -- % of hall width
  y          real not null default 50 check (y between 0 and 100),  -- % of hall height
  created_at timestamptz not null default now()
);
alter table public.seating_tables enable row level security;
grant select, insert, update, delete on public.seating_tables to authenticated;

drop policy if exists "admins manage tables" on public.seating_tables;
create policy "admins manage tables" on public.seating_tables
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- A whole RSVP sits at one table. Deleting a table un-seats its guests.
alter table public.rsvps add column if not exists table_id bigint
  references public.seating_tables (id) on delete set null;

-- Organizers may change only the table and the email of an RSVP.
grant update (table_id, email) on public.rsvps to authenticated;
drop policy if exists "admins update" on public.rsvps;
create policy "admins update" on public.rsvps
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

do $$
begin
  alter publication supabase_realtime add table public.seating_tables;
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- Table-number emails. The list is posted to the same Apps Script web app as
-- the Sheets copy (sheets_webhook_url), which sends the emails from the
-- organizer's Gmail and logs the results in the "שליחת מיילים" tab.
-- Sent only when an organizer presses a button on seating.html.
-- ---------------------------------------------------------------------------

-- Posts the emails; with test_to, posts one sample email to that address only.
-- Returns how many emails were requested.
create or replace function private.post_table_emails(test_to text default null)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  hook_url   text;
  recipients jsonb;
  s_name     text;
  s_count    int;
  s_table    int;
begin
  select value into hook_url from private.settings where key = 'sheets_webhook_url';
  if hook_url is null then
    raise exception 'sheets_webhook_url is not set in private.settings';
  end if;

  if test_to is not null then
    select r.full_name, r.guest_count, t.number into s_name, s_count, s_table
      from public.rsvps r join public.seating_tables t on t.id = r.table_id
      order by t.number limit 1;
    recipients := jsonb_build_array(jsonb_build_object(
      'id', 0,
      'full_name', coalesce(s_name, 'אורח/ת לדוגמה'),
      'email', test_to,
      'guest_count', coalesce(s_count, 2),
      'table_number', coalesce(s_table, 1)));
  else
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', r.id,
             'full_name', r.full_name,
             'email', r.email,
             'guest_count', r.guest_count,
             'table_number', t.number) order by t.number, r.full_name), '[]'::jsonb)
      into recipients
      from public.rsvps r join public.seating_tables t on t.id = r.table_id
      where r.email is not null;
  end if;

  if jsonb_array_length(recipients) = 0 then
    return 0;
  end if;

  perform net.http_post(
    url     := hook_url,
    body    := jsonb_build_object('type', 'TABLE_EMAILS',
                                  'test', test_to is not null,
                                  'recipients', recipients),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 120000
  );
  return jsonb_array_length(recipients);
end $$;
revoke execute on function private.post_table_emails(text) from public;

-- Automatic scheduling was removed; drop its leftovers if they exist.
do $$
begin
  perform cron.unschedule('table-emails');
exception when others then null;
end $$;
delete from private.settings where key = 'table_email_at';
drop function if exists private.run_scheduled_table_emails();
drop function if exists public.schedule_table_emails(timestamptz);
drop function if exists public.unschedule_table_emails();
drop function if exists public.get_table_email_schedule();

-- Organizer RPCs (called from seating.html).
create or replace function public.send_table_emails()
returns int
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return private.post_table_emails();
end $$;

create or replace function public.send_test_table_email()
returns int
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return private.post_table_emails(auth.jwt() ->> 'email');
end $$;

revoke execute on function public.send_table_emails()                from public, anon;
revoke execute on function public.send_test_table_email()            from public, anon;
grant  execute on function public.send_table_emails()                to authenticated;
grant  execute on function public.send_test_table_email()            to authenticated;

-- ---------------------------------------------------------------------------
-- Table lookup for guests on the event day (find.html, no login).
-- Searches by part of the name, email or phone, and shows the phone and email
-- too so guests with the same name can tell themselves apart. This is public
-- to anyone with the link (the organizer's decision); to limit scraping, the
-- search needs at least 2 characters and returns at most 5 matches.
-- Keep MIN_SEARCH and MAX_RESULTS in js/find.js in sync.
-- ---------------------------------------------------------------------------
drop function if exists public.find_table(text);
create function public.find_table(search text)
returns table (full_name text, guest_count int, table_number int, phone text, email text)
language sql stable security definer set search_path = ''
as $$
  with q as (
    select term,
           -- Digits of a phone-like search; +972 / 00972 becomes a leading 0.
           case when term ~ '^[0-9 ()+.-]+$'
                then regexp_replace(regexp_replace(term, '[^0-9]', '', 'g'), '^(00)?972', '0')
           end as digits
    from (select lower(regexp_replace(trim(coalesce(search, '')), '\s+', ' ', 'g')) as term) s
  )
  select r.full_name, r.guest_count, t.number, r.phone, r.email
  from q, public.rsvps r
  left join public.seating_tables t on t.id = r.table_id
  where char_length(q.term) between 2 and 80
    and (strpos(lower(r.full_name), q.term) > 0
         or strpos(lower(coalesce(r.email, '')), q.term) > 0
         or (char_length(q.digits) >= 2 and strpos(coalesce(r.phone, ''), q.digits) > 0))
  order by strpos(lower(r.full_name), q.term) = 0, strpos(lower(r.full_name), q.term),
           char_length(r.full_name), r.full_name
  limit 5;
$$;
revoke execute on function public.find_table(text) from public;
grant  execute on function public.find_table(text) to anon, authenticated;
