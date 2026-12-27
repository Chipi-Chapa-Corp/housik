import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { forgetVoter, migratePolls } from '../src/lib/server/polls.ts';

test('stored polls stay as they are, and votes leave with the person', () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
CREATE TABLE trips(id TEXT PRIMARY KEY);
CREATE TABLE members(id TEXT PRIMARY KEY);
INSERT INTO trips VALUES('finland');
INSERT INTO members VALUES('mika'),('anna');
`);
  migratePolls(db);
  db.exec(`
INSERT INTO polls VALUES('p','finland','Dinner?',1,0);
INSERT INTO poll_options VALUES('soup','p','Soup',0);
INSERT INTO poll_votes VALUES('soup','mika'),('soup','anna');
`);
  migratePolls(db);
  assert.deepEqual(db.prepare('SELECT member_id FROM poll_votes').pluck().all(), ['mika', 'anna']);
  forgetVoter(db, 'mika');
  assert.deepEqual(db.prepare('SELECT member_id FROM poll_votes').pluck().all(), ['anna']);
  assert.equal(db.prepare('SELECT COUNT(*) FROM polls').pluck().get(), 1);
});
