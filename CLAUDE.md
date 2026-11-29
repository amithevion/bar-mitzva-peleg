# CLAUDE.md

RSVP site for Peleg's Bar Mitzvah. It is in Hebrew (RTL) and designed for mobile first. Guests open it from a WhatsApp link. See [README.md](README.md) for the one-time Supabase and GitHub Pages setup.

## Stack and constraints

- Plain HTML, CSS and JS with ES modules. **There is no build step, no package.json and no npm dependencies.** Keep it that way: don't add bundlers, frameworks or a `node_modules` folder.
- The site is hosted on GitHub Pages and served from the root of `main`. `.nojekyll` must stay.
- `supabase-js` is loaded from the jsDelivr CDN with a pinned version in [js/db.js](js/db.js). It's at 2.58.0. Don't downgrade it, because older versions don't fully support the `sb_publishable_…` key.
- To run it locally, start a server with `npx serve .` or `python -m http.server 8000`. Opening the file directly with `file://` breaks the ES module imports.
- There are no tests and no linter. Check changes by hand in a browser, on a phone-sized viewport.

## Layout

- [index.html](index.html) and [js/rsvp.js](js/rsvp.js): the invitation and the guest RSVP form. Guests can only insert.
- [admin.html](admin.html) and [js/admin.js](js/admin.js): the organizer dashboard. It has an email/password login, a live list through Supabase Realtime, a total headcount, search, delete and CSV export.
- [seating.html](seating.html) and [js/seating.js](js/seating.js): the seating screen. Organizers create tables (`seating_tables`: number, capacity, shape, x/y as % of the hall), drag them on a floor plan, and drag RSVPs onto them (`rsvps.table_id`; a whole RSVP sits at one table). Drag uses Pointer Events; on touch, drag from the ⠿ grip or tap a guest then a table. It uses the session from admin.html and redirects there when logged out. It also sends the table-number emails.
- [js/config.js](js/config.js): the Supabase project URL and publishable key. Both are meant to be public.
- [js/db.js](js/db.js): the shared Supabase client. `isConfigured` is false while the config still holds the placeholder `YOUR-PROJECT`.
- [css/style.css](css/style.css): one stylesheet for both pages.
- [supabase/schema.sql](supabase/schema.sql): the tables, RLS policies and the realtime publication. It also has the `ping()` keep-alive function and the Google Sheets sync trigger. It is safe to run again.
- [google-sheets/](google-sheets/): the Apps Script web app that copies RSVPs into a Google Sheet. A `pg_net` trigger on `rsvps` sends inserts and deletes to it. Its URL and secret live only in `private.settings`, never in the repo. It also sends the table-number emails from the owner's Gmail (`TABLE_EMAILS` requests from `private.post_table_emails`), dedupes them per RSVP and table, and logs them to a "שליחת מיילים" tab.
- Table emails: admin-only RPCs `send_table_emails` and `send_test_table_email`. There is no automatic sending: emails go out only when an organizer presses a button.
- [.github/workflows/keepalive.yml](.github/workflows/keepalive.yml): calls `rpc/ping` every 3 days. Free Supabase projects pause after about 7 idle days.

## Security model (don't weaken it)

- The browser only ever holds the publishable/anon key. **Never put a `service_role` or secret key in this repo.** Everything here is public.
- Access control lives entirely in Postgres RLS:
  - `anon` can **only insert** into `rsvps`, and only the columns `full_name`, `phone`, `email` and `guest_count` (column-level grant, so guests can't set `table_id`).
  - `select`, `delete` and `update` require an authenticated user whose email is in the `admins` table (`is_admin()`). Admins may update only `table_id` and `email`. `seating_tables` is admin-only.
  - Admin RPCs are `security definer`, check `is_admin()` first, and have execute revoked from `public` and `anon`.
- Hiding something in the UI is not security. Any new data access needs a matching policy in `schema.sql`.
- Render user-supplied text with `textContent` or DOM APIs, never with `innerHTML`. Guest names are untrusted.

## Conventions

- All user-facing text is in Hebrew. Keep pages `dir="rtl"`, and use gender-inclusive phrasing such as `אורח/ת`.
- Validation exists on both sides. The DB checks apply 2–80 characters to the name and 1–20 to the guest count. The form caps guests at `MAX_GUESTS` in `rsvp.js`. If you change a limit, keep both in sync. Phone and email are both required for new RSVPs (enforced in the insert policy, not as table checks, so updates to older rows still work). The phone is stored as `05XXXXXXXX`, or as `+<digits>` for numbers abroad: `normalizePhone` in `rsvp.js` must match the `rsvps_phone_format` check. The email is stored trimmed and lowercased: `normalizeEmail` must match `rsvps_email_format`. Older rows may lack either one.
- Schema changes go into `supabase/schema.sql` as idempotent SQL (`if not exists`, `drop policy if exists`, …). Apply it with `node scripts/db.mjs`. That command also accepts a `.sql` path, or `-e "<sql>"` for inline SQL. The script calls the Supabase Management API with `SUPABASE_ACCESS_TOKEN` from `.env`, which is gitignored. It has no npm dependencies and needs Node 21.7 or newer. There is no migrations tool.

## Current Supabase project

`https://xxrvswqpajayqhrsekpo.supabase.co`. It moved from an earlier project in Nov 2026. RSVPs and admin users don't carry over when the project changes.
