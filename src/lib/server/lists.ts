import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  BringItem,
  ShoppingChoice,
  ShoppingChoiceMode,
  ShoppingItem,
  ShoppingList
} from '#lib/types.ts';

export function migrateLists(db: Database.Database) {
  db.exec(`
CREATE TABLE IF NOT EXISTS shopping_lists (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 UNIQUE(trip_id, name COLLATE NOCASE)
);
CREATE TABLE IF NOT EXISTS shopping_items (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 quantity TEXT NOT NULL DEFAULT '',
 bought INTEGER NOT NULL DEFAULT 0 CHECK(bought IN (0, 1))
);
CREATE TABLE IF NOT EXISTS shopping_item_choices (
 item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 mode TEXT NOT NULL CHECK(mode IN ('exclude', 'full')),
 PRIMARY KEY(item_id, member_id)
);
CREATE TABLE IF NOT EXISTS bring_items (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
 title TEXT NOT NULL,
 quantity TEXT NOT NULL DEFAULT '',
 done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0, 1))
);
`);
}

function assertMember(db: Database.Database, tripId: string, memberId: string) {
  if (!db.prepare('SELECT 1 FROM members WHERE trip_id=? AND id=?').get(tripId, memberId))
    throw new Error('Choose someone on this trip.');
}

function assertList(db: Database.Database, tripId: string, listId: string) {
  if (!db.prepare('SELECT 1 FROM shopping_lists WHERE trip_id=? AND id=?').get(tripId, listId))
    throw new Error('List not found.');
}

export function tripLists(
  db: Database.Database,
  tripId: string
): {
  shoppingLists: ShoppingList[];
  bringItems: BringItem[];
} {
  const lists = db
    .prepare('SELECT id,trip_id,name FROM shopping_lists WHERE trip_id=? ORDER BY rowid')
    .all(tripId) as { id: string; trip_id: string; name: string }[];
  const rawItems = db
    .prepare(
      'SELECT id,list_id,title,quantity,bought FROM shopping_items WHERE trip_id=? ORDER BY rowid'
    )
    .all(tripId) as {
    id: string;
    list_id: string;
    title: string;
    quantity: string;
    bought: number;
  }[];
  const rawChoices = db
    .prepare(
      `SELECT c.item_id,c.member_id,c.mode
       FROM shopping_item_choices c
       JOIN shopping_items i ON i.id=c.item_id
       WHERE i.trip_id=?
       ORDER BY c.rowid`
    )
    .all(tripId) as { item_id: string; member_id: string; mode: ShoppingChoiceMode }[];

  const choicesByItem = new Map<string, ShoppingChoice[]>();
  for (const row of rawChoices) {
    const group = choicesByItem.get(row.item_id);
    const entry: ShoppingChoice = { member_id: row.member_id, mode: row.mode };
    if (group) group.push(entry);
    else choicesByItem.set(row.item_id, [entry]);
  }

  const itemsByList = new Map<string, ShoppingItem[]>();
  for (const row of rawItems) {
    const item: ShoppingItem = {
      id: row.id,
      list_id: row.list_id,
      title: row.title,
      quantity: row.quantity,
      bought: row.bought === 1,
      choices: choicesByItem.get(row.id) ?? []
    };
    const group = itemsByList.get(row.list_id);
    if (group) group.push(item);
    else itemsByList.set(row.list_id, [item]);
  }

  const shoppingLists: ShoppingList[] = lists.map((list) => ({
    ...list,
    items: itemsByList.get(list.id) ?? []
  }));

  const bringItems = (
    db
      .prepare(
        'SELECT id,trip_id,member_id,title,quantity,done FROM bring_items WHERE trip_id=? ORDER BY rowid'
      )
      .all(tripId) as {
      id: string;
      trip_id: string;
      member_id: string | null;
      title: string;
      quantity: string;
      done: number;
    }[]
  ).map((row) => ({ ...row, done: row.done === 1 }));

  return { shoppingLists, bringItems };
}

export function saveShoppingList(
  db: Database.Database,
  tripId: string,
  input: { id?: string; name: string }
): string {
  const listId = input.id || randomUUID();
  const duplicate = db
    .prepare('SELECT id FROM shopping_lists WHERE trip_id=? AND name=? COLLATE NOCASE AND id!=?')
    .get(tripId, input.name, listId);
  if (duplicate) throw new Error('List name is already used.');
  if (input.id) {
    const result = db
      .prepare('UPDATE shopping_lists SET name=? WHERE id=? AND trip_id=?')
      .run(input.name, input.id, tripId);
    if (!result.changes) throw new Error('List not found.');
    return input.id;
  }
  db.prepare('INSERT INTO shopping_lists(id,trip_id,name) VALUES(?,?,?)').run(
    listId,
    tripId,
    input.name
  );
  return listId;
}

