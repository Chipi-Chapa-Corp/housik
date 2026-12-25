import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import {
  createNote,
  deleteNote,
  migrateNotes,
  parseNoteContent,
  reorderNotes,
  tripNotes,
  updateNote
} from '../src/lib/server/notes.ts';

const text = (body: string) => parseNoteContent({ kind: 'text', body });

function createDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
CREATE TABLE trips (id TEXT PRIMARY KEY);
CREATE TABLE members (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE);
INSERT INTO trips VALUES ('t1'),('t2');
INSERT INTO members VALUES ('m1','t1'),('m2','t1'),('m3','t2');
`);
  migrateNotes(db);
  migrateNotes(db);
  return db;
}

test('new notes go first, keep their author through edits and can be reordered', () => {
  const db = createDb();
  const add = (author: string, body: string) => createNote(db, 't1', author, text(body));
  const first = add('m1', 'First');
  const second = add('m2', 'Second');
  const third = add('m1', 'Third');
  const order = () => tripNotes(db, 't1').map((note) => note.id);
  assert.deepEqual(order(), [third, second, first]);

  updateNote(
    db,
    't1',
    second,
    parseNoteContent({
      kind: 'code',
      code: ' 2607 ',
      label: 'Key box',
      url: 'x',
      body: 'Reset to 0000'
    })
  );
  assert.deepEqual(tripNotes(db, 't1')[1], {
    id: second,
    author_id: 'm2',
    kind: 'code',
    fields: { code: '2607', label: 'Key box' },
    body: 'Reset to 0000'
  });

  reorderNotes(db, 't1', [first, 'unknown', third]);
  assert.deepEqual(order(), [first, third, second]);
  const fourth = add('m1', 'Fourth');
  assert.deepEqual(order(), [fourth, first, third, second]);

  deleteNote(db, 't1', first);
  assert.deepEqual(order(), [fourth, third, second]);
});

test('notes never cross trips', () => {
  const db = createDb();
  const content = text('Private');
  const note = createNote(db, 't1', 'm1', content);
  assert.throws(() => createNote(db, 't1', 'm3', content), /Choose someone on this trip/);
  assert.throws(() => updateNote(db, 't2', note, content), /Note not found/);
  deleteNote(db, 't2', note);
  reorderNotes(db, 't2', [note]);
  assert.equal(tripNotes(db, 't1').length, 1);
  assert.equal(tripNotes(db, 't2').length, 0);
});

test('content is validated and drawings stay drawings', () => {
  const db = createDb();
  const drawn = (body: string) => parseNoteContent({ kind: 'drawing', body });
  assert.deepEqual(text(' Gate code 7703 '), { kind: 'text', fields: {}, body: 'Gate code 7703' });
  assert.throws(() => text('  '), /Write something/);
  assert.throws(() => text('x'.repeat(20_001)), /20000/);
  assert.throws(() => parseNoteContent({ kind: 'other', body: 'x' }), /Invalid note/);
  assert.throws(() => parseNoteContent({ kind: 'toString', body: 'x' }), /Invalid note/);
  assert.throws(() => drawn(''), /Draw something/);
  assert.throws(() => drawn('M1,1 L2,2\n"><script>'), /Invalid drawing/);
  const drawing = createNote(db, 't1', 'm1', drawn('M1,1 Q2,2 3.5,-4 L5,5'));
  assert.throws(() => updateNote(db, 't1', drawing, text('Text')), /drawing/);
});

test('cards need their main value and only accept safe links', () => {
  assert.throws(() => parseNoteContent({ kind: 'code', label: 'Gate' }), /Fill in Code/);
  assert.throws(() => parseNoteContent({ kind: 'phone', number: 'Petra' }), /phone number/);
  assert.throws(() => parseNoteContent({ kind: 'wifi', ssid: 'x'.repeat(33) }), /32/);
  assert.throws(() => parseNoteContent({ kind: 'link', url: 'javascript:alert(1)' }), /link/);
  assert.deepEqual(parseNoteContent({ kind: 'link', url: 'example.com/map', label: 'Map' }), {
    kind: 'link',
    fields: { url: 'https://example.com/map', label: 'Map' },
    body: ''
  });
});
