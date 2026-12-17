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
  parsePortionAmount,
  parseShoppingSubItems,
  saveBringItem,
  saveShoppingItem,
  saveShoppingList,
  saveShoppingSubItems,
  setShoppingItemChoice,
  setShoppingItemPortion,
  toggleBringItem,
  toggleShoppingItem,
  toggleShoppingSubItem,
  tripLists,
  updateShoppingItemQuantity,
  updateShoppingSubItemQuantity
} from '../src/lib/server/lists.ts';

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

test('shopping lists, numeric quantities, units, choices, and bought sorting work end to end', () => {
  const db = createDb();
  const groceries = saveShoppingList(db, 't1', { name: 'Groceries' });
  const drinks = saveShoppingList(db, 't1', { name: 'Drinks' });

  assert.throws(() => saveShoppingList(db, 't1', { name: 'groceries' }), /already used/);
  saveShoppingList(db, 't2', { name: 'Groceries' });

  saveShoppingList(db, 't1', { id: groceries, name: 'Food' });
  const milk = saveShoppingItem(db, 't1', {
    list_id: groceries,
    title: 'Oat milk',
    amount: 2,
    unit: 'L'
  });
  const bread = saveShoppingItem(db, 't1', {
    list_id: groceries,
    title: 'Bread',
    amount: 1,
    unit: ''
  });

  setShoppingItemChoice(db, 't1', milk, 'm1', 'exclude');
  setShoppingItemChoice(db, 't1', milk, 'm2', 'full');
  toggleShoppingItem(db, 't1', milk, true);
  updateShoppingItemQuantity(db, 't1', milk, 3.5, 'L');

  assert.throws(() => setShoppingItemChoice(db, 't1', milk, 'm3', 'exclude'), /Choose someone/);
  assert.throws(() => toggleShoppingItem(db, 't2', milk), /Item not found/);
  assert.throws(() => updateShoppingItemQuantity(db, 't1', milk, 0, 'L'), /greater than zero/);

  let loaded = tripLists(db, 't1');
  assert.equal(loaded.shoppingLists.length, 2);
  assert.equal(loaded.shoppingLists[0].name, 'Food');
  assert.deepEqual(
    loaded.shoppingLists[0].items.map((item) => item.id),
    [bread, milk]
  );
  assert.equal(loaded.shoppingLists[0].items[1].bought, true);
  assert.equal(loaded.shoppingLists[0].items[1].amount, 3.5);
  assert.equal(loaded.shoppingLists[0].items[1].unit, 'L');
  assert.deepEqual(loaded.shoppingLists[0].items[1].choices, [
    { member_id: 'm1', mode: 'exclude' },
    { member_id: 'm2', mode: 'full' }
  ]);

  setShoppingItemChoice(db, 't1', milk, 'm1', 'share');
  saveShoppingItem(db, 't1', {
    id: milk,
    list_id: drinks,
    title: 'Oat milk',
    amount: 4,
    unit: 'bottles'
  });
  loaded = tripLists(db, 't1');
  assert.equal(loaded.shoppingLists[0].items.length, 1);
  assert.equal(loaded.shoppingLists[1].items[0].amount, 4);
  assert.equal(loaded.shoppingLists[1].items[0].unit, 'bottles');
  assert.deepEqual(loaded.shoppingLists[1].items[0].choices, [{ member_id: 'm2', mode: 'full' }]);

  deleteShoppingItem(db, 't1', milk);
  deleteShoppingList(db, 't1', groceries);
  assert.equal(tripLists(db, 't1').shoppingLists.length, 1);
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
    loaded.map(({ title, amount, unit }) => ({ title, amount, unit })),
    [
      { title: 'Tofu', amount: 400, unit: 'g' },
      { title: 'Milk', amount: 1.5, unit: 'L' },
      { title: 'Bread', amount: 1, unit: '' }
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
  const tofu = saveShoppingItem(db, 't1', {
    list_id: food,
    title: 'Tofu',
    amount: 400,
    unit: 'g'
  });
  setShoppingItemChoice(db, 't1', tofu, 'm2', 'exclude');

  db.prepare('DELETE FROM members WHERE id=?').run('m2');
  loaded = tripLists(db, 't1');
  assert.equal(loaded.bringItems.find((i) => i.id === bags)?.member_id, null);
  assert.deepEqual(loaded.shoppingLists[0].items[0].choices, []);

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
    amount: 2,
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

test('per-person shopping portions sum automatically, sync with exclude, and cascade on member deletion', () => {
  const db = createDb();
  const food = saveShoppingList(db, 't1', { name: 'Food' });
  const lasagna = saveShoppingItem(db, 't1', {
    list_id: food,
    title: 'Lasagna',
    amount: 2,
    unit: 'portions',
    member_id: 'm1'
  });

  let item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.amount, 2);
  assert.deepEqual(item.portions, [{ member_id: 'm1', amount: 2 }]);

  const afterAnna = setShoppingItemPortion(db, 't1', lasagna, 'm2', 1.5);
  assert.equal(afterAnna.amount, 3.5);
  assert.deepEqual(afterAnna.portions, [
    { member_id: 'm1', amount: 2 },
    { member_id: 'm2', amount: 1.5 }
  ]);

  saveShoppingItem(db, 't1', {
    id: lasagna,
    list_id: food,
    title: 'Lasagna bolognese',
    amount: 99,
    unit: 'servings'
  });
  item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.title, 'Lasagna bolognese');
  assert.equal(item.unit, 'servings');
  assert.equal(item.amount, 3.5);

  setShoppingItemChoice(db, 't1', lasagna, 'm2', 'exclude');
  item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.amount, 2);
  assert.deepEqual(item.portions, [{ member_id: 'm1', amount: 2 }]);
  assert.deepEqual(item.choices, [{ member_id: 'm2', mode: 'exclude' }]);

  setShoppingItemPortion(db, 't1', lasagna, 'm2', 1);
  item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.amount, 3);
  assert.deepEqual(item.choices, []);

  assert.throws(() => setShoppingItemPortion(db, 't1', lasagna, 'm3', 1), /Choose someone/);
  assert.throws(() => setShoppingItemPortion(db, 't2', lasagna, 'm3', 1), /Item not found/);
  assert.throws(() => parsePortionAmount('-1'), /zero or more/);

  db.prepare('DELETE FROM members WHERE id=?').run('m2');
  item = tripLists(db, 't1').shoppingLists[0].items[0];
  assert.equal(item.amount, 2);
  assert.deepEqual(item.portions, [{ member_id: 'm1', amount: 2 }]);

  const afterZero = setShoppingItemPortion(db, 't1', lasagna, 'm1', 0);
  assert.equal(afterZero.amount, 0);
  assert.deepEqual(afterZero.portions, []);
  assert.equal(tripLists(db, 't1').shoppingLists[0].items[0].amount, 0);
});

test('legacy shopping_items CHECK(amount > 0) migrates cleanly to allow zero portion totals', () => {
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

  let items = tripLists(db, 't1').shoppingLists[0].items;
  assert.deepEqual(
    items.map((item) => [item.id, item.amount]),
    [
      ['i1', 1],
      ['i2', 5]
    ]
  );
  assert.deepEqual(items[0].choices, [{ member_id: 'm1', mode: 'full' }]);
  assert.equal(items[1].sub_items.length, 1);

  setShoppingItemPortion(db, 't1', 'i2', 'm1', 2);
  assert.equal(tripLists(db, 't1').shoppingLists[0].items[1].amount, 2);

  setShoppingItemPortion(db, 't1', 'i2', 'm1', 0);
  items = tripLists(db, 't1').shoppingLists[0].items;
  assert.equal(items[1].amount, 0);
  assert.deepEqual(items[1].portions, []);
  assert.equal(items[1].sub_items.length, 1);
});
