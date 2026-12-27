import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
  addBringItems,
  claimBringItem,
  deleteBringItem,
  deleteShoppingItem,
  deleteShoppingList,
  migrateLists,
  parseBringCount,
  parseReorderIds,
  parseShoppingSubItems,
  reorderBringItems,
  reorderShoppingItems,
  reorderShoppingLists,
  reorderShoppingSubItems,
  saveBringItem,
  saveShoppingItem,
  saveShoppingList,
  saveShoppingSubItems,
  setShoppingItemOwner,
  toggleBringItem,
  toggleShoppingItem,
  toggleShoppingSubItem,
  tripLists,
  updateShoppingItemSpec,
  updateShoppingSubItemQuantity
} from '../src/lib/server/lists.ts';
import {
  addConsumptionEntry,
  saveConsumptionSlot,
  setConsumptionPortion
} from '../src/lib/server/consumption.ts';

function createDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, name TEXT NOT NULL);
CREATE TABLE trips (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, owner_id TEXT NOT NULL REFERENCES users(id), house TEXT NOT NULL DEFAULT '', start TEXT NOT NULL, nights INTEGER NOT NULL, currency TEXT NOT NULL);
CREATE TABLE members (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL, username TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 0);
INSERT INTO users VALUES ('u1','u1','','Mika'),('u2','u2','','Anna');
INSERT INTO trips VALUES ('t1','Trip 1','u1','','2026-11-20',3,'CZK'),('t2','Trip 2','u1','','2026-12-01',2,'CZK');
INSERT INTO members VALUES ('m1','t1','Mika','mika',0),('m2','t1','Anna','anna',1),('m3','t2','Mika','mika',0);
`);
  migrateLists(db);
  return db;
}

test('shopping lists, numeric quantities, units, and bought sorting work end to end', () => {
  const db = createDb();
  const groceries = saveShoppingList(db, 't1', { name: 'Groceries', is_food: true });
  const drinks = saveShoppingList(db, 't1', { name: 'Drinks', is_food: true });
  const household = saveShoppingList(db, 't1', { name: 'Household' });

  assert.throws(() => saveShoppingList(db, 't1', { name: 'groceries' }), /already used/);
  saveShoppingList(db, 't2', { name: 'Groceries' });

  saveShoppingList(db, 't1', { id: groceries, name: 'Food' });
  const milk = saveShoppingItem(db, 't1', {
    list_id: groceries,
    title: 'Oat milk',
    portion_size: 0.5,
    unit: 'L'
  });
  const bread = saveShoppingItem(db, 't1', {
    list_id: groceries,
    title: 'Bread',
    unit: ''
  });
  const tabs = saveShoppingItem(db, 't1', {
    list_id: household,
    title: 'Dishwasher tabs',
    portions: 6,
    unit: 'pcs'
  });

  // Food items outside consumption have 0 portions and scheduled=false; non-food items keep editable portions.
  let loaded = tripLists(db, 't1');
  assert.equal(loaded.shoppingLists[0].is_food, true);
  assert.equal(loaded.shoppingLists[0].items[0].portions, 0);
  assert.equal(loaded.shoppingLists[0].items[0].scheduled, false);
  assert.equal(loaded.shoppingLists[0].items[0].amount, 0);
  assert.equal(loaded.shoppingLists[2].is_food, false);
  assert.equal(loaded.shoppingLists[2].items[0].portions, 6);
  assert.equal(loaded.shoppingLists[2].items[0].amount, 6);

  // Non-food item quantity is editable; food item portions reject manual edits.
  updateShoppingItemSpec(db, 't1', tabs, { portions: 8, unit: 'pcs' });
  assert.equal(tripLists(db, 't1').shoppingLists[2].items[0].portions, 8);
  assert.throws(
    () => updateShoppingItemSpec(db, 't1', milk, { portions: 5 }),
    /Portions for food lists/
  );

  // Place milk in consumption and record member portions -> sums drive shopping list portions.
  const slot = saveConsumptionSlot(db, 't1', { day: '2026-11-20', title: 'Breakfast' });
  const milkEntry = addConsumptionEntry(db, 't1', { slot_id: slot, item_id: milk });
  setConsumptionPortion(db, 't1', milkEntry.id, 'm1', 3);
  setConsumptionPortion(db, 't1', milkEntry.id, 'm2', 4);

  toggleShoppingItem(db, 't1', milk, true);
  updateShoppingItemSpec(db, 't1', milk, { portion_size: 0.5, unit: 'L' });

  assert.throws(() => toggleShoppingItem(db, 't2', milk), /Item not found/);
  assert.throws(
    () => updateShoppingItemSpec(db, 't1', milk, { portion_size: 0 }),
    /greater than zero/
  );

  loaded = tripLists(db, 't1');
  assert.equal(loaded.shoppingLists.length, 3);
  assert.equal(loaded.shoppingLists[0].name, 'Food');
  assert.deepEqual(
    loaded.shoppingLists[0].items.map((item) => item.id),
    [bread, milk]
  );
  assert.equal(loaded.shoppingLists[0].items[1].bought, true);
  assert.equal(loaded.shoppingLists[0].items[1].scheduled, true);
  assert.equal(loaded.shoppingLists[0].items[1].portions, 7);
  assert.equal(loaded.shoppingLists[0].items[1].portion_size, 0.5);
  assert.equal(loaded.shoppingLists[0].items[1].amount, 3.5);
  assert.equal(loaded.shoppingLists[0].items[1].unit, 'L');

  saveShoppingItem(db, 't1', {
    id: milk,
    list_id: drinks,
    title: 'Oat milk',
    portion_size: 1,
    unit: 'bottles'
  });
  loaded = tripLists(db, 't1');
  assert.equal(loaded.shoppingLists[0].items.length, 1);
  assert.equal(loaded.shoppingLists[1].items[0].portions, 7);
  assert.equal(loaded.shoppingLists[1].items[0].amount, 7);
  assert.equal(loaded.shoppingLists[1].items[0].unit, 'bottles');

  deleteShoppingItem(db, 't1', milk);
  deleteShoppingList(db, 't1', groceries);
  assert.equal(tripLists(db, 't1').shoppingLists.length, 2);
  assert.equal(tripLists(db, 't1').shoppingLists[0].items.length, 0);
});

test('legacy shopping_items quantity text migrates cleanly into amount and unit', () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, name TEXT NOT NULL);
CREATE TABLE trips (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, owner_id TEXT NOT NULL REFERENCES users(id), house TEXT NOT NULL DEFAULT '', start TEXT NOT NULL, nights INTEGER NOT NULL, currency TEXT NOT NULL);
CREATE TABLE members (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL, username TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 0);
CREATE TABLE shopping_lists (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL);
CREATE TABLE shopping_items (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE, title TEXT NOT NULL, quantity TEXT NOT NULL DEFAULT '', bought INTEGER NOT NULL DEFAULT 0);
INSERT INTO users VALUES ('u1','u1','','Mika');
INSERT INTO trips VALUES ('t1','Trip 1','u1','','2026-11-20',3,'CZK');
INSERT INTO shopping_lists VALUES ('l1','t1','Food');
INSERT INTO shopping_items VALUES ('i1','t1','l1','Tofu','400 g',0),('i2','t1','l1','Milk','1.5 L',0),('i3','t1','l1','Bread','',0);
`);
  migrateLists(db);
  const loaded = tripLists(db, 't1').shoppingLists[0].items;
  assert.deepEqual(
    loaded.map(({ title, portions, amount, unit, scheduled }) => ({
      title,
      portions,
      amount,
      unit,
      scheduled
    })),
    [
      { title: 'Tofu', portions: 400, amount: 400, unit: 'g', scheduled: false },
      { title: 'Milk', portions: 1.5, amount: 1.5, unit: 'L', scheduled: false },
      { title: 'Bread', portions: 1, amount: 1, unit: '', scheduled: false }
    ]
  );
});

