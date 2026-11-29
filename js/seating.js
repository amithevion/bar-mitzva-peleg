import { supabase, isConfigured } from './db.js';

const $ = (id) => document.getElementById(id);
const hall = $('hall');
const dialog = $('table-dialog');

let rsvps = [];
let tables = [];
let channel = null;
let mode = 'seat';            // 'seat' (assign guests) or 'move' (arrange tables)
let selectedTableId = null;   // table shown in the side panel
let pickedRsvpId = null;      // guest picked by tap, waiting for a tap on a table
let editingTableId = null;    // table open in the dialog (null = new table)
let drag = null;              // current pointer drag, see startGuestDrag / startTableDrag

const DRAG_THRESHOLD = 6;     // px before a press becomes a drag

function fatal(msg) {
  $('fatal').textContent = msg;
  $('fatal').hidden = false;
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

const tableById = (id) => tables.find((t) => t.id === id);
const rsvpById = (id) => rsvps.find((r) => r.id === id);
const seatedAt = (tableId) => rsvps.filter((r) => r.table_id === tableId);
const peopleAt = (tableId, exceptId) =>
  seatedAt(tableId).reduce((sum, r) => (r.id === exceptId ? sum : sum + r.guest_count), 0);
const guestsLabel = (n) => (n === 1 ? 'אורח/ת 1' : `${n} אורחים`);

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function render() {
  renderStats();
  renderHall();
  renderPanel();
  renderUnseated();
  renderMailStats();
}

function renderStats() {
  const total = rsvps.reduce((s, r) => s + r.guest_count, 0);
  const seated = rsvps.reduce((s, r) => s + (r.table_id ? r.guest_count : 0), 0);
  $('seated-people').textContent = seated;
  $('total-people').textContent = total;
  $('table-count').textContent = tables.length;
  $('seat-count').textContent = tables.reduce((s, t) => s + t.capacity, 0);
}

function renderHall() {
  hall.classList.toggle('moving', mode === 'move');
  hall.classList.toggle('picking', pickedRsvpId !== null);
  const nodes = tables
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((t) => {
      const people = peopleAt(t.id);
      const node = el('button', `table-node ${t.shape}`);
      node.type = 'button';
      node.dataset.tableId = t.id;
      node.style.left = `${t.x}%`;
      node.style.top = `${t.y}%`;
      if (people === t.capacity) node.classList.add('full');
      if (people > t.capacity) node.classList.add('over');
      if (t.id === selectedTableId) node.classList.add('selected');
      node.setAttribute('aria-label', `שולחן ${t.number}, ${people} מתוך ${t.capacity}`);
      node.append(el('span', 'table-num', t.number), el('span', 'table-fill', `${people}/${t.capacity}`));
      node.addEventListener('pointerdown', onTablePointerDown);
      node.addEventListener('click', onTableClick);
      return node;
    });
  hall.replaceChildren(...nodes, $('hall-empty'));
  $('hall-empty').hidden = tables.length > 0;
}

function guestItem(r, { removable }) {
  const li = el('li', 'guest-chip');
  li.dataset.rsvpId = r.id;
  if (r.id === pickedRsvpId) li.classList.add('picked');
  const grip = el('span', 'grip', '⠿');
  grip.setAttribute('aria-hidden', 'true');
  const name = el('span', 'guest-name', r.full_name);
  const count = el('span', 'badge', r.guest_count);
  count.title = guestsLabel(r.guest_count);
  li.append(grip, name, count);
  if (!r.email) {
    const warn = el('span', 'no-email', '✉︎?');
    warn.title = 'אין אימייל – לא יקבל/תקבל מייל';
    li.append(warn);
  }
  if (removable) {
    const x = el('button', 'btn-icon', '✕');
    x.type = 'button';
    x.title = 'הוצאה מהשולחן';
    x.setAttribute('aria-label', `הוצאת ${r.full_name} מהשולחן`);
    x.addEventListener('click', () => assign(r, null));
    li.append(x);
  }
  li.addEventListener('pointerdown', onGuestPointerDown);
  return li;
}

function renderPanel() {
  const t = tableById(selectedTableId);
  $('table-panel').hidden = !t;
  if (!t) return;
  const people = peopleAt(t.id);
  $('panel-title').textContent = `שולחן ${t.number} · ${people}/${t.capacity}`;
  $('panel-title').classList.toggle('over', people > t.capacity);
  const guests = seatedAt(t.id).sort((a, b) => a.full_name.localeCompare(b.full_name, 'he'));
  $('panel-guests').replaceChildren(...guests.map((r) => guestItem(r, { removable: true })));
  $('panel-empty').hidden = guests.length > 0;
}

function renderUnseated() {
  const q = $('search').value.trim().toLowerCase();
  const waiting = rsvps.filter((r) => !r.table_id);
  const visible = waiting
    .filter((r) => !q || r.full_name.toLowerCase().includes(q) || (r.email ?? '').includes(q))
    .sort((a, b) => a.full_name.localeCompare(b.full_name, 'he'));
  $('unseated-count').textContent = waiting.length;
  $('unseated-list').replaceChildren(...visible.map((r) => guestItem(r, { removable: false })));
  $('unseated-empty').hidden = waiting.length > 0;
}

function renderMailStats() {
  $('mail-ready').textContent = rsvps.filter((r) => r.email && r.table_id).length;
  $('mail-no-table').textContent = rsvps.filter((r) => r.email && !r.table_id).length;
  $('mail-no-email').textContent = rsvps.filter((r) => !r.email).length;
}

function setMode(next) {
  mode = next;
  pickedRsvpId = null;
  $('mode-seat').setAttribute('aria-pressed', mode === 'seat');
  $('mode-move').setAttribute('aria-pressed', mode === 'move');
  $('mode-hint').textContent = mode === 'seat'
    ? 'גררו מוזמן/ת אל שולחן. בטלפון: גררו מהידית ⠿, או הקישו על מוזמן/ת ואז על שולחן.'
    : 'גררו שולחנות למקומם באולם. הקשה על שולחן פותחת עריכה.';
  render();
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------
async function load() {
  const [r, t] = await Promise.all([
    supabase.from('rsvps').select('id, full_name, email, guest_count, table_id'),
    supabase.from('seating_tables').select('*'),
  ]);
  const error = r.error ?? t.error;
  if (error) {
    fatal('שגיאה בטעינת הנתונים: ' + error.message);
    return;
  }
  rsvps = r.data;
  tables = t.data;
  if (!tableById(selectedTableId)) selectedTableId = null;
  render();
}

function applyChange(list, payload) {
  if (payload.eventType === 'DELETE') return list.filter((x) => x.id !== payload.old.id);
  const exists = list.some((x) => x.id === payload.new.id);
  return exists ? list.map((x) => (x.id === payload.new.id ? payload.new : x)) : [...list, payload.new];
}

function subscribe() {
  channel = supabase
    .channel('seating-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rsvps' }, (p) => {
      rsvps = applyChange(rsvps, p);
      render();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'seating_tables' }, (p) => {
      // Deleting a table also un-seats its guests in the DB; mirror that locally.
      if (p.eventType === 'DELETE') {
        rsvps = rsvps.map((r) => (r.table_id === p.old.id ? { ...r, table_id: null } : r));
        if (selectedTableId === p.old.id) selectedTableId = null;
      }
      tables = applyChange(tables, p);
      render();
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') load();
    });
}

async function assign(r, tableId) {
  if (r.table_id === tableId) return;
  if (tableId) {
    const t = tableById(tableId);
    const after = peopleAt(tableId, r.id) + r.guest_count;
    if (after > t.capacity
      && !confirm(`בשולחן ${t.number} יש ${t.capacity} מקומות. עם "${r.full_name}" יהיו בו ${after}. להושיב בכל זאת?`)) {
      return;
    }
  }
  const before = r.table_id;
  rsvps = rsvps.map((x) => (x.id === r.id ? { ...x, table_id: tableId } : x));
  pickedRsvpId = null;
  render();
  const { error } = await supabase.from('rsvps').update({ table_id: tableId }).eq('id', r.id);
  if (error) {
    rsvps = rsvps.map((x) => (x.id === r.id ? { ...x, table_id: before } : x));
    render();
    alert('השמירה נכשלה: ' + error.message);
  }
}

async function saveTablePosition(t, x, y) {
  const { error } = await supabase.from('seating_tables').update({ x, y }).eq('id', t.id);
  if (error) alert('שמירת המיקום נכשלה: ' + error.message);
}

const tableErrorText = (error) => (error.code === '23505'
  ? 'כבר קיים שולחן עם המספר הזה'
  : error.message);

// Lays new tables out in a grid, starting from the right (RTL).
async function createTables(count, first, capacity) {
  const taken = new Set(tables.map((t) => t.number));
  const numbers = Array.from({ length: count }, (_, i) => first + i).filter((n) => !taken.has(n));
  if (numbers.length === 0) {
    alert('כל מספרי השולחנות האלה כבר קיימים');
    return;
  }
  if (numbers.length < count) {
    const skipped = count - numbers.length;
    if (!confirm(`${skipped} מהמספרים כבר קיימים ולא ייווצרו שוב. ליצור את ${numbers.length} האחרים?`)) return;
  }
  const cols = Math.ceil(Math.sqrt(numbers.length * 4 / 3));
  const rows = Math.ceil(numbers.length / cols);
  const rowsData = numbers.map((number, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return {
      number,
      capacity,
      x: Math.round(100 - ((col + 0.5) / cols) * 100),
      y: Math.round(((row + 0.5) / rows) * 100),
    };
  });
  const { data, error } = await supabase.from('seating_tables').insert(rowsData).select();
  if (error) {
    alert('יצירת השולחנות נכשלה: ' + tableErrorText(error));
    return;
  }
  for (const t of data) tables = applyChange(tables, { eventType: 'INSERT', new: t });
  render();
}

// ---------------------------------------------------------------------------
// Table dialog
// ---------------------------------------------------------------------------
function openTableDialog(t) {
  editingTableId = t ? t.id : null;
  const nextNumber = tables.reduce((m, x) => Math.max(m, x.number), 0) + 1;
  const lastCapacity = tables.at(-1)?.capacity ?? 10;
  $('dialog-title').textContent = t ? `עריכת שולחן ${t.number}` : 'שולחן חדש';
  $('t-number').value = t ? t.number : nextNumber;
  $('t-capacity').value = t ? t.capacity : lastCapacity;
  $('t-shape').value = t ? t.shape : 'round';
  $('t-delete').hidden = !t;
  $('dialog-error').hidden = true;
  dialog.showModal();
}

async function saveTableDialog() {
  const values = {
    number: Number($('t-number').value),
    capacity: Number($('t-capacity').value),
    shape: $('t-shape').value,
  };
  const query = editingTableId
    ? supabase.from('seating_tables').update(values).eq('id', editingTableId).select()
    : supabase.from('seating_tables').insert({ ...values, x: 50, y: 50 }).select();
  const { data, error } = await query;
  if (error) {
    $('dialog-error').textContent = tableErrorText(error);
    $('dialog-error').hidden = false;
    return;
  }
  tables = applyChange(tables, { eventType: 'UPDATE', new: data[0] });
  selectedTableId = data[0].id;
  dialog.close();
  render();
}

async function deleteTable() {
  const t = tableById(editingTableId);
  if (!t) return;
  const n = seatedAt(t.id).length;
  const msg = n
    ? `למחוק את שולחן ${t.number}? ${n} רישומים יחזרו לרשימת הממתינים.`
    : `למחוק את שולחן ${t.number}?`;
  if (!confirm(msg)) return;
  const { error } = await supabase.from('seating_tables').delete().eq('id', t.id);
  if (error) {
    alert('המחיקה נכשלה: ' + error.message);
    return;
  }
  tables = tables.filter((x) => x.id !== t.id);
  rsvps = rsvps.map((r) => (r.table_id === t.id ? { ...r, table_id: null } : r));
  if (selectedTableId === t.id) selectedTableId = null;
  dialog.close();
  render();
}

// ---------------------------------------------------------------------------
// Pointer interactions (mouse and touch)
// ---------------------------------------------------------------------------

// Guests: a mouse drags from anywhere on the chip; a finger drags from the
// grip, so the list can still scroll. A plain tap picks the guest.
function onGuestPointerDown(e) {
  if (e.target.closest('.btn-icon') || mode !== 'seat') return;
  const chip = e.currentTarget;
  const canDrag = e.pointerType === 'mouse' || e.target.closest('.grip');
  if (canDrag) e.preventDefault();
  drag = {
    kind: 'guest', rsvpId: Number(chip.dataset.rsvpId), canDrag,
    startX: e.clientX, startY: e.clientY, started: false, ghost: null, target: null,
  };
  if (canDrag) chip.setPointerCapture(e.pointerId);
  chip.addEventListener('pointermove', onGuestPointerMove);
  chip.addEventListener('pointerup', onGuestPointerUp);
  chip.addEventListener('pointercancel', endGuestDrag);
}

function onGuestPointerMove(e) {
  if (!drag || drag.kind !== 'guest' || !drag.canDrag) return;
  if (!drag.started) {
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < DRAG_THRESHOLD) return;
    drag.started = true;
    const r = rsvpById(drag.rsvpId);
    drag.ghost = el('div', 'drag-ghost', `${r.full_name} · ${r.guest_count}`);
    document.body.append(drag.ghost);
    document.body.classList.add('dragging');
  }
  drag.ghost.style.left = `${e.clientX}px`;
  drag.ghost.style.top = `${e.clientY}px`;
  const under = document.elementFromPoint(e.clientX, e.clientY);
  const target = under?.closest('.table-node, #unseated') ?? null;
  if (target !== drag.target) {
    drag.target?.classList.remove('drop-target');
    target?.classList.add('drop-target');
    drag.target = target;
  }
}

