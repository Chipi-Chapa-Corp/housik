import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  BringItem,
  ShoppingItem,
  ShoppingList,
  ShoppingPortion,
  ShoppingSubItem
} from '#lib/types.ts';

export type ShoppingSubItemInput = {
  id?: string;
  title: string;
  amount: number;
  unit: string;
  bought?: boolean;
};

function parseLegacyQuantity(raw: string): { amount: number; unit: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { amount: 1, unit: '' };
  const match = trimmed.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
  if (!match) return { amount: 1, unit: trimmed.slice(0, 20) };
  const parsed = Number(match[1].replace(',', '.'));
  const amount = Number.isFinite(parsed) && parsed > 0 && parsed <= 100_000 ? parsed : 1;
  return { amount, unit: match[2].trim().slice(0, 20) };
}

function roundAmount(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function parseItemAmount(value: unknown): number {
  const text = String(value ?? '')
    .trim()
    .replace(',', '.');
  if (!text) return 1;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000)
    throw new Error('Enter a quantity greater than zero.');
  return roundAmount(parsed);
}

export function parsePortionAmount(value: unknown): number {
  const text = String(value ?? '')
    .trim()
    .replace(',', '.');
  if (!text) return 0;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100_000)
    throw new Error('Enter a quantity of zero or more.');
  return roundAmount(parsed);
}

export function parseBringCount(value: unknown): number {
  const text = String(value ?? '').trim();
  if (!text) return 1;
  if (!/^\d+$/.test(text)) throw new Error('Amount must be a whole number between 1 and 50.');
  const parsed = Number(text);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50)
    throw new Error('Amount must be a whole number between 1 and 50.');
  return parsed;
}

export function parseReorderIds(raw: unknown): string[] {
  let parsed: unknown;
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    throw new Error('Invalid order.');
  }
  if (!Array.isArray(parsed) || parsed.length > 500) throw new Error('Invalid order.');
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of parsed) {
    if (typeof entry !== 'string') throw new Error('Invalid order.');
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    ids.push(trimmed);
  }
  return ids;
}

export function migrateLists(db: Database.Database) {
  db.exec(`
CREATE TABLE IF NOT EXISTS shopping_lists (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 position INTEGER NOT NULL DEFAULT 0,
 UNIQUE(trip_id, name COLLATE NOCASE)
);
CREATE TABLE IF NOT EXISTS shopping_items (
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
CREATE TABLE IF NOT EXISTS shopping_item_portions (
 item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 amount REAL NOT NULL CHECK(amount > 0),
 PRIMARY KEY(item_id, member_id)
);
CREATE TABLE IF NOT EXISTS shopping_sub_items (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 amount REAL NOT NULL DEFAULT 1 CHECK(amount > 0),
 unit TEXT NOT NULL DEFAULT '',
 bought INTEGER NOT NULL DEFAULT 0 CHECK(bought IN (0, 1)),
 position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bring_items (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
 title TEXT NOT NULL,
 quantity TEXT NOT NULL DEFAULT '',
 done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0, 1)),
 position INTEGER NOT NULL DEFAULT 0
);
`);

  const columns = db.prepare('PRAGMA table_info(shopping_items)').all() as { name: string }[];
  const hasAmount = columns.some((column) => column.name === 'amount');
  const hasUnit = columns.some((column) => column.name === 'unit');
  const hasPortionSize = columns.some((column) => column.name === 'portion_size');
  if (!hasAmount || !hasUnit) {
    db.transaction(() => {
      if (!hasAmount)
        db.exec('ALTER TABLE shopping_items ADD COLUMN amount REAL NOT NULL DEFAULT 1');
      if (!hasUnit) db.exec("ALTER TABLE shopping_items ADD COLUMN unit TEXT NOT NULL DEFAULT ''");
      const rows = db.prepare('SELECT id,quantity FROM shopping_items').all() as {
        id: string;
        quantity: string;
      }[];
      const update = db.prepare('UPDATE shopping_items SET amount=?,unit=? WHERE id=?');
      for (const row of rows) {
        const { amount, unit } = parseLegacyQuantity(row.quantity);
        update.run(amount, unit, row.id);
      }
    })();
  }
  if (!hasPortionSize) {
    db.exec('ALTER TABLE shopping_items ADD COLUMN portion_size REAL');
  }

  for (const table of [
    'shopping_lists',
    'shopping_items',
    'shopping_sub_items',
    'bring_items'
  ] as const) {
    const tableColumns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!tableColumns.some((column) => column.name === 'position')) {
      db.transaction(() => {
        db.exec(`ALTER TABLE ${table} ADD COLUMN position INTEGER NOT NULL DEFAULT 0`);
        db.exec(`UPDATE ${table} SET position = rowid`);
      })();
    }
  }

  const itemTable = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='shopping_items'")
    .get() as { sql: string } | undefined;
  if (itemTable?.sql && /CHECK\s*\(\s*amount\s*>\s*0\s*\)/i.test(itemTable.sql)) {
    const fkEnabled = Boolean(db.pragma('foreign_keys', { simple: true }));
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(`
CREATE TABLE shopping_items_next (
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
INSERT INTO shopping_items_next(rowid,id,trip_id,list_id,title,quantity,amount,unit,portion_size,bought,position)
SELECT rowid,id,trip_id,list_id,title,quantity,amount,unit,portion_size,bought,position FROM shopping_items;
DROP TABLE shopping_items;
ALTER TABLE shopping_items_next RENAME TO shopping_items;
`);
      })();
    } finally {
      db.pragma(`foreign_keys = ${fkEnabled ? 'ON' : 'OFF'}`);
    }
  }
  db.exec('DROP TABLE IF EXISTS shopping_item_choices');
}