test('bring items support claiming, toggling, sorting done last, and member deletion cascade', () => {
  const db = createDb();
  const speaker = saveBringItem(db, 't1', {
    member_id: 'm1',
    title: 'JBL speaker',
    quantity: ''
  });
  const charger = saveBringItem(db, 't1', {
    member_id: 'm1',
    title: 'Charger',
    quantity: ''
  });
  const bags = saveBringItem(db, 't1', {
    member_id: null,
    title: 'Trash bags',
    quantity: '60 L'
  });

  toggleBringItem(db, 't1', speaker, true);
  claimBringItem(db, 't1', bags, 'm2');
  assert.throws(() => claimBringItem(db, 't1', bags, 'm3'), /Choose someone/);

  let loaded = tripLists(db, 't1');
  assert.deepEqual(
    loaded.bringItems.filter((i) => i.member_id === 'm1').map((i) => i.id),
    [charger, speaker]
  );
  assert.equal(loaded.bringItems.find((i) => i.id === bags)?.member_id, 'm2');

  const food = saveShoppingList(db, 't1', { name: 'Food' });
  saveShoppingItem(db, 't1', {
    list_id: food,
    title: 'Tofu',
    portion_size: 400,
    unit: 'g'
  });

  db.prepare('DELETE FROM members WHERE id=?').run('m2');
  loaded = tripLists(db, 't1');
  assert.equal(loaded.bringItems.find((i) => i.id === bags)?.member_id, null);

  deleteBringItem(db, 't1', speaker);
  assert.equal(tripLists(db, 't1').bringItems.length, 2);

  db.prepare('DELETE FROM trips WHERE id=?').run('t1');
  assert.equal(tripLists(db, 't1').shoppingLists.length, 0);
  assert.equal(tripLists(db, 't1').bringItems.length, 0);
});

