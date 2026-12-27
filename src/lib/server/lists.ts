import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { foodEmoji, isEaten, listKind, parseEmoji, parseFoodKind } from '#lib/food.ts';
import type {
  BringItem,
  FoodKind,
  ShoppingItem,
  ShoppingList,
  ShoppingSubItem
} from '#lib/types.ts';
import { consumptionTotalsByItem, migrateConsumption } from './consumption.ts';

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
 is_food INTEGER NOT NULL DEFAULT 0 CHECK(is_food IN (0, 1)),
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
 portions REAL NOT NULL DEFAULT 1 CHECK(portions >= 0),
 portion_size REAL NOT NULL DEFAULT 1 CHECK(portion_size > 0),
 owner_id TEXT REFERENCES members(id) ON DELETE SET NULL,
 bought INTEGER NOT NULL DEFAULT 0 CHECK(bought IN (0, 1)),
 position INTEGER NOT NULL DEFAULT 0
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
  const hasPortions = columns.some((column) => column.name === 'portions');
  const hasOwnerId = columns.some((column) => column.name === 'owner_id');
  const hasLegacyPortionsTable = Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='shopping_item_portions'")
      .get()
  );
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
    db.exec('ALTER TABLE shopping_items ADD COLUMN portion_size REAL NOT NULL DEFAULT 1');
  }
  if (!hasPortions) {
    db.exec('ALTER TABLE shopping_items ADD COLUMN portions REAL NOT NULL DEFAULT 1');
  }
  if (!hasOwnerId) {
    db.exec(
      'ALTER TABLE shopping_items ADD COLUMN owner_id TEXT REFERENCES members(id) ON DELETE SET NULL'
    );
  }

  const listColumns = db.prepare('PRAGMA table_info(shopping_lists)').all() as { name: string }[];
  const hadIsFood = listColumns.some((column) => column.name === 'is_food');
  if (!hadIsFood) {
    db.exec('ALTER TABLE shopping_lists ADD COLUMN is_food INTEGER NOT NULL DEFAULT 0');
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

  if (!hasPortions || hasLegacyPortionsTable) {
    db.transaction(() => {
      const legacySums = new Map<string, number>();
      if (hasLegacyPortionsTable) {
        const portionRows = db
          .prepare(
            'SELECT item_id, SUM(amount) AS total FROM shopping_item_portions GROUP BY item_id'
          )
          .all() as { item_id: string; total: number }[];
        for (const row of portionRows) {
          if (row.total > 0) legacySums.set(row.item_id, roundAmount(row.total));
        }
      }
      const items = db.prepare('SELECT id,amount,portion_size FROM shopping_items').all() as {
        id: string;
        amount: number;
        portion_size: number | null;
      }[];
      const update = db.prepare(
        'UPDATE shopping_items SET portions=?,portion_size=?,amount=? WHERE id=?'
      );
      for (const row of items) {
        const portionSize =
          row.portion_size !== null && row.portion_size > 0 ? roundAmount(row.portion_size) : 1;
        const legacyTotal = legacySums.get(row.id);
        const portions =
          legacyTotal !== undefined
            ? legacyTotal
            : row.amount > 0
              ? roundAmount(row.amount / portionSize)
              : 0;
        const amount = roundAmount(portions * portionSize);
        update.run(portions, portionSize, amount, row.id);
      }
      db.exec('DROP TABLE IF EXISTS shopping_item_portions');
    })();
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
 portions REAL NOT NULL DEFAULT 1 CHECK(portions >= 0),
 portion_size REAL NOT NULL DEFAULT 1 CHECK(portion_size > 0),
 owner_id TEXT REFERENCES members(id) ON DELETE SET NULL,
 bought INTEGER NOT NULL DEFAULT 0 CHECK(bought IN (0, 1)),
 position INTEGER NOT NULL DEFAULT 0
);
INSERT INTO shopping_items_next(rowid,id,trip_id,list_id,title,quantity,amount,unit,portions,portion_size,owner_id,bought,position)
SELECT rowid,id,trip_id,list_id,title,quantity,amount,unit,portions,COALESCE(portion_size,1),owner_id,bought,position FROM shopping_items;
DROP TABLE shopping_items;
ALTER TABLE shopping_items_next RENAME TO shopping_items;
`);
      })();
    } finally {
      db.pragma(`foreign_keys = ${fkEnabled ? 'ON' : 'OFF'}`);
    }
  }
  db.exec('DROP TABLE IF EXISTS shopping_item_choices');
  migrateConsumption(db);
  if (!hadIsFood) {
    db.exec(
      `UPDATE shopping_lists SET is_food = 1
       WHERE id IN (
         SELECT DISTINCT si.list_id
         FROM consumption_entries ce
         JOIN shopping_items si ON si.id = ce.item_id
       )`
    );
  }
  migrateFood(db);
}

/** What the Food page keeps on lists and their items. */
function migrateFood(db: Database.Database) {
  for (const [table, columns] of Object.entries({
    // Empty until someone chooses: food lists are judged by their name, the rest isn't eaten.
    shopping_lists: { kind: "TEXT NOT NULL DEFAULT ''" },
    shopping_items: {
      emoji: "TEXT NOT NULL DEFAULT ''",
      serves: 'REAL NOT NULL DEFAULT 1 CHECK(serves > 0)',
      skipped: 'INTEGER NOT NULL DEFAULT 0',
      bought_by: 'TEXT REFERENCES members(id) ON DELETE SET NULL'
    },
    shopping_sub_items: {
      skipped: 'INTEGER NOT NULL DEFAULT 0',
      bought_by: 'TEXT REFERENCES members(id) ON DELETE SET NULL'
    }
  })) {
    const existing = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    for (const [name, definition] of Object.entries(columns))
      if (!existing.some((column) => column.name === name))
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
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

function assertList(db: Database.Database, tripId: string, listId: string): { is_food: boolean } {
  const row = db
    .prepare('SELECT is_food FROM shopping_lists WHERE trip_id=? AND id=?')
    .get(tripId, listId) as { is_food: number } | undefined;
  if (!row) throw new Error('List not found.');
  return { is_food: row.is_food === 1 };
}

export function tripLists(
  db: Database.Database,
  tripId: string
): {
  shoppingLists: ShoppingList[];
  bringItems: BringItem[];
} {
  const lists = (
    db
      .prepare(
        'SELECT id,trip_id,name,is_food,kind FROM shopping_lists WHERE trip_id=? ORDER BY position ASC, rowid ASC'
      )
      .all(tripId) as {
      id: string;
      trip_id: string;
      name: string;
      is_food: number;
      kind: string;
    }[]
  ).map((list) => ({ ...list, kind: listKind(list.kind, list.is_food === 1, list.name) }));
  const kinds = new Map<string, FoodKind>(lists.map((list) => [list.id, list.kind]));
  const rawItems = db
    .prepare(
      'SELECT id,list_id,title,amount,unit,portions,portion_size,owner_id,bought,skipped,bought_by,emoji,serves FROM shopping_items WHERE trip_id=? ORDER BY bought ASC, position ASC, rowid ASC'
    )
    .all(tripId) as {
    id: string;
    list_id: string;
    title: string;
    amount: number;
    unit: string;
    portions: number;
    portion_size: number;
    owner_id: string | null;
    bought: number;
    skipped: number;
    bought_by: string | null;
    emoji: string;
    serves: number;
  }[];
  const rawSubItems = db
    .prepare(
      'SELECT id,item_id,title,amount,unit,bought,skipped,bought_by FROM shopping_sub_items WHERE trip_id=? ORDER BY bought ASC, position ASC, rowid ASC'
    )
    .all(tripId) as {
    id: string;
    item_id: string;
    title: string;
    amount: number;
    unit: string;
    bought: number;
    skipped: number;
    bought_by: string | null;
  }[];

  const subItemsByItem = new Map<string, ShoppingSubItem[]>();
  for (const row of rawSubItems) {
    const entry: ShoppingSubItem = {
      id: row.id,
      item_id: row.item_id,
      title: row.title,
      amount: row.amount,
      unit: row.unit,
      bought: row.bought === 1,
      skipped: row.skipped === 1,
      bought_by: row.bought_by
    };
    const group = subItemsByItem.get(row.item_id);
    if (group) group.push(entry);
    else subItemsByItem.set(row.item_id, [entry]);
  }

  const consumptionTotals = consumptionTotalsByItem(db, tripId);
  const itemsByList = new Map<string, ShoppingItem[]>();
  for (const row of rawItems) {
    const subItems = subItemsByItem.get(row.id) ?? [];
    const portionSize = row.portion_size > 0 ? row.portion_size : 1;
    const kind = kinds.get(row.list_id) ?? 'other';
    const isFood = isEaten(kind);
    const consumption = consumptionTotals.get(row.id);
    const portions = isFood
      ? (consumption?.portions ?? 0)
      : row.portions >= 0
        ? roundAmount(row.portions)
        : 0;
    const scheduled = isFood && (consumption?.slotCount ?? 0) > 0;
    const amount = roundAmount(portions * portionSize);
    const item: ShoppingItem = {
      id: row.id,
      list_id: row.list_id,
      title: row.title,
      amount,
      unit: row.unit,
      portions,
      portion_size: portionSize,
      scheduled,
      owner_id: row.owner_id,
      kind,
      emoji: foodEmoji(row.title, kind, row.emoji),
      serves: row.serves,
      skipped: row.skipped === 1,
      bought_by: row.bought_by,
      bought: subItems.length > 0 ? subItems.every((sub) => sub.bought) : row.bought === 1,
      sub_items: subItems
    };
    const group = itemsByList.get(row.list_id);
    if (group) group.push(item);
    else itemsByList.set(row.list_id, [item]);
  }

  const shoppingLists: ShoppingList[] = lists.map((list) => ({
    id: list.id,
    trip_id: list.trip_id,
    name: list.name,
    is_food: list.is_food === 1,
    kind: list.kind,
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
  input: { id?: string; name: string; is_food?: boolean; kind?: FoodKind }
): string {
  if (input.kind !== undefined) input = { ...input, is_food: isEaten(input.kind) };
  const listId = input.id || randomUUID();
  const duplicate = db
    .prepare('SELECT id FROM shopping_lists WHERE trip_id=? AND name=? COLLATE NOCASE AND id!=?')
    .get(tripId, input.name, listId);
  if (duplicate) throw new Error('List name is already used.');
  if (input.id) {
    const existing = db
      .prepare('SELECT is_food FROM shopping_lists WHERE id=? AND trip_id=?')
      .get(input.id, tripId) as { is_food: number } | undefined;
    if (!existing) throw new Error('List not found.');
    const isFood = input.is_food !== undefined ? Number(input.is_food) : existing.is_food;
    db.prepare('UPDATE shopping_lists SET name=?,is_food=? WHERE id=? AND trip_id=?').run(
      input.name,
      isFood,
      input.id,
      tripId
    );
    saveListKind(db, input.id, isFood === 1, input.kind);
    return input.id;
  }
  const position = nextShoppingListPosition(db, tripId);
  const isFood = Number(Boolean(input.is_food));
  db.prepare('INSERT INTO shopping_lists(id,trip_id,name,is_food,position) VALUES(?,?,?,?,?)').run(
    listId,
    tripId,
    input.name,
    isFood,
    position
  );
  saveListKind(db, listId, isFood === 1, input.kind);
  return listId;
}

/** A list is food exactly when its kind is eaten, whichever of the two someone changes. */
function saveListKind(db: Database.Database, listId: string, isFood: boolean, kind?: FoodKind) {
  if (kind !== undefined) {
    db.prepare('UPDATE shopping_lists SET kind=? WHERE id=?').run(parseFoodKind(kind), listId);
    return;
  }
  db.prepare(
    "UPDATE shopping_lists SET kind='' WHERE id=? AND kind != '' AND (kind = 'other') = ?"
  ).run(listId, Number(isFood));
}

export function setShoppingListKind(
  db: Database.Database,
  tripId: string,
  listId: string,
  kind: FoodKind
) {
  const result = db
    .prepare('UPDATE shopping_lists SET kind=?,is_food=? WHERE id=? AND trip_id=?')
    .run(parseFoodKind(kind), Number(isEaten(kind)), listId, tripId);
  if (!result.changes) throw new Error('List not found.');
}

export function setShoppingListFood(
  db: Database.Database,
  tripId: string,
  listId: string,
  isFood: boolean
) {
  const result = db
    .prepare('UPDATE shopping_lists SET is_food=? WHERE id=? AND trip_id=?')
    .run(Number(isFood), listId, tripId);
  if (!result.changes) throw new Error('List not found.');
  saveListKind(db, listId, isFood);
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
    portions?: number;
    portion_size?: number;
    amount?: number;
    unit: string;
    owner_id?: string | null;
    emoji?: string;
    serves?: number;
  }
): string {
  const look = {
    emoji: input.emoji === undefined ? undefined : parseEmoji(input.emoji),
    serves: input.serves === undefined ? undefined : parseItemAmount(input.serves)
  };
  const saveLook = (itemId: string) => {
    for (const [column, value] of Object.entries(look))
      if (value !== undefined)
        db.prepare(`UPDATE shopping_items SET ${column}=? WHERE id=? AND trip_id=?`).run(
          value,
          itemId,
          tripId
        );
  };
  const targetList = assertList(db, tripId, input.list_id);
  const unit = input.unit.trim().slice(0, 20);
  if (input.id) {
    const itemId = input.id;
    const existing = db
      .prepare(
        'SELECT list_id,portions,portion_size,owner_id FROM shopping_items WHERE id=? AND trip_id=?'
      )
      .get(itemId, tripId) as
      | { list_id: string; portions: number; portion_size: number; owner_id: string | null }
      | undefined;
    if (!existing) throw new Error('Item not found.');
    const portionSize =
      input.portion_size !== undefined
        ? parseItemAmount(input.portion_size)
        : existing.portion_size > 0
          ? existing.portion_size
          : 1;
    const portions = targetList.is_food
      ? existing.portions
      : input.portions !== undefined
        ? parseItemAmount(input.portions)
        : input.amount !== undefined
          ? roundAmount(parseItemAmount(input.amount) / portionSize)
          : existing.portions > 0
            ? existing.portions
            : 1;
    const amount = roundAmount(portions * portionSize);
    const ownerId = input.owner_id === undefined ? existing.owner_id : input.owner_id;
    if (ownerId !== null) assertMember(db, tripId, ownerId);
    db.transaction(() => {
      const movedList = existing.list_id !== input.list_id;
      const result = db
        .prepare(
          'UPDATE shopping_items SET list_id=?,title=?,amount=?,unit=?,portions=?,portion_size=?,owner_id=? WHERE id=? AND trip_id=?'
        )
        .run(
          input.list_id,
          input.title,
          amount,
          unit,
          portions,
          portionSize,
          ownerId,
          itemId,
          tripId
        );
      if (!result.changes) throw new Error('Item not found.');
      if (movedList) {
        db.prepare('UPDATE shopping_items SET position=? WHERE id=? AND trip_id=?').run(
          nextShoppingItemPosition(db, tripId, input.list_id),
          itemId,
          tripId
        );
      }
      saveLook(itemId);
    })();
    return itemId;
  }
  const portionSize = input.portion_size !== undefined ? parseItemAmount(input.portion_size) : 1;
  const portions = targetList.is_food
    ? 0
    : input.portions !== undefined
      ? parseItemAmount(input.portions)
      : input.amount !== undefined
        ? roundAmount(parseItemAmount(input.amount) / portionSize)
        : 1;
  const amount = roundAmount(portions * portionSize);
  const ownerId = input.owner_id ?? null;
  if (ownerId !== null) assertMember(db, tripId, ownerId);
  const itemId = randomUUID();
  const position = nextShoppingItemPosition(db, tripId, input.list_id);
  db.prepare(
    'INSERT INTO shopping_items(id,trip_id,list_id,title,amount,unit,portions,portion_size,owner_id,bought,position) VALUES(?,?,?,?,?,?,?,?,?,0,?)'
  ).run(
    itemId,
    tripId,
    input.list_id,
    input.title,
    amount,
    unit,
    portions,
    portionSize,
    ownerId,
    position
  );
  saveLook(itemId);
  return itemId;
}

export function updateShoppingItemSpec(
  db: Database.Database,
  tripId: string,
  itemId: string,
  input: {
    portions?: number;
    portion_size?: number;
    unit?: string;
  }
): { portions: number; portion_size: number; amount: number; unit: string } {
  const existing = db
    .prepare(
      `SELECT si.portions, si.portion_size, si.unit, sl.is_food
       FROM shopping_items si
       JOIN shopping_lists sl ON sl.id = si.list_id
       WHERE si.id=? AND si.trip_id=?`
    )
    .get(itemId, tripId) as
    { portions: number; portion_size: number; unit: string; is_food: number } | undefined;
  if (!existing) throw new Error('Item not found.');
  const isFood = existing.is_food === 1;
  if (isFood && input.portions !== undefined) {
    throw new Error('Portions for food lists are set in Consumption.');
  }
  const portionSize =
    input.portion_size !== undefined
      ? parseItemAmount(input.portion_size)
      : existing.portion_size > 0
        ? existing.portion_size
        : 1;
  const storedPortions =
    !isFood && input.portions !== undefined
      ? parseItemAmount(input.portions)
      : existing.portions > 0
        ? existing.portions
        : 1;
  const unit = input.unit !== undefined ? input.unit.trim().slice(0, 20) : existing.unit;
  const storedAmount = roundAmount(storedPortions * portionSize);
  const result = db
    .prepare(
      'UPDATE shopping_items SET portions=?,portion_size=?,amount=?,unit=? WHERE id=? AND trip_id=?'
    )
    .run(storedPortions, portionSize, storedAmount, unit, itemId, tripId);
  if (!result.changes) throw new Error('Item not found.');
  const portions = isFood
    ? (consumptionTotalsByItem(db, tripId).get(itemId)?.portions ?? 0)
    : storedPortions;
  const amount = roundAmount(portions * portionSize);
  return { portions, portion_size: portionSize, amount, unit };
}

export function setShoppingItemOwner(
  db: Database.Database,
  tripId: string,
  itemId: string,
  ownerId: string | null
) {
  if (ownerId !== null) assertMember(db, tripId, ownerId);
  const result = db
    .prepare('UPDATE shopping_items SET owner_id=? WHERE id=? AND trip_id=?')
    .run(ownerId, itemId, tripId);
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
      .prepare(
        'SELECT id,bought,skipped,bought_by FROM shopping_sub_items WHERE item_id=? AND trip_id=?'
      )
      .all(itemId, tripId) as {
      id: string;
      bought: number;
      skipped: number;
      bought_by: string | null;
    }[];
    const existing = new Map(existingRows.map((row) => [row.id, row]));
    const usedIds = new Set<string>();

    db.prepare('DELETE FROM shopping_sub_items WHERE item_id=? AND trip_id=?').run(itemId, tripId);
    const insert = db.prepare(
      'INSERT INTO shopping_sub_items(id,trip_id,item_id,title,amount,unit,bought,skipped,bought_by,position) VALUES(?,?,?,?,?,?,?,?,?,?)'
    );

    const saved: ShoppingSubItem[] = clean.map((entry, index) => {
      const keepExisting = Boolean(entry.id && existing.has(entry.id) && !usedIds.has(entry.id));
      const subId = keepExisting && entry.id ? entry.id : randomUUID();
      usedIds.add(subId);
      const before = keepExisting && entry.id ? existing.get(entry.id) : undefined;
      const bought = before ? before.bought === 1 : entry.bought;
      const skipped = before?.skipped === 1;
      const boughtBy = before?.bought_by ?? null;
      insert.run(
        subId,
        tripId,
        itemId,
        entry.title,
        entry.amount,
        entry.unit,
        Number(bought),
        Number(skipped),
        boughtBy,
        index
      );
      return {
        id: subId,
        item_id: itemId,
        title: entry.title,
        amount: entry.amount,
        unit: entry.unit,
        bought,
        skipped,
        bought_by: boughtBy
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
  bought?: boolean,
  memberId: string | null = null
) {
  db.transaction(() => {
    const current = db
      .prepare('SELECT bought FROM shopping_items WHERE id=? AND trip_id=?')
      .get(itemId, tripId) as { bought: number } | undefined;
    if (!current) throw new Error('Item not found.');
    const next = bought === undefined ? (current.bought ? 0 : 1) : Number(bought);
    const by = next ? memberId : null;
    db.prepare(
      'UPDATE shopping_items SET bought=?,skipped=0,bought_by=? WHERE id=? AND trip_id=?'
    ).run(next, by, itemId, tripId);
    db.prepare(
      'UPDATE shopping_sub_items SET bought=?,skipped=0,bought_by=? WHERE item_id=? AND trip_id=?'
    ).run(next, by, itemId, tripId);
  })();
}

export function toggleShoppingSubItem(
  db: Database.Database,
  tripId: string,
  subId: string,
  bought?: boolean,
  memberId: string | null = null
) {
  db.transaction(() => {
    const current = db
      .prepare('SELECT item_id,bought FROM shopping_sub_items WHERE id=? AND trip_id=?')
      .get(subId, tripId) as { item_id: string; bought: number } | undefined;
    if (!current) throw new Error('Item not found.');
    const next = bought === undefined ? (current.bought ? 0 : 1) : Number(bought);
    db.prepare(
      'UPDATE shopping_sub_items SET bought=?,skipped=0,bought_by=? WHERE id=? AND trip_id=?'
    ).run(next, next ? memberId : null, subId, tripId);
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

export type CrossedState = 'open' | 'bought' | 'skipped';
export function parseCrossedState(value: unknown): CrossedState {
  if (value !== 'open' && value !== 'bought' && value !== 'skipped')
    throw new Error('Choose bought or not needed.');
  return value;
}

/** Crosses one row of the shopping list off, or puts it back, everywhere it is used. */
export function crossOff(
  db: Database.Database,
  tripId: string,
  input: { item_ids: string[]; sub_ids: string[]; state: CrossedState; member_id: string | null }
) {
  const bought = Number(input.state === 'bought');
  const skipped = Number(input.state === 'skipped');
  const by = input.state === 'open' ? null : input.member_id;
  db.transaction(() => {
    let changed = 0;
    const item = db.prepare(
      'UPDATE shopping_items SET bought=?,skipped=?,bought_by=? WHERE id=? AND trip_id=?'
    );
    for (const itemId of input.item_ids)
      changed += item.run(bought, skipped, by, itemId, tripId).changes;
    const sub = db.prepare(
      'UPDATE shopping_sub_items SET bought=?,skipped=?,bought_by=? WHERE id=? AND trip_id=?'
    );
    const parent = db.prepare(
      `UPDATE shopping_items SET bought = NOT EXISTS (
         SELECT 1 FROM shopping_sub_items WHERE item_id=shopping_items.id AND bought=0
       ) WHERE id=(SELECT item_id FROM shopping_sub_items WHERE id=?) AND trip_id=?`
    );
    for (const subId of input.sub_ids) {
      changed += sub.run(bought, skipped, by, subId, tripId).changes;
      parent.run(subId, tripId);
    }
    if (!changed) throw new Error('Item not found.');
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
