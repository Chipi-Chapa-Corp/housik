import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
  migrateLists,
  saveShoppingItem,
  saveShoppingList,
  tripLists
} from '../src/lib/server/lists.ts';
import {
  addConsumptionEntry,
  deleteConsumptionEntry,
  deleteConsumptionSlot,
  forgetConsumptionMember,
  moveConsumptionEntry,
  saveConsumptionSlot,
  setConsumptionPortion,
  tripConsumption
} from '../src/lib/server/consumption.ts';

function createDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, name TEXT NOT NULL);
CREATE TABLE trips (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, owner_id TEXT NOT NULL REFERENCES users(id), house TEXT NOT NULL DEFAULT '', start TEXT NOT NULL, nights INTEGER NOT NULL, currency TEXT NOT NULL);
CREATE TABLE members (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL, username TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 0);
INSERT INTO users VALUES ('u1','u1','','Mika'),('u2','u2','','Anna'),('u3','u3','','Alex');
INSERT INTO trips VALUES ('t1','NYE','u1','','2026-12-29',2,'CZK'),('t2','Other','u1','','2026-12-01',1,'CZK');
INSERT INTO members VALUES ('m1','t1','Mika','mika',0),('m2','t1','Anna','anna',1),('m3','t1','Alex','alex',2),('m4','t2','Mika','mika',0);
`);
  migrateLists(db);
  return db;
}

test('consumption sums across multiple slots and members drive shopping list portions', () => {
  const db = createDb();
  const food = saveShoppingList(db, 't1', { name: 'Food', is_food: true });
  const salad = saveShoppingItem(db, 't1', {
    list_id: food,
    title: 'Olivier',
    portion_size: 200,
    unit: 'g'
  });
  const lasagna = saveShoppingItem(db, 't1', { list_id: food, title: 'Lasagna', unit: '' });
  const soap = saveShoppingItem(db, 't1', { list_id: food, title: 'Dish soap', unit: 'bottle' });

  // Adding first entry via virtual slot seeds default Breakfast/Lunch/Dinner across all 3 trip days.
  const nyeDinner = addConsumptionEntry(db, 't1', {
    day: '2026-12-30',
    slot_title: 'Dinner',
    seed_defaults: true,
    item_id: salad
  });
  const brunch = addConsumptionEntry(db, 't1', {
    day: '2026-12-31',
    slot_title: 'Breakfast',
    item_id: salad
  });
  const lasagnaEntry = addConsumptionEntry(db, 't1', {
    slot_id: nyeDinner.slot_id,
    item_id: lasagna
  });

  // 3 days * 3 default meals = 9 slots seeded.
  assert.equal(tripConsumption(db, 't1').length, 9);

  // Members pick 0+ portions across both placements of Olivier.
  setConsumptionPortion(db, 't1', nyeDinner.id, 'm1', 2);
  setConsumptionPortion(db, 't1', nyeDinner.id, 'm2', 1);
  setConsumptionPortion(db, 't1', brunch.id, 'm1', 1);
  setConsumptionPortion(db, 't1', brunch.id, 'm3', 2);
  const afterZero = setConsumptionPortion(db, 't1', lasagnaEntry.id, 'm1', 1);
  assert.equal(afterZero.item_portions, 1);
  setConsumptionPortion(db, 't1', lasagnaEntry.id, 'm1', 0);

  const items = new Map(tripLists(db, 't1').shoppingLists[0].items.map((item) => [item.id, item]));
  assert.equal(items.get(salad)?.scheduled, true);
  assert.equal(items.get(salad)?.portions, 6);
  assert.equal(items.get(salad)?.amount, 1200);

  // Scheduled with everyone at 0 -> scheduled=true, portions=0.
  assert.equal(items.get(lasagna)?.scheduled, true);
  assert.equal(items.get(lasagna)?.portions, 0);
  assert.equal(items.get(lasagna)?.amount, 0);

  // Never placed in consumption -> scheduled=false, portions=0.
  assert.equal(items.get(soap)?.scheduled, false);
  assert.equal(items.get(soap)?.portions, 0);
  assert.equal(items.get(soap)?.amount, 0);

  // Removing a member clears their portions from consumption and updates shopping list totals.
  forgetConsumptionMember(db, 'm3');
  const afterLeave = tripLists(db, 't1').shoppingLists[0].items.find((item) => item.id === salad)!;
  assert.equal(afterLeave.portions, 4);
  assert.equal(afterLeave.amount, 800);

  // Removing one placement subtracts only that placement's portions.
  deleteConsumptionEntry(db, 't1', brunch.id);
  const afterRemoveEntry = tripLists(db, 't1').shoppingLists[0].items.find(
    (item) => item.id === salad
  )!;
  assert.equal(afterRemoveEntry.portions, 3);
  assert.equal(afterRemoveEntry.amount, 600);
});

test('slots support custom names/times, Anytime row, moving entries, and virtual slot deletion', () => {
  const db = createDb();
  const food = saveShoppingList(db, 't1', { name: 'Food' });
  const chips = saveShoppingItem(db, 't1', { list_id: food, title: 'Chips', unit: 'packs' });

  // Deleting a virtual slot seeds defaults except the deleted one.
  deleteConsumptionSlot(db, 't1', { day: '2026-12-29', default_title: 'Breakfast' });
  const dec29Slots = tripConsumption(db, 't1').filter((slot) => slot.day === '2026-12-29');
  assert.deepEqual(
    dec29Slots.map((slot) => slot.title),
    ['Lunch', 'Dinner']
  );

  // Rename slot and set time.
  const lunchId = dec29Slots[0].id;
  saveConsumptionSlot(db, 't1', {
    id: lunchId,
    day: '2026-12-29',
    title: 'Road snacks',
    time: '23:00'
  });
  const renamed = tripConsumption(db, 't1').find((slot) => slot.id === lunchId)!;
  assert.equal(renamed.title, 'Road snacks');
  assert.equal(renamed.time, '23:00');

  // Anytime slot (day='') sorts after dated days.
  const anytimeSlot = saveConsumptionSlot(db, 't1', { day: '', title: 'Anytime' });
  const slots = tripConsumption(db, 't1');
  assert.equal(slots.at(-1)?.id, anytimeSlot);

  // Add entry, set portions, move to Anytime -> portions travel with entry!
  const entry = addConsumptionEntry(db, 't1', { slot_id: lunchId, item_id: chips });
  setConsumptionPortion(db, 't1', entry.id, 'm1', 2);
  moveConsumptionEntry(db, 't1', { entry_id: entry.id, target_slot_id: anytimeSlot });
  const movedSlot = tripConsumption(db, 't1').find((slot) => slot.id === anytimeSlot)!;
  assert.equal(movedSlot.entries.length, 1);
  assert.equal(movedSlot.entries[0].total_portions, 2);

  // Duplicate placement in same slot is rejected on move.
  const dinnerId = dec29Slots[1].id;
  const second = addConsumptionEntry(db, 't1', { slot_id: dinnerId, item_id: chips });
  assert.throws(
    () => moveConsumptionEntry(db, 't1', { entry_id: second.id, target_slot_id: anytimeSlot }),
    /already in that slot/
  );

  // Cross-trip isolation and validation.
  assert.throws(
    () => setConsumptionPortion(db, 't1', entry.id, 'm4', 1),
    /Choose someone on this trip/
  );
  assert.throws(() => setConsumptionPortion(db, 't1', entry.id, 'm1', -1), /zero or a positive/);
});
