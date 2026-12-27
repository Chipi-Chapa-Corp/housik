import type Database from 'better-sqlite3';

const PREFIXES = {
  trips: 'trip',
  members: 'm',
  tags: 't',
  shopping_lists: 'l',
  shopping_items: 'i',
  shopping_sub_items: 's',
  bring_items: 'b',
  notes: 'n',
  receipts: 'r',
  expenses: 'e',
  payments: 'p',
  polls: 'q',
  poll_options: 'o',
  consumption_slots: 'cs',
  consumption_entries: 'ce'
} as const;

type Prefix = (typeof PREFIXES)[keyof typeof PREFIXES];
type JsonObject = Record<string, unknown>;

const ARGUMENT_PREFIXES = new Map<string, readonly Prefix[]>([
  ['tripId', ['trip']],
  ['memberId', ['m']],
  ['memberIds', ['m']],
  ['authorId', ['m']],
  ['ownerId', ['m']],
  ['payerId', ['m']],
  ['uploaderId', ['m']],
  ['fromMemberId', ['m']],
  ['toMemberId', ['m']],
  ['tagId', ['t']],
  ['tagIds', ['t']],
  ['listId', ['l']],
  ['listIds', ['l']],
  ['itemId', ['i', 'b']],
  ['subItemId', ['s']],
  ['id', ['s']],
  ['noteId', ['n']],
  ['receiptId', ['r']],
  ['expenseId', ['e']],
  ['removeItemIds', ['e']],
  ['paymentId', ['p']],
  ['pollId', ['q']],
  ['optionId', ['o']],
  ['optionIds', ['o']],
  ['removeOptionIds', ['o']],
  ['slotId', ['cs']],
  ['targetSlotId', ['cs']],
  ['entryId', ['ce']],
  ['entryIds', ['ce']]
]);

export function migrateShortIds(db: Database.Database) {
  db.transaction(() => {
    db.exec(`
CREATE TABLE IF NOT EXISTS short_ids (
 prefix TEXT NOT NULL,
 number INTEGER NOT NULL,
 id TEXT NOT NULL UNIQUE,
 short_id TEXT GENERATED ALWAYS AS (prefix || number) STORED UNIQUE,
 PRIMARY KEY(prefix, number)
)`);
    for (const [table, prefix] of Object.entries(PREFIXES)) {
      const lastNumber = `(SELECT COALESCE(MAX(number),0) FROM short_ids WHERE prefix='${prefix}')`;
      db.exec(`
CREATE TRIGGER IF NOT EXISTS ${table}_short_id AFTER INSERT ON ${table}
WHEN NOT EXISTS (SELECT 1 FROM short_ids WHERE id=NEW.id)
BEGIN
 INSERT INTO short_ids(prefix,number,id) VALUES('${prefix}',${lastNumber}+1,NEW.id);
END;
INSERT INTO short_ids(prefix,number,id)
 SELECT '${prefix}',${lastNumber}+ROW_NUMBER() OVER (ORDER BY rowid),id FROM ${table}
 WHERE id NOT IN (SELECT id FROM short_ids);`);
    }
  })();
}

function mapStrings(
  object: JsonObject,
  transform: (text: string, key: string) => string
): JsonObject {
  const visit = (value: unknown, key: string): unknown => {
    if (typeof value === 'string') return transform(value, key);
    if (Array.isArray(value)) return value.map((entry) => visit(entry, key));
    if (value !== null && typeof value === 'object')
      return mapStrings(value as JsonObject, transform);
    return value;
  };
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, visit(value, key)]));
}

export function resolveShortIds(db: Database.Database, args: JsonObject): JsonObject {
  const find = db.prepare('SELECT id,prefix FROM short_ids WHERE short_id=? OR id=?');
  return mapStrings(args, (text, key) => {
    const prefixes = ARGUMENT_PREFIXES.get(key);
    const value = text.trim();
    if (!prefixes || !value) return text;
    const entry = find.get(value, value) as { id: string; prefix: Prefix } | undefined;
    if (!entry || !prefixes.includes(entry.prefix)) {
      const examples = prefixes.map((prefix) => `${prefix}1`).join(' or ');
      throw new Error(
        `Unknown ${key} "${value}". Pass an ID like ${examples} exactly as Housik returned it.`
      );
    }
    return entry.id;
  });
}

export function shortIdFormatter(db: Database.Database) {
  const find = db.prepare('SELECT short_id FROM short_ids WHERE id=?').pluck();
  const known = new Map<string, string>();
  const shortId = (id: string) => {
    const shortened = known.get(id) ?? (find.get(id) as string | undefined);
    if (!shortened) return id;
    known.set(id, shortened);
    return shortened;
  };
  return {
    shortId,
    shorten: (data: JsonObject) =>
      mapStrings(data, (text, key) => (/(^|_)ids?$/.test(key) ? shortId(text) : text))
  };
}
