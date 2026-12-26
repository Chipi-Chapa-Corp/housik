import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { pollAnswer, toggledAnswer, waitingPolls, withPollAnswer } from '../src/lib/polls.ts';
import {
  addPollOption,
  answerPoll,
  deletePoll,
  forgetVoter,
  migratePolls,
  parsePollInput,
  savePoll,
  setPollClosed,
  tripPoll,
  tripPolls
} from '../src/lib/server/polls.ts';

function setup() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
CREATE TABLE users(id TEXT PRIMARY KEY);
CREATE TABLE trips(id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE members(
 id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 name TEXT NOT NULL, user_id TEXT REFERENCES users(id)
);
INSERT INTO users VALUES('u1'),('u2'),('u3');
INSERT INTO trips VALUES('finland','Finland'),('other','Other');
INSERT INTO members VALUES
 ('mika','finland','Mika','u1'),('anna','finland','Anna','u2'),('lea','finland','Lea','u3'),
 ('invited','finland','No account',NULL),('stranger','other','Stranger','u1');
`);
  migratePolls(db);
  migratePolls(db);
  return db;
}

const option = (title: string, id = '') => ({ id, title });

function dinner(db: Database.Database, multiple = true) {
  const id = savePoll(db, 'finland', {
    question: 'Dinner?',
    multiple,
    options: [option('Soup'), option('Pasta'), option('Sausages')],
    removed: []
  });
  return { id, options: tripPoll(db, 'finland', id).options.map((entry) => entry.id) };
}

const votes = (db: Database.Database, id: string) =>
  tripPoll(db, 'finland', id).options.map((entry) => entry.votes);

test('votes replace each other and can be taken back', () => {
  const db = setup();
  const { id, options } = dinner(db);
  assert.deepEqual(tripPoll(db, 'finland', id).waiting, ['mika', 'anna', 'lea']);

  answerPoll(db, 'finland', id, 'mika', [options[0], options[2]]);
  assert.deepEqual(votes(db, id), [['mika'], [], ['mika']]);
  assert.deepEqual(tripPoll(db, 'finland', id).waiting, ['anna', 'lea']);

  answerPoll(db, 'finland', id, 'mika', [options[1]]);
  answerPoll(db, 'finland', id, 'anna', [options[1]]);
  assert.deepEqual(votes(db, id), [[], ['mika', 'anna'], []]);

  answerPoll(db, 'finland', id, 'mika', []);
  assert.deepEqual(tripPoll(db, 'finland', id).waiting, ['mika', 'lea']);
});

test('answers outside the rules are rejected and leave the vote alone', () => {
  const db = setup();
  const { id, options } = dinner(db, false);
  const vote = (member: string, chosen: string[], trip = 'finland') =>
    answerPoll(db, trip, id, member, chosen);
  vote('mika', [options[0]]);
  assert.throws(() => vote('mika', [options[0], options[1]]), /Choose one option/);
  assert.throws(() => vote('mika', ['missing']), /option was removed/);
  assert.throws(() => vote('stranger', [options[0]]), /on this trip/);
  assert.throws(() => vote('stranger', [options[0]], 'other'), /Poll not found/);
  setPollClosed(db, 'other', id, true);
  assert.equal(tripPoll(db, 'finland', id).closed, false);
  setPollClosed(db, 'finland', id, true);
  assert.throws(() => vote('anna', [options[1]]), /Voting is closed/);
  assert.deepEqual(votes(db, id), [['mika'], [], []]);
});

test('editing keeps votes and options that someone else added meanwhile', () => {
  const db = setup();
  const { id, options } = dinner(db);
  answerPoll(db, 'finland', id, 'mika', [options[0], options[1]]);
  answerPoll(db, 'finland', id, 'anna', [options[0]]);
  savePoll(db, 'finland', {
    id,
    question: 'Dinner?',
    multiple: true,
    options: [option('Added by Lea')],
    removed: []
  });

  // Mika's editor was opened before Lea's option existed.
  savePoll(db, 'finland', {
    id,
    question: 'First dinner?',
    multiple: false,
    options: [option('Salmon soup', options[0]), option('Pasta', options[1])],
    removed: [options[2]]
  });
  const poll = tripPoll(db, 'finland', id);
  assert.equal(poll.question, 'First dinner?');
  assert.deepEqual(
    poll.options.map((entry) => entry.title),
    ['Salmon soup', 'Pasta', 'Added by Lea']
  );
  // Mika chose two options, so only Mika has to choose again.
  assert.deepEqual(votes(db, id), [['anna'], [], []]);
  assert.deepEqual(poll.waiting, ['mika', 'lea']);

  assert.throws(
    () =>
      savePoll(db, 'finland', {
        id,
        question: 'Lost',
        multiple: true,
        options: [option('Gone', options[2])],
        removed: []
      }),
    /removed an option/
  );
  assert.equal(tripPoll(db, 'finland', id).question, 'First dinner?');

  deletePoll(db, 'other', id);
  assert.equal(tripPolls(db, 'finland').length, 1);
  deletePoll(db, 'finland', id);
  assert.equal(tripPolls(db, 'finland').length, 0);
});

test('open polls come first and votes leave with the person', () => {
  const db = setup();
  const first = dinner(db);
  const second = dinner(db);
  const third = dinner(db);
  setPollClosed(db, 'finland', third.id, true);
  assert.deepEqual(
    tripPolls(db, 'finland').map((poll) => poll.id),
    [second.id, first.id, third.id]
  );
  assert.equal(waitingPolls(tripPolls(db, 'finland'), 'mika').length, 2);
  assert.equal(waitingPolls(tripPolls(db, 'finland'), 'invited').length, 0);
  assert.equal(waitingPolls(tripPolls(db, 'finland'), null).length, 0);

  answerPoll(db, 'finland', first.id, 'mika', [first.options[0]]);
  forgetVoter(db, 'mika');
  assert.deepEqual(votes(db, first.id), [[], [], []]);
});

test('adding an option leaves the rest of the poll alone', () => {
  const db = setup();
  const { id, options } = dinner(db);
  answerPoll(db, 'finland', id, 'mika', options.slice(0, 2));
  addPollOption(db, 'finland', id, ' Pie ');
  const poll = tripPoll(db, 'finland', id);
  assert.deepEqual(
    poll.options.map((entry) => entry.title),
    ['Soup', 'Pasta', 'Sausages', 'Pie']
  );
  assert.equal(poll.question, 'Dinner?');
  assert.deepEqual(votes(db, id), [['mika'], ['mika'], [], []]);

  assert.throws(() => addPollOption(db, 'finland', id, '  '), /Name every option/);
  assert.throws(() => addPollOption(db, 'other', id, 'Pie'), /Poll not found/);
  setPollClosed(db, 'finland', id, true);
  assert.throws(() => addPollOption(db, 'finland', id, 'Cake'), /Voting is closed/);
});

test('the form needs a question and named options within the limits', () => {
  const parse = (fields: Record<string, unknown>) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ question: 'Dinner?', options: [], ...fields }))
      form.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    return parsePollInput(form);
  };
  assert.deepEqual(
    parse({
      options: [
        { id: '', title: ' Soup ' },
        { id: 'a', title: 'Pie' }
      ]
    }),
    {
      id: undefined,
      question: 'Dinner?',
      multiple: false,
      options: [
        { id: '', title: 'Soup' },
        { id: 'a', title: 'Pie' }
      ],
      removed: []
    }
  );
  assert.throws(() => parse({ question: ' ' }), /Write a question/);
  assert.throws(() => parse({ question: 'x'.repeat(121) }), /limited to 120/);
  assert.throws(() => parse({}), /at least one option/);
  assert.throws(() => parse({ options: [{ title: ' ' }] }), /Name every option/);
  assert.throws(() => parse({ options: [{ title: 'x'.repeat(81) }] }), /limited to 80/);
  assert.throws(() => parse({ options: Array(31).fill({ title: 'x' }) }), /limited to 30/);
});

test('a tap shows the same result the server will return', () => {
  const db = setup();
  const { id, options } = dinner(db, false);
  answerPoll(db, 'finland', id, 'mika', [options[0]]);
  const before = tripPoll(db, 'finland', id);
  const answer = toggledAnswer(before, 'mika', options[1]);
  assert.deepEqual(answer, [options[1]]);
  answerPoll(db, 'finland', id, 'mika', answer);
  assert.deepEqual(withPollAnswer(before, 'mika', answer), tripPoll(db, 'finland', id));

  const cleared = toggledAnswer(tripPoll(db, 'finland', id), 'mika', options[1]);
  assert.deepEqual(cleared, []);
  assert.ok(withPollAnswer(tripPoll(db, 'finland', id), 'mika', cleared).waiting.includes('mika'));
  assert.deepEqual(pollAnswer(before, 'mika'), [options[0]]);
});
