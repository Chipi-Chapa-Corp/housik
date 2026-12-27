import type Database from 'better-sqlite3';

/** Polls are no longer shown. Their tables stay so that nothing anyone wrote is lost. */
export function migratePolls(db: Database.Database) {
  db.exec(`
CREATE TABLE IF NOT EXISTS polls (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 question TEXT NOT NULL,
 multiple INTEGER NOT NULL,
 closed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS polls_trip ON polls(trip_id);
CREATE TABLE IF NOT EXISTS poll_options (
 id TEXT PRIMARY KEY,
 poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS poll_options_poll ON poll_options(poll_id);
CREATE TABLE IF NOT EXISTS poll_votes (
 option_id TEXT NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 PRIMARY KEY(option_id, member_id)
);
`);
}

/** Votes leave with the person, even when their member row stays for the ledger. */
export function forgetVoter(db: Database.Database, memberId: string) {
  db.prepare('DELETE FROM poll_votes WHERE member_id=?').run(memberId);
}
