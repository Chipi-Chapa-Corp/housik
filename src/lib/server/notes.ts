import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { MAX_NOTE_LENGTH, NOTE_TYPES } from '#lib/note-shape.ts';
import type { Note, NoteContent, NoteKind } from '#lib/types.ts';
import { assertMember, reorderTripRows } from './lists.ts';

const MAX_DRAWING_LENGTH = 200_000;
const STROKE = /^M[-\d., LQ]+$/;

function isNoteKind(kind: unknown): kind is NoteKind {
  return typeof kind === 'string' && Object.hasOwn(NOTE_TYPES, kind);
}

function parseLink(value: string) {
  const url = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  if (!URL.canParse(url)) throw new Error('Check the link.');
  return url;
}

function parseFields(kind: NoteKind, raw: Record<string, unknown>) {
  const fields = Object.fromEntries(
    NOTE_TYPES[kind].fields.map(({ name, label, maxLength, required }) => {
      const value = String(raw[name] ?? '')
        .replace(/[\r\n]+/g, ' ')
        .trim();
      if (required && !value) throw new Error(`Fill in ${label}.`);
      if (value.length > maxLength)
        throw new Error(`${label} is limited to ${maxLength} characters.`);
      return [name, value];
    })
  );
  if (kind === 'link') fields.url = parseLink(fields.url);
  if (kind === 'phone' && !/\d/.test(fields.number)) throw new Error('Check the phone number.');
  return fields;
}

export function parseNoteContent({ kind, body: rawBody, ...raw }: Record<string, unknown>) {
  if (!isNoteKind(kind)) throw new Error('Invalid note.');
  const body = String(rawBody ?? '')
    .replaceAll('\r\n', '\n')
    .trim();
  if (kind === 'drawing') {
    if (!body) throw new Error('Draw something first.');
    if (body.length > MAX_DRAWING_LENGTH) throw new Error('This drawing is too detailed.');
    if (!body.split('\n').every((stroke) => STROKE.test(stroke)))
      throw new Error('Invalid drawing.');
    return { kind, fields: {}, body } satisfies NoteContent;
  }
  if (body.length > MAX_NOTE_LENGTH)
    throw new Error(`Notes are limited to ${MAX_NOTE_LENGTH} characters.`);
  if (kind === 'text' && !body) throw new Error('Write something first.');
  return { kind, fields: parseFields(kind, raw), body } as NoteContent;
}

export function migrateNotes(db: Database.Database) {
  db.exec(`
CREATE TABLE IF NOT EXISTS notes (
 id TEXT PRIMARY KEY,
 trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 author_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 kind TEXT NOT NULL,
 fields TEXT NOT NULL,
 body TEXT NOT NULL,
 position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS notes_trip ON notes(trip_id);
`);
}

export function tripNotes(db: Database.Database, tripId: string): Note[] {
  const rows = db
    .prepare(
      'SELECT id,author_id,kind,fields,body FROM notes WHERE trip_id=? ORDER BY position ASC, rowid DESC'
    )
    .all(tripId) as { fields: string }[];
  return rows.map((row) => ({ ...row, fields: JSON.parse(row.fields) }) as Note);
}

export function tripNote(db: Database.Database, tripId: string, noteId: string): Note {
  const note = tripNotes(db, tripId).find((entry) => entry.id === noteId);
  if (!note) throw new Error('Note not found.');
  return note;
}

export function createNote(
  db: Database.Database,
  tripId: string,
  authorId: string,
  { kind, fields, body }: NoteContent
): string {
  assertMember(db, tripId, authorId);
  const id = randomUUID();
  db.prepare(
    `INSERT INTO notes(id,trip_id,author_id,kind,fields,body,position)
     SELECT ?,?,?,?,?,?,COALESCE(MIN(position),1)-1 FROM notes WHERE trip_id=?`
  ).run(id, tripId, authorId, kind, JSON.stringify(fields), body, tripId);
  return id;
}

export function updateNote(
  db: Database.Database,
  tripId: string,
  noteId: string,
  { kind, fields, body }: NoteContent
) {
  if ((tripNote(db, tripId, noteId).kind === 'drawing') !== (kind === 'drawing'))
    throw new Error('A drawing cannot be replaced with text.');
  db.prepare('UPDATE notes SET kind=?,fields=?,body=? WHERE id=? AND trip_id=?').run(
    kind,
    JSON.stringify(fields),
    body,
    noteId,
    tripId
  );
}

export function reorderNotes(db: Database.Database, tripId: string, noteIds: string[]) {
  reorderTripRows(
    db,
    'notes',
    tripId,
    tripNotes(db, tripId).map((note) => note.id),
    noteIds
  );
}

export function deleteNote(db: Database.Database, tripId: string, noteId: string) {
  db.prepare('DELETE FROM notes WHERE id=? AND trip_id=?').run(noteId, tripId);
}