function nextShoppingListPosition(db: Database.Database, tripId: string): number {
  const row = db
    .prepare('SELECT MAX(position) AS pos FROM shopping_lists WHERE trip_id=?')
    .get(tripId) as { pos: number | null };
  return (row.pos ?? -1) + 1;
}

function nextShoppingItemPosition(db: Database.Database, tripId: string, listId: string): number {
  const row = db
    .prepare('SELECT MAX(position) AS pos FROM shopping_items WHERE trip_id=? AND list_id=?')
    .get(tripId, listId) as { pos: number | null };
  return (row.pos ?? -1) + 1;
}

function nextBringItemPosition(
  db: Database.Database,
  tripId: string,
  memberId: string | null
): number {
  const row = (
    memberId === null
      ? db
          .prepare(
            'SELECT MAX(position) AS pos FROM bring_items WHERE trip_id=? AND member_id IS NULL'
          )
          .get(tripId)
      : db
          .prepare('SELECT MAX(position) AS pos FROM bring_items WHERE trip_id=? AND member_id=?')
          .get(tripId, memberId)
  ) as { pos: number | null };
  return (row.pos ?? -1) + 1;
}

export function assertMember(db: Database.Database, tripId: string, memberId: string) {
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
    .prepare(
      'SELECT id,trip_id,name FROM shopping_lists WHERE trip_id=? ORDER BY position ASC, rowid ASC'
    )
    .all(tripId) as { id: string; trip_id: string; name: string }[];
  const rawItems = db
    .prepare(
      'SELECT id,list_id,title,amount,unit,portion_size,bought FROM shopping_items WHERE trip_id=? ORDER BY bought ASC, position ASC, rowid ASC'
    )
    .all(tripId) as {
    id: string;
    list_id: string;
    title: string;
    amount: number;
    unit: string;
    portion_size: number | null;
    bought: number;
  }[];
  const rawPortions = db
    .prepare(
      `SELECT p.item_id,p.member_id,p.amount
       FROM shopping_item_portions p
       JOIN shopping_items i ON i.id=p.item_id
       WHERE i.trip_id=?
       ORDER BY p.rowid`
    )
    .all(tripId) as { item_id: string; member_id: string; amount: number }[];
  const rawSubItems = db
    .prepare(
      'SELECT id,item_id,title,amount,unit,bought FROM shopping_sub_items WHERE trip_id=? ORDER BY bought ASC, position ASC, rowid ASC'
    )
    .all(tripId) as {
    id: string;
    item_id: string;
    title: string;
    amount: number;
    unit: string;
    bought: number;
  }[];

  const portionsByItem = new Map<string, ShoppingPortion[]>();
  for (const row of rawPortions) {
    const group = portionsByItem.get(row.item_id);
    const entry: ShoppingPortion = { member_id: row.member_id, amount: row.amount };
    if (group) group.push(entry);
    else portionsByItem.set(row.item_id, [entry]);
  }

  const subItemsByItem = new Map<string, ShoppingSubItem[]>();
  for (const row of rawSubItems) {
    const entry: ShoppingSubItem = {
      id: row.id,
      item_id: row.item_id,
      title: row.title,
      amount: row.amount,
      unit: row.unit,
      bought: row.bought === 1
    };
    const group = subItemsByItem.get(row.item_id);
    if (group) group.push(entry);
    else subItemsByItem.set(row.item_id, [entry]);
  }

  const itemsByList = new Map<string, ShoppingItem[]>();
  for (const row of rawItems) {
    const subItems = subItemsByItem.get(row.id) ?? [];
    const portions = portionsByItem.get(row.id) ?? [];
    const portionSize = row.portion_size && row.portion_size > 0 ? row.portion_size : 1;
    const amount =
      portions.length > 0
        ? roundAmount(portions.reduce((sum, entry) => sum + entry.amount, 0) * portionSize)
        : row.amount;
    const item: ShoppingItem = {
      id: row.id,
      list_id: row.list_id,
      title: row.title,
      amount,
      unit: row.unit,
      portion_size: portionSize,
      bought: subItems.length > 0 ? subItems.every((sub) => sub.bought) : row.bought === 1,
      portions,
      sub_items: subItems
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
        'SELECT id,trip_id,member_id,title,quantity,done FROM bring_items WHERE trip_id=? ORDER BY done ASC, position ASC, rowid ASC'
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
  const position = nextShoppingListPosition(db, tripId);
  db.prepare('INSERT INTO shopping_lists(id,trip_id,name,position) VALUES(?,?,?,?)').run(
    listId,
    tripId,
    input.name,
    position
  );
  return listId;
}

export function reorderTripRows(
  db: Database.Database,
  table: 'shopping_lists' | 'notes',
  tripId: string,
  currentIds: string[],
  requestedIds: string[]
) {
  const known = new Set(currentIds);
  const ordered = new Set([...requestedIds.filter((id) => known.has(id)), ...currentIds]);
  const update = db.prepare(`UPDATE ${table} SET position=? WHERE id=? AND trip_id=?`);
  db.transaction(() => {
    [...ordered].forEach((id, index) => update.run(index, id, tripId));
  })();
}

export function reorderShoppingLists(db: Database.Database, tripId: string, listIds: string[]) {
  const existing = db
    .prepare('SELECT id FROM shopping_lists WHERE trip_id=? ORDER BY position ASC, rowid ASC')
    .all(tripId) as { id: string }[];
  reorderTripRows(
    db,
    'shopping_lists',
    tripId,
    existing.map((row) => row.id),
    listIds
  );
}

export function deleteShoppingList(db: Database.Database, tripId: string, listId: string) {
  db.prepare('DELETE FROM shopping_lists WHERE id=? AND trip_id=?').run(listId, tripId);
}

export function saveShoppingItem(
  db: Database.Database,
  tripId: string,
  input: {
    id?: string;
    list_id: string;
    title: string;
    amount: number;
    unit: string;
    portion_size?: number;
    member_id?: string | null;
  }
): string {
  assertList(db, tripId, input.list_id);
  const unit = input.unit.trim().slice(0, 20);
  if (input.id) {
    const itemId = input.id;
    const existing = db
      .prepare('SELECT list_id FROM shopping_items WHERE id=? AND trip_id=?')
      .get(itemId, tripId) as { list_id: string } | undefined;
    if (!existing) throw new Error('Item not found.');
    const hasPortions = Boolean(
      db.prepare('SELECT 1 FROM shopping_item_portions WHERE item_id=?').get(itemId)
    );
    const nextPortionSize =
      input.portion_size !== undefined ? parseItemAmount(input.portion_size) : undefined;
    db.transaction(() => {
      const movedList = existing.list_id !== input.list_id;
      const result = hasPortions
        ? nextPortionSize !== undefined
          ? db
              .prepare(
                'UPDATE shopping_items SET list_id=?,title=?,unit=?,portion_size=? WHERE id=? AND trip_id=?'
              )
              .run(input.list_id, input.title, unit, nextPortionSize, itemId, tripId)
          : db
              .prepare(
                'UPDATE shopping_items SET list_id=?,title=?,unit=? WHERE id=? AND trip_id=?'
              )
              .run(input.list_id, input.title, unit, itemId, tripId)
        : nextPortionSize !== undefined
          ? db
              .prepare(
                'UPDATE shopping_items SET list_id=?,title=?,amount=?,unit=?,portion_size=? WHERE id=? AND trip_id=?'
              )
              .run(
                input.list_id,
                input.title,
                parseItemAmount(input.amount),
                unit,
                nextPortionSize,
                itemId,
                tripId
              )
          : db
              .prepare(
                'UPDATE shopping_items SET list_id=?,title=?,amount=?,unit=? WHERE id=? AND trip_id=?'
              )
              .run(input.list_id, input.title, parseItemAmount(input.amount), unit, itemId, tripId);
      if (!result.changes) throw new Error('Item not found.');
      if (movedList) {
        db.prepare('UPDATE shopping_items SET position=? WHERE id=? AND trip_id=?').run(
          nextShoppingItemPosition(db, tripId, input.list_id),
          itemId,
          tripId
        );
      }
      if (hasPortions && nextPortionSize !== undefined) syncItemPortionTotal(db, tripId, itemId);
    })();
    return itemId;
  }
  const amount = parseItemAmount(input.amount);
  const portionSize =
    input.portion_size !== undefined
      ? parseItemAmount(input.portion_size)
      : input.member_id
        ? amount
        : 1;
  if (input.member_id) assertMember(db, tripId, input.member_id);
  const itemId = randomUUID();
  db.transaction(() => {
    const position = nextShoppingItemPosition(db, tripId, input.list_id);
    db.prepare(
      'INSERT INTO shopping_items(id,trip_id,list_id,title,amount,unit,portion_size,bought,position) VALUES(?,?,?,?,?,?,?,0,?)'
    ).run(itemId, tripId, input.list_id, input.title, amount, unit, portionSize, position);
    if (input.member_id) {
      db.prepare('INSERT INTO shopping_item_portions(item_id,member_id,amount) VALUES(?,?,1)').run(
        itemId,
        input.member_id
      );
    }
  })();
  return itemId;
}

function getItemPortionSize(db: Database.Database, tripId: string, itemId: string): number {
  const row = db
    .prepare('SELECT portion_size FROM shopping_items WHERE id=? AND trip_id=?')
    .get(itemId, tripId) as { portion_size: number | null } | undefined;
  return row?.portion_size && row.portion_size > 0 ? row.portion_size : 1;
}

function syncItemPortionTotal(db: Database.Database, tripId: string, itemId: string) {
  const portionSize = getItemPortionSize(db, tripId, itemId);
  const portions = db
    .prepare('SELECT member_id,amount FROM shopping_item_portions WHERE item_id=? ORDER BY rowid')
    .all(itemId) as ShoppingPortion[];
  const totalPortions = roundAmount(portions.reduce((sum, entry) => sum + entry.amount, 0));
  const total = roundAmount(totalPortions * portionSize);
  db.prepare('UPDATE shopping_items SET amount=? WHERE id=? AND trip_id=?').run(
    total,
    itemId,
    tripId
  );
  return { amount: total, portion_size: portionSize, portions };
}

export function setShoppingItemPortion(
  db: Database.Database,
  tripId: string,
  itemId: string,
  memberId: string,
  amount: number
): { amount: number; portion_size: number; portions: ShoppingPortion[] } {
  assertMember(db, tripId, memberId);
  if (!db.prepare('SELECT 1 FROM shopping_items WHERE id=? AND trip_id=?').get(itemId, tripId))
    throw new Error('Item not found.');
  const validAmount = parsePortionAmount(amount);
  return db.transaction(() => {
    if (validAmount === 0) {
      db.prepare('DELETE FROM shopping_item_portions WHERE item_id=? AND member_id=?').run(
        itemId,
        memberId
      );
    } else {
      db.prepare(
        `INSERT INTO shopping_item_portions(item_id,member_id,amount) VALUES(?,?,?)
         ON CONFLICT(item_id,member_id) DO UPDATE SET amount=excluded.amount`
      ).run(itemId, memberId, validAmount);
    }
    return syncItemPortionTotal(db, tripId, itemId);
  })();
}

export function updateShoppingItemPortionConfig(
  db: Database.Database,
  tripId: string,
  itemId: string,
  portionSize: number,
  unit: string
): { portion_size: number; unit: string; amount: number; portions: ShoppingPortion[] } {
  const validSize = parseItemAmount(portionSize);
  const cleanUnit = unit.trim().slice(0, 20);
  return db.transaction(() => {
    const result = db
      .prepare('UPDATE shopping_items SET portion_size=?,unit=? WHERE id=? AND trip_id=?')
      .run(validSize, cleanUnit, itemId, tripId);
    if (!result.changes) throw new Error('Item not found.');
    const hasPortions = Boolean(
      db.prepare('SELECT 1 FROM shopping_item_portions WHERE item_id=?').get(itemId)
    );
    if (hasPortions) {
      const synced = syncItemPortionTotal(db, tripId, itemId);
      return {
        portion_size: validSize,
        unit: cleanUnit,
        amount: synced.amount,
        portions: synced.portions
      };
    }
    const row = db
      .prepare('SELECT amount FROM shopping_items WHERE id=? AND trip_id=?')
      .get(itemId, tripId) as { amount: number };
    return { portion_size: validSize, unit: cleanUnit, amount: row.amount, portions: [] };
  })();
}

export function updateShoppingItemQuantity(
  db: Database.Database,
  tripId: string,
  itemId: string,
  amount: number,
  unit: string
) {
  const validAmount = parseItemAmount(amount);
  const cleanUnit = unit.trim().slice(0, 20);
  const result = db
    .prepare('UPDATE shopping_items SET amount=?,unit=? WHERE id=? AND trip_id=?')
    .run(validAmount, cleanUnit, itemId, tripId);
  if (!result.changes) throw new Error('Item not found.');
}

export function parseShoppingSubItems(raw: unknown): ShoppingSubItemInput[] {
  let parsed: unknown;
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    throw new Error('Invalid ingredients list.');
  }
  if (!Array.isArray(parsed) || parsed.length > 100) throw new Error('Invalid ingredients list.');
  return parsed.map((entry) => {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid ingredient.');
    const record = entry as Record<string, unknown>;
    const title = String(record.title ?? '')
      .trim()
      .slice(0, 100);
    if (!title) throw new Error('Ingredient name is required.');
    const id = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : undefined;
    return {
      id,
      title,
      amount: parseItemAmount(record.amount),
      unit: String(record.unit ?? '')
        .trim()
        .slice(0, 20),
      bought: Boolean(record.bought)
    };
  });
}

export function saveShoppingSubItems(
  db: Database.Database,
  tripId: string,
  itemId: string,
  subItems: ShoppingSubItemInput[]
): ShoppingSubItem[] {
  if (!db.prepare('SELECT 1 FROM shopping_items WHERE id=? AND trip_id=?').get(itemId, tripId))
    throw new Error('Item not found.');
  const clean = subItems.map((entry) => {
    const title = entry.title.trim().slice(0, 100);
    if (!title) throw new Error('Ingredient name is required.');
    return {
      id: entry.id,
      title,
      amount: parseItemAmount(entry.amount),
      unit: entry.unit.trim().slice(0, 20),
      bought: Boolean(entry.bought)
    };
  });

  return db.transaction(() => {
    const existingRows = db
      .prepare('SELECT id,bought FROM shopping_sub_items WHERE item_id=? AND trip_id=?')
      .all(itemId, tripId) as { id: string; bought: number }[];
    const existing = new Map(existingRows.map((row) => [row.id, row.bought === 1]));
    const usedIds = new Set<string>();

    db.prepare('DELETE FROM shopping_sub_items WHERE item_id=? AND trip_id=?').run(itemId, tripId);
    const insert = db.prepare(
      'INSERT INTO shopping_sub_items(id,trip_id,item_id,title,amount,unit,bought,position) VALUES(?,?,?,?,?,?,?,?)'
    );

    const saved: ShoppingSubItem[] = clean.map((entry, index) => {
      const keepExisting = Boolean(entry.id && existing.has(entry.id) && !usedIds.has(entry.id));
      const subId = keepExisting && entry.id ? entry.id : randomUUID();
      usedIds.add(subId);
      const bought = keepExisting && entry.id ? (existing.get(entry.id) ?? false) : entry.bought;
      insert.run(
        subId,
        tripId,
        itemId,
        entry.title,
        entry.amount,
        entry.unit,
        Number(bought),
        index
      );
      return {
        id: subId,
        item_id: itemId,
        title: entry.title,
        amount: entry.amount,
        unit: entry.unit,
        bought
      };
    });

    if (saved.length > 0) {
      const allBought = saved.every((sub) => sub.bought);
      db.prepare('UPDATE shopping_items SET bought=? WHERE id=? AND trip_id=?').run(
        Number(allBought),
        itemId,
        tripId
      );
    }

    return saved;
  })();
}

export function updateShoppingSubItemQuantity(
  db: Database.Database,
  tripId: string,
  subId: string,
  amount: number,
  unit: string
) {
  const validAmount = parseItemAmount(amount);
  const cleanUnit = unit.trim().slice(0, 20);
  const result = db
    .prepare('UPDATE shopping_sub_items SET amount=?,unit=? WHERE id=? AND trip_id=?')
    .run(validAmount, cleanUnit, subId, tripId);
  if (!result.changes) throw new Error('Item not found.');
}

export function toggleShoppingItem(
  db: Database.Database,
  tripId: string,
  itemId: string,
  bought?: boolean
) {
  db.transaction(() => {
    const current = db
      .prepare('SELECT bought FROM shopping_items WHERE id=? AND trip_id=?')
      .get(itemId, tripId) as { bought: number } | undefined;
    if (!current) throw new Error('Item not found.');
    const next = bought === undefined ? (current.bought ? 0 : 1) : Number(bought);
    db.prepare('UPDATE shopping_items SET bought=? WHERE id=? AND trip_id=?').run(
      next,
      itemId,
      tripId
    );
    db.prepare('UPDATE shopping_sub_items SET bought=? WHERE item_id=? AND trip_id=?').run(
      next,
      itemId,
      tripId
    );
  })();
}

export function toggleShoppingSubItem(
  db: Database.Database,
  tripId: string,
  subId: string,
  bought?: boolean
) {
  db.transaction(() => {
    const current = db
      .prepare('SELECT item_id,bought FROM shopping_sub_items WHERE id=? AND trip_id=?')
      .get(subId, tripId) as { item_id: string; bought: number } | undefined;
    if (!current) throw new Error('Item not found.');
    const next = bought === undefined ? (current.bought ? 0 : 1) : Number(bought);
    db.prepare('UPDATE shopping_sub_items SET bought=? WHERE id=? AND trip_id=?').run(
      next,
      subId,
      tripId
    );
    const remaining = db
      .prepare('SELECT 1 FROM shopping_sub_items WHERE item_id=? AND trip_id=? AND bought=0')
      .get(current.item_id, tripId);
    db.prepare('UPDATE shopping_items SET bought=? WHERE id=? AND trip_id=?').run(
      remaining ? 0 : 1,
      current.item_id,
      tripId
    );
  })();
}

export function deleteShoppingItem(db: Database.Database, tripId: string, itemId: string) {
  db.prepare('DELETE FROM shopping_items WHERE id=? AND trip_id=?').run(itemId, tripId);
}

export function reorderShoppingItems(
  db: Database.Database,
  tripId: string,
  listId: string,
  itemIds: string[]
) {
  assertList(db, tripId, listId);
  db.transaction(() => {
    const allTripItems = db
      .prepare(
        'SELECT id,list_id FROM shopping_items WHERE trip_id=? ORDER BY position ASC, rowid ASC'
      )
      .all(tripId) as { id: string; list_id: string }[];
    const tripIds = new Set(allTripItems.map((row) => row.id));
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const id of itemIds) {
      if (!tripIds.has(id) || seen.has(id)) continue;
      seen.add(id);
      ordered.push(id);
    }
    for (const row of allTripItems) {
      if (row.list_id === listId && !seen.has(row.id)) ordered.push(row.id);
    }
    const update = db.prepare(
      'UPDATE shopping_items SET list_id=?,position=? WHERE id=? AND trip_id=?'
    );
    ordered.forEach((id, index) => update.run(listId, index, id, tripId));
  })();
}

