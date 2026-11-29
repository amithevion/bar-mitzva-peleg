import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  peopleAt, applyChange, newTableNumbers, gridPositions, pointToHallPercent,
} from '../js/seating-logic.js';

const rsvps = [
  { id: 1, guest_count: 4, table_id: 10 },
  { id: 2, guest_count: 2, table_id: 10 },
  { id: 3, guest_count: 5, table_id: 11 },
  { id: 4, guest_count: 3, table_id: null },
];

test('peopleAt sums guest counts at a table', () => {
  assert.equal(peopleAt(rsvps, 10), 6);
  assert.equal(peopleAt(rsvps, 11), 5);
  assert.equal(peopleAt(rsvps, 99), 0);
});

test('peopleAt can leave out the RSVP being moved', () => {
  assert.equal(peopleAt(rsvps, 10, 1), 2);
  assert.equal(peopleAt(rsvps, 10, 3), 6); // not at that table: no change
});

test('peopleAt with null counts unseated guests', () => {
  assert.equal(peopleAt(rsvps, null), 3);
});

test('applyChange inserts, updates and deletes by id', () => {
  const list = [{ id: 1, v: 'a' }, { id: 2, v: 'b' }];
  assert.deepEqual(applyChange(list, { eventType: 'INSERT', new: { id: 3, v: 'c' } }).map((x) => x.id), [1, 2, 3]);
  assert.deepEqual(applyChange(list, { eventType: 'UPDATE', new: { id: 2, v: 'B' } }), [{ id: 1, v: 'a' }, { id: 2, v: 'B' }]);
  assert.deepEqual(applyChange(list, { eventType: 'DELETE', old: { id: 1 } }), [{ id: 2, v: 'b' }]);
});

test('applyChange treats an INSERT of a known id as an update (no duplicates)', () => {
  const list = [{ id: 1, v: 'a' }];
  assert.deepEqual(applyChange(list, { eventType: 'INSERT', new: { id: 1, v: 'z' } }), [{ id: 1, v: 'z' }]);
});

test('applyChange does not mutate the original list', () => {
  const list = [{ id: 1 }];
  applyChange(list, { eventType: 'INSERT', new: { id: 2 } });
  assert.equal(list.length, 1);
});

test('newTableNumbers skips numbers that already exist', () => {
  assert.deepEqual(newTableNumbers([], 1, 3), [1, 2, 3]);
  assert.deepEqual(newTableNumbers([2, 5], 1, 5), [1, 3, 4]);
  assert.deepEqual(newTableNumbers([1, 2], 1, 2), []);
  assert.deepEqual(newTableNumbers([], 7, 0), []);
});

test('gridPositions returns one in-hall position per table', () => {
  for (const n of [1, 2, 5, 10, 17, 40, 60]) {
    const pos = gridPositions(n);
    assert.equal(pos.length, n);
    for (const { x, y } of pos) {
      assert.ok(x > 0 && x < 100, `x=${x} for n=${n}`);
      assert.ok(y > 0 && y < 100, `y=${y} for n=${n}`);
    }
    const unique = new Set(pos.map((p) => `${p.x},${p.y}`));
    assert.equal(unique.size, n, `overlapping tables for n=${n}`);
  }
});

test('gridPositions starts at the top right (RTL)', () => {
  const [first, second] = gridPositions(4);
  assert.ok(first.x > second.x, 'second table is left of the first');
  assert.equal(first.y, second.y);
});

test('gridPositions handles zero', () => {
  assert.deepEqual(gridPositions(0), []);
});

test('pointToHallPercent converts and clamps to the hall', () => {
  const box = { left: 100, top: 50, width: 400, height: 300 };
  assert.deepEqual(pointToHallPercent(300, 200, box), { x: 50, y: 50 });
  assert.deepEqual(pointToHallPercent(0, 0, box), { x: 3, y: 3 });
  assert.deepEqual(pointToHallPercent(9999, 9999, box), { x: 97, y: 97 });
  assert.deepEqual(pointToHallPercent(101.23, 50, box), { x: 3, y: 3 });
  assert.deepEqual(pointToHallPercent(233.33, 150, box), { x: 33.3, y: 33.3 });
});
