import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { cents } from '../src/lib/money.ts';
import { migrateLists } from '../src/lib/server/lists.ts';
import { migrateNotes } from '../src/lib/server/notes.ts';
import { migratePolls } from '../src/lib/server/polls.ts';
import { migrateShortIds } from '../src/lib/server/short-ids.ts';
import { migratePaymentStatus } from '../src/lib/server/payment-status.ts';
import { migrateReceiptNames } from '../src/lib/server/receipt-names.ts';
import { migrateTelegramAuth } from '../src/lib/server/telegram-auth.ts';
import { migrateTripLocation } from '../src/lib/server/trip-location.ts';
import { startHousikMcpHttpServer, type HousikMcpDeps } from '../src/lib/server/mcp-core.ts';

function createTestDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
CREATE TABLE users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE, password TEXT NOT NULL, name TEXT NOT NULL
);
CREATE TABLE trips (
  id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, owner_id TEXT NOT NULL REFERENCES users(id),
  house TEXT NOT NULL DEFAULT '', start TEXT NOT NULL, nights INTEGER NOT NULL, currency TEXT NOT NULL,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE members (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name TEXT NOT NULL, username TEXT NOT NULL COLLATE NOCASE,
  color INTEGER NOT NULL DEFAULT 0, UNIQUE(trip_id, username)
);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE tags (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name TEXT NOT NULL, UNIQUE(trip_id, name)
);
CREATE TABLE tag_members (
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, PRIMARY KEY(tag_id, member_id)
);
CREATE TABLE receipts (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  uploader_id TEXT NOT NULL REFERENCES members(id), filename TEXT NOT NULL,
  mime TEXT NOT NULL, merchant TEXT NOT NULL, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE expenses (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  title TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0),
  payer_id TEXT NOT NULL REFERENCES members(id), kind TEXT NOT NULL,
  tag_id TEXT REFERENCES tags(id) ON DELETE SET NULL, receipt_id TEXT REFERENCES receipts(id),
  note TEXT NOT NULL DEFAULT '', date TEXT NOT NULL,
  input_amount INTEGER, input_currency TEXT NOT NULL DEFAULT 'CZK',
  input_nightly INTEGER NOT NULL DEFAULT 0, share_explicit INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE expense_tags (
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY(expense_id, tag_id)
);
CREATE TABLE expense_members (
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, PRIMARY KEY(expense_id, member_id)
);
CREATE TABLE choices (
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  mode TEXT NOT NULL, extra INTEGER NOT NULL DEFAULT 0 CHECK(extra >= 0),
  input_extra INTEGER, input_currency TEXT NOT NULL DEFAULT 'CZK',
  PRIMARY KEY(expense_id, member_id)
);
CREATE TABLE payments (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  from_id TEXT NOT NULL REFERENCES members(id), to_id TEXT NOT NULL REFERENCES members(id),
  amount INTEGER NOT NULL CHECK(amount > 0), date TEXT NOT NULL, note TEXT NOT NULL DEFAULT ''
);
`);
  migrateReceiptNames(db);
  migratePaymentStatus(db);
  migrateTripLocation(db);
  migrateTelegramAuth(db);
  migrateLists(db);
  migrateNotes(db);
  migratePolls(db);
  migrateShortIds(db);

  db.exec(`
INSERT INTO users(id,username,password,name,telegram_id) VALUES
  ('u-artem','tg:100','','Artem','100'),
  ('u-zhenya','tg:200','','Zhenya','200'),
  ('u-vadim','tg:300','','Vadim','300'),
  ('u-outsider','tg:400','','Outsider','400');

INSERT INTO trips(id,name,owner_id,house,start,nights,currency) VALUES
  ('trip-alp','Alps 2026','u-artem','Chalet','2026-12-10',3,'CZK'),
  ('trip-private','Secret Trip','u-artem','Cabin','2026-12-20',2,'CZK');

INSERT INTO members(id,trip_id,name,username,color,user_id) VALUES
  ('m-artem','trip-alp','Artem','tg:100',0,'u-artem'),
  ('m-zhenya','trip-alp','Zhenya','tg:200',1,'u-zhenya'),
  ('m-vadim','trip-alp','Vadim','tg:300',2,'u-vadim'),
  ('m-artem-priv','trip-private','Artem','tg:100',0,'u-artem');

INSERT INTO tags(id,trip_id,name) VALUES ('tag-r1','trip-alp','Lidl #1');
INSERT INTO tag_members(tag_id,member_id) VALUES ('tag-r1','m-artem'),('tag-r1','m-zhenya'),('tag-r1','m-vadim');

INSERT INTO receipts(id,trip_id,uploader_id,filename,mime,merchant,sequence) VALUES
  ('rcpt-1','trip-alp','m-artem','lidl.png','image/png','Lidl #1',1);

INSERT INTO expenses(id,trip_id,title,amount,payer_id,kind,tag_id,receipt_id,note,date,input_amount,input_currency,share_explicit) VALUES
  ('exp-1','trip-alp','Cheese',30000,'m-artem','product','tag-r1','rcpt-1','','2026-12-10',30000,'CZK',1),
  ('exp-2','trip-alp','Bread',60000,'m-artem','product','tag-r1','rcpt-1','','2026-12-10',60000,'CZK',1);
INSERT INTO expense_tags(expense_id,tag_id) VALUES ('exp-1','tag-r1'),('exp-2','tag-r1');
`);
  return db;
}

function createDeps(db: Database.Database): { deps: HousikMcpDeps; deletedReceipts: string[] } {
  const deletedReceipts: string[] = [];
  const amountInput: HousikMcpDeps['amountInput'] = async (value, currency = 'CZK', nights = 1) => {
    const selected = String(currency).toUpperCase() === 'EUR' ? 'EUR' : 'CZK';
    const input = cents(value);
    const rate = selected === 'EUR' ? 25 : 1;
    return {
      amount: Math.round(input * rate * nights),
      input_amount: input,
      input_currency: selected
    };
  };
  return {
    deletedReceipts,
    deps: {
      db,
      amountInput,
      convertInput: async (value, currency = 'CZK', nights = 1) =>
        (await amountInput(value, currency, nights)).amount,
      readReceiptFile: async () => Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      deleteReceipt: async (tripId, receiptId) => {
        if (!db.prepare('SELECT 1 FROM receipts WHERE id=? AND trip_id=?').get(receiptId, tripId))
          throw new Error('Receipt not found.');
        db.prepare('DELETE FROM expenses WHERE receipt_id=? AND trip_id=?').run(receiptId, tripId);
        db.prepare('DELETE FROM receipts WHERE id=? AND trip_id=?').run(receiptId, tripId);
        deletedReceipts.push(receiptId);
      },
      resolveMapLocationUrl: async (url) => url,
      getWeather: async (trip) => {
        if (!trip.location_url && !trip.address) return 'location';
        return {
          lastYear: 2025,
          days: [
            {
              date: trip.start,
              historical: [],
              temperature: -2,
              chance: 40,
              sky: 'Snow',
              snow: true
            }
          ],
          nights: [
            {
              date: trip.start,
              historical: ['temperature', 'chance', 'sky'],
              temperature: -7,
              chance: 30,
              sky: 'Overcast',
              snow: true
            }
          ]
        };
      },
      now: () => new Date('2026-12-15T12:00:00.000Z')
    }
  };
}

const STORED_ID =
  /[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}|"(trip-(alp|private)|m-[a-z-]+|tag-r1|rcpt-1|exp-\d)"/;

async function callJson(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  if (name !== 'list_trips') assert.doesNotMatch(JSON.stringify(result), STORED_ID);
  return {
    isError: Boolean(result.isError),
    data: result.structuredContent as Record<string, unknown> | undefined,
    content: result.content as Array<{
      type: string;
      text?: string;
      data?: string;
      mimeType?: string;
    }>
  };
}

test('Housik MCP enforces Telegram OAuth auth, trip allowlist, full CRUD, receipts, and strict payment approvals', async () => {
  const db = createTestDb();
  const { deps, deletedReceipts } = createDeps(db);
  const httpServer = await startHousikMcpHttpServer(deps, { host: '127.0.0.1', port: 0 });
  const client = new Client({ name: 'housik-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(
    new URL(`http://127.0.0.1:${httpServer.port}/mcp`)
  );

  try {
    const health = await fetch(`http://127.0.0.1:${httpServer.port}/health`);
    assert.equal(health.status, 200);

    await client.connect(transport);
    const listedTools = await client.listTools();
    assert.ok(listedTools.tools.some((tool) => tool.name === 'list_trips'));
    assert.ok(listedTools.tools.some((tool) => tool.name === 'confirm_payment'));
    assert.ok(listedTools.tools.some((tool) => tool.name === 'update_receipt'));

    // Unlinked Telegram user cannot see trips or access any trip.
    const unlinked = await callJson(client, 'list_trips', { telegramUserId: 999999 });
    assert.equal(unlinked.isError, false);
    assert.equal(unlinked.data?.linked, false);
    assert.deepEqual(unlinked.data?.trips, []);

    const unlinkedOverview = await callJson(client, 'get_trip', {
      telegramUserId: 999999,
      tripId: 'trip1'
    });
    assert.equal(unlinkedOverview.isError, true);
    assert.match(unlinkedOverview.content[0]?.text ?? '', /Sign in to Housik/);

    // Artem sees both trips without allowlist, and only trip-alp with allowlist.
    const allArtemTrips = await callJson(client, 'list_trips', { telegramUserId: 100 });
    assert.equal((allArtemTrips.data?.trips as unknown[]).length, 2);

    const allowedArtemTrips = await callJson(client, 'list_trips', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp']
    });
    const [alps] = allowedArtemTrips.data?.trips as Record<string, unknown>[];
    assert.equal((allowedArtemTrips.data?.trips as unknown[]).length, 1);
    assert.equal(alps.id, 'trip-alp');
    assert.equal(alps.trip_id, 'trip1');
    assert.equal(alps.my_member_id, 'm1');

    // Accessing a non-enabled trip is blocked by allowedTripIds.
    const blockedPrivate = await callJson(client, 'get_trip', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp'],
      tripId: 'trip2'
    });
    assert.equal(blockedPrivate.isError, true);
    assert.match(blockedPrivate.content[0]?.text ?? '', /not enabled/);

    // Outsider cannot access trip-alp even if chat enabled it.
    const outsiderAccess = await callJson(client, 'get_trip', {
      telegramUserId: 400,
      allowedTripIds: ['trip-alp']
    });
    assert.equal(outsiderAccess.isError, true);

    // Auto-selects single enabled trip when tripId is omitted.
    const overview = await callJson(client, 'get_trip', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp']
    });
    assert.equal(overview.isError, false);
    assert.equal((overview.data?.trip as { id: string }).id, 'trip1');

    // Notes are signed with an explicit author, and agents are told to verify that author.
    const createNoteTool = listedTools.tools.find((tool) => tool.name === 'create_note')!;
    assert.match(createNoteTool.description!, /author personally asked/);
    assert.match(createNoteTool.description!, /separate card/);
    assert.deepEqual(createNoteTool.inputSchema.required, ['telegramUserId', 'authorId', 'type']);
    const { enum: noteTypes, description: typeGuide } = createNoteTool.inputSchema.properties!
      .type as { enum: string[]; description: string };
    assert.deepEqual(noteTypes, ['text', 'code', 'wifi', 'time', 'phone', 'link']);
    for (const type of noteTypes) assert.ok(typeGuide.includes(`${type}: `));
    const chat = { telegramUserId: 100, allowedTripIds: ['trip-alp'] };
    const listedMembers = await callJson(client, 'list_members', chat);
    assert.deepEqual(listedMembers.data?.members, [
      { id: 'm1', name: 'Artem', is_current_user: true },
      { id: 'm2', name: 'Zhenya', is_current_user: false },
      { id: 'm3', name: 'Vadim', is_current_user: false }
    ]);
    const unsigned = await callJson(client, 'create_note', { ...chat, type: 'text', text: 'Hi' });
    assert.equal(unsigned.isError, true);
    const foreignAuthor = await callJson(client, 'create_note', {
      ...chat,
      authorId: 'm4',
      type: 'text',
      text: 'Hi'
    });
    assert.match(foreignAuthor.content[0]?.text ?? '', /Choose someone on this trip/);
    const createdNote = await callJson(client, 'create_note', {
      ...chat,
      authorId: 'm2',
      type: 'code',
      code: '2607',
      label: 'Key box',
      text: 'Reset to `0000`'
    });
    const note = createdNote.data?.note as { id: string };
    assert.deepEqual(note, {
      id: note.id,
      author_id: 'm2',
      author_name: 'Zhenya',
      type: 'code',
      code: '2607',
      label: 'Key box',
      text: 'Reset to `0000`'
    });
    await callJson(client, 'update_note', { ...chat, noteId: note.id, code: '1111' });
    const listedNotes = await callJson(client, 'list_notes', chat);
    assert.deepEqual(listedNotes.data?.notes, [{ ...note, code: '1111' }]);
    const outsiderNotes = await callJson(client, 'list_notes', { ...chat, telegramUserId: 400 });
    assert.equal(outsiderNotes.isError, true);
    const deletedNote = await callJson(client, 'delete_note', { ...chat, noteId: note.id });
    assert.equal(deletedNote.data?.deleted, true);
    const missingNote = await callJson(client, 'delete_note', { ...chat, noteId: note.id });
    assert.equal(missingNote.isError, true);

    // An ID of another kind or a mistyped one never reaches a record.
    for (const noteId of ['m1', 'e1', 'n99']) {
      const wrongNote = await callJson(client, 'delete_note', { ...chat, noteId });
      assert.match(wrongNote.content[0]?.text ?? '', /Unknown noteId .* like n1 /);
    }

    // A chat with several trips picks one by its short ID.
    const bothTrips = { telegramUserId: 100, allowedTripIds: ['trip-alp', 'trip-private'] };
    const ambiguous = await callJson(client, 'list_members', bothTrips);
    assert.match(ambiguous.content[0]?.text ?? '', /Alps 2026: trip1/);
    const secondTrip = await callJson(client, 'list_members', { ...bothTrips, tripId: 'trip2' });
    assert.deepEqual(secondTrip.data?.members, [
      { id: 'm4', name: 'Artem', is_current_user: true }
    ]);

    // Weather: missing location returns location_missing; after setting location returns forecast + historical.
    const weatherMissing = await callJson(client, 'get_weather', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp']
    });
    assert.equal(weatherMissing.isError, false);
    assert.equal(weatherMissing.data?.status, 'location_missing');

    await callJson(client, 'update_trip_settings', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp'],
      address: '46.50, 11.35'
    });
    const weatherOk = await callJson(client, 'get_weather', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp']
    });
    assert.equal(weatherOk.isError, false);
    assert.equal(weatherOk.data?.status, 'ok');
    assert.equal(weatherOk.data?.historical_end_year, 2025);
    const weatherDays = weatherOk.data?.days as Array<{
      date: string;
      day: { temperature_c: number; sky: string; source: string };
      night: { temperature_c: number; source: string };
    }>;
    assert.equal(weatherDays.length, 1);
    assert.equal(weatherDays[0].day.temperature_c, -2);
    assert.equal(weatherDays[0].day.sky, 'Snow');
    assert.equal(weatherDays[0].day.source, 'forecast');
    assert.equal(weatherDays[0].night.temperature_c, -7);
    assert.equal(weatherDays[0].night.source, 'historical');

    // Shopping lists & items & sub-items & bring items full lifecycle.
    const createdList = await callJson(client, 'save_shopping_list', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      name: 'Groceries',
      isFood: true
    });
    const listId = String(createdList.data?.id);
    assert.ok(listId);
    assert.equal(createdList.data?.is_food, true);

    const renamedList = await callJson(client, 'save_shopping_list', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      listId,
      name: 'Supermarket'
    });
    assert.equal(renamedList.data?.name, 'Supermarket');

    const createdItem = await callJson(client, 'save_shopping_item', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      listId,
      title: 'Pasta dinner',
      amount: 2,
      unit: 'batches',
      subItems: [
        { title: 'Spaghetti', amount: 500, unit: 'g' },
        { title: 'Tomato sauce', amount: 1, unit: 'jar' }
      ]
    });
    const itemId = String(createdItem.data?.id);
    const subItems = createdItem.data?.sub_items as Array<{ id: string }>;
    assert.equal(subItems.length, 2);

    await callJson(client, 'update_shopping_item_quantity', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      itemId,
      portionSize: 2
    });
    const dinnerSlot = await callJson(client, 'save_consumption_slot', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      day: '2026-12-01',
      title: 'Dinner',
      time: '20:00'
    });
    const slotId = String(dinnerSlot.data?.id);
    const dinnerEntry = await callJson(client, 'save_consumption_entry', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      slotId,
      itemId
    });
    const entryId = String(dinnerEntry.data?.id);
    await callJson(client, 'set_consumption_portion', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      entryId,
      portions: 1
    });
    await callJson(client, 'set_consumption_portion', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp'],
      entryId,
      portions: 2
    });
    const consumption = await callJson(client, 'get_consumption', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp']
    });
    assert.equal(
      (consumption.data?.slots as Array<{ entries: Array<{ total_portions: number }> }>)[0]
        .entries[0].total_portions,
      3
    );
    await callJson(client, 'save_shopping_item', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      itemId,
      ownerId: 'm2'
    });
    await callJson(client, 'update_shopping_item_quantity', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      subItemId: subItems[0].id,
      amount: 400,
      unit: 'g'
    });
    await callJson(client, 'toggle_shopping_item', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      subItemId: subItems[0].id,
      bought: true
    });

    const bringAdded = await callJson(client, 'save_bring_item', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      title: 'Board game',
      quantity: '1 box'
    });
    const bringId = (bringAdded.data?.items as Array<{ id: string }>)[0].id;
    await callJson(client, 'claim_bring_item', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      itemId: bringId
    });
    await callJson(client, 'toggle_bring_item', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      itemId: bringId,
      done: true
    });

    const lists = await callJson(client, 'get_lists', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp']
    });
    const shoppingLists = lists.data?.shopping_lists as Array<{
      name: string;
      items: Array<{
        amount: number;
        portions: number;
        portion_size: number;
        unit: string;
        owner_id: string;
        owner_name: string;
        sub_items: Array<{ title: string; total_amount: number; bought: boolean }>;
      }>;
    }>;
    assert.equal(shoppingLists[0].name, 'Supermarket');
    assert.equal(shoppingLists[0].items[0].portions, 3);
    assert.equal(shoppingLists[0].items[0].portion_size, 2);
    assert.equal(shoppingLists[0].items[0].amount, 6);
    assert.equal(shoppingLists[0].items[0].unit, 'batches');
    assert.equal(shoppingLists[0].items[0].owner_id, 'm2');
    assert.equal(shoppingLists[0].items[0].owner_name, 'Zhenya');
    const spaghetti = shoppingLists[0].items[0].sub_items.find((sub) => sub.title === 'Spaghetti')!;
    assert.equal(spaghetti.total_amount, 1200);
    assert.equal(spaghetti.bought, true);

    await callJson(client, 'delete_shopping_item', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      itemId
    });
    await callJson(client, 'delete_shopping_list', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      listId
    });
    await callJson(client, 'delete_bring_item', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      itemId: bringId
    });

    // Receipts: inspect (with image), update merchant + items, delete.
    const receiptView = await callJson(client, 'list_receipts', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp'],
      receiptId: 'r1',
      includeImage: true
    });
    assert.equal(receiptView.isError, false);
    assert.equal(receiptView.data?.image_included, true);
    assert.equal(receiptView.content[1]?.type, 'image');
    assert.equal(receiptView.content[1]?.mimeType, 'image/png');

    const receiptUpdated = await callJson(client, 'update_receipt', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      receiptId: 'r1',
      merchant: 'Lidl Alpine',
      updateItems: [{ expenseId: 'e1', title: 'Cheddar', amount: 350 }],
      addItems: [{ title: 'Butter', amount: 100 }],
      removeItemIds: ['e2']
    });
    assert.equal(receiptUpdated.isError, false);
    const updatedReceipt = receiptUpdated.data?.receipt as {
      merchant: string;
      total_czk: number;
      items: Array<{ title: string; amount_czk: number }>;
    };
    assert.equal(updatedReceipt.merchant, 'Lidl Alpine');
    assert.equal(updatedReceipt.total_czk, 450);
    assert.deepEqual(updatedReceipt.items.map((item) => item.title).sort(), ['Butter', 'Cheddar']);

    // Payments: strict authorization checks!
    // Vadim cannot record a payment between Zhenya and Artem.
    const thirdPartyRecord = await callJson(client, 'record_payment', {
      telegramUserId: 300,
      allowedTripIds: ['trip-alp'],
      fromMemberId: 'm2',
      toMemberId: 'm1',
      amount: 150
    });
    assert.equal(thirdPartyRecord.isError, true);
    assert.match(
      thirdPartyRecord.content[0]?.text ?? '',
      /only record payments you send or receive/
    );

    // Zhenya declares sending 150 CZK to Artem -> stays Pending!
    const zhenyaDeclares = await callJson(client, 'record_payment', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      fromMemberId: 'm2',
      toMemberId: 'm1',
      amount: 150,
      note: 'Revolut'
    });
    assert.equal(zhenyaDeclares.isError, false);
    assert.equal(zhenyaDeclares.data?.saved, true);
    const pendingPayment = zhenyaDeclares.data?.payment as {
      id: string;
      status: string;
      can_confirm: boolean;
    };
    assert.equal(pendingPayment.status, 'pending');
    assert.equal(pendingPayment.can_confirm, false);

    // Duplicate payment warns unless confirmDuplicate=true.
    const duplicateWarn = await callJson(client, 'record_payment', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      fromMemberId: 'm2',
      toMemberId: 'm1',
      amount: 150
    });
    assert.equal(duplicateWarn.data?.saved, false);
    assert.equal(duplicateWarn.data?.duplicate_warning, true);

    // Artem sees incoming pending payment from Zhenya with can_confirm=true.
    const artemIncoming = await callJson(client, 'list_payments', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp'],
      status: 'pending',
      direction: 'incoming'
    });
    const incomingList = artemIncoming.data?.payments as Array<{
      id: string;
      from_name: string;
      can_confirm: boolean;
    }>;
    assert.equal(incomingList.length, 1);
    assert.equal(incomingList[0].id, pendingPayment.id);
    assert.equal(incomingList[0].from_name, 'Zhenya');
    assert.equal(incomingList[0].can_confirm, true);

    // Neither Zhenya (sender) nor Vadim (third party) can approve Artem's incoming payment!
    const senderConfirm = await callJson(client, 'confirm_payment', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      paymentId: pendingPayment.id
    });
    assert.equal(senderConfirm.isError, true);
    assert.match(senderConfirm.content[0]?.text ?? '', /Only the receiver/);

    const thirdPartyConfirm = await callJson(client, 'confirm_payment', {
      telegramUserId: 300,
      allowedTripIds: ['trip-alp'],
      paymentId: pendingPayment.id
    });
    assert.equal(thirdPartyConfirm.isError, true);
    assert.match(thirdPartyConfirm.content[0]?.text ?? '', /Only the receiver/);

    // Artem (the receiver) approves it -> Paid!
    const receiverConfirm = await callJson(client, 'confirm_payment', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp'],
      paymentId: pendingPayment.id
    });
    assert.equal(receiverConfirm.isError, false);
    assert.equal((receiverConfirm.data?.payment as { status: string }).status, 'paid');

    // Vadim cannot undo Artem/Zhenya's payment.
    const thirdPartyUndo = await callJson(client, 'undo_payment', {
      telegramUserId: 300,
      allowedTripIds: ['trip-alp'],
      paymentId: pendingPayment.id,
      expectedState: 'paid'
    });
    assert.equal(thirdPartyUndo.isError, true);

    // Zhenya (sender) can move Paid back to Pending and delete Pending.
    const undoToPending = await callJson(client, 'undo_payment', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      paymentId: pendingPayment.id,
      expectedState: 'paid'
    });
    assert.equal(undoToPending.data?.action, 'moved_to_pending');

    const deletePending = await callJson(client, 'undo_payment', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      paymentId: pendingPayment.id,
      expectedState: 'pending'
    });
    assert.equal(deletePending.data?.action, 'deleted');

    // Receiver recording a payment directly marks it Paid immediately.
    const receiverRecorded = await callJson(client, 'record_payment', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp'],
      fromMemberId: 'm3',
      toMemberId: 'm1',
      amount: 150
    });
    assert.equal((receiverRecorded.data?.payment as { status: string }).status, 'paid');

    // Deleting receipt calls deleteReceipt cleanly.
    const delReceipt = await callJson(client, 'delete_receipt', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp'],
      receiptId: 'r1'
    });
    assert.equal(delReceipt.data?.deleted, true);
    assert.deepEqual(deletedReceipts, ['rcpt-1']);
  } finally {
    await client.close();
    await httpServer.close();
    db.close();
  }
});

