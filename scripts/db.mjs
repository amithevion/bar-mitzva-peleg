#!/usr/bin/env node
// Run SQL against the Supabase project from the command line (development only).
//
//   node scripts/db.mjs                      runs supabase/schema.sql
//   node scripts/db.mjs path/to/file.sql     runs a SQL file
//   node scripts/db.mjs -e "select * from rsvps"   runs inline SQL
//
// Needs a personal access token (https://supabase.com/dashboard/account/tokens)
// in SUPABASE_ACCESS_TOKEN, either in the environment or in a .env file at the
// repo root. .env is gitignored – never commit the token.
// The project is taken from SUPABASE_URL in js/config.js.

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const envFile = resolve(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const token = process.env.SUPABASE_ACCESS_TOKEN;
if (!token) {
  console.error('Missing SUPABASE_ACCESS_TOKEN. Create one at https://supabase.com/dashboard/account/tokens');
  console.error('and put it in .env:  SUPABASE_ACCESS_TOKEN=sbp_...');
  process.exit(1);
}

const config = readFileSync(resolve(root, 'js/config.js'), 'utf8');
const ref = config.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
if (!ref) {
  console.error('Could not find the project URL in js/config.js');
  process.exit(1);
}

const args = process.argv.slice(2);
let query, label;
if (args[0] === '-e') {
  query = args.slice(1).join(' ');
  label = 'inline SQL';
} else {
  const file = resolve(args[0] ?? resolve(root, 'supabase/schema.sql'));
  query = readFileSync(file, 'utf8');
  label = file;
}
if (!query.trim()) {
  console.error('No SQL to run.');
  process.exit(1);
}

console.log(`Running ${label} on project ${ref}…`);

const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query }),
});

const text = await res.text();
let body;
try { body = JSON.parse(text); } catch { body = text; }

if (!res.ok) {
  console.error(`Failed (HTTP ${res.status}):`, body?.message ?? body);
  process.exit(1);
}

if (Array.isArray(body) && body.length) console.table(body);
else console.log('Done.');