test('addBringItems supports multiple unassigned copies and adding to everybody', () => {
  const db = createDb();
  const copies = addBringItems(db, 't1', {
    member_id: null,
    title: 'Camping chair',
    quantity: '',
    count: 3
  });
  assert.equal(copies.length, 3);
  assert.equal(new Set(copies.map((item) => item.id)).size, 3);
  assert.ok(copies.every((item) => item.member_id === null && item.title === 'Camping chair'));

  const forAll = addBringItems(db, 't1', {
    member_id: null,
    title: 'Passport',
    quantity: '',
    everybody: true
  });
  assert.deepEqual(
    forAll.map((item) => item.member_id),
    ['m1', 'm2']
  );

  assert.throws(() => parseBringCount('0'), /between 1 and 50/);
  assert.throws(() => parseBringCount('51'), /between 1 and 50/);
  assert.throws(() => parseBringCount('1.5'), /between 1 and 50/);

  const loaded = tripLists(db, 't1').bringItems;
  assert.equal(loaded.filter((item) => item.title === 'Camping chair').length, 3);
  assert.equal(loaded.filter((item) => item.title === 'Passport').length, 2);
});

test('compound shopping items sync sub-items, bought status, per-unit quantities, and cascade delete', () => {
  const db = createDb();
  const food = saveShoppingList(db, 't1', { name: 'Food' });
  const salad = saveShoppingItem(db, 't1', {
    list_id: food,
    title: 'Caesar salad',
    unit: ''
  });

  const parsed = parseShoppingSubItems(
    JSON.stringify([
      { title: 'Chicken', amount: '300', unit: 'g' },
      { title: 'Parmesan', amount: 80, unit: 'g' }
    ])
  );
  const saved = saveShoppingSubItems(db, 't1', salad, parsed);
  assert.equal(saved.length, 2);
  const [chicken, parmesan] = saved;

  toggleShoppingSubItem(db, 't1', parmesan.id, true);
  let item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.bought, false);
  assert.deepEqual(
    item.sub_items.map((sub) => [sub.title, sub.bought]),
    [
      ['Chicken', false],
      ['Parmesan', true]
    ]
  );

  const resaved = saveShoppingSubItems(db, 't1', salad, [
    { id: chicken.id, title: 'Chicken breast', amount: 350, unit: 'g' },
    { id: parmesan.id, title: 'Parmesan', amount: 80, unit: 'g' },
    { title: 'Lettuce', amount: 1, unit: 'pcs' }
  ]);
  assert.equal(resaved[0].id, chicken.id);
  assert.equal(resaved[1].id, parmesan.id);
  assert.equal(resaved[1].bought, true);
  assert.equal(resaved.length, 3);

  updateShoppingSubItemQuantity(db, 't1', parmesan.id, 100, 'g');
  assert.throws(
    () => updateShoppingSubItemQuantity(db, 't2', parmesan.id, 50, 'g'),
    /Item not found/
  );
  assert.throws(
    () => updateShoppingSubItemQuantity(db, 't1', parmesan.id, 0, 'g'),
    /greater than zero/
  );

  toggleShoppingItem(db, 't1', salad, true);
  item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.bought, true);
  assert.ok(item.sub_items.every((sub) => sub.bought));
  assert.equal(item.sub_items.find((sub) => sub.id === parmesan.id)?.amount, 100);

  toggleShoppingSubItem(db, 't1', chicken.id, false);
  item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.bought, false);

  toggleShoppingSubItem(db, 't1', chicken.id, true);
  item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.bought, true);

  deleteShoppingItem(db, 't1', salad);
  const subCount = db.prepare('SELECT COUNT(*) as n FROM shopping_sub_items').get() as {
    n: number;
  };
  assert.equal(subCount.n, 0);
});

