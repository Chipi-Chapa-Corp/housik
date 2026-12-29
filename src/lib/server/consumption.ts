import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { tripDays, validDate } from '#lib/dates.ts';
import {
  MAX_PORTIONS,
  MEALS,
  mealFor,
  mealTable,
  parseMeal,
  roundPortions,
  type Meal,
  type MealKey
} from '#lib/food.ts';
import type {
  ConsumptionEntry,
  ConsumptionPortion,
  ConsumptionSlot,
  FoodPick
} from '#lib/types.ts';

export function parsePortionCount(value: unknown): number {
  const text = String(value ?? '')
    .trim()
    .replace(',', '.');
  if (!text) return 0;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_PORTIONS)
    throw new Error('Enter zero or a positive number of portions.');
  return roundPortions(parsed);
}

export function parseSlotDay(value: unknown): string {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  return validDate(trimmed);
}

const tableColumns = (db: Database.Database, table: string) =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(({ name }) => name);

export function migrateConsumption(db: Database.Database) {
  db.exec(`
CREATE TABLE IF NOT EXISTS consumption_slots (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 day TEXT NOT NULL DEFAULT '',
 title TEXT NOT NULL,
 time TEXT NOT NULL DEFAULT '',
 position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS consumption_entries (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 slot_id TEXT NOT NULL REFERENCES consumption_slots(id) ON DELETE CASCADE,
 item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
 note TEXT NOT NULL DEFAULT '',
 position INTEGER NOT NULL DEFAULT 0,
 UNIQUE(slot_id, item_id)
);
CREATE TABLE IF NOT EXISTS consumption_portions (
 entry_id TEXT NOT NULL REFERENCES consumption_entries(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 portions REAL NOT NULL CHECK(portions > 0),
 PRIMARY KEY(entry_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_consumption_slots_trip ON consumption_slots(trip_id, day, position);
CREATE INDEX IF NOT EXISTS idx_consumption_entries_trip ON consumption_entries(trip_id, slot_id, position);
CREATE INDEX IF NOT EXISTS idx_consumption_entries_item ON consumption_entries(trip_id, item_id);
CREATE TABLE IF NOT EXISTS food_picks (
 item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 portions REAL NOT NULL CHECK(portions > 0),
 PRIMARY KEY(item_id, member_id)
);
`);
  // Portions used to exist only inside a meal, so what someone put into meals is what they picked.
  // Nobody has more in meals than they picked, unless the older version ran in between.
  db.exec(
    `INSERT INTO food_picks(item_id,member_id,portions)
     SELECT ce.item_id, cp.member_id, ROUND(SUM(cp.portions), 3) AS placed
     FROM consumption_portions cp JOIN consumption_entries ce ON ce.id = cp.entry_id
     GROUP BY ce.item_id, cp.member_id HAVING placed > 0
     ON CONFLICT(item_id,member_id) DO UPDATE SET portions=excluded.portions
     WHERE excluded.portions > food_picks.portions`
  );
  const slotColumns = tableColumns(db, 'consumption_slots');
  if (!slotColumns.includes('off'))
    db.exec('ALTER TABLE consumption_slots ADD COLUMN off INTEGER NOT NULL DEFAULT 0');
  const tripColumns = tableColumns(db, 'trips');
  if (!tripColumns.includes('food_locked'))
    db.exec(
      'ALTER TABLE trips ADD COLUMN food_locked INTEGER NOT NULL DEFAULT 0 CHECK(food_locked IN (0, 1))'
    );
}

export function isFoodLocked(db: Database.Database, tripId: string): boolean {
  const row = db.prepare('SELECT food_locked FROM trips WHERE id=?').get(tripId) as
    { food_locked: number } | undefined;
  return row?.food_locked === 1;
}

export function assertFoodUnlocked(db: Database.Database, tripId: string) {
  if (isFoodLocked(db, tripId)) throw new Error('Food is locked.');
}

export function setFoodLocked(db: Database.Database, tripId: string, locked: boolean): boolean {
  const result = db
    .prepare('UPDATE trips SET food_locked=? WHERE id=?')
    .run(Number(locked), tripId);
  if (!result.changes) throw new Error('Trip not found.');
  return locked;
}

function assertMember(db: Database.Database, tripId: string, memberId: string) {
  if (!db.prepare('SELECT 1 FROM members WHERE trip_id=? AND id=?').get(tripId, memberId))
    throw new Error('Choose someone on this trip.');
}