export function reorderShoppingSubItems(
  db: Database.Database,
  tripId: string,
  itemId: string,
  subIds: string[]
) {
  if (!db.prepare('SELECT 1 FROM shopping_items WHERE id=? AND trip_id=?').get(itemId, tripId))
    throw new Error('Item not found.');
  db.transaction(() => {
    const existing = db
      .prepare(
        'SELECT id FROM shopping_sub_items WHERE item_id=? AND trip_id=? ORDER BY position ASC, rowid ASC'
      )
      .all(itemId, tripId) as { id: string }[];
    const valid = new Set(existing.map((row) => row.id));
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const id of subIds) {
      if (!valid.has(id) || seen.has(id)) continue;
      seen.add(id);
      ordered.push(id);
    }
    for (const row of existing) {
      if (!seen.has(row.id)) ordered.push(row.id);
    }
    const update = db.prepare(
      'UPDATE shopping_sub_items SET position=? WHERE id=? AND item_id=? AND trip_id=?'
    );
    ordered.forEach((id, index) => update.run(index, id, itemId, tripId));
  })();
}

export function saveBringItem(
  db: Database.Database,
  tripId: string,
  input: { id?: string; member_id: string | null; title: string; quantity: string }
): string {
  if (input.member_id !== null) assertMember(db, tripId, input.member_id);
  if (input.id) {
    const existing = db
      .prepare('SELECT member_id FROM bring_items WHERE id=? AND trip_id=?')
      .get(input.id, tripId) as { member_id: string | null } | undefined;
    if (!existing) throw new Error('Item not found.');
    const movedOwner = existing.member_id !== input.member_id;
    db.transaction(() => {
      db.prepare(
        'UPDATE bring_items SET member_id=?,title=?,quantity=? WHERE id=? AND trip_id=?'
      ).run(input.member_id, input.title, input.quantity, input.id, tripId);
      if (movedOwner) {
        db.prepare('UPDATE bring_items SET position=? WHERE id=? AND trip_id=?').run(
          nextBringItemPosition(db, tripId, input.member_id),
          input.id,
          tripId
        );
      }
    })();
    return input.id;
  }
  const itemId = randomUUID();
  const position = nextBringItemPosition(db, tripId, input.member_id);
  db.prepare(
    'INSERT INTO bring_items(id,trip_id,member_id,title,quantity,done,position) VALUES(?,?,?,?,?,0,?)'
  ).run(itemId, tripId, input.member_id, input.title, input.quantity, position);
  return itemId;
}