test('shopping item per-portion size, consumption-derived portions, and dish owner work and cascade on member deletion', () => {
  const db = createDb();
  const food = saveShoppingList(db, 't1', { name: 'Food', is_food: true });
  const lasagna = saveShoppingItem(db, 't1', {
    list_id: food,
    title: 'Lasagna',
    portion_size: 2,
    unit: 'portions',
    owner_id: 'm1'
  });
  const dinner = saveConsumptionSlot(db, 't1', { day: '2026-11-20', title: 'Dinner' });
  const entry = addConsumptionEntry(db, 't1', { slot_id: dinner, item_id: lasagna });
  setConsumptionPortion(db, 't1', entry.id, 'm1', 1);
  setConsumptionPortion(db, 't1', entry.id, 'm2', 2);

  let item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.portions, 3);
  assert.equal(item.portion_size, 2);
  assert.equal(item.amount, 6);
  assert.equal(item.owner_id, 'm1');

  const updated = updateShoppingItemSpec(db, 't1', lasagna, {
    portion_size: 0.5,
    unit: 'trays'
  });
  assert.deepEqual(updated, { portions: 3, portion_size: 0.5, amount: 1.5, unit: 'trays' });

  setShoppingItemOwner(db, 't1', lasagna, 'm2');
  item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.owner_id, 'm2');
  assert.equal(item.amount, 1.5);

  assert.throws(() => setShoppingItemOwner(db, 't1', lasagna, 'm3'), /Choose someone/);
  assert.throws(() => setShoppingItemOwner(db, 't2', lasagna, 'm3'), /Item not found/);

  // Deleting m2 removes both dish owner and m2's 2 consumption portions (leaving m1's 1).
  db.prepare('DELETE FROM members WHERE id=?').run('m2');
  item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.owner_id, null);
  assert.equal(item.portions, 1);
  assert.equal(item.amount, 0.5);

  setShoppingItemOwner(db, 't1', lasagna, 'm1');
  setShoppingItemOwner(db, 't1', lasagna, null);
  assert.equal(tripLists(db, 't1').shoppingLists[0].items[0].owner_id, null);
});

