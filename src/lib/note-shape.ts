import type { NoteFields, NoteKind } from '#lib/types.ts';

type NoteType<Kind extends NoteKind> = {
  label: string;
  fields: {
    name: keyof NoteFields[Kind] & string;
    label: string;
    maxLength: number;
    required?: true;
  }[];
};

export const NOTE_TYPES: { [Kind in NoteKind]: NoteType<Kind> } = {
  text: {
    label: 'Text',
    fields: []
  },
  code: {
    label: 'Code',
    fields: [
      { name: 'code', label: 'Code', maxLength: 40, required: true },
      { name: 'label', label: 'Title', maxLength: 400 }
    ]
  },
  wifi: {
    label: 'Wi-Fi',
    fields: [
      { name: 'ssid', label: 'Network', maxLength: 32, required: true },
      { name: 'password', label: 'Password', maxLength: 63 }
    ]
  },
  time: {
    label: 'Time',
    fields: [
      { name: 'time', label: 'Time', maxLength: 13, required: true },
      { name: 'day', label: 'Day', maxLength: 40 },
      { name: 'label', label: 'Title', maxLength: 400 }
    ]
  },
  phone: {
    label: 'Contact',
    fields: [
      { name: 'number', label: 'Phone', maxLength: 40, required: true },
      { name: 'label', label: 'Name', maxLength: 400 }
    ]
  },
  link: {
    label: 'Link',
    fields: [
      { name: 'url', label: 'Link', maxLength: 2048, required: true },
      { name: 'label', label: 'Title', maxLength: 400 }
    ]
  },
  drawing: {
    label: 'Draw',
    fields: []
  }
};

export const MAX_NOTE_LENGTH = 20_000;

const COLUMN_CHARACTERS = 22;
const MAX_COLUMN_LINES = 8;

export function isLongText(text: string) {
  if (/^\s*(?:\||```)/m.test(text)) return true;
  const lines = text
    .replace(/\]\([^)]*\)/g, ']')
    .split('\n')
    .map((line) => Math.max(1, Math.ceil(line.length / COLUMN_CHARACTERS)));
  return lines.reduce((total, count) => total + count, 0) > MAX_COLUMN_LINES;
}

export function wifiQrPayload(ssid: string, password: string) {
  const escape = (value: string) => value.replace(/[\\;,:"]/g, '\\$&');
  return password
    ? `WIFI:T:WPA;S:${escape(ssid)};P:${escape(password)};;`
    : `WIFI:T:nopass;S:${escape(ssid)};;`;
}