function onGuestPointerUp(e) {
  const d = drag;
  endGuestDrag(e);
  if (!d) return;
  const r = rsvpById(d.rsvpId);
  if (!r) return;
  if (d.started) {
    if (d.target?.id === 'unseated') assign(r, null);
    else if (d.target?.dataset.tableId) assign(r, Number(d.target.dataset.tableId));
  } else {
    // Tap: pick this guest (or un-pick), then tap a table to seat them.
    pickedRsvpId = pickedRsvpId === r.id ? null : r.id;
    render();
  }
}

function endGuestDrag(e) {
  const chip = e.currentTarget;
  chip.removeEventListener('pointermove', onGuestPointerMove);
  chip.removeEventListener('pointerup', onGuestPointerUp);
  chip.removeEventListener('pointercancel', endGuestDrag);
  if (!drag) return;
  drag.ghost?.remove();
  drag.target?.classList.remove('drop-target');
  document.body.classList.remove('dragging');
  drag = null;
}

// Tables: in seat mode a tap seats the picked guest or shows the table in the
// side panel; in move mode they are dragged around the hall.
function onTableClick(e) {
  if (mode !== 'seat') return;
  const t = tableById(Number(e.currentTarget.dataset.tableId));
  if (!t) return;
  if (pickedRsvpId !== null) {
    const r = rsvpById(pickedRsvpId);
    if (r) assign(r, t.id);
  }
  selectedTableId = t.id;
  render();
}

