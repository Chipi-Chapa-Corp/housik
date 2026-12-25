import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { cents } from '../src/lib/money.ts';
import { migrateLists } from '../src/lib/server/lists.ts';
import { migrateNotes } from '../src/lib/server/notes.ts';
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
      now: () => new Date('2026-12-15T12:00:00.000Z')
    }
  };
}

async function callJson(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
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
      tripId: 'trip-alp'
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
    assert.equal((allowedArtemTrips.data?.trips as unknown[]).length, 1);

    // Accessing a non-enabled trip is blocked by allowedTripIds.
    const blockedPrivate = await callJson(client, 'get_trip', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp'],
      tripId: 'trip-private'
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
    assert.equal((overview.data?.trip as { id: string }).id, 'trip-alp');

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
      { id: 'm-artem', name: 'Artem', is_current_user: true },
      { id: 'm-zhenya', name: 'Zhenya', is_current_user: false },
      { id: 'm-vadim', name: 'Vadim', is_current_user: false }
    ]);
    const unsigned = await callJson(client, 'create_note', { ...chat, type: 'text', text: 'Hi' });
    assert.equal(unsigned.isError, true);
    const foreignAuthor = await callJson(client, 'create_note', {
      ...chat,
      authorId: 'm-artem-priv',
      type: 'text',
      text: 'Hi'
    });
    assert.match(foreignAuthor.content[0]?.text ?? '', /Choose someone on this trip/);
    const createdNote = await callJson(client, 'create_note', {
      ...chat,
      authorId: 'm-zhenya',
      type: 'code',
      code: '2607',
      label: 'Key box',
      text: 'Reset to `0000`'
    });
    const note = createdNote.data?.note as { id: string };
    assert.deepEqual(note, {
      id: note.id,
      author_id: 'm-zhenya',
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
      amount: 3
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
    await callJson(client, 'set_shopping_item_portion', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      itemId,
      amount: 3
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
        unit: string;
        sub_items: Array<{ title: string; total_amount: number; bought: boolean }>;
        portions: Array<{ member_name: string; portions: number; total_amount: number }>;
      }>;
    }>;
    assert.equal(shoppingLists[0].name, 'Supermarket');
    assert.equal(shoppingLists[0].items[0].amount, 3);
    assert.equal(shoppingLists[0].items[0].unit, 'batches');
    const spaghetti = shoppingLists[0].items[0].sub_items.find((sub) => sub.title === 'Spaghetti')!;
    assert.equal(spaghetti.total_amount, 1200);
    assert.equal(spaghetti.bought, true);
    assert.equal(shoppingLists[0].items[0].portions[0].member_name, 'Zhenya');
    assert.equal(shoppingLists[0].items[0].portions[0].portions, 3);
    assert.equal(shoppingLists[0].items[0].portions[0].total_amount, 3);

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
      receiptId: 'rcpt-1',
      includeImage: true
    });
    assert.equal(receiptView.isError, false);
    assert.equal(receiptView.data?.image_included, true);
    assert.equal(receiptView.content[1]?.type, 'image');
    assert.equal(receiptView.content[1]?.mimeType, 'image/png');

    const receiptUpdated = await callJson(client, 'update_receipt', {
      telegramUserId: 200,
      allowedTripIds: ['trip-alp'],
      receiptId: 'rcpt-1',
      merchant: 'Lidl Alpine',
      updateItems: [{ expenseId: 'exp-1', title: 'Cheddar', amount: 350 }],
      addItems: [{ title: 'Butter', amount: 100 }],
      removeItemIds: ['exp-2']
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
      fromMemberId: 'm-zhenya',
      toMemberId: 'm-artem',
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
      fromMemberId: 'm-zhenya',
      toMemberId: 'm-artem',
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
      fromMemberId: 'm-zhenya',
      toMemberId: 'm-artem',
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
      fromMemberId: 'm-vadim',
      toMemberId: 'm-artem',
      amount: 150
    });
    assert.equal((receiverRecorded.data?.payment as { status: string }).status, 'paid');

    // Deleting receipt calls deleteReceipt cleanly.
    const delReceipt = await callJson(client, 'delete_receipt', {
      telegramUserId: 100,
      allowedTripIds: ['trip-alp'],
      receiptId: 'rcpt-1'
    });
    assert.equal(delReceipt.data?.deleted, true);
    assert.deepEqual(deletedReceipts, ['rcpt-1']);
  } finally {
    await client.close();
    await httpServer.close();
    db.close();
  }
});
