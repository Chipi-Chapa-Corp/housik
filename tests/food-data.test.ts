import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { portionTotals, everyonesFood, shoppingRows } from '../src/lib/food.ts';
import { setFoodPick, tripConsumption, tripPicks } from '../src/lib/server/consumption.ts';
import { migrateLists, saveShoppingList, tripLists } from '../src/lib/server/lists.ts';
import { foodReport } from '../scripts/food-report.ts';
import { NEW_YEAR_LISTS, saveOldLists } from './new-year-lists.ts';
import { oldEntry, oldMeal } from './old-meals.ts';

const PEOPLE = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9'];

/** The tables as the version before the Food page made them. */
function oldDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, name TEXT NOT NULL);
CREATE TABLE trips (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, owner_id TEXT NOT NULL REFERENCES users(id), house TEXT NOT NULL DEFAULT '', start TEXT NOT NULL, nights INTEGER NOT NULL, currency TEXT NOT NULL);
CREATE TABLE members (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL, username TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 0);
CREATE TABLE shopping_lists (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL, is_food INTEGER NOT NULL DEFAULT 0 CHECK(is_food IN (0, 1)), position INTEGER NOT NULL DEFAULT 0, UNIQUE(trip_id, name COLLATE NOCASE));
CREATE TABLE shopping_items (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE, title TEXT NOT NULL, quantity TEXT NOT NULL DEFAULT '', amount REAL NOT NULL DEFAULT 1 CHECK(amount >= 0), unit TEXT NOT NULL DEFAULT '', portions REAL NOT NULL DEFAULT 1 CHECK(portions >= 0), portion_size REAL NOT NULL DEFAULT 1 CHECK(portion_size > 0), owner_id TEXT REFERENCES members(id) ON DELETE SET NULL, bought INTEGER NOT NULL DEFAULT 0 CHECK(bought IN (0, 1)), position INTEGER NOT NULL DEFAULT 0);
CREATE TABLE shopping_sub_items (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE, title TEXT NOT NULL, amount REAL NOT NULL DEFAULT 1 CHECK(amount > 0), unit TEXT NOT NULL DEFAULT '', bought INTEGER NOT NULL DEFAULT 0 CHECK(bought IN (0, 1)), position INTEGER NOT NULL DEFAULT 0);
CREATE TABLE consumption_slots (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, day TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, time TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0);
CREATE TABLE consumption_entries (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, slot_id TEXT NOT NULL REFERENCES consumption_slots(id) ON DELETE CASCADE, item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE, note TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0, UNIQUE(slot_id, item_id));
CREATE TABLE consumption_portions (entry_id TEXT NOT NULL REFERENCES consumption_entries(id) ON DELETE CASCADE, member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, portions REAL NOT NULL CHECK(portions > 0), PRIMARY KEY(entry_id, member_id));
INSERT INTO users VALUES ('u1','u1','','Mika');
INSERT INTO trips VALUES ('t1','Cabin','u1','','2026-12-29',5,'EUR');
`);
  for (const id of PEOPLE)
    db.prepare('INSERT INTO members VALUES(?,?,?,?,0)').run(id, 't1', id, id);
  return db;
}

/** Name and amount of everything on the shopping list. */
function toBuy(db: Database.Database): Map<string, string> {
  const { shoppingLists } = tripLists(db, 't1');
  const kinds = new Map(
    shoppingLists.flatMap((list) => list.items.map((item) => [item.id, item.kind]))
  );
  const totals = portionTotals(everyonesFood(PEOPLE, tripPicks(db, 't1'), kinds));
  return new Map(shoppingRows(shoppingLists, totals).map((row) => [row.name, row.amount]));
}

const notFood = () => false;

test('lists that nobody marked as food keep every amount', () => {
  const db = oldDb();
  saveOldLists(db, 't1', notFood);
  const report = foodReport(db);
  assert.ok(report.ok, report.lines.join('\n'));
  migrateLists(db);

  const { shoppingLists } = tripLists(db, 't1');
  assert.deepEqual([...new Set(shoppingLists.map((list) => list.kind))], ['other']);
  assert.ok(shoppingLists.every((list) => !list.kind_set));
  const items = shoppingLists.flatMap((list) => list.items);
  const old = NEW_YEAR_LISTS.flatMap((list) => list.items);
  assert.deepEqual(
    items.map(({ title, amount, unit, sub_items }) => [title, amount, unit, sub_items.length]),
    old.map(({ title, portions, unit, parts }) => [title, portions, unit, parts?.length ?? 0])
  );
  assert.ok(items.every((item) => !item.batch));

  const rows = toBuy(db);
  assert.equal(rows.get('Крабовые палочки'), '4.5 кг');
  assert.equal(rows.get('Укроп'), 'по вкусу');
  assert.equal(rows.get('Туалетная бумага'), '12 рулонов');
  assert.equal(rows.get('Замороженные пельмени'), '2.5 кг');
});

test('food lists start from the portions in Consumption', () => {
  const db = oldDb();
  const ids = saveOldLists(db, 't1');
  const salad = ids.get('Крабовый салат')!;
  const dinner = oldMeal(db, 't1', { day: '2026-12-30', title: 'Ужин' });
  const party = oldMeal(db, 't1', { day: '2026-12-31', title: 'Застолье', time: '23:00' });
  const all = (portions: number) => Object.fromEntries(PEOPLE.map((id) => [id, portions]));
  oldEntry(db, 't1', { meal: dinner, itemId: salad, note: 'Без лука', portions: all(2) });
  oldEntry(db, 't1', { meal: party, itemId: salad, portions: all(4) });
  const report = foodReport(db);
  assert.ok(report.ok, report.lines.join('\n'));

  migrateLists(db);
  assert.deepEqual(new Set(tripPicks(db, 't1').map((pick) => pick.portions)), new Set([6]));
  assert.equal(toBuy(db).get('Крабовые палочки'), '4.5 кг');
  assert.equal(tripConsumption(db, 't1').flatMap((slot) => slot.entries)[0].note, 'Без лука');

  // Portions someone adds afterwards survive the next start.
  setFoodPick(db, 't1', { item_id: salad, member_id: 'm1', portions: 8 });
  migrateLists(db);
  assert.equal(tripPicks(db, 't1').find((pick) => pick.member_id === 'm1')?.portions, 8);
});

test('the report holds no names', () => {
  const db = oldDb();
  saveOldLists(db, 't1');
  const text = foodReport(db).lines.join('\n').toLowerCase();
  const names = NEW_YEAR_LISTS.flatMap((list) => [
    list.name,
    ...list.items.flatMap((item) => [item.title, ...(item.parts ?? []).map(([title]) => title)])
  ]);
  for (const name of [...names, 'Cabin', 'Mika']) assert.ok(!text.includes(name.toLowerCase()));
  assert.equal(
    db.prepare("SELECT 1 FROM sqlite_master WHERE name='food_picks'").get(),
    undefined,
    'it works on a copy'
  );
});

test('the report reads a database from when portions were kept per person', () => {
  const db = oldDb();
  const ids = saveOldLists(db, 't1', notFood);
  const salad = ids.get('Крабовый салат')!;
  // Items had no portions of their own then, and lists weren't marked as food.
  db.exec(`
