import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';

/** A meal as people could make it when meals had their own names and times. */
export function oldMeal(
  db: Database.Database,
  tripId: string,
  meal: { day: string; title: string; time?: string }
): string {
  const id = randomUUID();
  db.prepare('INSERT INTO consumption_slots(id,trip_id,day,title,time) VALUES(?,?,?,?,?)').run(
    id,
    tripId,
    meal.day,
    meal.title,
    meal.time ?? ''
  );
  return id;
}

/** Food in such a meal, with everyone's portions of it. */
export function oldEntry(
  db: Database.Database,
  tripId: string,
  entry: { meal: string; itemId: string; note?: string; portions: Record<string, number> }
): string {
  const id = randomUUID();
  db.prepare(
    'INSERT INTO consumption_entries(id,trip_id,slot_id,item_id,note) VALUES(?,?,?,?,?)'
  ).run(id, tripId, entry.meal, entry.itemId, entry.note ?? '');
  for (const [memberId, portions] of Object.entries(entry.portions))
    db.prepare('INSERT INTO consumption_portions VALUES(?,?,?)').run(id, memberId, portions);
  return id;
}