export function addBringItems(
  db: Database.Database,
  tripId: string,
  input: {
    member_id: string | null;
    title: string;
    quantity: string;
    count?: number;
    everybody?: boolean;
  }
): BringItem[] {
  const insert = db.prepare(
    'INSERT INTO bring_items(id,trip_id,member_id,title,quantity,done,position) VALUES(?,?,?,?,?,0,?)'
  );
  if (input.everybody) {
    const tripMembers = db
      .prepare('SELECT id FROM members WHERE trip_id=? ORDER BY rowid')
      .all(tripId) as { id: string }[];
    if (!tripMembers.length) throw new Error('Add people to this trip first.');
    return db.transaction(() =>
      tripMembers.map((member) => {
        const itemId = randomUUID();
        const position = nextBringItemPosition(db, tripId, member.id);
        insert.run(itemId, tripId, member.id, input.title, input.quantity, position);
        return {
          id: itemId,
          trip_id: tripId,
          member_id: member.id,
          title: input.title,
          quantity: input.quantity,
          done: false
        };
      })
    )();
  }
  const count = parseBringCount(input.count ?? 1);
  if (input.member_id !== null) assertMember(db, tripId, input.member_id);
  return db.transaction(() => {
    let position = nextBringItemPosition(db, tripId, input.member_id);
    return Array.from({ length: count }, () => {
      const itemId = randomUUID();
      insert.run(itemId, tripId, input.member_id, input.title, input.quantity, position++);
      return {
        id: itemId,
        trip_id: tripId,
        member_id: input.member_id,
        title: input.title,
        quantity: input.quantity,
        done: false
      };
    });
  })();
}