test('legacy shopping_item_portions table migrates cleanly and drops per-user table', () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, name TEXT NOT NULL);
CREATE TABLE trips (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, owner_id TEXT NOT NULL REFERENCES users(id), house TEXT NOT NULL DEFAULT '', start TEXT NOT NULL, nights INTEGER NOT NULL, currency TEXT NOT NULL);
CREATE TABLE members (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL, username TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 0);
CREATE TABLE shopping_lists (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0);
CREATE TABLE shopping_items (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 quantity TEXT NOT NULL DEFAULT '',
 amount REAL NOT NULL DEFAULT 1 CHECK(amount >= 0),
 unit TEXT NOT NULL DEFAULT '',
 portion_size REAL CHECK(portion_size IS NULL OR portion_size > 0),
 bought INTEGER NOT NULL DEFAULT 0 CHECK(bought IN (0, 1)),
 position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE shopping_item_portions (
 item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 amount REAL NOT NULL CHECK(amount > 0),
 PRIMARY KEY(item_id, member_id)
);
INSERT INTO users VALUES ('u1','u1','','Mika'),('u2','u2','','Anna');
INSERT INTO trips VALUES ('t1','Trip 1','u1','','2026-11-20',3,'CZK');
INSERT INTO members VALUES ('m1','t1','Mika','mika',0),('m2','t1','Anna','anna',1);
INSERT INTO shopping_lists VALUES ('l1','t1','Food',0);
INSERT INTO shopping_items VALUES
 ('i1','t1','l1','Lasagna','',6,'trays',2,0,0),
 ('i2','t1','l1','Tabs','',6,'шт.',NULL,0,1),
 ('i3','t1','l1','Milk','',3.5,'L',0.5,0,2),
 ('i4','t1','l1','Zeroed','',0,'pcs',2,0,3);
INSERT INTO shopping_item_portions VALUES ('i1','m1',1),('i1','m2',2);
`);

  migrateLists(db);
  migrateLists(db);

  const tableExists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='shopping_item_portions'")
    .get();
  assert.equal(tableExists, undefined);

  const items = tripLists(db, 't1').shoppingLists[0].items;
  assert.deepEqual(
    items.map(({ id, portions, portion_size, amount, scheduled, owner_id }) => ({
      id,
      portions,
      portion_size,
      amount,
      scheduled,
      owner_id
    })),
    [
      { id: 'i1', portions: 3, portion_size: 2, amount: 6, scheduled: false, owner_id: null },
      { id: 'i2', portions: 6, portion_size: 1, amount: 6, scheduled: false, owner_id: null },
      { id: 'i3', portions: 7, portion_size: 0.5, amount: 3.5, scheduled: false, owner_id: null },
      { id: 'i4', portions: 0, portion_size: 2, amount: 0, scheduled: false, owner_id: null }
    ]
  );
});

test('legacy shopping_items CHECK(amount > 0) migrates cleanly with consumption tables and owner_id', () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, name TEXT NOT NULL);
CREATE TABLE trips (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, owner_id TEXT NOT NULL REFERENCES users(id), house TEXT NOT NULL DEFAULT '', start TEXT NOT NULL, nights INTEGER NOT NULL, currency TEXT NOT NULL);
CREATE TABLE members (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL, username TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 0);
CREATE TABLE shopping_lists (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL);
CREATE TABLE shopping_items (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 quantity TEXT NOT NULL DEFAULT '',
 amount REAL NOT NULL DEFAULT 1 CHECK(amount > 0),
 unit TEXT NOT NULL DEFAULT '',
 bought INTEGER NOT NULL DEFAULT 0 CHECK(bought IN (0, 1))
);
CREATE TABLE shopping_item_choices (
 item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 mode TEXT NOT NULL CHECK(mode IN ('exclude', 'full')),
 PRIMARY KEY(item_id, member_id)
);
CREATE TABLE shopping_sub_items (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 amount REAL NOT NULL DEFAULT 1 CHECK(amount > 0),
 unit TEXT NOT NULL DEFAULT '',
 bought INTEGER NOT NULL DEFAULT 0 CHECK(bought IN (0, 1))
);
INSERT INTO users VALUES ('u1','u1','','Mika');
INSERT INTO trips VALUES ('t1','Trip 1','u1','','2026-11-20',3,'CZK');
INSERT INTO members VALUES ('m1','t1','Mika','mika',0);
INSERT INTO shopping_lists VALUES ('l1','t1','Food');
INSERT INTO shopping_items VALUES ('i1','t1','l1','Kofola','',1,'L',0),('i2','t1','l1','Lasagna','',5,'portions',0);
INSERT INTO shopping_item_choices VALUES ('i1','m1','full');
INSERT INTO shopping_sub_items VALUES ('s1','t1','i2','Pasta',50,'g',0);
`);

  migrateLists(db);

  const items = tripLists(db, 't1').shoppingLists[0].items;
  assert.deepEqual(
    items.map((item) => [item.id, item.portions, item.portion_size, item.amount, item.owner_id]),
    [
      ['i1', 1, 1, 1, null],
      ['i2', 5, 1, 5, null]
    ]
  );
  assert.equal(items[1].sub_items.length, 1);

  saveShoppingList(db, 't1', { id: 'l1', name: 'Food', is_food: true });
  const slot = saveConsumptionSlot(db, 't1', { day: '2026-11-20', title: 'Dinner' });
  const entry = addConsumptionEntry(db, 't1', { slot_id: slot, item_id: 'i2' });
  setConsumptionPortion(db, 't1', entry.id, 'm1', 2);
  updateShoppingItemSpec(db, 't1', 'i2', { portion_size: 250, unit: 'g' });
  setShoppingItemOwner(db, 't1', 'i2', 'm1');
  const updated = tripLists(db, 't1').shoppingLists[0].items[1];
  assert.equal(updated.portions, 2);
  assert.equal(updated.portion_size, 250);
  assert.equal(updated.amount, 500);
  assert.equal(updated.owner_id, 'm1');
  assert.equal(updated.sub_items.length, 1);
});

