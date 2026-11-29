// Pure seating helpers used by seating.js. No DOM or Supabase here, so they
// can be unit-tested in Node (tests/seating-logic.test.mjs).

// Number of people seated at a table, optionally ignoring one RSVP (the one
// being moved, so moving within the same table doesn't count it twice).
export function peopleAt(rsvps, tableId, exceptId) {
  return rsvps.reduce(
    (sum, r) => (r.table_id === tableId && r.id !== exceptId ? sum + r.guest_count : sum),
    0,
  );
}

// Applies a Supabase Realtime change (INSERT / UPDATE / DELETE) to a list of rows.
export function applyChange(list, payload) {
  if (payload.eventType === 'DELETE') return list.filter((x) => x.id !== payload.old.id);
  const exists = list.some((x) => x.id === payload.new.id);
  return exists ? list.map((x) => (x.id === payload.new.id ? payload.new : x)) : [...list, payload.new];
}

// The table numbers first..first+count-1 that don't exist yet.
export function newTableNumbers(existingNumbers, first, count) {
  const taken = new Set(existingNumbers);
  return Array.from({ length: count }, (_, i) => first + i).filter((n) => !taken.has(n));
}

// Positions (in % of the hall) for `count` tables in an even grid, roughly
// matching the hall's 4:3 shape. The first table is at the top right (RTL).
export function gridPositions(count) {
  if (count <= 0) return [];
  const cols = Math.ceil(Math.sqrt(count * 4 / 3));
  const rows = Math.ceil(count / cols);
  return Array.from({ length: count }, (_, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return {
      x: Math.round(100 - ((col + 0.5) / cols) * 100),
      y: Math.round(((row + 0.5) / rows) * 100),
    };
  });
}

// Converts a pointer position to a table position in % of the hall,
// keeping the table inside the hall (3%–97%) and rounding to 0.1%.
export function pointToHallPercent(clientX, clientY, box) {
  const clamp = (v) => Math.min(97, Math.max(3, v));
  const pct = (offset, size) => Math.round(clamp((offset / size) * 100) * 10) / 10;
  return { x: pct(clientX - box.left, box.width), y: pct(clientY - box.top, box.height) };
}
