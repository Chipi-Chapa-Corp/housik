import Database from 'better-sqlite3';
import { tripDays } from '#lib/dates.ts';
import {
  everyonesFood,
  formatCount,
  isEaten,
  isKnownUnit,
  isPlaceable,
  isVagueUnit,
  mealFor,
  mealTable,
  placedFood,
  portionTotals,
  roundPortions,
  shoppingRows,
  tripNeeds,
  waitsForPick
} from '#lib/food.ts';
import { tripConsumption, tripPicks } from '#lib/server/consumption.ts';
import { migrateLists, tripLists } from '#lib/server/lists.ts';
import { migratePolls } from '#lib/server/polls.ts';
import type { ShoppingItem } from '#lib/types.ts';

type Row = Record<string, unknown>;

/** A copy in memory, so nothing here can change the file. */
function copyOf(source: Database.Database): Database.Database {
  const bytes = source.serialize();
  // A database in memory can't keep a write-ahead log, which these two bytes ask for.
  bytes[18] = bytes[19] = 1;
  const copy = new Database(bytes);
  copy.pragma('foreign_keys = ON');
  return copy;
}

const columnsOf = (db: Database.Database, table: string) =>
  (db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map(({ name }) => name);

/** Tables that updates have been folding into the items since before the Food page. */
const FOLDED = ['shopping_item_portions', 'shopping_item_choices'];

/** Every value the database had, row by row. */
function snapshot(db: Database.Database, tables: Map<string, string[]>): Map<string, string> {
  const rows = new Map<string, string>();
  for (const [table, columns] of tables) {
    if (!columnsOf(db, table).length) continue;
    const names = columns.map((name) => `"${name}"`).join(',');
    const all = db.prepare(`SELECT rowid AS "row id",${names} FROM "${table}"`).all() as Row[];
    for (const row of all) rows.set(`${table} ${row['row id']}`, JSON.stringify(row));
  }
  return rows;
}

/** Whether a row kept everything it had, and only empty places got a value. */
function onlyFilled(before: string, after: string | undefined): boolean {
  if (!after) return false;
  const now = JSON.parse(after) as Row;
  return Object.entries(JSON.parse(before) as Row).every(
    ([column, value]) => value === null || value === now[column]
  );
}

/** Ingredients of things to buy get the whole amount instead of the one for each thing. */
function onlyMultiplied(key: string, before: string, after: string | undefined): boolean {
  if (!after || !key.startsWith('shopping_sub_items ')) return false;
  const now = JSON.parse(after) as Row;
  return Object.entries(JSON.parse(before) as Row).every(
    ([column, value]) => column === 'amount' || value === now[column]
  );
}

function oldTables(db: Database.Database): Map<string, string[]> {
  const tables = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='table'
       AND (name IN ('trips','members') OR name LIKE 'shopping%' OR name LIKE 'bring%'
         OR name LIKE 'consumption%' OR name LIKE 'food%' OR name LIKE 'poll%')`
    )
    .pluck()
    .all() as string[];
  return new Map(tables.map((table) => [table, columnsOf(db, table)]));
}

/** What the version that runs now shows as the amount of each item, or null when it can't. */
function amountsNow(db: Database.Database, tripId: string): Map<string, number> | null {
  const itemColumns = columnsOf(db, 'shopping_items');
  // Before items had portions, the amount was stored as it is shown.
  if (!itemColumns.includes('portions')) {
    if (!itemColumns.includes('amount')) return null;
    const stored = db.prepare('SELECT id,amount FROM shopping_items WHERE trip_id=?');
    const rows = stored.all(tripId) as { id: string; amount: number }[];
    return new Map(rows.map(({ id, amount }) => [id, roundPortions(amount)]));
  }
  const picked = new Map<string, number>();
  if (columnsOf(db, 'consumption_portions').length)
    for (const row of db
      .prepare(
        `SELECT ce.item_id AS id, SUM(cp.portions) AS total FROM consumption_portions cp
         JOIN consumption_entries ce ON ce.id=cp.entry_id WHERE ce.trip_id=? GROUP BY ce.item_id`
      )
      .all(tripId) as { id: string; total: number }[])
      picked.set(row.id, row.total);
  const isFood = columnsOf(db, 'shopping_items').includes('kind')
    ? "i.kind!='other'"
    : columnsOf(db, 'shopping_lists').includes('is_food')
      ? 'l.is_food'
      : '0';
  const items = db
    .prepare(
      `SELECT i.id, i.portions, i.portion_size, ${isFood} AS food
       FROM shopping_items i JOIN shopping_lists l ON l.id=i.list_id WHERE i.trip_id=?`
    )
    .all(tripId) as { id: string; portions: number; portion_size: number; food: number }[];
  return new Map(
    items.map(({ id, portions, portion_size, food }) => [
      id,
      roundPortions((food ? (picked.get(id) ?? 0) : portions) * portion_size)
    ])
  );
}

/**
 * What would happen to the food and lists of every trip. Holds counts, units and places in the
 * lists, but no names, so it can be shared.
 */
export function foodReport(live: Database.Database): { lines: string[]; ok: boolean } {
  const lines: string[] = [];
  let ok = true;
  const say = (text: string) => lines.push(text);
  const problem = (text: string) => {
    ok = false;
    lines.push(`PROBLEM: ${text}`);
  };
  const before = copyOf(live);
  const after = copyOf(live);
  const tables = oldTables(before);
  const hadPicks = tables.has('food_picks');
  const update = () => {
    migrateLists(after);
    migratePolls(after);
  };

  say(hadPicks ? 'The new version already runs here.' : 'The new version has not run here yet.');
  const values = snapshot(before, tables);
  try {
    update();
  } catch (cause) {
    problem(`the update stops: ${cause instanceof Error ? cause.message : 'unknown error'}.`);
    return { lines, ok };
  }
  for (const table of tables.keys()) {
    if (columnsOf(after, table).length) continue;
    const count = before.prepare(`SELECT COUNT(*) FROM "${table}"`).pluck().get();
    const text = `the old table ${table}, with ${count} rows, would be removed`;
    if (FOLDED.includes(table))
      say(`Older database: ${text}. Items keep the total amount, but not who it was for.`);
    else problem(`${text}.`);
    for (const key of [...values.keys()]) if (key.startsWith(`${table} `)) values.delete(key);
  }
  const kept = snapshot(after, tables);
  const different = [...values].filter(([key, row]) => kept.get(key) !== row);
  const filled = different.filter(([key, row]) => onlyFilled(row, kept.get(key))).length;
  const multiplied = different.filter(([key, row]) =>
    onlyMultiplied(key, row, kept.get(key))
  ).length;
  const changed = different.length - filled - multiplied;
  if (filled) say(`Rows that only get a value where there was none: ${filled}.`);
  if (multiplied) say(`Ingredients of things to buy that get their whole amount: ${multiplied}.`);
  const updated = snapshot(after, oldTables(after));
  update();
  const again = snapshot(after, oldTables(after));
  if (changed) problem(`${changed} of ${values.size} stored rows would change or disappear.`);
  else say(`Stored rows that would change or disappear: 0 of ${values.size}.`);
  if (updated.size !== again.size || [...updated].some(([key, row]) => again.get(key) !== row))
    problem('Starting a second time would change the data again.');
  else say('Starting a second time changes nothing.');
  const broken = after.pragma('foreign_key_check') as unknown[];
  if (broken.length) problem(`${broken.length} rows point to something that does not exist.`);
  if (tables.has('polls')) {
    const count = (table: string) => after.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
    say(`Polls kept but not shown: ${count('polls')}, with ${count('poll_votes')} votes.`);
  }

  const trips = after.prepare('SELECT id,start,nights FROM trips ORDER BY rowid').all() as {
    id: string;
    start: string;
    nights: number;
  }[];
  trips.forEach((trip, index) => {
    say('');
    say(`Trip ${index + 1}`);
    try {
      for (const line of tripReport(before, after, trip)) say(line);
    } catch (cause) {
      problem(`this trip can't be read: ${cause instanceof Error ? cause.name : 'unknown error'}.`);
    }
  });
  before.close();
  after.close();
  return { lines, ok };
}