function assertShoppingItem(db: Database.Database, tripId: string, itemId: string) {
  if (!db.prepare('SELECT 1 FROM shopping_items WHERE trip_id=? AND id=?').get(tripId, itemId))
    throw new Error('Item not found.');
}

function nextSlotPosition(db: Database.Database, tripId: string, day: string): number {
  const row = db
    .prepare('SELECT MAX(position) AS pos FROM consumption_slots WHERE trip_id=? AND day=?')
    .get(tripId, day) as { pos: number | null };
  return (row.pos ?? -1) + 1;
}

function nextEntryPosition(db: Database.Database, tripId: string, slotId: string): number {
  const row = db
    .prepare('SELECT MAX(position) AS pos FROM consumption_entries WHERE trip_id=? AND slot_id=?')
    .get(tripId, slotId) as { pos: number | null };
  return (row.pos ?? -1) + 1;
}

/** How many portions of each food people picked. */
export function pickTotals(db: Database.Database, tripId: string): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT fp.item_id, SUM(fp.portions) AS total
       FROM food_picks fp JOIN shopping_items si ON si.id = fp.item_id
       WHERE si.trip_id = ? GROUP BY fp.item_id`
    )
    .all(tripId) as { item_id: string; total: number }[];
  return new Map(rows.map((row) => [row.item_id, roundPortions(row.total)]));
}

export function tripConsumption(db: Database.Database, tripId: string): ConsumptionSlot[] {
  const slotRows = db
    .prepare(
      `SELECT id,trip_id,day,title,time,off
       FROM consumption_slots
       WHERE trip_id=?
       ORDER BY CASE WHEN day='' THEN 1 ELSE 0 END ASC, day ASC, position ASC, rowid ASC`
    )
    .all(tripId) as (Omit<ConsumptionSlot, 'entries' | 'off'> & { off: number })[];

  if (!slotRows.length) return [];

  const entryRows = db
    .prepare(
      `SELECT id,slot_id,item_id,note
       FROM consumption_entries
       WHERE trip_id=?
       ORDER BY position ASC, rowid ASC`
    )
    .all(tripId) as { id: string; slot_id: string; item_id: string; note: string }[];

  const portionRows = db
    .prepare(
      `SELECT cp.entry_id, cp.member_id, cp.portions
       FROM consumption_portions cp
       JOIN consumption_entries ce ON ce.id = cp.entry_id
       WHERE ce.trip_id=?
       ORDER BY cp.rowid ASC`
    )
    .all(tripId) as { entry_id: string; member_id: string; portions: number }[];

  const portionsByEntry = new Map<string, ConsumptionPortion[]>();
  for (const row of portionRows) {
    const entry: ConsumptionPortion = {
      member_id: row.member_id,
      portions: roundPortions(row.portions)
    };
    const group = portionsByEntry.get(row.entry_id);
    if (group) group.push(entry);
    else portionsByEntry.set(row.entry_id, [entry]);
  }

  const entriesBySlot = new Map<string, ConsumptionEntry[]>();
  for (const row of entryRows) {
    const portions = portionsByEntry.get(row.id) ?? [];
    const total = roundPortions(portions.reduce((sum, entry) => sum + entry.portions, 0));
    const entry: ConsumptionEntry = {
      id: row.id,
      slot_id: row.slot_id,
      item_id: row.item_id,
      note: row.note,
      portions,
      total_portions: total
    };
    const group = entriesBySlot.get(row.slot_id);
    if (group) group.push(entry);
    else entriesBySlot.set(row.slot_id, [entry]);
  }

  return slotRows.map((slot) => ({
    ...slot,
    off: slot.off === 1,
    entries: entriesBySlot.get(slot.id) ?? []
  }));
}

/** A trip nobody has planned yet starts with the usual meals. */
function seedMeals(db: Database.Database, tripId: string) {
  const existing = db
    .prepare('SELECT 1 FROM consumption_slots WHERE trip_id=? LIMIT 1')
    .get(tripId);
  if (existing) return;
  for (const day of tripDayList(db, tripId))
    for (const meal of ['breakfast', 'lunch', 'dinner'] as const) addMeal(db, tripId, day, meal);
}

export function updateConsumptionEntryNote(
  db: Database.Database,
  tripId: string,
  entryId: string,
  note: string
) {
  assertFoodUnlocked(db, tripId);
  const result = db
    .prepare('UPDATE consumption_entries SET note=? WHERE id=? AND trip_id=?')
    .run(note.trim().slice(0, 120), entryId, tripId);
  if (!result.changes) throw new Error('Entry not found.');
}

export function forgetConsumptionMember(db: Database.Database, memberId: string) {
  db.prepare('DELETE FROM consumption_portions WHERE member_id=?').run(memberId);
  db.prepare('DELETE FROM food_picks WHERE member_id=?').run(memberId);
}

// ---- What people picked ------------------------------------------------------------------------

export function tripPicks(db: Database.Database, tripId: string): FoodPick[] {
  return db
    .prepare(
      `SELECT fp.item_id,fp.member_id,fp.portions
       FROM food_picks fp JOIN shopping_items si ON si.id = fp.item_id
       WHERE si.trip_id=? ORDER BY fp.rowid`
    )
    .all(tripId) as FoodPick[];
}

function pickedPortions(db: Database.Database, itemId: string, memberId: string): number {
  const row = db
    .prepare('SELECT portions FROM food_picks WHERE item_id=? AND member_id=?')
    .get(itemId, memberId) as { portions: number } | undefined;
  return row?.portions ?? 0;
}

function portionsIn(db: Database.Database, entryId: string, memberId: string): number {
  const row = db
    .prepare('SELECT portions FROM consumption_portions WHERE entry_id=? AND member_id=?')
    .get(entryId, memberId) as { portions: number } | undefined;
  return row?.portions ?? 0;
}

function writePick(db: Database.Database, itemId: string, memberId: string, portions: number) {
  const value = roundPortions(portions);
  if (value <= 0)
    db.prepare('DELETE FROM food_picks WHERE item_id=? AND member_id=?').run(itemId, memberId);
  else
    db.prepare(
      `INSERT INTO food_picks(item_id,member_id,portions) VALUES(?,?,?)
       ON CONFLICT(item_id,member_id) DO UPDATE SET portions=excluded.portions`
    ).run(itemId, memberId, value);
}

function tripDayList(db: Database.Database, tripId: string): string[] {
  const { start, nights } = db.prepare('SELECT start,nights FROM trips WHERE id=?').get(tripId) as {
    start: string;
    nights: number;
  };
  return tripDays(start, nights);
}

/**
 * One person's portions of a food, starting with those that are easiest to take. Only the ones in
 * a meal of the table count as placed.
 */
function placedPortions(
  db: Database.Database,
  itemId: string,
  memberId: string
): { entry_id: string; portions: number; slot_id: string; counts: boolean }[] {
  const rows = db
    .prepare(
      `SELECT cp.entry_id,cp.portions,cs.id AS slot_id,cs.trip_id,cs.day,cs.title,cs.off
       FROM consumption_portions cp
       JOIN consumption_entries ce ON ce.id = cp.entry_id
       JOIN consumption_slots cs ON cs.id = ce.slot_id
       WHERE ce.item_id=? AND cp.member_id=?
       ORDER BY cs.day DESC`
    )
    .all(itemId, memberId) as {
    entry_id: string;
    portions: number;
    slot_id: string;
    trip_id: string;
    day: string;
    title: string;
    off: number;
  }[];
  if (!rows.length) return [];
  const days = new Set(tripDayList(db, rows[0].trip_id));
  return rows
    .map(({ entry_id, portions, slot_id, day, title, off }) => {
      const meal = MEALS.findIndex(({ key }) => key === mealFor(title));
      return { entry_id, portions, slot_id, day, meal, counts: !off && days.has(day) && meal >= 0 };
    })
    .sort(
      (a, b) => Number(a.counts) - Number(b.counts) || b.day.localeCompare(a.day) || b.meal - a.meal
    );
}

function changeEntryPortions(
  db: Database.Database,
  entryId: string,
  memberId: string,
  change: number
) {
  const portions = roundPortions(portionsIn(db, entryId, memberId) + change);
  if (portions > 0) {
    db.prepare(
      `INSERT INTO consumption_portions(entry_id,member_id,portions) VALUES(?,?,?)
       ON CONFLICT(entry_id,member_id) DO UPDATE SET portions=excluded.portions`
    ).run(entryId, memberId, portions);
    return;
  }
  db.prepare('DELETE FROM consumption_portions WHERE entry_id=? AND member_id=?').run(
    entryId,
    memberId
  );
  db.prepare(
    `DELETE FROM consumption_entries WHERE id=? AND note=''
     AND NOT EXISTS (SELECT 1 FROM consumption_portions WHERE entry_id=consumption_entries.id)`
  ).run(entryId);
}

/** The table never holds more than someone picked. */
function trimPlaced(db: Database.Database, itemId: string, memberId: string) {
  const rows = placedPortions(db, itemId, memberId);
  let extra = roundPortions(
    rows.reduce((sum, row) => sum + row.portions, 0) - pickedPortions(db, itemId, memberId)
  );
  for (const row of rows) {
    if (extra <= 0) break;
    const take = Math.min(extra, row.portions);
    changeEntryPortions(db, row.entry_id, memberId, -take);
    extra = roundPortions(extra - take);
  }
}

export function setFoodPick(
  db: Database.Database,
  tripId: string,
  input: { item_id: string; member_id: string; portions: number }
): FoodPick {
  assertFoodUnlocked(db, tripId);
  assertMember(db, tripId, input.member_id);
  assertShoppingItem(db, tripId, input.item_id);
  const portions = parsePortionCount(input.portions);
  db.transaction(() => {
    writePick(db, input.item_id, input.member_id, portions);
    trimPlaced(db, input.item_id, input.member_id);
  })();
  return { item_id: input.item_id, member_id: input.member_id, portions };
}

export type MealRef = { day: string; meal: MealKey };

/** The table as people see it, with a stored slot for every meal that is on. */
function savedMeals(db: Database.Database, tripId: string): Meal[] {
  seedMeals(db, tripId);
  const days = tripDayList(db, tripId);
  const read = () => mealTable(days, tripConsumption(db, tripId)).flat();
  const missing = read().filter((meal) => meal.on && !meal.slots.length);
  for (const { day, key } of missing) addMeal(db, tripId, day, key);
  return read();
}

function addMeal(db: Database.Database, tripId: string, day: string, meal: MealKey): string {
  const slotId = randomUUID();
  db.prepare(
    'INSERT INTO consumption_slots(id,trip_id,day,title,time,position) VALUES(?,?,?,?,?,?)'
  ).run(
    slotId,
    tripId,
    day,
    MEALS.find(({ key }) => key === meal)!.title,
    '',
    nextSlotPosition(db, tripId, day)
  );
  return slotId;
}

function findMeal(db: Database.Database, tripId: string, ref: MealRef): Meal {
  const key = parseMeal(ref.meal);
  const day = parseSlotDay(ref.day);
  const meal = savedMeals(db, tripId).find((entry) => entry.day === day && entry.key === key);
  if (!meal) throw new Error('Choose a day of the trip.');
  return meal;
}

/** The food in a meal, added to it when it isn't there yet. */
function entryIn(db: Database.Database, tripId: string, slotId: string, itemId: string): string {
  const existing = db
    .prepare('SELECT id FROM consumption_entries WHERE slot_id=? AND item_id=?')
    .get(slotId, itemId) as { id: string } | undefined;
  if (existing) return existing.id;
  const entryId = randomUUID();
  db.prepare(
    'INSERT INTO consumption_entries(id,trip_id,slot_id,item_id,position) VALUES(?,?,?,?,?)'
  ).run(entryId, tripId, slotId, itemId, nextEntryPosition(db, tripId, slotId));
  return entryId;
}

/** Turns a meal of one day on or off for everyone. */
export function setMeal(db: Database.Database, tripId: string, input: MealRef & { on: boolean }) {
  db.transaction(() => {
    const meal = findMeal(db, tripId, input);
    const slotIds = meal.slots.map((slot) => slot.id);
    if (!slotIds.length && input.on) slotIds.push(addMeal(db, tripId, meal.day, meal.key));
    for (const slotId of slotIds)
      db.prepare('UPDATE consumption_slots SET off=? WHERE id=? AND trip_id=?').run(
        Number(!input.on),
        slotId,
        tripId
      );
  })();
}

/**
 * Moves portions between meals. Without `from` they come from the portions that have no meal yet,
 * and without `to` they go back to them.
 */
export function placeFood(
  db: Database.Database,
  tripId: string,
  input: {
    item_id: string;
    member_id: string;
    from?: MealRef;
    to?: MealRef;
    /** Exactly this many. Otherwise one, or what is left when that is less. */
    portions?: number;
    /** Pick more portions when all of them already have a meal. */
    pick?: boolean;
  }
) {
  const { item_id: itemId, member_id: memberId } = input;
  assertMember(db, tripId, memberId);
  assertShoppingItem(db, tripId, itemId);
  db.transaction(() => {
    const placed = placedPortions(db, itemId, memberId);
    const wanted = input.portions === undefined ? 1 : parsePortionCount(input.portions);
    if (wanted <= 0) throw new Error('Choose how many portions.');
    let amount = wanted;
    if (input.from) {
      const slotIds = findMeal(db, tripId, input.from).slots.map((slot) => slot.id);
      const rows = placed.filter((entry) => entry.counts && slotIds.includes(entry.slot_id));
      const there = roundPortions(rows.reduce((sum, row) => sum + row.portions, 0));
      if (!there) throw new Error('This portion was moved already.');
      if (input.portions === undefined) amount = Math.min(1, rows[0].portions);
      else if (there < wanted) throw new Error(`Only ${there} portions are in this meal.`);
      let left = amount;
      for (const row of rows) {
        const take = Math.min(left, row.portions);
        if (take > 0) changeEntryPortions(db, row.entry_id, memberId, -take);
        left = roundPortions(left - take);
      }
    } else {
      const picked = pickedPortions(db, itemId, memberId);
      const used = placed.reduce((sum, row) => sum + (row.counts ? row.portions : 0), 0);
      const free = Math.max(0, roundPortions(picked - used));
      if (input.portions === undefined && free > 0) amount = Math.min(1, free);
      const more = roundPortions(amount - free);
      if (more > 0) {
        if (isFoodLocked(db, tripId)) throw new Error('Food is locked.');
        if (!input.pick)
          throw new Error(
            free
              ? `Only ${free} portions have no meal yet.`
              : picked
                ? 'All portions are in a meal already.'
                : 'This food is not picked yet.'
          );
        writePick(db, itemId, memberId, parsePortionCount(picked + more));
      }
    }
    if (input.to) {
      const meal = findMeal(db, tripId, input.to);
      const slot = meal.slots.find((entry) => !entry.off);
      if (!slot) throw new Error('This meal was turned off.');
      changeEntryPortions(db, entryIn(db, tripId, slot.id, itemId), memberId, amount);
    }
    trimPlaced(db, itemId, memberId);
  })();
}

/**
 * Sets one person's portions of a food in one meal, keeping their total pick in sync so removing
 * from a meal removes it completely instead of moving it to Anytime.
 */
export function setMealPortions(
  db: Database.Database,
  tripId: string,
  input: MealRef & { item_id: string; member_id: string; portions: number }
) {
  assertFoodUnlocked(db, tripId);
  const { item_id: itemId, member_id: memberId } = input;
  assertMember(db, tripId, memberId);
  assertShoppingItem(db, tripId, itemId);
  const next = parsePortionCount(input.portions);
  db.transaction(() => {
    const meal = findMeal(db, tripId, input);
    const activeSlots = meal.slots.filter((slot) => !slot.off);
    if (next > 0 && !activeSlots.length) throw new Error('This meal was turned off.');
    const slotIds = meal.slots.map((slot) => slot.id);
    const placed = placedPortions(db, itemId, memberId);
    const rows = placed.filter((entry) => entry.counts && slotIds.includes(entry.slot_id));
    const current = roundPortions(rows.reduce((sum, row) => sum + row.portions, 0));
    const delta = roundPortions(next - current);
    if (delta === 0) return;
    if (delta > 0) {
      changeEntryPortions(db, entryIn(db, tripId, activeSlots[0].id, itemId), memberId, delta);
    } else {
      let left = -delta;
      for (const row of rows) {
        const take = Math.min(left, row.portions);
        if (take > 0) changeEntryPortions(db, row.entry_id, memberId, -take);
        left = roundPortions(left - take);
      }
    }
    const picked = pickedPortions(db, itemId, memberId);
    writePick(db, itemId, memberId, Math.max(0, roundPortions(picked + delta)));
    trimPlaced(db, itemId, memberId);
  })();
}

/** Sets one person's portions in Anytime without changing any specific meal cells. */
export function setAnytimePortions(
  db: Database.Database,
  tripId: string,
  input: { item_id: string; member_id: string; portions: number }
) {
  assertFoodUnlocked(db, tripId);
  const { item_id: itemId, member_id: memberId } = input;
  assertMember(db, tripId, memberId);
  assertShoppingItem(db, tripId, itemId);
  const next = parsePortionCount(input.portions);
  db.transaction(() => {
    const placed = placedPortions(db, itemId, memberId);
    const placedTotal = roundPortions(
      placed.reduce((sum, row) => sum + (row.counts ? row.portions : 0), 0)
    );
    writePick(db, itemId, memberId, roundPortions(placedTotal + next));
    trimPlaced(db, itemId, memberId);
  })();
}
