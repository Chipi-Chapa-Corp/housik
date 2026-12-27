import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { tripDays, validDate } from '#lib/dates.ts';
import type { ConsumptionEntry, ConsumptionPortion, ConsumptionSlot } from '#lib/types.ts';

export const DEFAULT_CONSUMPTION_SLOTS = ['Breakfast', 'Lunch', 'Dinner'] as const;

function roundPortions(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function parsePortionCount(value: unknown): number {
  const text = String(value ?? '')
    .trim()
    .replace(',', '.');
  if (!text) return 0;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100_000)
    throw new Error('Enter zero or a positive number of portions.');
  return roundPortions(parsed);
}

export function parseSlotDay(value: unknown): string {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  return validDate(trimmed);
}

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
`);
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

export function consumptionTotalsByItem(
  db: Database.Database,
  tripId: string
): Map<string, { portions: number; slotCount: number }> {
  const rows = db
    .prepare(
      `SELECT ce.item_id,
              COUNT(DISTINCT ce.id) AS slot_count,
              COALESCE(SUM(cp.portions), 0) AS total_portions
       FROM consumption_entries ce
       LEFT JOIN consumption_portions cp ON cp.entry_id = ce.id
       WHERE ce.trip_id = ?
       GROUP BY ce.item_id`
    )
    .all(tripId) as { item_id: string; slot_count: number; total_portions: number }[];
  return new Map(
    rows.map((row) => [
      row.item_id,
      { portions: roundPortions(row.total_portions), slotCount: row.slot_count }
    ])
  );
}

export function tripConsumption(db: Database.Database, tripId: string): ConsumptionSlot[] {
  const slotRows = db
    .prepare(
      `SELECT id,trip_id,day,title,time
       FROM consumption_slots
       WHERE trip_id=?
       ORDER BY CASE WHEN day='' THEN 1 ELSE 0 END ASC, day ASC, position ASC, rowid ASC`
    )
    .all(tripId) as { id: string; trip_id: string; day: string; title: string; time: string }[];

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
    entries: entriesBySlot.get(slot.id) ?? []
  }));
}

export function seedDefaultConsumptionSlots(
  db: Database.Database,
  tripId: string,
  skip?: { day: string; title: string }
): void {
  const existing = db
    .prepare('SELECT 1 FROM consumption_slots WHERE trip_id=? LIMIT 1')
    .get(tripId);
  if (existing) return;
  const trip = db.prepare('SELECT start,nights FROM trips WHERE id=?').get(tripId) as
    { start: string; nights: number } | undefined;
  if (!trip) throw new Error('Trip not found.');
  const days = tripDays(trip.start, trip.nights);
  const insert = db.prepare(
    'INSERT INTO consumption_slots(id,trip_id,day,title,time,position) VALUES(?,?,?,?,?,?)'
  );
  db.transaction(() => {
    for (const day of days) {
      let position = 0;
      for (const title of DEFAULT_CONSUMPTION_SLOTS) {
        if (skip && skip.day === day && skip.title.toLowerCase() === title.toLowerCase()) continue;
        insert.run(randomUUID(), tripId, day, title, '', position++);
      }
    }
  })();
}

function resolveOrCreateSlot(
  db: Database.Database,
  tripId: string,
  input: {
    slot_id?: string;
    day?: string;
    slot_title?: string;
    seed_defaults?: boolean;
  }
): string {
  if (input.slot_id) {
    const found = db
      .prepare('SELECT id FROM consumption_slots WHERE id=? AND trip_id=?')
      .get(input.slot_id, tripId) as { id: string } | undefined;
    if (!found) throw new Error('Slot not found.');
    return found.id;
  }
  const day = parseSlotDay(input.day ?? '');
  const title = String(input.slot_title ?? '')
    .trim()
    .slice(0, 40);
  if (!title) throw new Error('Choose a slot.');
  if (input.seed_defaults) seedDefaultConsumptionSlots(db, tripId);
  const existing = db
    .prepare(
      'SELECT id FROM consumption_slots WHERE trip_id=? AND day=? AND title=? COLLATE NOCASE ORDER BY position ASC, rowid ASC LIMIT 1'
    )
    .get(tripId, day, title) as { id: string } | undefined;
  if (existing) return existing.id;
  const slotId = randomUUID();
  const position = nextSlotPosition(db, tripId, day);
  db.prepare(
    'INSERT INTO consumption_slots(id,trip_id,day,title,time,position) VALUES(?,?,?,?,?,?)'
  ).run(slotId, tripId, day, title, '', position);
  return slotId;
}

export function saveConsumptionSlot(
  db: Database.Database,
  tripId: string,
  input: {
    id?: string;
    day: string;
    title: string;
    time?: string;
    seed_defaults?: boolean;
    replace_default_title?: string;
  }
): string {
  const day = parseSlotDay(input.day);
  const title = input.title.trim().slice(0, 40);
  if (!title) throw new Error('Slot name is required.');
  const time = String(input.time ?? '')
    .trim()
    .slice(0, 20);

  return db.transaction(() => {
    if (input.id) {
      const existing = db
        .prepare('SELECT day FROM consumption_slots WHERE id=? AND trip_id=?')
        .get(input.id, tripId) as { day: string } | undefined;
      if (!existing) throw new Error('Slot not found.');
      const movedDay = existing.day !== day;
      db.prepare('UPDATE consumption_slots SET day=?,title=?,time=? WHERE id=? AND trip_id=?').run(
        day,
        title,
        time,
        input.id,
        tripId
      );
      if (movedDay) {
        db.prepare('UPDATE consumption_slots SET position=? WHERE id=? AND trip_id=?').run(
          nextSlotPosition(db, tripId, day),
          input.id,
          tripId
        );
      }
      return input.id;
    }

    if (input.seed_defaults) {
      seedDefaultConsumptionSlots(db, tripId);
      if (input.replace_default_title) {
        const seeded = db
          .prepare(
            'SELECT id FROM consumption_slots WHERE trip_id=? AND day=? AND title=? COLLATE NOCASE LIMIT 1'
          )
          .get(tripId, day, input.replace_default_title.trim()) as { id: string } | undefined;
        if (seeded) {
          db.prepare('UPDATE consumption_slots SET title=?,time=? WHERE id=? AND trip_id=?').run(
            title,
            time,
            seeded.id,
            tripId
          );
          return seeded.id;
        }
      }
    }

    const slotId = randomUUID();
    const position = nextSlotPosition(db, tripId, day);
    db.prepare(
      'INSERT INTO consumption_slots(id,trip_id,day,title,time,position) VALUES(?,?,?,?,?,?)'
    ).run(slotId, tripId, day, title, time, position);
    return slotId;
  })();
}

export function deleteConsumptionSlot(
  db: Database.Database,
  tripId: string,
  input: { id?: string; day?: string; default_title?: string }
) {
  db.transaction(() => {
    if (input.id) {
      db.prepare('DELETE FROM consumption_slots WHERE id=? AND trip_id=?').run(input.id, tripId);
      return;
    }
    if (input.default_title) {
      seedDefaultConsumptionSlots(db, tripId, {
        day: parseSlotDay(input.day ?? ''),
        title: input.default_title.trim()
      });
    }
  })();
}

export function addConsumptionEntry(
  db: Database.Database,
  tripId: string,
  input: {
    slot_id?: string;
    day?: string;
    slot_title?: string;
    seed_defaults?: boolean;
    item_id: string;
    note?: string;
  }
): { id: string; slot_id: string } {
  assertShoppingItem(db, tripId, input.item_id);
  const note = String(input.note ?? '')
    .trim()
    .slice(0, 120);

  return db.transaction(() => {
    const slotId = resolveOrCreateSlot(db, tripId, {
      slot_id: input.slot_id,
      day: input.day,
      slot_title: input.slot_title,
      seed_defaults: input.seed_defaults
    });
    const existing = db
      .prepare('SELECT id FROM consumption_entries WHERE trip_id=? AND slot_id=? AND item_id=?')
      .get(tripId, slotId, input.item_id) as { id: string } | undefined;
    if (existing) {
      if (input.note !== undefined) {
        db.prepare('UPDATE consumption_entries SET note=? WHERE id=? AND trip_id=?').run(
          note,
          existing.id,
          tripId
        );
      }
      return { id: existing.id, slot_id: slotId };
    }
    const entryId = randomUUID();
    const position = nextEntryPosition(db, tripId, slotId);
    db.prepare(
      'INSERT INTO consumption_entries(id,trip_id,slot_id,item_id,note,position) VALUES(?,?,?,?,?,?)'
    ).run(entryId, tripId, slotId, input.item_id, note, position);
    return { id: entryId, slot_id: slotId };
  })();
}

export function updateConsumptionEntryNote(
  db: Database.Database,
  tripId: string,
  entryId: string,
  note: string
) {
  const result = db
    .prepare('UPDATE consumption_entries SET note=? WHERE id=? AND trip_id=?')
    .run(note.trim().slice(0, 120), entryId, tripId);
  if (!result.changes) throw new Error('Entry not found.');
}

export function moveConsumptionEntry(
  db: Database.Database,
  tripId: string,
  input: {
    entry_id: string;
    target_slot_id?: string;
    target_day?: string;
    target_slot_title?: string;
    seed_defaults?: boolean;
    ordered_entry_ids?: string[];
  }
): { entry_id: string; slot_id: string } {
  return db.transaction(() => {
    const current = db
      .prepare('SELECT id,slot_id,item_id FROM consumption_entries WHERE id=? AND trip_id=?')
      .get(input.entry_id, tripId) as { id: string; slot_id: string; item_id: string } | undefined;
    if (!current) throw new Error('Entry not found.');

    const targetSlotId = resolveOrCreateSlot(db, tripId, {
      slot_id: input.target_slot_id,
      day: input.target_day,
      slot_title: input.target_slot_title,
      seed_defaults: input.seed_defaults
    });

    if (current.slot_id !== targetSlotId) {
      const duplicate = db
        .prepare('SELECT id FROM consumption_entries WHERE trip_id=? AND slot_id=? AND item_id=?')
        .get(tripId, targetSlotId, current.item_id) as { id: string } | undefined;
      if (duplicate) throw new Error('Item is already in that slot.');
      db.prepare(
        'UPDATE consumption_entries SET slot_id=?,position=? WHERE id=? AND trip_id=?'
      ).run(targetSlotId, nextEntryPosition(db, tripId, targetSlotId), current.id, tripId);
    }

    if (input.ordered_entry_ids && input.ordered_entry_ids.length > 0) {
      const existing = db
        .prepare(
          'SELECT id FROM consumption_entries WHERE trip_id=? AND slot_id=? ORDER BY position ASC, rowid ASC'
        )
        .all(tripId, targetSlotId) as { id: string }[];
      const known = new Set(existing.map((row) => row.id));
      const ordered = [
        ...new Set([
          ...input.ordered_entry_ids.filter((id) => known.has(id)),
          ...existing.map((row) => row.id)
        ])
      ];
      const update = db.prepare(
        'UPDATE consumption_entries SET position=? WHERE id=? AND slot_id=? AND trip_id=?'
      );
      ordered.forEach((id, index) => update.run(index, id, targetSlotId, tripId));
    }

    return { entry_id: current.id, slot_id: targetSlotId };
  })();
}

export function deleteConsumptionEntry(db: Database.Database, tripId: string, entryId: string) {
  db.prepare('DELETE FROM consumption_entries WHERE id=? AND trip_id=?').run(entryId, tripId);
}

export function setConsumptionPortion(
  db: Database.Database,
  tripId: string,
  entryId: string,
  memberId: string,
  portionsInput: number
): {
  entry_id: string;
  member_id: string;
  portions: number;
  total_portions: number;
  item_id: string;
  item_portions: number;
} {
  assertMember(db, tripId, memberId);
  const portions = parsePortionCount(portionsInput);
  return db.transaction(() => {
    const entry = db
      .prepare('SELECT id,item_id FROM consumption_entries WHERE id=? AND trip_id=?')
      .get(entryId, tripId) as { id: string; item_id: string } | undefined;
    if (!entry) throw new Error('Entry not found.');
    if (portions === 0) {
      db.prepare('DELETE FROM consumption_portions WHERE entry_id=? AND member_id=?').run(
        entryId,
        memberId
      );
    } else {
      db.prepare(
        `INSERT INTO consumption_portions(entry_id,member_id,portions) VALUES(?,?,?)
         ON CONFLICT(entry_id,member_id) DO UPDATE SET portions=excluded.portions`
      ).run(entryId, memberId, portions);
    }
    const entryTotal = db
      .prepare(
        'SELECT COALESCE(SUM(portions), 0) AS total FROM consumption_portions WHERE entry_id=?'
      )
      .get(entryId) as { total: number };
    const itemTotal = db
      .prepare(
        `SELECT COALESCE(SUM(cp.portions), 0) AS total
         FROM consumption_entries ce
         LEFT JOIN consumption_portions cp ON cp.entry_id = ce.id
         WHERE ce.trip_id=? AND ce.item_id=?`
      )
      .get(tripId, entry.item_id) as { total: number };
    return {
      entry_id: entryId,
      member_id: memberId,
      portions,
      total_portions: roundPortions(entryTotal.total),
      item_id: entry.item_id,
      item_portions: roundPortions(itemTotal.total)
    };
  })();
}

export function forgetConsumptionMember(db: Database.Database, memberId: string) {
  db.prepare('DELETE FROM consumption_portions WHERE member_id=?').run(memberId);
}