function onTablePointerDown(e) {
  const node = e.currentTarget;
  const t = tableById(Number(node.dataset.tableId));
  if (!t || mode !== 'move') return;
  e.preventDefault();
  node.setPointerCapture(e.pointerId);
  drag = { kind: 'table', node, table: t, startX: e.clientX, startY: e.clientY, started: false, x: t.x, y: t.y };
  node.addEventListener('pointermove', onTablePointerMove);
  node.addEventListener('pointerup', onTablePointerUp);
  node.addEventListener('pointercancel', onTablePointerUp);
}

function onTablePointerMove(e) {
  if (!drag || drag.kind !== 'table') return;
  if (!drag.started) {
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < DRAG_THRESHOLD) return;
    drag.started = true;
    drag.node.classList.add('lifted');
  }
  const box = hall.getBoundingClientRect();
  const clamp = (v) => Math.min(97, Math.max(3, v));
  drag.x = Math.round(clamp(((e.clientX - box.left) / box.width) * 100) * 10) / 10;
  drag.y = Math.round(clamp(((e.clientY - box.top) / box.height) * 100) * 10) / 10;
  drag.node.style.left = `${drag.x}%`;
  drag.node.style.top = `${drag.y}%`;
}

function onTablePointerUp(e) {
  const node = e.currentTarget;
  node.removeEventListener('pointermove', onTablePointerMove);
  node.removeEventListener('pointerup', onTablePointerUp);
  node.removeEventListener('pointercancel', onTablePointerUp);
  const d = drag;
  drag = null;
  if (!d) return;
  node.classList.remove('lifted');
  if (d.started) {
    if (e.type === 'pointercancel') {
      render();
      return;
    }
    tables = tables.map((t) => (t.id === d.table.id ? { ...t, x: d.x, y: d.y } : t));
    saveTablePosition(d.table, d.x, d.y);
  } else {
    selectedTableId = d.table.id;
    render();
    openTableDialog(d.table);
  }
}

