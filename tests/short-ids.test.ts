import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { migrateShortIds } from '../src/lib/server/short-ids.ts';

const TABLES = [
  'trips',
  'members',
  'tags',
  'shopping_lists',
  'shopping_sections',
  'shopping_items',
  'shopping_sub_items',
  'bring_items',
  'notes',
  'receipts',
  'expenses',
  'payments',
  'polls',
  'poll_options',
  'consumption_slots',
  'consumption_entries'
];

test('short IDs number existing rows once, then stay with their row forever', () => {
  const db = new Database(':memory:');
  for (const table of TABLES) db.exec(`CREATE TABLE ${table} (id TEXT PRIMARY KEY)`);
  const shortId = (id: string) =>
    db.prepare('SELECT short_id FROM short_ids WHERE id=?').pluck().get(id);
  const add = (table: string, id: string) => db.prepare(`INSERT INTO ${table} VALUES(?)`).run(id);

  add('notes', 'z-first');
  add('notes', 'a-second');
  add('expenses', 'expense');
  migrateShortIds(db);
  assert.equal(shortId('z-first'), 'n1');
  assert.equal(shortId('a-second'), 'n2');
  assert.equal(shortId('expense'), 'e1');

  db.prepare("DELETE FROM notes WHERE id='a-second'").run();
  migrateShortIds(db);
  add('notes', 'third');
  assert.equal(shortId('third'), 'n3');

  add('notes', 'a-second');
  assert.equal(shortId('a-second'), 'n2');

  for (const table of TABLES) add(table, `new-${table}`);
  const assigned = TABLES.map((table) => shortId(`new-${table}`));
  assert.equal(new Set(assigned).size, TABLES.length);
  db.close();
});
