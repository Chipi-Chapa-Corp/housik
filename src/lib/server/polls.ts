import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { MAX_POLL_OPTION, MAX_POLL_OPTIONS, MAX_POLL_QUESTION } from '#lib/polls.ts';
import type { Poll } from '#lib/types.ts';
import { assertMember } from './lists.ts';

export type PollInput = {
  id?: string;
  question: string;
  multiple: boolean;
  options: { id: string; title: string }[];
  removed: string[];
};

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

export function parsePollInput(form: FormData): PollInput {
  const question = String(form.get('question') ?? '').trim();
  if (!question) throw new Error('Write a question.');
  if (question.length > MAX_POLL_QUESTION)
    throw new Error(`Questions are limited to ${MAX_POLL_QUESTION} characters.`);
  const rows: unknown = JSON.parse(String(form.get('options') ?? '[]'));
  const removed: unknown = JSON.parse(String(form.get('removed') ?? '[]'));
  if (!Array.isArray(rows) || !Array.isArray(removed)) throw new Error('Invalid poll.');
  if (!rows.length) throw new Error('Add at least one option.');
  if (rows.length > MAX_POLL_OPTIONS)
    throw new Error(`Polls are limited to ${MAX_POLL_OPTIONS} options.`);
  return {
    id: String(form.get('id') ?? '') || undefined,
    question,
    multiple: form.get('multiple') === 'true',
    options: rows.map((row: { id?: unknown; title?: unknown }) => {
      const title = String(row?.title ?? '').trim();
      if (!title) throw new Error('Name every option.');
      if (title.length > MAX_POLL_OPTION)
        throw new Error(`Options are limited to ${MAX_POLL_OPTION} characters.`);
      return { id: String(row.id ?? ''), title };
    }),
    removed: removed.map(String)
  };
}

export function tripPolls(db: Database.Database, tripId: string): Poll[] {
  const polls = db
    .prepare(
      'SELECT id,question,multiple,closed FROM polls WHERE trip_id=? ORDER BY closed, rowid DESC'
    )
    .all(tripId) as { id: string; question: string; multiple: number; closed: number }[];
  if (!polls.length) return [];
  const voters = db
    .prepare('SELECT id FROM members WHERE trip_id=? AND user_id IS NOT NULL ORDER BY rowid')
    .pluck()
    .all(tripId) as string[];
  const options = db.prepare(
    'SELECT id,title FROM poll_options WHERE poll_id=? ORDER BY position,rowid'
  );
  const votes = db
    .prepare('SELECT member_id FROM poll_votes WHERE option_id=? ORDER BY rowid')
    .pluck();
  return polls.map((poll) => {
    const pollOptions = (options.all(poll.id) as { id: string; title: string }[]).map((option) => ({
      ...option,
      votes: votes.all(option.id) as string[]
    }));
    const answered = new Set(pollOptions.flatMap((option) => option.votes));
    return {
      id: poll.id,
      question: poll.question,
      multiple: !!poll.multiple,
      closed: !!poll.closed,
      options: pollOptions,
      waiting: voters.filter((id) => !answered.has(id))
    };
  });
}

export function tripPoll(db: Database.Database, tripId: string, pollId: string): Poll {
  const poll = tripPolls(db, tripId).find((entry) => entry.id === pollId);
  if (!poll) throw new Error('Poll not found.');
  return poll;
}

/** Saves the listed options and leaves options added by someone else in the meantime alone. */
export function savePoll(db: Database.Database, tripId: string, input: PollInput): string {
  const pollId = input.id ?? randomUUID();
  db.transaction(() => {
    const multiple = Number(input.multiple);
    if (input.id) {
      const known = new Set(tripPoll(db, tripId, pollId).options.map((option) => option.id));
      if (input.options.some((option) => option.id && !known.has(option.id)))
        throw new Error('Someone removed an option. Close and try again.');
      db.prepare('UPDATE polls SET question=?,multiple=? WHERE id=?').run(
        input.question,
        multiple,
        pollId
      );
      for (const optionId of input.removed)
        db.prepare('DELETE FROM poll_options WHERE id=? AND poll_id=?').run(optionId, pollId);
    } else {
      db.prepare('INSERT INTO polls(id,trip_id,question,multiple) VALUES(?,?,?,?)').run(
        pollId,
        tripId,
        input.question,
        multiple
      );
    }
    const nextPosition = db
      .prepare('SELECT COALESCE(MAX(position),-1)+1 FROM poll_options WHERE poll_id=?')
      .pluck();
    for (const { id, title } of input.options) {
      if (id) {
        db.prepare('UPDATE poll_options SET title=? WHERE id=?').run(title, id);
      } else {
        db.prepare('INSERT INTO poll_options(id,poll_id,title,position) VALUES(?,?,?,?)').run(
          randomUUID(),
          pollId,
          title,
          nextPosition.get(pollId)
        );
      }
    }
    // Someone who picked several options votes again once only one is allowed.
    if (!multiple)
      db.prepare(
        `WITH picks AS (
           SELECT v.rowid AS vote,v.member_id FROM poll_votes v
           JOIN poll_options o ON o.id=v.option_id WHERE o.poll_id=?
         )
         DELETE FROM poll_votes WHERE rowid IN (
           SELECT vote FROM picks WHERE member_id IN (
             SELECT member_id FROM picks GROUP BY member_id HAVING COUNT(*)>1
           )
         )`
      ).run(pollId);
  })();
  return pollId;
}