function tripReport(
  before: Database.Database,
  after: Database.Database,
  trip: { id: string; start: string; nights: number }
): string[] {
  const lines: string[] = [];
  const memberIds = after
    .prepare('SELECT id FROM members WHERE trip_id=? ORDER BY rowid')
    .pluck()
    .all(trip.id) as string[];
  const { shoppingLists } = tripLists(after, trip.id);
  const slots = tripConsumption(after, trip.id);
  const picks = tripPicks(after, trip.id);
  const days = tripDays(trip.start, trip.nights);
  const table = mealTable(days, slots);
  const kinds = new Map(
    shoppingLists.flatMap((list) => list.items.map((item) => [item.id, item.kind]))
  );
  const items = shoppingLists.flatMap((list, listIndex) =>
    list.items.map((item, itemIndex) => ({
      item,
      place: `list ${listIndex + 1} item ${itemIndex + 1}`
    }))
  );
  const pick = (test: (item: ShoppingItem) => boolean) => {
    const found = items.filter(({ item }) => test(item));
    if (!found.length) return 'none';
    return `${found.length} (${found.map(({ item, place }) => `${place}${item.unit ? `: ${item.unit}` : ''}`).join('; ')})`;
  };

  const count = (kind: string) => items.filter(({ item }) => item.kind === kind).length;
  lines.push(
    `${days.length} days, ${memberIds.length} people, ${shoppingLists.length} lists, ${items.length} items, ${items.reduce((sum, { item }) => sum + item.sub_items.length, 0)} ingredients.`,
    `Items: ${count('meal')} meals, ${count('snack')} snacks, ${count('drink')} drinks, ${count('other')} just buy.`
  );

  // Meals and portions
  const placedRows = slots.flatMap((slot) =>
    slot.entries.flatMap((entry) => entry.portions.map((portion) => ({ slot, ...portion })))
  );
  const sum = (rows: { portions: number }[]) =>
    formatCount(rows.reduce((total, row) => total + row.portions, 0));
  const inTable = (slot: (typeof slots)[number]) =>
    days.includes(slot.day) && mealFor(slot.title) !== null;
  lines.push(
    `Portions in Consumption: ${sum(placedRows)}. Portions picked after the update: ${sum(picks)}.`,
    `Meals: ${slots.length} stored, ${slots.filter((slot) => slot.title !== '' && !inTable(slot)).length} with an unclear name or day, whose food waits in "Still to place".`,
    `Notes on food: ${slots.flatMap((slot) => slot.entries).filter((entry) => entry.note).length}.`
  );
  const food = everyonesFood(memberIds, picks, kinds);
  const waiting = memberIds.filter((id) => waitsForPick(id, shoppingLists, picks)).length;
  const unplaced = food.flatMap((person) => {
    const portions = new Map(
      [...person.portions].filter(([id]) => isPlaceable(kinds.get(id) ?? 'other'))
    );
    return [...placedFood({ ...person, portions }, table).unplaced.values()];
  });
  lines.push(
    `Portions still to place: ${formatCount(unplaced.reduce((total, portions) => total + portions, 0))}.`,
    `Meal portions each person needs: ${formatCount(tripNeeds(table))}.`,
    `People who still have to pick: ${waiting}.`
  );

  // Amounts
  const now = amountsNow(before, trip.id);
  const differs = items.filter(
    ({ item }) => now && Math.abs((now.get(item.id) ?? 0) - item.amount) > 0.002
  );
  lines.push(
    `Items whose own amount differs from today: ${!now ? "can't tell, amounts are still plain text" : differs.length ? `${differs.length} (${differs.map(({ item, place }) => `${place}: ${formatCount(now?.get(item.id) ?? 0)} to ${formatCount(item.amount)}`).join('; ')})` : 'none'}.`
  );
  const rows = shoppingRows(shoppingLists, portionTotals(food));
  const uses = rows.reduce((total, row) => total + row.uses.length, 0);
  lines.push(
    `Shopping list: ${rows.length} rows from ${uses} items and ingredients, ${rows.filter((row) => row.state === 'open').length} still open.`
  );

  // What someone should look at
  const parts = items.flatMap(({ item }) =>
    item.sub_items.length ? [item, ...item.sub_items] : [item]
  );
  const units = new Map<string, number>();
  for (const { unit } of parts) units.set(unit, (units.get(unit) ?? 0) + 1);
  const listed = (test: (unit: string) => boolean) =>
    [...units]
      .filter(([unit]) => unit && test(unit))
      .map(([unit, times]) => `${unit} ×${times}`)
      .join(', ') || 'none';
  lines.push(
    `Known units: ${listed((unit) => isKnownUnit(unit))}.`,
    `Units without an amount: ${listed(isVagueUnit)}.`,
    `Other units, shown as written: ${listed((unit) => !isKnownUnit(unit) && !isVagueUnit(unit))}.`,
    `Dishes that ask how many portions one makes: ${pick((item) => item.batch)}.`,
    `Food where one portion is one of its unit: ${pick((item) => isEaten(item.kind) && !item.sub_items.length && item.unit !== '' && !item.batch && item.portion_size === 1)}.`,
    `Things to buy with no amount: ${pick((item) => !isEaten(item.kind) && item.amount <= 0)}.`,
    `Ingredients with no amount: ${items.flatMap(({ item }) => item.sub_items).filter((sub) => sub.amount <= 0).length}.`
  );
  return lines;
}