// ---------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------
async function runRpc(button, name, args, done) {
  button.disabled = true;
  const { data, error } = await supabase.rpc(name, args);
  button.disabled = false;
  if (error) {
    alert('הפעולה נכשלה: ' + error.message);
    return;
  }
  done(data);
}

function initMail() {
  $('send-test').onclick = () => runRpc($('send-test'), 'send_test_table_email', {}, (n) => {
    alert(n ? 'מייל בדיקה נשלח לכתובת שלך. כדאי לבדוק גם בספאם.' : 'לא נשלח מייל');
  });
  $('send-now').onclick = () => {
    const n = rsvps.filter((r) => r.email && r.table_id).length;
    if (!n) {
      alert('אין עדיין מוזמנים עם אימייל ושולחן');
      return;
    }
    if (!confirm(`לשלוח עכשיו מייל עם מספר השולחן ל-${n} רישומים? מי שכבר קיבל/ה את אותו השולחן לא יקבל/תקבל שוב.`)) return;
    runRpc($('send-now'), 'send_table_emails', {}, (sent) => {
      alert(`נשלחה בקשה לשליחת ${sent} מיילים. התוצאות יופיעו בגיליון, בלשונית "שליחת מיילים".`);
    });
  };
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
function init() {
  if (!isConfigured) {
    fatal('חסרים פרטי Supabase בקובץ js/config.js');
    return;
  }

  $('logout').onclick = () => supabase.auth.signOut();
  $('mode-seat').onclick = () => setMode('seat');
  $('mode-move').onclick = () => setMode('move');
  $('add-table').onclick = () => openTableDialog(null);
  $('search').addEventListener('input', renderUnseated);
  $('bulk-form').addEventListener('submit', (e) => {
    e.preventDefault();
    createTables(Number($('bulk-count').value), Number($('bulk-first').value), Number($('bulk-capacity').value));
  });
  $('table-form').addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'save') return; // cancel just closes
    e.preventDefault();
    saveTableDialog();
  });
  $('t-delete').onclick = deleteTable;
  initMail();
  setMode('seat');

  // The login lives on admin.html; the session is shared between the pages.
  supabase.auth.onAuthStateChange((_event, session) => {
    if (!session) {
      location.replace('admin.html');
      return;
    }
    $('app').hidden = false;
    if (!channel) subscribe();
  });
}

init();