export function deleteShoppingList(db: Database.Database, tripId: string, listId: string) {
  db.prepare('DELETE FROM shopping_lists WHERE id=? AND trip_id=?').run(listId, tripId);
}

export function saveShoppingItem(
  db: Database.Database,
  tripId: string,
  input: { id?: string; list_id: string; title: string; quantity: string }
): string {
  assertList(db, tripId, input.list_id);
  if (input.id) {
    const result = db
      .prepare('UPDATE shopping_items SET list_id=?,title=?,quantity=? WHERE id=? AND trip_id=?')
      .run(input.list_id, input.title, input.quantity, input.id, tripId);
    if (!result.changes) throw new Error('Item not found.');
    return input.id;
  }
  const itemId = randomUUID();
  db.prepare(
    'INSERT INTO shopping_items(id,trip_id,list_id,title,quantity,bought) VALUES(?,?,?,?,?,0)'
  ).run(itemId, tripId, input.list_id, input.title, input.quantity);
  return itemId;
}

export function toggleShoppingItem(db: Database.Database, tripId: string, itemId: string) {
  const result = db
    .prepare('UPDATE shopping_items SET bought=1-bought WHERE id=? AND trip_id=?')
    .run(itemId, tripId);
  if (!result.changes) throw new Error('Item not found.');
}

export function setShoppingItemChoice(
  db: Database.Database,
  tripId: string,
  itemId: string,
  memberId: string,
  mode: 'share' | ShoppingChoiceMode
) {
  assertMember(db, tripId, memberId);
  if (!db.prepare('SELECT 1 FROM shopping_items WHERE id=? AND trip_id=?').get(itemId, tripId))
    throw new Error('Item not found.');
  if (mode === 'share') {
    db.prepare('DELETE FROM shopping_item_choices WHERE item_id=? AND member_id=?').run(
      itemId,
      memberId
    );
    return;
  }
  db.prepare(
    `INSERT INTO shopping_item_choices(item_id,member_id,mode) VALUES(?,?,?)
     ON CONFLICT(item_id,member_id) DO UPDATE SET mode=excluded.mode`
  ).run(itemId, memberId, mode);
}

export function deleteShoppingItem(db: Database.Database, tripId: string, itemId: string) {
  db.prepare('DELETE FROM shopping_items WHERE id=? AND trip_id=?').run(itemId, tripId);
}

export function saveBringItem(
  db: Database.Database,
  tripId: string,
  input: { id?: string; member_id: string | null; title: string; quantity: string }
): string {
  if (input.member_id !== null) assertMember(db, tripId, input.member_id);
  if (input.id) {
    const result = db
      .prepare('UPDATE bring_items SET member_id=?,title=?,quantity=? WHERE id=? AND trip_id=?')
      .run(input.member_id, input.title, input.quantity, input.id, tripId);
    if (!result.changes) throw new Error('Item not found.');
    return input.id;
  }
  const itemId = randomUUID();
  db.prepare(
    'INSERT INTO bring_items(id,trip_id,member_id,title,quantity,done) VALUES(?,?,?,?,?,0)'
  ).run(itemId, tripId, input.member_id, input.title, input.quantity);
  return itemId;
}

export function toggleBringItem(db: Database.Database, tripId: string, itemId: string) {
  const result = db
    .prepare('UPDATE bring_items SET done=1-done WHERE id=? AND trip_id=?')
    .run(itemId, tripId);
  if (!result.changes) throw new Error('Item not found.');
}

export function claimBringItem(
  db: Database.Database,
  tripId: string,
  itemId: string,
  memberId: string
) {
  assertMember(db, tripId, memberId);
  const result = db
    .prepare('UPDATE bring_items SET member_id=? WHERE id=? AND trip_id=?')
    .run(memberId, itemId, tripId);
  if (!result.changes) throw new Error('Item not found.');
}

export function deleteBringItem(db: Database.Database, tripId: string, itemId: string) {
  db.prepare('DELETE FROM bring_items WHERE id=? AND trip_id=?').run(itemId, tripId);
}