test('reordering shopping items, ingredients, and bring items persists order and cross-container moves', () => {
  const db = createDb();
  const groceries = saveShoppingList(db, 't1', { name: 'Groceries' });
  const drinks = saveShoppingList(db, 't1', { name: 'Drinks' });
  const otherList = saveShoppingList(db, 't2', { name: 'Other' });
  const otherItem = saveShoppingItem(db, 't2', {
    list_id: otherList,
    title: 'Foreign',
    unit: ''
  });

  const a = saveShoppingItem(db, 't1', {
    list_id: groceries,
    title: 'Apples',
    unit: ''
  });
  const b = saveShoppingItem(db, 't1', { list_id: groceries, title: 'Bread', unit: '' });
  const c = saveShoppingItem(db, 't1', { list_id: groceries, title: 'Salad', unit: '' });
  const d = saveShoppingItem(db, 't1', { list_id: drinks, title: 'Juice', unit: '' });

  reorderShoppingItems(db, 't1', groceries, [c, a, otherItem, b]);
  let loaded = tripLists(db, 't1');
  assert.deepEqual(
    loaded.shoppingLists[0].items.map((item) => item.id),
    [c, a, b]
  );
  assert.equal(tripLists(db, 't2').shoppingLists[0].items[0].id, otherItem);

  reorderShoppingItems(db, 't1', drinks, [a, d]);
  loaded = tripLists(db, 't1');
  assert.deepEqual(
    loaded.shoppingLists[0].items.map((item) => item.id),
    [c, b]
  );
  assert.deepEqual(
    loaded.shoppingLists[1].items.map((item) => item.id),
    [a, d]
  );

  const subs = saveShoppingSubItems(db, 't1', c, [
    { title: 'Chicken', amount: 300, unit: 'g' },
    { title: 'Lettuce', amount: 1, unit: 'pcs' },
    { title: 'Parmesan', amount: 80, unit: 'g' }
  ]);
  reorderShoppingSubItems(db, 't1', c, [subs[2].id, subs[0].id, subs[1].id]);
  loaded = tripLists(db, 't1');
  assert.deepEqual(
    loaded.shoppingLists[0].items[0].sub_items.map((sub) => sub.title),
    ['Parmesan', 'Chicken', 'Lettuce']
  );
  assert.throws(() => reorderShoppingSubItems(db, 't2', c, [subs[0].id]), /Item not found/);

  const b1 = saveBringItem(db, 't1', { member_id: 'm1', title: 'Speaker', quantity: '' });
  const b2 = saveBringItem(db, 't1', { member_id: 'm1', title: 'Charger', quantity: '' });
  const b3 = saveBringItem(db, 't1', { member_id: null, title: 'Trash bags', quantity: '' });
  const b4 = saveBringItem(db, 't1', { member_id: null, title: 'Matches', quantity: '' });

  reorderBringItems(db, 't1', 'm1', [b2, b3, b1]);
  reorderBringItems(db, 't1', null, [b4]);
  loaded = tripLists(db, 't1');
  assert.deepEqual(
    loaded.bringItems.filter((item) => item.member_id === 'm1').map((item) => item.id),
    [b2, b3, b1]
  );
  assert.deepEqual(
    loaded.bringItems.filter((item) => item.member_id === null).map((item) => item.id),
    [b4]
  );
  assert.deepEqual(parseReorderIds(JSON.stringify([b1, b1, b2])), [b1, b2]);
  assert.throws(() => parseReorderIds('not-json'), /Invalid order/);
});

