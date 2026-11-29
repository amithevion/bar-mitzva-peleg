// Static checks of the pages: every element the scripts look up exists in
// the page that loads them, and a few rules from CLAUDE.md hold.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const pages = {
  'index.html': 'js/rsvp.js',
  'admin.html': 'js/admin.js',
  'seating.html': 'js/seating.js',
  'find.html': 'js/find.js',
};

const idsIn = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const idsUsedBy = (js) => new Set([
  ...[...js.matchAll(/\$\('([\w-]+)'\)/g)].map((m) => m[1]),
  ...[...js.matchAll(/getElementById\('([\w-]+)'\)/g)].map((m) => m[1]),
]);

for (const [page, script] of Object.entries(pages)) {
  const html = read(page);

  test(`${page} loads ${script} as a module`, () => {
    assert.match(html, new RegExp(`<script type="module" src="${script}"></script>`));
  });

  test(`every element id used by ${script} exists in ${page}`, () => {
    const have = idsIn(html);
    const missing = [...idsUsedBy(read(script))].filter((id) => !have.has(id));
    assert.deepEqual(missing, []);
  });

  test(`${page} has no duplicate ids`, () => {
    const all = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(all.filter((id, i) => all.indexOf(id) !== i), []);
  });

  test(`${page} is Hebrew and right-to-left`, () => {
    assert.match(html, /<html lang="he" dir="rtl">/);
  });
}

test('admin pages are hidden from search engines', () => {
  for (const page of ['admin.html', 'seating.html', 'find.html']) {
    assert.match(read(page), /<meta name="robots" content="noindex, nofollow">/, page);
  }
});

test('RSVP form asks for phone and email, both required', () => {
  const html = read('index.html');
  assert.match(html, /<input id="phone"[^>]*\brequired\b/s);
  assert.match(html, /<input id="email"[^>]*type="email"[^>]*\brequired\b/s);
});

test('guest count defaults to 1 and stays within the DB limit', () => {
  const js = read('js/rsvp.js');
  assert.match(js, /countSelect\.value = '1';/);
  const max = Number(js.match(/const MAX_GUESTS = (\d+);/)[1]);
  const dbMax = Number(read('supabase/schema.sql').match(/guest_count between 1 and (\d+)/)[1]);
  assert.ok(max >= 1 && max <= dbMax, `MAX_GUESTS=${max}, DB max=${dbMax}`);
});

test('table lookup limits in find.js match find_table in the DB', () => {
  const js = read('js/find.js');
  const sql = read('supabase/schema.sql');
  const fn = sql.slice(sql.indexOf('create or replace function public.find_table'));
  const min = Number(js.match(/const MIN_SEARCH = (\d+);/)[1]);
  const max = Number(js.match(/const MAX_RESULTS = (\d+);/)[1]);
  assert.equal(Number(fn.match(/char_length\(q\.term\) between (\d+) and/)[1]), min);
  assert.equal(Number(fn.match(/limit (\d+);/)[1]), max);
  assert.equal(min, 2);
  assert.equal(max, 5);
});

test('the thank-you note does not promise a time for the table email', () => {
  const note = read('index.html').match(/<p class="notice">([\s\S]*?)<\/p>/)[1];
  assert.doesNotMatch(note, /\d{1,2}:\d{2}/);
});

test('scripts never use innerHTML (guest names are untrusted)', () => {
  for (const file of readdirSync(new URL('../js/', import.meta.url))) {
    assert.doesNotMatch(read(`js/${file}`), /\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=/, file);
  }
});

test('no secret keys in the browser code', () => {
  for (const file of readdirSync(new URL('../js/', import.meta.url))) {
    const js = read(`js/${file}`);
    assert.doesNotMatch(js, /service_role|sb_secret_|eyJhbGciOi/, file);
  }
});

test('supabase-js is pinned to 2.58.0 or newer', () => {
  const v = read('js/db.js').match(/supabase-js@(\d+)\.(\d+)\.(\d+)/).slice(1).map(Number);
  assert.ok(v[0] > 2 || (v[0] === 2 && v[1] >= 58), v.join('.'));
});
