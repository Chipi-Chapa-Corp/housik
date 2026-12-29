import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { cents } from '../src/lib/money.ts';
import { migrateLists, setShoppingItemImage } from '../src/lib/server/lists.ts';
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
      name: 'Groceries'
    });
    const listId = String(createdList.data?.id);
    assert.ok(listId);

    const renamedList = await callJson(client, 'save_shopping_list', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      listId,
      name: 'Supermarket'
    });
    assert.equal(renamedList.data?.name, 'Supermarket');

    const createdItem = await callJson(client, 'add_shopping_item', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      listId,
      title: 'Pasta dinner',
      emoji: '🍝',
      kind: 'food',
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
    const zhenya = { telegramUserId: 200, allowedTripIds: ['trip-alp'] };
    const mine = await callJson(client, 'set_food_portions', { ...zhenya, itemId, portions: 1 });
    assert.deepEqual(mine.data, {
      item_id: itemId,
      title: 'Pasta dinner',
      portions: 1,
      meals: [],
      to_place: 1,
      member: {
        member_id: 'm2',
        name: 'Zhenya',
        is_current_user: true,
        meal_portions: 1
      }
    });
    await callJson(client, 'set_food_portions', { ...chat, itemId, portions: 1, memberId: 'm3' });
    const placed = await callJson(client, 'place_food', {
      ...chat,
      itemId,
      toDay: '2026-12-10',
      toMeal: 'dinner',
      pickMore: true
    });
    assert.deepEqual(placed.data?.meals, [{ day: '2026-12-10', meal: 'dinner', portions: 1 }]);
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
    await callJson(client, 'cross_off_shopping', {
      ...zhenya,
      names: ['spaghetti'],
      state: 'bought'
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

test('food tools follow the rules of the Food page', async () => {
  const db = createTestDb();
  const { deps } = createDeps(db);
  const httpServer = await startHousikMcpHttpServer(deps, { host: '127.0.0.1', port: 0 });
  const client = new Client({ name: 'housik-food-test', version: '1.0.0' });
  const chat = { telegramUserId: 100, allowedTripIds: ['trip-alp'] };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const { isError, data, content } = await callJson(client, name, { ...chat, ...args });
    return (isError ? { error: content[0]?.text } : data) as any;
  };
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${httpServer.port}/mcp`))
    );
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    const required = (name: string) =>
      tools.find((tool) => tool.name === name)?.inputSchema.required ?? [];
    for (const field of ['emoji', 'kind']) {
      assert.ok(required('add_shopping_item').includes(field));
      assert.ok(!required('save_shopping_item').includes(field));
    }
    assert.equal(new Set(names).size, names.length);
    assert.deepEqual(
      names.filter((name) => /poll|consumption|toggle_shopping/.test(name)),
      []
    );

    const mains = await call('save_shopping_list', { name: 'Горячее' });
    const drinks = await call('save_shopping_list', { name: 'Напитки' });
    const home = await call('save_shopping_list', { name: 'Для дома' });
    const pancakes = await call('add_shopping_item', {
      listId: mains.id,
      title: 'Блины',
      emoji: '🥞',
      kind: 'food',
      serves: 4,
      subItems: [
        { title: 'Молоко', amount: 500, unit: 'мл' },
        { title: 'Яйца', amount: 2, unit: 'шт' }
      ]
    });
    assert.deepEqual([pancakes.portions, pancakes.serves], [0, 4]);
    // New food needs an emoji and a kind. What is already there can change without one.
    const add = (args: object) =>
      call('add_shopping_item', { listId: mains.id, title: 'Суп', ...args });
    for (const args of [{}, { emoji: '' }, { emoji: null }])
      assert.match((await add(args)).error, /emoji is required/);
    assert.match((await add({ emoji: '🍲' })).error, /kind is required/);
    assert.match((await add({ emoji: '🍲', kind: 'soup' })).error, /what it is/);
    assert.match((await add({ emoji: 'soup', kind: 'food' })).error, /one emoji/);
    for (const title of ['🍲 Суп', 'Суп 🍲'])
      assert.match((await add({ title, emoji: '🍲', kind: 'food' })).error, /leave the emoji out/);
    const items = (await call('get_lists', { listId: mains.id })).shopping_lists[0].items;
    assert.deepEqual(
      items.map((item: { title: string }) => item.title),
      ['Блины']
    );
    db.prepare("UPDATE shopping_items SET emoji=''").run();
    const edited = await call('save_shopping_item', { itemId: pancakes.id, title: 'Блины' });
    assert.equal(edited.error, undefined);
    const renamed = await call('save_shopping_item', { itemId: pancakes.id, title: '🥞 Блины' });
    assert.match(renamed.error, /leave the emoji out/);
    const milk = await call('add_shopping_item', {
      listId: drinks.id,
      title: 'молоко',
      emoji: '🥛',
      kind: 'food',
      inTable: false,
      countAsMeal: false,
      portionSize: 0.2,
      unit: 'л'
    });
    const napkins = await call('add_shopping_item', {
      listId: home.id,
      title: 'Салфетки',
      emoji: '🧻',
      kind: 'other',
      amount: 2,
      unit: 'пачка'
    });

    // Picked food waits for a meal, for the one who asks and for others.
    await call('set_food_portions', { itemId: pancakes.id, portions: 4 });
    const other = { itemId: pancakes.id, memberId: 'm2' };
    assert.match((await call('place_food', { ...other, toDay: '2026-12-10' })).error, /toMeal/);
    const dinner = { toDay: '2026-12-10', toMeal: 'dinner' };
    assert.match((await call('place_food', { ...other, ...dinner })).error, /not picked yet/);
    const anna = await call('place_food', { ...other, ...dinner, portions: 2, pickMore: true });
    assert.deepEqual([anna.member.member_id, anna.portions, anna.to_place], ['m2', 2, undefined]);
    const mine = await call('place_food', { itemId: pancakes.id, ...dinner, portions: 3 });
    assert.equal(mine.to_place, 1);
    const moved = await call('place_food', {
      itemId: pancakes.id,
      fromDay: '2026-12-10',
      fromMeal: 'dinner',
      toDay: '2026-12-11',
      toMeal: 'breakfast'
    });
    assert.deepEqual(moved.meals, [
      { day: '2026-12-10', meal: 'dinner', portions: 2 },
      { day: '2026-12-11', meal: 'breakfast', portions: 1 }
    ]);
    // Fewer portions take the one without a meal, then the latest.
    const fewer = await call('set_food_portions', { itemId: pancakes.id, portions: 2 });
    assert.deepEqual(fewer.meals, [{ day: '2026-12-10', meal: 'dinner', portions: 2 }]);

    // Drinks (inTable: false) are only picked, and what is fixed cannot be picked in portions.
    await call('set_food_portions', { itemId: milk.id, portions: 5 });
    assert.match((await call('place_food', { itemId: milk.id, ...dinner })).error, /no place/);
    assert.match((await call('place_food', { itemId: napkins.id, ...dinner })).error, /no place/);
    assert.match(
      (await call('set_food_portions', { itemId: napkins.id, portions: 1 })).error,
      /just bought/
    );
    // People only say that they want what is just bought. The amount stays.
    const want = (args: object) => call('set_item_wanted', { itemId: napkins.id, ...args });
    await want({ wanted: true, memberId: 'm3' });
    const listed = async () =>
      (await call('get_lists', { listId: home.id })).shopping_lists[0].items[0];
    assert.deepEqual([(await listed()).wanted_by, (await listed()).amount], [['Vadim'], 2]);
    await want({ wanted: false, memberId: 'm3' });
    assert.equal((await listed()).wanted_by, undefined);
    assert.match((await want({})).error, /true or false/);
    assert.match((await want({ itemId: milk.id, wanted: true })).error, /set_food_portions/);
    assert.match(
      (await call('update_shopping_item_quantity', { itemId: milk.id, portions: 3 })).error,
      /pick the portions/
    );

    // The third person hasn't picked, so nothing is planned for them.
    const plan = await call('get_food_plan');
    assert.deepEqual(
      plan.people.map((person: Record<string, unknown>) => [
        person.name,
        person.meal_portions,
        person.has_picked
      ]),
      [
        ['Artem', 2, undefined],
        ['Zhenya', 2, undefined],
        ['Vadim', 0, false]
      ]
    );
    const [day] = (await call('get_food_plan', { day: '2026-12-10' })).days;
    const [, , evening] = day.meals;
    assert.deepEqual(
      [evening.meal, evening.food[0].portions, evening.food[0].people.length],
      ['dinner', 4, 2]
    );
    const one = await call('get_food_plan', { memberId: 'm2' });
    assert.deepEqual(
      one.people.map((person: { food: unknown }) => person.food),
      [
        [
          {
            item_id: pancakes.id,
            title: 'Блины',
            portions: 2,
            meals: [{ day: '2026-12-10', meal: 'dinner', portions: 2 }]
          }
        ]
      ]
    );
    assert.equal((await call('get_food_plan', { summaryOnly: true })).people[0].food, undefined);
    assert.match((await call('get_food_plan', { day: '2026-01-01' })).error, /day of the trip/);

    // The food of a meal nobody has waits for another meal.
    const off = await call('set_meal', { day: '2026-12-10', meal: 'dinner', on: false });
    assert.equal(off.on, false);
    assert.equal((await call('get_food_plan', { memberId: 'm2' })).people[0].food[0].to_place, 2);
    assert.match((await call('set_meal', { day: '2026-12-11', meal: 'lunch' })).error, /on/);
    assert.match(
      (await call('set_meal', { day: '2026-12-11', meal: 'tea', on: true })).error,
      /meal|on/
    );

    // One row per thing, for the same portions as on the page: 4 of pancakes and 5 of milk.
    const rows = async (args = {}) => (await call('get_shopping_list', args)).rows;
    assert.deepEqual(await rows(), [
      { name: 'Молоко', amount: '1.5 л', state: 'open' },
      { name: 'Салфетки', amount: '2 пачка', state: 'open' },
      { name: 'Яйца', amount: '2 шт', state: 'open' }
    ]);
    assert.deepEqual(
      (await rows({ query: 'МОЛ', includeUses: true }))[0].uses.map(
        (use: Record<string, unknown>) => [use.title, use.portions, use.amount]
      ),
      [
        ['Блины', 4, '500 мл'],
        ['молоко', 5, '1 л']
      ]
    );
    const lists = await call('get_lists', { listId: mains.id });
    assert.deepEqual(
      [lists.shopping_lists[0].items[0].portions, lists.shopping_lists[0].items[0].sub_items[0]],
      [4, { ...pancakes.sub_items[0], total_amount: 500 }]
    );
    assert.equal(lists.shopping_lists[0].items[0].kind, 'food');
    const wrong = await call('cross_off_shopping', { names: ['МОЛОКО', 'мука'], state: 'bought' });
    assert.match(wrong.error, /мука.*Nothing was changed/);
    await call('cross_off_shopping', { names: ['МОЛОКО'], state: 'bought' });
    await call('cross_off_shopping', { names: ['Яйца'], state: 'not_needed' });
    assert.deepEqual(
      Object.fromEntries(
        (await rows()).map((row: Record<string, string>) => [row.name, row.state])
      ),
      { Молоко: 'bought', Яйца: 'not_needed', Салфетки: 'open' }
    );
    assert.equal((await rows({ state: 'open' })).length, 1);
    const unbought = await call('get_lists', { section: 'shopping', bought: 'unbought' });
    assert.deepEqual(
      unbought.shopping_lists.map((list: { items: unknown[] }) => list.items.length),
      [0, 0, 1]
    );
    const [open] = (await call('cross_off_shopping', { names: ['яйца'], state: 'open' })).rows;
    assert.deepEqual(open, { name: 'Яйца', amount: '2 шт', state: 'open' });

    // Notes from before stay readable and can be changed.
    db.prepare(
      "INSERT INTO consumption_entries(id,trip_id,slot_id,item_id,note) SELECT 'old-note','trip-alp',cs.id,si.id,'With jam' FROM consumption_slots cs, shopping_items si WHERE cs.day='2026-12-12' AND cs.title='Lunch' AND si.title='Блины'"
    ).run();
    const [note] = (await call('get_food_plan')).notes;
    assert.deepEqual([note.title, note.day, note.note], ['Блины', '2026-12-12', 'With jam']);
    await call('update_food_note', { entryId: note.entry_id, note: '' });
    assert.deepEqual((await call('get_food_plan')).notes, []);

    const trip = await call('get_trip');
    assert.deepEqual(trip.food.people[2], {
      member_id: 'm3',
      name: 'Vadim',
      is_current_user: false,
      meal_portions: 0,
      has_picked: false
    });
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

    const olivier = await callJson(client, 'add_shopping_item', {
      ...chat,
      listId: saladsId,
      title: 'Оливье',
      emoji: '🥗',
      kind: 'food',
      portionSize: 0.5,
      unit: 'кг',
      ownerId: 'm1',
      subItems: [
        { title: 'Горошек', amount: 1, unit: 'банка' },
        { title: 'Майонез', amount: 1, unit: 'пачка' }
      ]
    });
    assert.equal(olivier.isError, false);
    const napkins = await callJson(client, 'add_shopping_item', {
      ...chat,
      listId: homeId,
      title: 'Салфетки бумажные',
      emoji: '🧻',
      kind: 'other',
      amount: 2
    });
    await callJson(client, 'add_shopping_item', {
      ...chat,
      listId: hygieneId,
      title: 'Жидкое мыло',
      emoji: '🧼',
      kind: 'other',
      amount: 1
    });
    const crossed = await callJson(client, 'cross_off_shopping', {
      ...chat,
      names: ['жидкое мыло'],
      state: 'bought'
    });
    assert.deepEqual(crossed.data?.rows, [
      { name: 'Жидкое мыло', amount: '1', state: 'bought', by: ['Artem'] }
    ]);
    await callJson(client, 'add_shopping_item', {
      ...chat,
      listId: hygieneId,
      title: 'Зубная паста',
      emoji: '🪥',
      kind: 'other',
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
      {
        id: saladsId,
        name: 'Салаты 🥗',
        items_count: 1,
        unbought_count: 1
      },
      {
        id: homeId,
        name: 'Для дома 🧻',
        items_count: 1,
        unbought_count: 1
      },
      {
        id: hygieneId,
        name: 'Гигиена 🧼',
        items_count: 2,
        unbought_count: 1
      }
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
      await callJson(client, 'add_shopping_item', {
        ...chat,
        listId: homeId,
        title: `Длинная позиция для проверки пагинации #${i}`,
        emoji: '📦',
        kind: 'other'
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

test('MCP sets and clears custom dish images via set_shopping_item_image', async () => {
  const db = createTestDb();
  const { deps } = createDeps(db);
  const removed: string[] = [];
  let seq = 0;
  deps.saveFoodImage = async (tripId, itemId, input) => {
    assert.ok(input.length > 0);
    const image = `img-${++seq}`;
    const prev = setShoppingItemImage(db, tripId, itemId, image);
    if (prev) removed.push(prev);
    return { image, url: `/trip/${tripId}/food-image/${image}` };
  };
  deps.clearFoodImage = async (tripId, itemId) => {
    const prev = setShoppingItemImage(db, tripId, itemId, '');
    if (prev) removed.push(prev);
  };
  deps.removeFoodImages = async (ids) => {
    removed.push(...ids);
  };
  const httpServer = await startHousikMcpHttpServer(deps, { host: '127.0.0.1', port: 0 });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${httpServer.port}/mcp`))
  );
  try {
    const chat = { telegramUserId: 100, allowedTripIds: ['trip-alp'] };
    const list = await callJson(client, 'save_shopping_list', { ...chat, name: 'Salads' });
    const item = await callJson(client, 'add_shopping_item', {
      ...chat,
      listId: list.data?.id,
      title: 'Crab salad',
      kind: 'food',
      emoji: '🦀'
    });
    const itemId = String(item.data?.id);
    const set = await callJson(client, 'set_shopping_item_image', {
      ...chat,
      itemId,
      imageBase64: Buffer.alloc(2 * 1024 * 1024, 0xab).toString('base64')
    });
    assert.equal(set.isError, false);
    assert.equal(set.data?.image_url, '/trip/trip-alp/food-image/img-1');

    const cleared = await callJson(client, 'set_shopping_item_image', {
      ...chat,
      itemId,
      clear: true
    });
    assert.equal(cleared.isError, false);
    assert.equal(cleared.data?.image_url, '');
    assert.deepEqual(removed, ['img-1']);
  } finally {
    await client.close();
    await httpServer.close();
    db.close();
  }
});

test('MCP manages shopping list sections and groups get_shopping_list by store aisle', async () => {
  const db = createTestDb();
  const { deps } = createDeps(db);
  const httpServer = await startHousikMcpHttpServer(deps, { host: '127.0.0.1', port: 0 });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${httpServer.port}/mcp`))
  );
  try {
    const chat = { telegramUserId: 100, allowedTripIds: ['trip-alp'] };
    const list = await callJson(client, 'save_shopping_list', { ...chat, name: 'Meals' });
    const listId = String(list.data?.id);
    const soup = await callJson(client, 'add_shopping_item', {
      ...chat,
      listId,
      title: 'Soup',
      emoji: '🍲',
      kind: 'food',
      subItems: [
        { title: 'Carrots', amount: 200, unit: 'g' },
        { title: 'Cream', amount: 100, unit: 'ml' }
      ]
    });
    assert.equal(soup.isError, false);
    const picked = await callJson(client, 'set_food_portions', {
      ...chat,
      itemId: soup.data?.id,
      portions: 2
    });
    assert.equal(picked.isError, false);
    const napkins = await callJson(client, 'add_shopping_item', {
      ...chat,
      listId,
      title: 'Napkins',
      emoji: '🧻',
      kind: 'other',
      portions: 1,
      unit: 'pack'
    });
    assert.equal(napkins.isError, false);

    const plain = await callJson(client, 'get_shopping_list', { ...chat });
    assert.equal(plain.data?.sections, undefined);

    const dairy = await callJson(client, 'save_shopping_section', { ...chat, name: 'Dairy' });
    const produce = await callJson(client, 'save_shopping_section', { ...chat, name: 'Produce' });
    const dairyId = String(dairy.data?.id);
    const produceId = String(produce.data?.id);
    assert.match(dairyId, /^sc\d+$/);

    const reordered = await callJson(client, 'reorder_shopping_sections', {
      ...chat,
      sectionIds: [produceId, dairyId]
    });
    assert.deepEqual(
      (reordered.data?.sections as Array<{ name: string }>).map((s) => s.name),
      ['Produce', 'Dairy']
    );

    const assigned = await callJson(client, 'set_shopping_row_sections', {
      ...chat,
      assignments: [
        { name: 'carrots', sectionId: produceId },
        { name: 'Cream', sectionId: dairyId }
      ]
    });
    assert.equal(assigned.isError, false);
    assert.equal(assigned.data?.updated, 2);

    const grouped = await callJson(client, 'get_shopping_list', { ...chat });
    assert.deepEqual(
      (grouped.data?.rows as Array<{ name: string; section_name?: string }>).map((r) => [
        r.name,
        r.section_name ?? null
      ]),
      [
        ['Carrots', 'Produce'],
        ['Cream', 'Dairy'],
        ['Napkins', null]
      ]
    );

    const onlyDairy = await callJson(client, 'get_shopping_list', {
      ...chat,
      sectionId: dairyId
    });
    assert.deepEqual(
      (onlyDairy.data?.rows as Array<{ name: string }>).map((r) => r.name),
      ['Cream']
    );

    const onlyUnsorted = await callJson(client, 'get_shopping_list', {
      ...chat,
      unsortedOnly: true
    });
    assert.deepEqual(
      (onlyUnsorted.data?.rows as Array<{ name: string }>).map((r) => r.name),
      ['Napkins']
    );

    const deleted = await callJson(client, 'delete_shopping_section', {
      ...chat,
      sectionId: produceId
    });
    assert.equal(deleted.isError, false);
    const afterDelete = await callJson(client, 'get_shopping_list', {
      ...chat,
      unsortedOnly: true
    });
    assert.deepEqual(
      (afterDelete.data?.rows as Array<{ name: string }>).map((r) => r.name),
      ['Carrots', 'Napkins']
    );
  } finally {
    await client.close();
    await httpServer.close();
    db.close();
  }
});

test('MCP set_food_lock freezes food additions/removals while allowing moves and shopping', async () => {
  const db = createTestDb();
  const { deps } = createDeps(db);
  const httpServer = await startHousikMcpHttpServer(deps, { host: '127.0.0.1', port: 0 });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${httpServer.port}/mcp`))
  );
  const chat = { telegramUserId: 100, allowedTripIds: ['trip-alp'] };
  const errText = (res: Awaited<ReturnType<typeof callJson>>) =>
    res.content.map((entry) => entry.text ?? '').join('\n');
  try {
    const listRes = await callJson(client, 'save_shopping_list', { ...chat, name: 'Mains' });
    const list2Res = await callJson(client, 'save_shopping_list', { ...chat, name: 'Sides' });
    const listId = String(listRes.data?.id);
    const list2Id = String(list2Res.data?.id);
    const itemRes = await callJson(client, 'add_shopping_item', {
      ...chat,
      listId,
      title: 'Soup',
      emoji: '🍲',
      kind: 'food'
    });
    const itemId = String(itemRes.data?.id);
    await callJson(client, 'set_food_portions', { ...chat, itemId, portions: 2 });

    const locked = await callJson(client, 'set_food_lock', { ...chat, locked: true });
    assert.equal(locked.isError, false);
    assert.equal(locked.data?.food_locked, true);

    const plan = await callJson(client, 'get_food_plan', { ...chat });
    assert.equal(plan.data?.food_locked, true);

    // Blocked while locked
    const addBlocked = await callJson(client, 'add_shopping_item', {
      ...chat,
      listId,
      title: 'Salad',
      emoji: '🥗',
      kind: 'food'
    });
    assert.equal(addBlocked.isError, true);
    assert.match(errText(addBlocked), /Food is locked/);

    const pickBlocked = await callJson(client, 'set_food_portions', {
      ...chat,
      itemId,
      portions: 3
    });
    assert.equal(pickBlocked.isError, true);
    assert.match(errText(pickBlocked), /Food is locked/);

    const delBlocked = await callJson(client, 'delete_shopping_item', { ...chat, itemId });
    assert.equal(delBlocked.isError, true);
    assert.match(errText(delBlocked), /Food is locked/);

    const pickMoreBlocked = await callJson(client, 'place_food', {
      ...chat,
      itemId,
      toDay: '2026-12-11',
      toMeal: 'lunch',
      portions: 3,
      pickMore: true
    });
    assert.equal(pickMoreBlocked.isError, true);
    assert.match(errText(pickMoreBlocked), /Food is locked/);

    // Moving existing portions and moving item to another list still work
    const movedMeal = await callJson(client, 'place_food', {
      ...chat,
      itemId,
      toDay: '2026-12-11',
      toMeal: 'lunch',
      portions: 1
    });
    assert.equal(movedMeal.isError, false);

    const movedList = await callJson(client, 'save_shopping_item', {
      ...chat,
      itemId,
      listId: list2Id
    });
    assert.equal(movedList.isError, false);
    assert.equal(movedList.data?.list_id, list2Id);

    const crossed = await callJson(client, 'cross_off_shopping', {
      ...chat,
      names: ['Soup'],
      state: 'bought'
    });
    assert.equal(crossed.isError, false);

    const unlocked = await callJson(client, 'set_food_lock', { ...chat, locked: false });
    assert.equal(unlocked.data?.food_locked, false);
    const pickAgain = await callJson(client, 'set_food_portions', {
      ...chat,
      itemId,
      portions: 3
    });
    assert.equal(pickAgain.isError, false);
  } finally {
    await client.close();
    await httpServer.close();
    db.close();
  }
});