test('reordering shopping lists persists order, preserves omitted lists, and migrates legacy tables', () => {
  const db = createDb();
  const groceries = saveShoppingList(db, 't1', { name: 'Groceries' });
  const drinks = saveShoppingList(db, 't1', { name: 'Drinks' });
  const snacks = saveShoppingList(db, 't1', { name: 'Snacks' });
  const foreign = saveShoppingList(db, 't2', { name: 'Foreign' });

  reorderShoppingLists(db, 't1', [snacks, foreign, groceries]);
  assert.deepEqual(
    tripLists(db, 't1').shoppingLists.map((list) => list.id),
    [snacks, groceries, drinks]
  );
  assert.deepEqual(
    tripLists(db, 't2').shoppingLists.map((list) => list.id),
    [foreign]
  );

  const bakery = saveShoppingList(db, 't1', { name: 'Bakery' });
  assert.deepEqual(
    tripLists(db, 't1').shoppingLists.map((list) => list.id),
    [snacks, groceries, drinks, bakery]
  );

  const legacyDb = new Database(':memory:');
  legacyDb.pragma('foreign_keys = ON');
  legacyDb.exec(`
CREATE TABLE trips (id TEXT PRIMARY KEY);
CREATE TABLE members (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE);
CREATE TABLE shopping_lists (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 UNIQUE(trip_id, name COLLATE NOCASE)
);
INSERT INTO trips VALUES ('t1');
INSERT INTO shopping_lists VALUES ('l1','t1','First'),('l2','t1','Second');
`);
  migrateLists(legacyDb);
  assert.deepEqual(
    tripLists(legacyDb, 't1').shoppingLists.map((list) => list.id),
    ['l1', 'l2']
  );
  reorderShoppingLists(legacyDb, 't1', ['l2', 'l1']);
  assert.deepEqual(
    tripLists(legacyDb, 't1').shoppingLists.map((list) => list.id),
    ['l2', 'l1']
  );
});