export function toggleBringItem(
  db: Database.Database,
  tripId: string,
  itemId: string,
  done?: boolean
) {
  const result =
    done === undefined
      ? db
          .prepare('UPDATE bring_items SET done=1-done WHERE id=? AND trip_id=?')
          .run(itemId, tripId)
      : db
          .prepare('UPDATE bring_items SET done=? WHERE id=? AND trip_id=?')
          .run(Number(done), itemId, tripId);
  if (!result.changes) throw new Error('Item not found.');
}

export function claimBringItem(
  db: Database.Database,
  tripId: string,
  itemId: string,
  memberId: string
) {
  assertMember(db, tripId, memberId);
  const position = nextBringItemPosition(db, tripId, memberId);
  const result = db
    .prepare('UPDATE bring_items SET member_id=?,position=? WHERE id=? AND trip_id=?')
    .run(memberId, position, itemId, tripId);
  if (!result.changes) throw new Error('Item not found.');
}

export function reorderBringItems(
  db: Database.Database,
  tripId: string,
  memberId: string | null,
  itemIds: string[]
) {
  if (memberId !== null) assertMember(db, tripId, memberId);
  db.transaction(() => {
    const allTripItems = db
      .prepare(
        'SELECT id,member_id FROM bring_items WHERE trip_id=? ORDER BY position ASC, rowid ASC'
      )
      .all(tripId) as { id: string; member_id: string | null }[];
    const tripIds = new Set(allTripItems.map((row) => row.id));
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const id of itemIds) {
      if (!tripIds.has(id) || seen.has(id)) continue;
      seen.add(id);
      ordered.push(id);
    }
    for (const row of allTripItems) {
      if (row.member_id === memberId && !seen.has(row.id)) ordered.push(row.id);
    }
    const update = db.prepare(
      'UPDATE bring_items SET member_id=?,position=? WHERE id=? AND trip_id=?'
    );
    ordered.forEach((id, index) => update.run(memberId, index, id, tripId));
  })();
}

export function deleteBringItem(db: Database.Database, tripId: string, itemId: string) {
  db.prepare('DELETE FROM bring_items WHERE id=? AND trip_id=?').run(itemId, tripId);
}