DROP TABLE consumption_portions;
DROP TABLE consumption_entries;
DROP TABLE consumption_slots;
ALTER TABLE shopping_items DROP COLUMN portions;
ALTER TABLE shopping_items DROP COLUMN owner_id;
ALTER TABLE shopping_lists DROP COLUMN is_food;
CREATE TABLE shopping_item_portions (item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE, member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, amount REAL NOT NULL CHECK(amount > 0), PRIMARY KEY(item_id, member_id));
`);
  for (const id of PEOPLE)
    db.prepare('INSERT INTO shopping_item_portions VALUES(?,?,6)').run(salad, id);

  const { lines, ok } = foodReport(db);
  assert.ok(ok, lines.join('\n'));
  assert.ok(
    lines.some((line) => line.includes('old table shopping_item_portions, with 9 rows')),
    lines.join('\n')
  );
  assert.ok(lines.includes('Items whose own amount differs from today: none.'));
  migrateLists(db);
  assert.equal(toBuy(db).get('Крабовые палочки'), '4.5 кг');
});

test('one strange item does not break the page', () => {
  const db = oldDb();
  const ids = saveOldLists(db, 't1');
  const change = (title: string, columns: string, ...values: unknown[]) =>
    db.prepare(`UPDATE shopping_items SET ${columns} WHERE id=?`).run(...values, ids.get(title));
  change('Оливье', 'portions=?, portion_size=?', 'много', 'ложка');
  change('Мандарины', 'unit=?', '🍊🍊 «ящик» <b>');
  change('Чипсы', 'title=?', '');
  db.prepare('UPDATE shopping_sub_items SET amount=? WHERE item_id=?').run(
    'горсть',
    ids.get('Драники')
  );
  const strangeMeal = oldMeal(db, 't1', { day: 'когда-нибудь', title: '???', time: 'утром' });
  oldEntry(db, 't1', {
    meal: strangeMeal,
    itemId: ids.get('Мандарины')!,
    portions: { m1: 0.333, m2: 100_000 }
  });

  assert.ok(foodReport(db).ok);
  migrateLists(db);
  migrateLists(db);
  const rows = toBuy(db);
  assert.match(rows.get('Мандарины') ?? '', /🍊🍊 «ящик» <b>/);
  for (const amount of rows.values()) assert.doesNotMatch(amount, /NaN|Infinity|undefined|null/);
});

test('a list changed from things to buy to food asks people for portions', () => {
  const db = oldDb();
  saveOldLists(db, 't1', notFood);
  migrateLists(db);
  const [salads] = tripLists(db, 't1').shoppingLists;
  saveShoppingList(db, 't1', { id: salads.id, name: salads.name, kind: 'meal' });
  const changed = tripLists(db, 't1').shoppingLists[0];
  assert.ok(changed.kind_set);
  assert.ok(changed.items.every((item) => item.amount === 0));
  saveShoppingList(db, 't1', { id: salads.id, name: salads.name, kind: 'other' });
  assert.equal(tripLists(db, 't1').shoppingLists[0].items[0].amount, 54);
});
