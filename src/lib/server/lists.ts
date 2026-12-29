import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  foodImageUrl,
  ingredientKey,
  isBatchUnit,
  isPickable,
  listKind,
  parseEmoji,
  parseFoodKind,
  parsePlate,
  splitEmoji
} from '#lib/food.ts';
import type {
  BringItem,
  FoodKind,
  ShoppingItem,
  ShoppingList,
  ShoppingRowSection,
  ShoppingSection,
  ShoppingSubItem
} from '#lib/types.ts';
import { assertFoodUnlocked, isFoodLocked, migrateConsumption, pickTotals } from './consumption.ts';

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

/** An amount read from the database. One that isn't a number counts as none and can be typed again. */
function storedAmount(value: unknown): number {
  const amount = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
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
CREATE TABLE IF NOT EXISTS shopping_sections (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 position INTEGER NOT NULL DEFAULT 0,
 UNIQUE(trip_id, name COLLATE NOCASE)
);
CREATE TABLE IF NOT EXISTS shopping_row_sections (
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 row_key TEXT NOT NULL,
 section_id TEXT NOT NULL REFERENCES shopping_sections(id) ON DELETE CASCADE,
 PRIMARY KEY(trip_id, row_key)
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
    // Only from when a whole list was one kind. Its items got that kind below.
    shopping_lists: { kind: "TEXT NOT NULL DEFAULT ''" },
    shopping_items: {
      kind: "TEXT NOT NULL DEFAULT ''",
      in_table: 'INTEGER NOT NULL DEFAULT 1 CHECK(in_table IN (0, 1))',
      count_as_meal: 'INTEGER NOT NULL DEFAULT 1 CHECK(count_as_meal IN (0, 1))',
      emoji: "TEXT NOT NULL DEFAULT ''",
      image: "TEXT NOT NULL DEFAULT ''",
      // Empty until someone says how big a portion is.
      plate: "TEXT NOT NULL DEFAULT ''",
      // Empty until someone says how many portions the ingredients are for.
      serves: 'REAL CHECK(serves > 0)',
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
  // Through MCP the emoji of an item could end up in its name.
  const plain = db.prepare("SELECT id,title FROM shopping_items WHERE emoji=''").all() as {
    id: string;
    title: string;
  }[];
  for (const { id, title } of plain) {
    const split = splitEmoji(title);
    if (split)
      db.prepare('UPDATE shopping_items SET emoji=?,title=? WHERE id=?').run(
        split.emoji,
        split.title,
        id
      );
  }

  const lists = db
    .prepare(
      `SELECT id,is_food,kind FROM shopping_lists
       WHERE id IN (SELECT list_id FROM shopping_items WHERE kind='')`
    )
    .all() as { id: string; is_food: number; kind: string }[];
  const update = db.prepare("UPDATE shopping_items SET kind=? WHERE list_id=? AND kind=''");
  db.transaction(() => {
    for (const list of lists) update.run(listKind(list.kind, list.is_food === 1), list.id);
    db.exec(`
UPDATE shopping_items SET kind='food' WHERE kind IN ('meal','snack','drink');
UPDATE shopping_lists SET kind='food' WHERE kind IN ('meal','snack','drink');
`);
  })();

  // Ingredients of things to buy used to be multiplied by how many of the thing there were.
  db.transaction(() => {
    db.exec(`
UPDATE shopping_sub_items SET amount=MAX(0.001, ROUND(shopping_sub_items.amount*si.portions/COALESCE(si.serves,1),3))
FROM shopping_items si
WHERE si.id=shopping_sub_items.item_id AND si.kind='other' AND si.portions>0 AND si.portions!=COALESCE(si.serves,1);
UPDATE shopping_items SET serves=portions
WHERE kind='other' AND portions>0 AND portions!=COALESCE(serves,1)
  AND id IN (SELECT item_id FROM shopping_sub_items);
`);
  })();
}

function nextShoppingListPosition(db: Database.Database, tripId: string): number {
  const row = db
    .prepare('SELECT MAX(position) AS pos FROM shopping_lists WHERE trip_id=?')
    .get(tripId) as { pos: number | null };
  return (row.pos ?? -1) + 1;
}

function nextShoppingSectionPosition(db: Database.Database, tripId: string): number {
  const row = db
    .prepare('SELECT MAX(position) AS pos FROM shopping_sections WHERE trip_id=?')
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

function assertSection(db: Database.Database, tripId: string, sectionId: string) {
  if (
    !db.prepare('SELECT 1 FROM shopping_sections WHERE trip_id=? AND id=?').get(tripId, sectionId)
  )
    throw new Error('Section not found.');
}

export function tripLists(
  db: Database.Database,
  tripId: string
): {
  shoppingLists: ShoppingList[];
  shoppingSections: ShoppingSection[];
  shoppingRowSections: ShoppingRowSection[];
  bringItems: BringItem[];
} {
  const lists = db
    .prepare(
      'SELECT id,trip_id,name FROM shopping_lists WHERE trip_id=? ORDER BY position ASC, rowid ASC'
    )
    .all(tripId) as { id: string; trip_id: string; name: string }[];
  const rawItems = db
    .prepare(
      'SELECT id,list_id,title,amount,unit,portions,portion_size,owner_id,bought,skipped,bought_by,kind,in_table,count_as_meal,emoji,image,plate,serves FROM shopping_items WHERE trip_id=? ORDER BY bought ASC, position ASC, rowid ASC'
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
    kind: string;
    in_table: number;
    count_as_meal: number;
    emoji: string;
    image: string;
    plate: string;
    serves: number | null;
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
      amount: storedAmount(row.amount),
      unit: row.unit ?? '',
      bought: row.bought === 1,
      skipped: row.skipped === 1,
      bought_by: row.bought_by
    };
    const group = subItemsByItem.get(row.item_id);
    if (group) group.push(entry);
    else subItemsByItem.set(row.item_id, [entry]);
  }

  const picked = pickTotals(db, tripId);
  const itemsByList = new Map<string, ShoppingItem[]>();
  for (const row of rawItems) {
    const subItems = subItemsByItem.get(row.id) ?? [];
    const portionSize = storedAmount(row.portion_size) || 1;
    const kind = parseFoodKind(row.kind);
    const isFood = isPickable(kind);
    const portions = isFood ? (picked.get(row.id) ?? 0) : roundAmount(storedAmount(row.portions));
    const amount = roundAmount(portions * portionSize);
    const item: ShoppingItem = {
      id: row.id,
      list_id: row.list_id,
      title: row.title,
      amount,
      unit: row.unit ?? '',
      portions,
      portion_size: portionSize,
      owner_id: row.owner_id,
      kind,
      in_table: row.in_table === 1,
      count_as_meal: row.count_as_meal === 1,
      emoji: row.emoji,
      image: foodImageUrl(tripId, row.image),
      plate: parsePlate(row.plate),
      serves: storedAmount(row.serves) || 1,
      batch: isFood && row.serves === null && subItems.length > 0 && isBatchUnit(row.unit),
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

  const shoppingSections = db
    .prepare(
      'SELECT id,trip_id,name,position FROM shopping_sections WHERE trip_id=? ORDER BY position ASC, rowid ASC'
    )
    .all(tripId) as ShoppingSection[];

  const shoppingRowSections = db
    .prepare('SELECT row_key,section_id FROM shopping_row_sections WHERE trip_id=?')
    .all(tripId) as ShoppingRowSection[];

  return { shoppingLists, shoppingSections, shoppingRowSections, bringItems };
}

export function saveShoppingList(
  db: Database.Database,
  tripId: string,
  input: { id?: string; name: string }
): string {
  if (!input.id) assertFoodUnlocked(db, tripId);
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
  } else
    db.prepare('INSERT INTO shopping_lists(id,trip_id,name,position) VALUES(?,?,?,?)').run(
      listId,
      tripId,
      input.name,
      nextShoppingListPosition(db, tripId)
    );
  return listId;
}

export function reorderTripRows(
  db: Database.Database,
  table: 'shopping_lists' | 'shopping_sections' | 'notes',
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
  const current = db
    .prepare('SELECT id FROM shopping_lists WHERE trip_id=? ORDER BY position ASC, rowid ASC')
    .all(tripId) as { id: string }[];
  reorderTripRows(
    db,
    'shopping_lists',
    tripId,
    current.map((list) => list.id),
    listIds
  );
}

export function saveShoppingSection(
  db: Database.Database,
  tripId: string,
  input: { id?: string; name: string }
): string {
  const name = input.name.trim().slice(0, 40);
  if (!name) throw new Error('Section name is required.');
  const sectionId = input.id || randomUUID();
  const duplicate = db
    .prepare('SELECT id FROM shopping_sections WHERE trip_id=? AND name=? COLLATE NOCASE AND id!=?')
    .get(tripId, name, sectionId);
  if (duplicate) throw new Error('Section name is already used.');
  if (input.id) {
    const result = db
      .prepare('UPDATE shopping_sections SET name=? WHERE id=? AND trip_id=?')
      .run(name, input.id, tripId);
    if (!result.changes) throw new Error('Section not found.');
  } else {
    db.prepare('INSERT INTO shopping_sections(id,trip_id,name,position) VALUES(?,?,?,?)').run(
      sectionId,
      tripId,
      name,
      nextShoppingSectionPosition(db, tripId)
    );
  }
  return sectionId;
}

export function deleteShoppingSection(db: Database.Database, tripId: string, sectionId: string) {
  const result = db
    .prepare('DELETE FROM shopping_sections WHERE id=? AND trip_id=?')
    .run(sectionId, tripId);
  if (!result.changes) throw new Error('Section not found.');
}

export function reorderShoppingSections(
  db: Database.Database,
  tripId: string,
  sectionIds: string[]
) {
  const current = db
    .prepare('SELECT id FROM shopping_sections WHERE trip_id=? ORDER BY position ASC, rowid ASC')
    .all(tripId) as { id: string }[];
  reorderTripRows(
    db,
    'shopping_sections',
    tripId,
    current.map((section) => section.id),
    sectionIds
  );
}

export function setShoppingRowSection(
  db: Database.Database,
  tripId: string,
  rowKey: string,
  sectionId: string | null
) {
  const key = ingredientKey(rowKey);
  if (!key) throw new Error('Item name is required.');
  if (sectionId === null) {
    db.prepare('DELETE FROM shopping_row_sections WHERE trip_id=? AND row_key=?').run(tripId, key);
    return;
  }
  assertSection(db, tripId, sectionId);
  db.prepare(
    `INSERT INTO shopping_row_sections(trip_id,row_key,section_id) VALUES(?,?,?)
     ON CONFLICT(trip_id,row_key) DO UPDATE SET section_id=excluded.section_id`
  ).run(tripId, key, sectionId);
}

export function setShoppingRowSections(
  db: Database.Database,
  tripId: string,
  assignments: { name: string; section_id: string | null }[]
) {
  db.transaction(() => {
    for (const assignment of assignments) {
      setShoppingRowSection(db, tripId, assignment.name, assignment.section_id);
    }
  })();
}

export function deleteShoppingList(
  db: Database.Database,
  tripId: string,
  listId: string
): string[] {
  assertFoodUnlocked(db, tripId);
  const images = (
    db
      .prepare("SELECT image FROM shopping_items WHERE trip_id=? AND list_id=? AND image!=''")
      .all(tripId, listId) as { image: string }[]
  ).map((row) => row.image);
  db.prepare('DELETE FROM shopping_lists WHERE id=? AND trip_id=?').run(listId, tripId);
  return images;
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
    /** Needed for a new item. */
    kind?: FoodKind;
    in_table?: boolean;
    count_as_meal?: boolean;
    emoji?: string;
    plate?: string;
    serves?: number;
  }
): string {
  const look = {
    kind: input.kind === undefined ? undefined : parseFoodKind(input.kind),
    in_table: input.in_table === undefined ? undefined : Number(Boolean(input.in_table)),
    count_as_meal:
      input.count_as_meal === undefined ? undefined : Number(Boolean(input.count_as_meal)),
    emoji: input.emoji === undefined ? undefined : parseEmoji(input.emoji),
    plate: input.plate === undefined ? undefined : parsePlate(input.plate),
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
  assertList(db, tripId, input.list_id);
  const unit = input.unit.trim().slice(0, 20);
  if (input.id) {
    const itemId = input.id;
    const existing = db
      .prepare(
        'SELECT list_id,title,unit,portions,portion_size,owner_id,kind,in_table,count_as_meal,emoji,plate,serves FROM shopping_items WHERE id=? AND trip_id=?'
      )
      .get(itemId, tripId) as
      | {
          list_id: string;
          title: string;
          unit: string;
          portions: number;
          portion_size: number;
          owner_id: string | null;
          kind: FoodKind;
          in_table: number;
          count_as_meal: number;
          emoji: string;
          plate: string;
          serves: number | null;
        }
      | undefined;
    if (!existing) throw new Error('Item not found.');
    const portionSize =
      input.portion_size !== undefined
        ? parseItemAmount(input.portion_size)
        : existing.portion_size > 0
          ? existing.portion_size
          : 1;
    const portions = isPickable(look.kind ?? existing.kind)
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
    if (isFoodLocked(db, tripId)) {
      const existingPortionSize =
        existing.portion_size > 0 ? roundAmount(existing.portion_size) : 1;
      const existingPortions = existing.portions > 0 ? roundAmount(existing.portions) : 0;
      const changed =
        input.title !== existing.title ||
        unit !== existing.unit ||
        roundAmount(portionSize) !== existingPortionSize ||
        (!isPickable(existing.kind) && roundAmount(portions) !== existingPortions) ||
        ownerId !== existing.owner_id ||
        (look.kind !== undefined && look.kind !== existing.kind) ||
        (look.in_table !== undefined && look.in_table !== existing.in_table) ||
        (look.count_as_meal !== undefined && look.count_as_meal !== existing.count_as_meal) ||
        (look.emoji !== undefined && look.emoji !== existing.emoji) ||
        (look.plate !== undefined && look.plate !== existing.plate) ||
        (look.serves !== undefined && look.serves !== (existing.serves ?? 1));
      if (changed) throw new Error('Food is locked.');
    }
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
      matchIngredients(db, itemId, true);
    })();
    return itemId;
  }
  assertFoodUnlocked(db, tripId);
  const portionSize = input.portion_size !== undefined ? parseItemAmount(input.portion_size) : 1;
  if (!look.kind) throw new Error('Choose what it is.');
  const portions = isPickable(look.kind)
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

const hasIngredients = (db: Database.Database, itemId: string) =>
  Boolean(db.prepare('SELECT 1 FROM shopping_sub_items WHERE item_id=?').get(itemId));

/**
 * The ingredients of something that is just bought are bought as they are written, so they are for
 * as many portions as it has. The number someone set is there again without ingredients, and so is
 * the recipe when it becomes food.
 */
function matchIngredients(db: Database.Database, itemId: string, hadIngredients: boolean) {
  if (!hasIngredients(db, itemId)) return;
  db.prepare(
    `UPDATE shopping_items SET ${hadIngredients ? 'portions=COALESCE(serves,1)' : 'serves=portions'}
     WHERE id=? AND kind='other'`
  ).run(itemId);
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
  assertFoodUnlocked(db, tripId);
  const existing = db
    .prepare('SELECT portions,portion_size,unit,kind FROM shopping_items WHERE id=? AND trip_id=?')
    .get(itemId, tripId) as
    { portions: number; portion_size: number; unit: string; kind: FoodKind } | undefined;
  if (!existing) throw new Error('Item not found.');
  const isFood = isPickable(existing.kind);
  if (isFood && input.portions !== undefined) {
    throw new Error('People pick the portions of this food themselves.');
  }
  if (input.portions !== undefined && hasIngredients(db, itemId))
    throw new Error('Change the amounts of its ingredients instead.');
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
  const portions = isFood ? (pickTotals(db, tripId).get(itemId) ?? 0) : storedPortions;
  const amount = roundAmount(portions * portionSize);
  return { portions, portion_size: portionSize, amount, unit };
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
  assertFoodUnlocked(db, tripId);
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
    // Someone who is still typing can save a new ingredient again before the first answer comes.
    const isNewId = (subId: string | undefined) =>
      subId !== undefined &&
      /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(subId) &&
      !usedIds.has(subId) &&
      !db.prepare('SELECT 1 FROM shopping_sub_items WHERE id=?').get(subId);

    db.prepare('DELETE FROM shopping_sub_items WHERE item_id=? AND trip_id=?').run(itemId, tripId);
    const insert = db.prepare(
      'INSERT INTO shopping_sub_items(id,trip_id,item_id,title,amount,unit,bought,skipped,bought_by,position) VALUES(?,?,?,?,?,?,?,?,?,?)'
    );

    const saved: ShoppingSubItem[] = clean.map((entry, index) => {
      const keepExisting = Boolean(entry.id && existing.has(entry.id) && !usedIds.has(entry.id));
      const subId = keepExisting || isNewId(entry.id) ? entry.id! : randomUUID();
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

    matchIngredients(db, itemId, existingRows.length > 0);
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
  assertFoodUnlocked(db, tripId);
  const validAmount = parseItemAmount(amount);
  const cleanUnit = unit.trim().slice(0, 20);
  const result = db
    .prepare('UPDATE shopping_sub_items SET amount=?,unit=? WHERE id=? AND trip_id=?')
    .run(validAmount, cleanUnit, subId, tripId);
  if (!result.changes) throw new Error('Item not found.');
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

export function setShoppingItemImage(
  db: Database.Database,
  tripId: string,
  itemId: string,
  imageId: string
): string {
  assertFoodUnlocked(db, tripId);
  const existing = db
    .prepare('SELECT image FROM shopping_items WHERE id=? AND trip_id=?')
    .get(itemId, tripId) as { image: string } | undefined;
  if (!existing) throw new Error('Item not found.');
  db.prepare('UPDATE shopping_items SET image=? WHERE id=? AND trip_id=?').run(
    imageId,
    itemId,
    tripId
  );
  return existing.image;
}

export function deleteShoppingItem(db: Database.Database, tripId: string, itemId: string): string {
  assertFoodUnlocked(db, tripId);
  const existing = db
    .prepare('SELECT image FROM shopping_items WHERE id=? AND trip_id=?')
    .get(itemId, tripId) as { image: string } | undefined;
  db.prepare('DELETE FROM shopping_items WHERE id=? AND trip_id=?').run(itemId, tripId);
  return existing?.image ?? '';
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
