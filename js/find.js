import { supabase, isConfigured } from './db.js';
import { formatPhone } from './validation.js';

// Must match find_table in supabase/schema.sql (it ignores shorter searches
// and returns at most 5 matches).
const MIN_SEARCH = 2;
const MAX_RESULTS = 5;

const $ = (id) => document.getElementById(id);
const input = $('search');
const statusEl = $('status');
const resultsEl = $('results');

let timer = null;
let latest = 0; // ignore answers to searches the guest has already typed past

function setStatus(text) {
  statusEl.textContent = text;
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderResults(rows) {
  resultsEl.replaceChildren(...rows.map((r) => {
    const li = el('li', 'find-result');
    const info = el('div', 'find-info');
    info.append(el('span', 'find-name', r.full_name));
    info.append(el('span', 'find-count', r.guest_count === 1 ? 'אורח/ת 1' : `${r.guest_count} אורחים`));
    // Phone and email tell apart guests with the same name.
    for (const text of [r.phone && formatPhone(r.phone), r.email]) {
      if (!text) continue;
      const line = el('bdi', 'find-contact', text);
      line.dir = 'ltr';
      info.append(line);
    }
    li.append(info);
    if (r.table_number) {
      const table = el('div', 'find-table');
      table.append(el('span', 'find-table-label', 'שולחן'), el('span', 'find-table-num', r.table_number));
      li.append(table);
    } else {
      li.append(el('div', 'find-unseated', 'עדיין לא שובצתם לשולחן, נשמח לעזור בכניסה'));
    }
    return li;
  }));
}

async function search() {
  const term = input.value.trim().replace(/\s+/g, ' ');
  const id = ++latest;
  if (term.length < MIN_SEARCH) {
    resultsEl.replaceChildren();
    setStatus(term ? `הקלידו לפחות ${MIN_SEARCH} אותיות` : '');
    return;
  }
  setStatus('מחפשים…');
  const { data, error } = await supabase.rpc('find_table', { search: term });
  if (id !== latest) return;
  if (error) {
    resultsEl.replaceChildren();
    setStatus('משהו השתבש, נסו שוב בעוד רגע');
    return;
  }
  renderResults(data);
  if (data.length === 0) {
    setStatus('לא מצאנו. נסו רק את שם המשפחה, את הטלפון או את האימייל, או פנו אלינו בכניסה');
  } else if (data.length >= MAX_RESULTS) {
    setStatus(`מוצגות ${MAX_RESULTS} התוצאות הראשונות. לא מצאתם? הקלידו את השם המלא או את הטלפון`);
  } else {
    setStatus('');
  }
}

function init() {
  if (!isConfigured) {
    $('fatal').textContent = 'חסרים פרטי Supabase בקובץ js/config.js';
    $('fatal').hidden = false;
    return;
  }
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(search, 250);
  });
  $('find-form').addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(timer);
    search();
    input.blur(); // close the phone keyboard so the result is visible
  });
}

init();