test('Housik MCP supports filtering, pagination, and budget-aware summaries across lists, notes, receipts, expenses, and payments', async () => {
  const db = createTestDb();
  const { deps } = createDeps(db);
  deps.maxResponseBytes = 900;
  const httpServer = await startHousikMcpHttpServer(deps, { host: '127.0.0.1', port: 0 });
  const client = new Client({ name: 'housik-budget-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(
    new URL(`http://127.0.0.1:${httpServer.port}/mcp`)
  );
  const chat = { telegramUserId: 100, allowedTripIds: ['trip-alp'] };

  try {
    await client.connect(transport);

    const saladsList = await callJson(client, 'save_shopping_list', {
      ...chat,
      name: 'Салаты 🥗'
    });
    const homeList = await callJson(client, 'save_shopping_list', {
      ...chat,
      name: 'Для дома 🧻'
    });
    const hygieneList = await callJson(client, 'save_shopping_list', {
      ...chat,
      name: 'Гигиена 🧼'
    });
    const saladsId = String(saladsList.data?.id);
    const homeId = String(homeList.data?.id);
    const hygieneId = String(hygieneList.data?.id);

    const olivier = await callJson(client, 'save_shopping_item', {
      ...chat,
      listId: saladsId,
      title: 'Оливье',
      portionSize: 0.5,
      unit: 'кг',
      ownerId: 'm1',
      subItems: [
        { title: 'Горошек', amount: 1, unit: 'банка' },
        { title: 'Майонез', amount: 1, unit: 'пачка' }
      ]
    });
    assert.equal(olivier.isError, false);
    const napkins = await callJson(client, 'save_shopping_item', {
      ...chat,
      listId: homeId,
      title: 'Салфетки бумажные',
      amount: 2
    });
    const soap = await callJson(client, 'save_shopping_item', {
      ...chat,
      listId: hygieneId,
      title: 'Жидкое мыло',
      amount: 1
    });
    await callJson(client, 'toggle_shopping_item', {
      ...chat,
      itemId: String(soap.data?.id),
      bought: true
    });
    await callJson(client, 'save_shopping_item', {
      ...chat,
      listId: hygieneId,
      title: 'Зубная паста',
      amount: 1
    });
    await callJson(client, 'save_bring_item', {
      ...chat,
      title: 'Полотенце',
      quantity: '2 шт'
    });
    await callJson(client, 'save_bring_item', {
      ...chat,
      title: 'Фонарик'
    });

    const trip = await callJson(client, 'get_trip', chat);
    assert.deepEqual(trip.data?.shopping_lists, [
      { id: saladsId, name: 'Салаты 🥗', is_food: false, items_count: 1, unbought_count: 1 },
      { id: homeId, name: 'Для дома 🧻', is_food: false, items_count: 1, unbought_count: 1 },
      { id: hygieneId, name: 'Гигиена 🧼', is_food: false, items_count: 2, unbought_count: 1 }
    ]);

    const autoSummary = await callJson(client, 'get_lists', chat);
    assert.equal(autoSummary.isError, false);
    assert.equal(autoSummary.data?.summary_only, true);
    assert.equal(autoSummary.data?.truncated, true);
    assert.equal((autoSummary.data?.shopping_lists as Array<{ id: string }>).length, 3);
    assert.deepEqual(autoSummary.data?.bring_summary, {
      total_count: 2,
      remaining_count: 2,
      done_count: 0
    });

    const byName = await callJson(client, 'get_lists', { ...chat, listName: 'для дома' });
    assert.equal(byName.data?.summary_only, undefined);
    assert.equal(byName.data?.bring_items, undefined);
    const byNameLists = byName.data?.shopping_lists as Array<{
      id: string;
      items: Array<Record<string, unknown>>;
    }>;
    assert.equal(byNameLists.length, 1);
    assert.equal(byNameLists[0].id, homeId);
    assert.equal(byNameLists[0].items[0].id, String(napkins.data?.id));
    assert.equal(byNameLists[0].items[0].portions, 2);
    assert.equal(byNameLists[0].items[0].scheduled, false);
    assert.equal('unit' in byNameLists[0].items[0], false);
    assert.equal('sub_items' in byNameLists[0].items[0], false);
    assert.equal('portion_size' in byNameLists[0].items[0], false);

    const byIds = await callJson(client, 'get_lists', {
      ...chat,
      listIds: [homeId, hygieneId],
      bought: 'unbought'
    });
    const byIdsLists = byIds.data?.shopping_lists as Array<{
      id: string;
      items: Array<{ title: string }>;
    }>;
    assert.deepEqual(
      byIdsLists.map((list) => [list.id, list.items.map((item) => item.title)]),
      [
        [homeId, ['Салфетки бумажные']],
        [hygieneId, ['Зубная паста']]
      ]
    );

    const compactSalad = await callJson(client, 'get_lists', {
      ...chat,
      listId: saladsId,
      includeSubItems: false
    });
    const saladItem = (
      compactSalad.data?.shopping_lists as Array<{ items: Array<Record<string, unknown>> }>
    )[0].items[0];
    assert.equal(saladItem.sub_items, undefined);
    assert.equal(saladItem.sub_items_count, 2);

    const bySubQuery = await callJson(client, 'get_lists', { ...chat, query: 'горошек' });
    assert.equal((bySubQuery.data?.shopping_lists as Array<{ id: string }>).length, 1);
    assert.equal((bySubQuery.data?.bring_items as unknown[]).length, 0);

    const bringOnly = await callJson(client, 'get_lists', {
      ...chat,
      section: 'bring',
      limit: 1,
      offset: 0
    });
    assert.equal(bringOnly.data?.shopping_lists, undefined);
    assert.equal(bringOnly.data?.total_count, 2);
    assert.equal(bringOnly.data?.returned_count, 1);
    assert.equal(bringOnly.data?.has_more, true);
    assert.equal(bringOnly.data?.next_offset, 1);
    const bringPage2 = await callJson(client, 'get_lists', {
      ...chat,
      section: 'bring',
      limit: 1,
      offset: 1
    });
    const secondBring = (bringPage2.data?.bring_items as Array<Record<string, unknown>>)[0];
    assert.equal(secondBring.title, 'Фонарик');
    assert.equal('quantity' in secondBring, false);
    assert.equal('member_id' in secondBring, false);
    assert.equal(bringPage2.data?.has_more, false);

    const unknownList = await callJson(client, 'get_lists', { ...chat, listId: 'missing-list' });
    assert.equal(unknownList.isError, true);

    for (let i = 0; i < 12; i++) {
      await callJson(client, 'save_shopping_item', {
        ...chat,
        listId: homeId,
        title: `Длинная позиция для проверки пагинации #${i}`
      });
    }
    const collectedTitles: string[] = [];
    let listOffset = 0;
    while (true) {
      const page = await callJson(client, 'get_lists', {
        ...chat,
        listId: homeId,
        offset: listOffset
      });
      const items = (page.data?.shopping_lists as Array<{ items: Array<{ title: string }> }>)[0]
        .items;
      collectedTitles.push(...items.map((item) => item.title));
      if (!page.data?.has_more) break;
      assert.equal(page.data?.truncated, true);
      listOffset = Number(page.data?.next_offset);
    }
    assert.equal(collectedTitles.length, 13);

    const longBody = 'Подробные правила заселения и пользования сауной. '.repeat(30).trim();
    const longNote = await callJson(client, 'create_note', {
      ...chat,
      authorId: 'm-artem',
      type: 'text',
      text: longBody
    });
    const codeNote = await callJson(client, 'create_note', {
      ...chat,
      authorId: 'm-artem',
      type: 'code',
      label: 'Дверь',
      code: '4455'
    });
    const longNoteId = String((longNote.data?.note as { id: string }).id);
    const codeNoteId = String((codeNote.data?.note as { id: string }).id);

    const truncatedNotes = await callJson(client, 'list_notes', chat);
    assert.equal(truncatedNotes.data?.summary_only, true);
    assert.equal(truncatedNotes.data?.truncated, true);
    const notesList = truncatedNotes.data?.notes as Array<Record<string, unknown>>;
    const longSummary = notesList.find((entry) => entry.id === longNoteId)!;
    assert.equal(longSummary.text, undefined);
    assert.equal(longSummary.text_length, longBody.length);
    assert.match(String(longSummary.text_preview), /…$/);

    const singleNote = await callJson(client, 'list_notes', { ...chat, noteId: longNoteId });
    assert.equal((singleNote.data?.note as { text: string }).text, longBody);

    const codeNotes = await callJson(client, 'list_notes', { ...chat, type: 'code' });
    assert.equal((codeNotes.data?.notes as Array<{ id: string }>).length, 1);
    assert.equal((codeNotes.data?.notes as Array<{ id: string }>)[0].id, codeNoteId);

    const receiptsAuto = await callJson(client, 'list_receipts', chat);
    assert.equal(receiptsAuto.data?.items_omitted, true);
    assert.equal(receiptsAuto.data?.truncated, true);
    const receiptHeader = (receiptsAuto.data?.receipts as Array<Record<string, unknown>>)[0];
    assert.equal(receiptHeader.id, 'r1');
    assert.equal(receiptHeader.item_count, 2);
    assert.equal('items' in receiptHeader, false);

    const singleReceipt = await callJson(client, 'list_receipts', { ...chat, receiptId: 'rcpt-1' });
    assert.equal((singleReceipt.data?.receipt as { items: unknown[] }).items.length, 2);

    const expenseQuery = await callJson(client, 'list_expenses', { ...chat, query: 'bread' });
    assert.equal((expenseQuery.data?.expenses as Array<{ id: string }>).length, 1);
    assert.equal((expenseQuery.data?.expenses as Array<{ id: string }>)[0].id, 'e2');

    const expensePage1 = await callJson(client, 'list_expenses', { ...chat });
    assert.equal(expensePage1.data?.truncated, true);
    assert.equal(expensePage1.data?.total_count, 2);
    assert.equal(expensePage1.data?.returned_count, 1);
    assert.equal(expensePage1.data?.has_more, true);
    const expensePage2 = await callJson(client, 'list_expenses', {
      ...chat,
      offset: Number(expensePage1.data?.next_offset)
    });
    assert.equal(expensePage2.data?.returned_count, 1);
    assert.equal(expensePage2.data?.has_more, false);

    await callJson(client, 'record_payment', {
      ...chat,
      fromMemberId: 'm-zhenya',
      toMemberId: 'm-artem',
      amount: 100,
      note: 'First'
    });
    await callJson(client, 'record_payment', {
      ...chat,
      fromMemberId: 'm-vadim',
      toMemberId: 'm-artem',
      amount: 200,
      note: 'Second'
    });
    const payPage1 = await callJson(client, 'list_payments', { ...chat, limit: 1, offset: 0 });
    assert.equal(payPage1.data?.total_count, 2);
    assert.equal(payPage1.data?.returned_count, 1);
    assert.equal(payPage1.data?.has_more, true);
    assert.equal(payPage1.data?.next_offset, 1);
  } finally {
    await client.close();
    await httpServer.close();
    db.close();
  }
});

type PollResult = {
  id: string;
  question: string;
  multiple: boolean;
  closed: boolean;
  options: {
    id: string;
    title: string;
    votes: number;
    voter_names: string[];
  }[];
  waiting_ids: string[];
  waiting_names: string[];
};

test('Housik MCP adds, edits, answers, closes and removes polls and their options', async () => {
  const db = createTestDb();
  const { deps } = createDeps(db);
  const httpServer = await startHousikMcpHttpServer(deps, { host: '127.0.0.1', port: 0 });
  const client = new Client({ name: 'housik-polls-test', version: '1.0.0' });
  const artem = { telegramUserId: 100, allowedTripIds: ['trip-alp'] };
  const zhenya = { ...artem, telegramUserId: 200 };
  const call = async (name: string, args: Record<string, unknown>) => {
    const { isError, data, content } = await callJson(client, name, args);
    assert.equal(isError, false, content[0]?.text);
    return data!;
  };
  const poll = async (name: string, args: Record<string, unknown>) =>
    (await call(name, args)).poll as PollResult;
  const fails = async (name: string, args: Record<string, unknown>, message: RegExp) => {
    const { isError, content } = await callJson(client, name, args);
    assert.equal(isError, true);
    assert.match(content[0]?.text ?? '', message);
  };

  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${httpServer.port}/mcp`))
    );

    const created = await poll('save_poll', {
      ...artem,
      question: 'Dinner?',
      addOptions: ['Soup', 'Pasta', 'Pizza']
    });
    assert.equal(created.id, 'q1');
    assert.equal(created.multiple, true);
    assert.deepEqual(
      created.options.map(({ id, title }) => [id, title]),
      [
        ['o1', 'Soup'],
        ['o2', 'Pasta'],
        ['o3', 'Pizza']
      ]
    );
    assert.deepEqual(created.waiting_ids, ['m1', 'm2', 'm3']);
    const pollId = created.id;

    // Everyone votes only as themselves, and a new answer replaces the old one.
    await call('answer_poll', { ...artem, pollId, optionIds: ['o1', 'o2'] });
    const answered = await poll('answer_poll', { ...zhenya, pollId, optionIds: ['o3'] });
    assert.deepEqual(
      answered.options.map((option) => option.voter_names),
      [['Artem'], ['Artem'], ['Zhenya']]
    );
    assert.deepEqual(answered.waiting_names, ['Vadim']);
    const cleared = await poll('answer_poll', { ...zhenya, pollId, optionIds: [] });
    assert.deepEqual(cleared.waiting_names, ['Zhenya', 'Vadim']);

    const overview = await call('get_trip', { ...artem, telegramUserId: 300 });
    const summary = overview.summary as Record<string, number>;
    assert.deepEqual([summary.polls_count, summary.polls_waiting_for_me_count], [1, 1]);

    // One edit can add, rename and remove options; the rest of the poll stays as it was.
    const edited = await poll('save_poll', {
      ...zhenya,
      pollId,
      addOptions: ['Sushi'],
      updateOptions: [{ optionId: 'o1', title: 'Fish soup' }],
      removeOptionIds: ['o3']
    });
    assert.equal(edited.question, 'Dinner?');
    assert.deepEqual(
      edited.options.map(({ title, votes }) => [title, votes]),
      [
        ['Fish soup', 1],
        ['Pasta', 1],
        ['Sushi', 0]
      ]
    );

    const renamed = await poll('save_poll', { ...artem, pollId, question: 'Friday dinner?' });
    assert.equal(renamed.question, 'Friday dinner?');
    assert.deepEqual(renamed.options, edited.options);

    const single = await poll('save_poll', { ...artem, pollId, multiple: false });
    assert.equal(single.options[0].votes, 0);
    await fails('answer_poll', { ...artem, pollId, optionIds: ['o1', 'o2'] }, /Choose one/);

    // Rejected edits leave the poll alone.
    const other = await poll('save_poll', {
      ...artem,
      question: 'Drinks?',
      addOptions: ['Tea']
    });
    const foreign = other.options[0].id;
    await fails('save_poll', { ...artem, question: 'Empty?' }, /at least one option/);
    await fails('save_poll', { ...artem, addOptions: ['Tea'] }, /Write a question/);
    await fails('save_poll', { ...artem, pollId, addOptions: ['x'.repeat(81)] }, /80 characters/);
    await fails(
      'save_poll',
      { ...artem, pollId, removeOptionIds: single.options.map((option) => option.id) },
      /at least one option/
    );
    await fails('save_poll', { ...artem, pollId, removeOptionIds: [foreign] }, /Option not found/);
    await fails(
      'save_poll',
      { ...artem, pollId, updateOptions: [{ optionId: foreign, title: 'Mine' }] },
      /Option not found/
    );
    await fails('answer_poll', { ...artem, pollId, optionIds: [foreign] }, /option was removed/);
    assert.deepEqual(await poll('list_polls', { ...artem, pollId }), single);

    assert.deepEqual(await call('close_poll', { ...artem, pollId }), { id: pollId, closed: true });
    await fails('answer_poll', { ...artem, pollId, optionIds: ['o1'] }, /Voting is closed/);
    await call('close_poll', { ...artem, pollId, closed: false });
    await call('answer_poll', { ...artem, pollId, optionIds: ['o1'] });

    // Outsiders, other trips and owners who are not on the trip.
    const outsider = { ...artem, telegramUserId: 400 };
    const privateTrip = { telegramUserId: 100, tripId: 'trip2' };
    const attempts: [string, Record<string, unknown>][] = [
      ['list_polls', { pollId }],
      ['save_poll', { pollId, addOptions: ['Mine'] }],
      ['answer_poll', { pollId, optionIds: ['o1'] }],
      ['close_poll', { pollId }],
      ['delete_poll', { pollId }]
    ];
    for (const [name, args] of attempts) {
      await fails(name, { ...outsider, ...args }, /do not have access|No enabled/);
      await fails(name, { ...privateTrip, ...args }, /Poll not found/);
    }
    db.prepare("DELETE FROM members WHERE id='m-artem-priv'").run();
    await fails(
      'save_poll',
      { ...privateTrip, question: 'Alone?', addOptions: ['Yes'] },
      /Join this trip/
    );

    deps.maxResponseBytes = 300;
    const compact = await call('list_polls', artem);
    assert.equal(compact.summary_only, true);
    assert.deepEqual(
      (compact.polls as Record<string, unknown>[]).map((entry) => entry.options_count),
      [1, 3]
    );
    deps.maxResponseBytes = undefined;

    await call('delete_poll', { ...artem, pollId });
    const left = await call('list_polls', artem);
    assert.deepEqual(
      (left.polls as PollResult[]).map((entry) => entry.question),
      ['Drinks?']
    );
    assert.equal(db.prepare('SELECT COUNT(*) FROM poll_votes').pluck().get(), 0);
    await fails('delete_poll', { ...artem, pollId }, /Poll not found/);
  } finally {
    await client.close();
    await httpServer.close();
    db.close();
  }
});

test('Housik MCP imports votes from a poll held elsewhere without guessing or overwriting', async () => {
  const db = createTestDb();
  const { deps } = createDeps(db);
  db.exec(`
INSERT INTO users(id,username,password,name,telegram_id) VALUES
  ('u-anna','tg:500','','Anna','500'),('u-anna-2','tg:600','','Anna','600');
INSERT INTO members(id,trip_id,name,username,color,user_id) VALUES
  ('m-anna','trip-alp','Anna','tg:500',3,'u-anna'),
  ('m-anna-two','trip-alp','Anna','tg:600',4,'u-anna-2'),
  ('m-invited','trip-alp','Petr','petr',5,NULL);`);
  const httpServer = await startHousikMcpHttpServer(deps, { host: '127.0.0.1', port: 0 });
  const client = new Client({ name: 'housik-import-test', version: '1.0.0' });
  const owner = { telegramUserId: 100, allowedTripIds: ['trip-alp'] };
  const vote = (name: string, optionIds: string[], memberId?: string) => ({
    name,
    optionIds,
    ...(memberId ? { memberId } : {})
  });
  const importVotes = (votes: unknown[], who: Record<string, unknown> = owner) =>
    callJson(client, 'import_poll_votes', { ...who, pollId: 'q1', votes });
  const votesOf = (result: Awaited<ReturnType<typeof importVotes>>) =>
    (result.data?.poll as PollResult).options.map((option) => option.voter_names);

  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${httpServer.port}/mcp`))
    );
    await callJson(client, 'save_poll', {
      ...owner,
      question: 'Drinks?',
      addOptions: ['Tea', 'Cocoa']
    });
    await callJson(client, 'answer_poll', { ...owner, pollId: 'q1', optionIds: ['o1'] });

    const outsider = await importVotes([vote('Vadim', ['o1'])], { ...owner, telegramUserId: 400 });
    assert.equal(outsider.isError, true);
    assert.match(outsider.content[0]?.text ?? '', /do not have access|No enabled/);

    const first = await importVotes(
      [
        vote('Artem', ['o2']),
        vote('  zhenya ', ['o1', 'o2']),
        vote('Vadim M', ['o2']),
        vote('Anna', ['o2']),
        vote('Petr', ['o2'])
      ],
      { ...owner, telegramUserId: 200 }
    );
    assert.equal(first.isError, false, first.content[0]?.text);
    assert.deepEqual(first.data?.imported, [{ name: 'zhenya', member_id: 'm2' }]);
    assert.deepEqual(first.data?.skipped, [
      { name: 'Artem', reason: 'Already answered in Housik.' },
      { name: 'Vadim M', reason: 'No member has this name.' },
      { name: 'Anna', reason: 'Several members have this name.' },
      { name: 'Petr', reason: 'Has not joined the trip yet.' }
    ]);
    assert.deepEqual(votesOf(first), [['Artem', 'Zhenya'], ['Zhenya']]);

    // One bad entry leaves everything as it was.
    for (const [votes, message] of [
      [[vote('Vadim', ['o1']), vote('Vadim M', ['o2'], 'm3')], /Two voters/],
      [[vote('Vadim', ['o1']), vote('Someone', ['o1'], 'm4')], /on this trip/],
      [[vote('Vadim', [])], /Pass the options Vadim chose/]
    ] as [unknown[], RegExp][]) {
      const failed = await importVotes(votes);
      assert.equal(failed.isError, true);
      assert.match(failed.content[0]?.text ?? '', message);
    }

    // A confirmed member settles a different name, and people can change an imported vote.
    const second = await importVotes([vote('Vadim M', ['o2'], 'm3')]);
    assert.deepEqual(votesOf(second), [
      ['Artem', 'Zhenya'],
      ['Zhenya', 'Vadim']
    ]);
    const overview = await callJson(client, 'get_trip', { ...owner, telegramUserId: 300 });
    assert.equal((overview.data?.summary as Record<string, number>).polls_waiting_for_me_count, 0);
    const changed = await callJson(client, 'answer_poll', {
      ...owner,
      telegramUserId: 300,
      pollId: 'q1',
      optionIds: ['o1']
    });
    assert.deepEqual(votesOf(changed), [['Artem', 'Zhenya', 'Vadim'], ['Zhenya']]);
    const again = await importVotes([vote('Vadim M', ['o2'], 'm3')]);
    assert.deepEqual(votesOf(again), votesOf(changed));
  } finally {
    await client.close();
    await httpServer.close();
    db.close();
  }
});
