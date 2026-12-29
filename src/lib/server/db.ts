import Database from 'better-sqlite3';
import * as env from '$app/env/private';
import { chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { checkWritableDirectory } from './storage';
import { migrateReceiptNames } from './receipt-names';
import { migratePaymentStatus } from './payment-status';
import { migrateGooglePhotos } from './google-photos-schema';
import { migratePlacePhotoDates, orderedPlacePhotos } from './place-photo-dates';
import { migrateTripLocation } from './trip-location';
import { migrateTelegramAuth } from './telegram-auth';
import { avatarUrl, migrateAvatars } from './avatars';
import { migrateLists, tripLists } from './lists';
import { migrateConsumption, tripConsumption, tripPicks } from './consumption';
import { migrateNotes, tripNotes } from './notes';
import { migrateShortIds } from './short-ids';
import { migratePolls } from './polls';
import type { Expense, Member, Tag, Payment } from '#lib/types.ts';

const path = resolve(env.DATABASE_PATH || './data/housik.sqlite');
checkWritableDirectory(dirname(path));
export const db = new Database(path);
chmodSync(path, 0o600);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE, password TEXT NOT NULL, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trips (
 id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, owner_id TEXT NOT NULL REFERENCES users(id),
 house TEXT NOT NULL DEFAULT '', start TEXT NOT NULL, nights INTEGER NOT NULL, currency TEXT NOT NULL,
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS members (
 id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 name TEXT NOT NULL, username TEXT NOT NULL COLLATE NOCASE,
 color INTEGER NOT NULL DEFAULT 0, UNIQUE(trip_id, username)
);
CREATE TABLE IF NOT EXISTS sessions (
 token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS tags (
 id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 name TEXT NOT NULL, UNIQUE(trip_id, name)
);
CREATE TABLE IF NOT EXISTS tag_members (
 tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, PRIMARY KEY(tag_id, member_id)
);
CREATE TABLE IF NOT EXISTS receipts (
 id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 uploader_id TEXT NOT NULL REFERENCES members(id), filename TEXT NOT NULL,
 mime TEXT NOT NULL, merchant TEXT NOT NULL, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS expenses (
 id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 title TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0),
 payer_id TEXT NOT NULL REFERENCES members(id), kind TEXT NOT NULL,
 tag_id TEXT REFERENCES tags(id) ON DELETE SET NULL, receipt_id TEXT REFERENCES receipts(id),
 note TEXT NOT NULL DEFAULT '', date TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS expense_tags (
 expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
 tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
 PRIMARY KEY(expense_id,tag_id)
);
CREATE TABLE IF NOT EXISTS expense_members (
 expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 PRIMARY KEY(expense_id, member_id)
);
CREATE TABLE IF NOT EXISTS choices (
 expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 mode TEXT NOT NULL, extra INTEGER NOT NULL DEFAULT 0 CHECK(extra >= 0), PRIMARY KEY(expense_id, member_id)
);
CREATE TABLE IF NOT EXISTS payments (
 id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 from_id TEXT NOT NULL REFERENCES members(id), to_id TEXT NOT NULL REFERENCES members(id),
 amount INTEGER NOT NULL CHECK(amount > 0), date TEXT NOT NULL, note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS login_limits (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, reset INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS place_photos (
 id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 width INTEGER NOT NULL CHECK(width > 0), height INTEGER NOT NULL CHECK(height > 0),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS product_image_cache (
 query_key TEXT PRIMARY KEY, image TEXT NOT NULL, created INTEGER NOT NULL
);
`);
// Normalize currencies from older databases.
if ((db.pragma('user_version', { simple: true }) as number) < 2) {
  db.transaction(() => {
    db.prepare("UPDATE trips SET currency='CZK'").run();
    db.pragma('user_version = 2');
  })();
}
// Older entries only have their CZK ledger amount; keep it as the editing fallback.
db.transaction(() => {
  for (const [table, columns] of Object.entries({
    expenses: {
      input_amount: 'INTEGER',
      input_currency: "TEXT NOT NULL DEFAULT 'CZK'",
      input_nightly: 'INTEGER NOT NULL DEFAULT 0',
      share_explicit: 'INTEGER NOT NULL DEFAULT 0',
      original_title: "TEXT NOT NULL DEFAULT ''",
      image: "TEXT NOT NULL DEFAULT ''"
    },
    choices: { input_extra: 'INTEGER', input_currency: "TEXT NOT NULL DEFAULT 'CZK'" },
    place_photos: { mime: "TEXT NOT NULL DEFAULT 'image/webp'", duration: 'REAL' }
  })) {
    const existing = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    for (const [name, definition] of Object.entries(columns)) {
      if (!existing.some((column) => column.name === name))
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    }
  }
})();
migrateReceiptNames(db);
migratePaymentStatus(db);
migrateGooglePhotos(db);
migratePlacePhotoDates(db);
migrateTripLocation(db);
migrateTelegramAuth(db);
migrateAvatars(db);
migrateLists(db);
migrateConsumption(db);
migrateNotes(db);
migratePolls(db);
migrateShortIds(db);
export const id = () => randomUUID();
export const today = () => new Date().toISOString().slice(0, 10);
export type Trip = {
  id: string;
  name: string;
  house: string;
  start: string;
  nights: number;
  currency: string;
  posting_url: string;
  location_url: string;
  location_resolved_url: string;
  address: string;
  food_locked: boolean;
};
export function tripData(tripId: string) {
  const rawTrip = db
    .prepare(
      'SELECT id,name,house,start,nights,currency,posting_url,location_url,location_resolved_url,address,food_locked FROM trips WHERE id=?'
    )
    .get(tripId) as Omit<Trip, 'food_locked'> & { food_locked: number };
  const trip: Trip = { ...rawTrip, food_locked: rawTrip.food_locked === 1 };
  const members = (
    db
      .prepare(
        `SELECT m.id,m.trip_id,m.name,m.username,m.color,m.user_id,u.avatar_version
         FROM members m LEFT JOIN users u ON u.id=m.user_id WHERE m.trip_id=? ORDER BY m.rowid`
      )
      .all(tripId) as (Member & { user_id: string | null; avatar_version: string | null })[]
  ).map(({ id, trip_id, name, username, color, user_id, avatar_version }) => ({
    id,
    trip_id,
    name,
    username,
    color,
    avatar: avatarUrl(user_id, avatar_version)
  }));
  const tags = (
    db.prepare('SELECT * FROM tags WHERE trip_id=? ORDER BY rowid').all(tripId) as Omit<
      Tag,
      'members'
    >[]
  ).map((t) => ({
    ...t,
    members: (
      db.prepare('SELECT member_id FROM tag_members WHERE tag_id=?').all(t.id) as {
        member_id: string;
      }[]
    ).map((x) => x.member_id)
  }));
  const expenses = (
    db
      .prepare('SELECT * FROM expenses WHERE trip_id=? ORDER BY date DESC, rowid DESC')
      .all(tripId) as Expense[]
  ).map((e) => ({
    ...e,
    tag_ids: (() => {
      const rows = db
        .prepare('SELECT tag_id FROM expense_tags WHERE expense_id=? ORDER BY rowid')
        .all(e.id) as { tag_id: string }[];
      return rows.length
        ? rows.map((row) => row.tag_id)
        : !e.share_explicit && e.tag_id
          ? [e.tag_id]
          : [];
    })(),
    member_ids: (() => {
      const rows = db
        .prepare('SELECT member_id FROM expense_members WHERE expense_id=? ORDER BY rowid')
        .all(e.id) as { member_id: string }[];
      return rows.length ? rows.map((row) => row.member_id) : undefined;
    })(),
    choices: db
      .prepare(
        'SELECT member_id,mode,extra,input_extra,input_currency FROM choices WHERE expense_id=?'
      )
      .all(e.id) as Expense['choices']
  }));
  const payments = db
    .prepare('SELECT * FROM payments WHERE trip_id=? ORDER BY date DESC,rowid DESC')
    .all(tripId) as Payment[];
  const receipts = db
    .prepare('SELECT * FROM receipts WHERE trip_id=? ORDER BY rowid DESC')
    .all(tripId) as {
    id: string;
    uploader_id: string;
    filename: string;
    mime: string;
    merchant: string;
    created: string;
  }[];
  const placePhotos = orderedPlacePhotos(db, tripId);
  const { shoppingLists, shoppingSections, shoppingRowSections, bringItems } = tripLists(
    db,
    tripId
  );
  return {
    trip,
    members,
    tags,
    expenses,
    payments,
    receipts,
    placePhotos,
    shoppingLists,
    shoppingSections,
    shoppingRowSections,
    bringItems,
    consumptionSlots: tripConsumption(db, tripId),
    foodPicks: tripPicks(db, tripId),
    notes: tripNotes(db, tripId)
  };
}
