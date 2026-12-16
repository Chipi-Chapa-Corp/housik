import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
  claimBringItem,
  deleteBringItem,
  deleteShoppingItem,
  deleteShoppingList,
  migrateLists,
  saveBringItem,
  saveShoppingItem,
  saveShoppingList,
  setShoppingItemChoice,
  toggleBringItem,
  toggleShoppingItem,
  tripLists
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

test('shopping lists, items, and per-member choices enforce trip isolation and uniqueness', () => {
  const db = createDb();
  const groceries = saveShoppingList(db, 't1', { name: 'Groceries' });
  const drinks = saveShoppingList(db, 't1', { name: 'Drinks' });

  assert.throws(() => saveShoppingList(db, 't1', { name: 'groceries' }), /already used/);
  saveShoppingList(db, 't2', { name: 'Groceries' });

  saveShoppingList(db, 't1', { id: groceries, name: 'Food' });
  const item = saveShoppingItem(db, 't1', {
    list_id: groceries,
    title: 'Oat milk',
    quantity: '2 L'
  });

  setShoppingItemChoice(db, 't1', item, 'm1', 'exclude');
  setShoppingItemChoice(db, 't1', item, 'm2', 'full');
  toggleShoppingItem(db, 't1', item);

  assert.throws(() => setShoppingItemChoice(db, 't1', item, 'm3', 'exclude'), /Choose someone/);
  assert.throws(() => toggleShoppingItem(db, 't2', item), /Item not found/);

  let loaded = tripLists(db, 't1');
  assert.equal(loaded.shoppingLists.length, 2);
  assert.equal(loaded.shoppingLists[0].name, 'Food');
  assert.equal(loaded.shoppingLists[0].items[0].bought, true);
  assert.deepEqual(loaded.shoppingLists[0].items[0].choices, [
    { member_id: 'm1', mode: 'exclude' },
    { member_id: 'm2', mode: 'full' }
  ]);

  setShoppingItemChoice(db, 't1', item, 'm1', 'share');
  saveShoppingItem(db, 't1', { id: item, list_id: drinks, title: 'Oat milk', quantity: '3 L' });
  loaded = tripLists(db, 't1');
  assert.equal(loaded.shoppingLists[0].items.length, 0);
  assert.equal(loaded.shoppingLists[1].items[0].quantity, '3 L');
  assert.deepEqual(loaded.shoppingLists[1].items[0].choices, [{ member_id: 'm2', mode: 'full' }]);

  deleteShoppingItem(db, 't1', item);
  deleteShoppingList(db, 't1', groceries);
  assert.equal(tripLists(db, 't1').shoppingLists.length, 1);
  assert.equal(tripLists(db, 't1').shoppingLists[0].items.length, 0);
});

test('bring items support claiming, toggling, reassigning, and member deletion cascade', () => {
  const db = createDb();
  const speaker = saveBringItem(db, 't1', {
    member_id: 'm1',
    title: 'JBL speaker',
    quantity: ''
  });
  const bags = saveBringItem(db, 't1', {
    member_id: null,
    title: 'Trash bags',
    quantity: '60 L'
  });

  toggleBringItem(db, 't1', speaker);
  claimBringItem(db, 't1', bags, 'm2');
  assert.throws(() => claimBringItem(db, 't1', bags, 'm3'), /Choose someone/);

  let loaded = tripLists(db, 't1');
  assert.equal(loaded.bringItems.find((i) => i.id === speaker)?.done, true);
  assert.equal(loaded.bringItems.find((i) => i.id === bags)?.member_id, 'm2');

  const food = saveShoppingList(db, 't1', { name: 'Food' });
  const tofu = saveShoppingItem(db, 't1', { list_id: food, title: 'Tofu', quantity: '400 g' });
  setShoppingItemChoice(db, 't1', tofu, 'm2', 'exclude');

  db.prepare('DELETE FROM members WHERE id=?').run('m2');
  loaded = tripLists(db, 't1');
  assert.equal(loaded.bringItems.find((i) => i.id === bags)?.member_id, null);
  assert.deepEqual(loaded.shoppingLists[0].items[0].choices, []);

  deleteBringItem(db, 't1', speaker);
  assert.equal(tripLists(db, 't1').bringItems.length, 1);

  db.prepare('DELETE FROM trips WHERE id=?').run('t1');
  assert.equal(tripLists(db, 't1').shoppingLists.length, 0);
  assert.equal(tripLists(db, 't1').bringItems.length, 0);
});