/** Adds one option and leaves the rest of the poll as it is by now. */
export function addPollOption(
  db: Database.Database,
  tripId: string,
  pollId: string,
  title: string
) {
  const poll = tripPoll(db, tripId, pollId);
  if (poll.closed) throw new Error('Voting is closed.');
  const form = new FormData();
  form.set('id', poll.id);
  form.set('question', poll.question);
  form.set('multiple', String(poll.multiple));
  form.set('options', JSON.stringify([...poll.options, { title }]));
  savePoll(db, tripId, parsePollInput(form));
}

export function answerPoll(
  db: Database.Database,
  tripId: string,
  pollId: string,
  memberId: string,
  options: string[]
) {
  assertMember(db, tripId, memberId);
  db.transaction(() => {
    const poll = tripPoll(db, tripId, pollId);
    if (poll.closed) throw new Error('Voting is closed.');
    const chosen = [...new Set(options)];
    if (chosen.some((id) => !poll.options.some((option) => option.id === id)))
      throw new Error('This option was removed.');
    if (chosen.length > 1 && !poll.multiple) throw new Error('Choose one option.');
    db.prepare(
      'DELETE FROM poll_votes WHERE member_id=? AND option_id IN (SELECT id FROM poll_options WHERE poll_id=?)'
    ).run(memberId, pollId);
    for (const optionId of chosen)
      db.prepare('INSERT INTO poll_votes(option_id,member_id) VALUES(?,?)').run(optionId, memberId);
  })();
}

export type ImportedVote = {
  /** The voter's name where the poll was held. */
  name: string;
  /** Settles a name that differs from the one in Housik. */
  memberId?: string;
  options: string[];
};

const comparableName = (name: string) =>
  name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Records answers people gave elsewhere. Names must match exactly one person, answers given in
 * Housik stay, and people who have not joined are left out because joining creates a new member.
 */
export function importPollVotes(
  db: Database.Database,
  tripId: string,
  pollId: string,
  votes: ImportedVote[]
) {
  const imported: { name: string; memberId: string }[] = [];
  const skipped: { name: string; reason: string }[] = [];
  db.transaction(() => {
    const { waiting } = tripPoll(db, tripId, pollId);
    const members = db
      .prepare('SELECT id,name,user_id FROM members WHERE trip_id=?')
      .all(tripId) as { id: string; name: string; user_id: string | null }[];
    const seen = new Set<string>();
    for (const { name, memberId, options } of votes) {
      const matches = members.filter((member) =>
        memberId ? member.id === memberId : comparableName(member.name) === comparableName(name)
      );
      if (memberId && !matches.length) throw new Error('Choose someone on this trip.');
      const [member] = matches;
      if (matches.length !== 1) {
        const reason = member ? 'Several members have this name.' : 'No member has this name.';
        skipped.push({ name, reason });
        continue;
      }
      if (seen.has(member.id)) throw new Error(`Two voters are matched to ${member.name}.`);
      seen.add(member.id);
      if (!member.user_id) skipped.push({ name, reason: 'Has not joined the trip yet.' });
      else if (!waiting.includes(member.id))
        skipped.push({ name, reason: 'Already answered in Housik.' });
      else {
        answerPoll(db, tripId, pollId, member.id, options);
        imported.push({ name, memberId: member.id });
      }
    }
  })();
  return { imported, skipped };
}

export function setPollClosed(
  db: Database.Database,
  tripId: string,
  pollId: string,
  closed: boolean
) {
  db.prepare('UPDATE polls SET closed=? WHERE id=? AND trip_id=?').run(
    Number(closed),
    pollId,
    tripId
  );
}

export function deletePoll(db: Database.Database, tripId: string, pollId: string) {
  db.prepare('DELETE FROM polls WHERE id=? AND trip_id=?').run(pollId, tripId);
}

/** Votes leave with the person, even when their member row stays for the ledger. */
export function forgetVoter(db: Database.Database, memberId: string) {
  db.prepare('DELETE FROM poll_votes WHERE member_id=?').run(memberId);
}
