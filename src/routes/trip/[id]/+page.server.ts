import { error, fail, isHttpError, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { db, id, tripData } from '#lib/server/db.ts';
import { tripNights } from '#lib/dates.ts';
import { parseFoodKind, parseMeal } from '#lib/food.ts';
import { sanitizeTripRedirect } from '#lib/trip-url.ts';
import {
  getSession,
  joinTrip,
  requireSession,
  logout,
  text,
  validDate,
  postingUrl,
  locationUrl
} from '#lib/server/auth.ts';
import { resolveMapLocationUrl } from '#lib/server/trip-location.ts';
import { createWeatherStore } from '#lib/server/weather.ts';
import { telegramOAuth } from '#lib/server/telegram.ts';
import { authErrorMessage } from '#lib/server/telegram-auth.ts';
import { allocate, balances, settlementProgress } from '#lib/money.ts';
import * as env from '$app/env/private';
import {
  commitReceipt,
  commitReceipts,
  deleteReceipt,
  removeReceiptFiles
} from '#lib/server/receipts.ts';
import { removePlacePhotoFiles } from '#lib/server/place-photos.ts';
import { googlePhotos } from '#lib/server/google-photos.ts';
import { amountInput, convertInput, exchangeRates } from '#lib/server/exchange-rates.ts';
import {
  addBringItems,
  claimBringItem,
  crossOff,
  deleteBringItem,
  deleteShoppingItem,
  deleteShoppingList,
  parseBringCount,
  parseCrossedState,
  parseItemAmount,
  parseReorderIds,
  parseShoppingSubItems,
  reorderBringItems,
  reorderShoppingItems,
  reorderShoppingLists,
  reorderShoppingSubItems,
  saveBringItem,
  saveShoppingItem,
  saveShoppingList,
  saveShoppingSubItems,
  setShoppingItemOwner,
  setShoppingListFood,
  setShoppingListKind,
  toggleBringItem,
  toggleShoppingItem,
  toggleShoppingSubItem,
  updateShoppingItemSpec,
  updateShoppingSubItemQuantity
} from '#lib/server/lists.ts';
import {
  addConsumptionEntry,
  deleteConsumptionEntry,
  deleteConsumptionSlot,
  forgetConsumptionMember,
  moveConsumptionEntry,
  parsePortionCount,
  parseSlotDay,
  placeFood,
  saveConsumptionSlot,
  setConsumptionPortion,
  setFoodPick,
  setMeal,
  updateConsumptionEntryNote
} from '#lib/server/consumption.ts';
import {
  createNote,
  deleteNote,
  parseNoteContent,
  reorderNotes,
  updateNote
} from '#lib/server/notes.ts';
import {
  addPollOption,
  answerPoll,
  deletePoll,
  forgetVoter,
  parsePollInput,
  savePoll,
  setPollClosed
} from '#lib/server/polls.ts';

const weather = createWeatherStore(db, env.FORECAST_URL, env.WEATHER_ARCHIVE_URL);

export const load: PageServerLoad = async (event) => {
  const trip = db.prepare('SELECT id,name,owner_id FROM trips WHERE id=?').get(event.params.id) as
    { id: string; name: string; owner_id: string } | undefined;
  if (!trip) error(404, 'Trip not found.');
  const user = getSession(event);
  const member =
    user && db.prepare('SELECT 1 FROM members WHERE trip_id=? AND user_id=?').get(trip.id, user.id);
  if (!user || (trip.owner_id !== user.id && !member)) {
    const invite = { id: trip.id, name: trip.name };
    if (user) return { access: 'join' as const, invite, user };
    return {
      access: 'signin' as const,
      invite,
      telegramConfigured: telegramOAuth.configured,
      authError: authErrorMessage(event.url.searchParams.get('auth_error'))
    };
  }
  const session = requireSession(event);
  event.depends('trip:weather');
  const data = tripData(session.trip_id);
  const ledger = balances(data.members, data.expenses, data.tags, data.payments);
  return {
    access: 'member' as const,
    ...data,
    weather: weather(data.trip),
    session,
    ledger,
    settlement: settlementProgress(data.members, data.expenses, data.tags, data.payments),
    scanning: !!env.OPENAI_API_KEY,
    googlePhotos: {
      configured: googlePhotos.configured,
      connected: googlePhotos.connected(session.user.id)
    },
    exchangeRate: await exchangeRates.refresh()
  };
};
function wrap(
  fn: (event: Parameters<Actions[string]>[0], f: FormData) => unknown | Promise<unknown>
): Actions[string] {
  return async (event) => {
    try {
      return (await fn(event, await event.request.formData())) || { success: true };
    } catch (e) {
      if (isHttpError(e) || (e && typeof e === 'object' && 'status' in e && 'location' in e))
        throw e;
      return fail(400, { error: e instanceof Error ? e.message : 'Could not save. Try again.' });
    }
  };
}
function memberExists(tripId: string, memberId: string) {
  if (!db.prepare('SELECT 1 FROM members WHERE trip_id=? AND id=?').get(tripId, memberId))
    throw new Error('Choose someone on this trip.');
}
function assertAllocations(tripId: string) {
  const d = tripData(tripId);
  for (const e of d.expenses) allocate(e, d.members, d.tags);
}
export const actions: Actions = {
  join: wrap((event, f) => {
    const user = getSession(event);
    const nextPath = sanitizeTripRedirect(String(f.get('next') || ''), event.params.id);
    if (!user) redirect(303, nextPath);
    joinTrip(event.params.id, user);
    redirect(303, nextPath);
  }),
  leave: wrap(async (event) => {
    const s = requireSession(event);
    const cleanup = db.transaction(() => {
      const trip = db.prepare('SELECT owner_id FROM trips WHERE id=?').get(s.trip_id) as
        { owner_id: string } | undefined;
      if (!trip) error(404, 'Trip not found.');
      const nextOwner = db
        .prepare(
          'SELECT user_id FROM members WHERE trip_id=? AND user_id IS NOT NULL AND user_id!=? ORDER BY rowid LIMIT 1'
        )
        .get(s.trip_id, s.user.id) as { user_id: string } | undefined;
      if (!nextOwner) {
        const receiptIds = [
          ...(
            db.prepare('SELECT id FROM receipts WHERE trip_id=?').all(s.trip_id) as { id: string }[]
          ).map((r) => r.id),
          ...(
            db.prepare('SELECT id FROM receipt_drafts WHERE trip_id=?').all(s.trip_id) as {
              id: string;
            }[]
          ).map((r) => r.id)
        ];
        const photoIds = (
          db.prepare('SELECT id FROM place_photos WHERE trip_id=?').all(s.trip_id) as {
            id: string;
          }[]
        ).map((p) => p.id);
        db.prepare('DELETE FROM payments WHERE trip_id=?').run(s.trip_id);
        db.prepare('DELETE FROM expenses WHERE trip_id=?').run(s.trip_id);
        db.prepare('DELETE FROM receipt_drafts WHERE trip_id=?').run(s.trip_id);
        db.prepare('DELETE FROM receipts WHERE trip_id=?').run(s.trip_id);
        db.prepare('DELETE FROM trips WHERE id=?').run(s.trip_id);
        return { receiptIds, photoIds };
      }
      if (trip.owner_id === s.user.id)
        db.prepare('UPDATE trips SET owner_id=? WHERE id=?').run(nextOwner.user_id, s.trip_id);
      if (s.member_id) {
        forgetVoter(db, s.member_id);
        forgetConsumptionMember(db, s.member_id);
        const hasHistory = Boolean(
          db
            .prepare('SELECT 1 FROM expenses WHERE trip_id=? AND payer_id=? LIMIT 1')
            .get(s.trip_id, s.member_id) ||
          db
            .prepare('SELECT 1 FROM payments WHERE trip_id=? AND (from_id=? OR to_id=?) LIMIT 1')
            .get(s.trip_id, s.member_id, s.member_id) ||
          db
            .prepare('SELECT 1 FROM receipts WHERE trip_id=? AND uploader_id=? LIMIT 1')
            .get(s.trip_id, s.member_id) ||
          db
            .prepare('SELECT 1 FROM receipt_drafts WHERE trip_id=? AND uploader_id=? LIMIT 1')
            .get(s.trip_id, s.member_id) ||
          db
            .prepare('SELECT 1 FROM notes WHERE trip_id=? AND author_id=? LIMIT 1')
            .get(s.trip_id, s.member_id)
        );
        const detach = () =>
          db
            .prepare('UPDATE members SET user_id=NULL, username=? WHERE id=? AND trip_id=?')
            .run(`left-${s.member_id}`, s.member_id, s.trip_id);
        if (hasHistory) {
          detach();
        } else {
          db.exec('SAVEPOINT leave_member');
          try {
            db.prepare('DELETE FROM members WHERE id=? AND trip_id=?').run(s.member_id, s.trip_id);
            assertAllocations(s.trip_id);
            db.exec('RELEASE SAVEPOINT leave_member');
          } catch {
            db.exec('ROLLBACK TO SAVEPOINT leave_member');
            db.exec('RELEASE SAVEPOINT leave_member');
            detach();
          }
        }
      }
      return { receiptIds: [] as string[], photoIds: [] as string[] };
    })();
    if (cleanup.receiptIds.length) await removeReceiptFiles(cleanup.receiptIds);
    if (cleanup.photoIds.length) await removePlacePhotoFiles(cleanup.photoIds);
    redirect(303, '/');
  }),
  logout: (event) => {
    logout(event);
    redirect(303, '/');
  },
  member: wrap((event, f) => {
    const s = requireSession(event),
      name = text(f, 'name', 20),
      username = name.toLowerCase();
    if (
      db
        .prepare('SELECT 1 FROM members WHERE trip_id=? AND username=? COLLATE NOCASE')
        .get(s.trip_id, username)
    )
      throw new Error('Name is already invited.');
    const count = (
      db.prepare('SELECT COUNT(*) AS n FROM members WHERE trip_id=?').get(s.trip_id) as {
        n: number;
      }
    ).n;
    db.prepare(
      'INSERT INTO members(id,trip_id,name,username,color,user_id) VALUES(?,?,?,?,?,NULL)'
    ).run(id(), s.trip_id, name, username, count % 6);
  }),
  expense: wrap(async (event, f) => {
    const s = requireSession(event),
      expenseId = String(f.get('id') || '') || id();
    const title = text(f, 'title'),
      payer = text(f, 'payer'),
      kind = text(f, 'kind'),
      date = validDate(text(f, 'date'));
    const nightly = kind === 'rent' && f.get('nightly') === 'true';
    const nights = nightly ? tripData(s.trip_id).trip.nights : 1;
    const { amount, input_amount, input_currency } = await amountInput(
      f.get('amount'),
      f.get('currency') ?? 'CZK',
      nights
    );
    if (!amount) throw new Error('Amount must be greater than zero.');
    if (!['rent', 'product', 'other'].includes(kind)) throw new Error('Choose an expense type.');
    memberExists(s.trip_id, payer);
    const selected = [...new Set(f.getAll('tag_ids').map(String))];
    for (const tagId of selected) {
      if (!db.prepare('SELECT 1 FROM tags WHERE id=? AND trip_id=?').get(tagId, s.trip_id))
        throw new Error('Choose tags from this trip.');
    }
    const explicit = f.get('share_explicit') === 'true';
    let memberIds: string[] | undefined;
    if (f.has('member_ids')) {
      const raw = JSON.parse(String(f.get('member_ids')));
      if (
        !Array.isArray(raw) ||
        (!raw.length && !explicit) ||
        raw.some((member) => typeof member !== 'string')
      )
        throw new Error('Choose who shares this expense.');
      memberIds = [...new Set(raw as string[])];
      for (const member of memberIds) memberExists(s.trip_id, member);
    }
    const existing = db
      .prepare('SELECT 1 FROM expenses WHERE id=? AND trip_id=?')
      .get(expenseId, s.trip_id);
    const tag = selected[0] || null;
    if (f.get('id') && !existing) throw new Error('Expense not found.');
    db.transaction(() => {
      if (existing)
        db.prepare(
          'UPDATE expenses SET title=?,amount=?,payer_id=?,kind=?,tag_id=?,note=?,date=?,input_amount=?,input_currency=?,input_nightly=? WHERE id=? AND trip_id=?'
        ).run(
          title,
          amount,
          payer,
          kind,
          tag,
          String(f.get('note') || '').slice(0, 300),
          date,
          input_amount,
          input_currency,
          Number(nightly),
          expenseId,
          s.trip_id
        );
      else
        db.prepare(
          'INSERT INTO expenses(id,trip_id,title,amount,payer_id,kind,tag_id,receipt_id,note,date,input_amount,input_currency,input_nightly) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)'
        ).run(
          expenseId,
          s.trip_id,
          title,
          amount,
          payer,
          kind,
          tag,
          null,
          String(f.get('note') || '').slice(0, 300),
          date,
          input_amount,
          input_currency,
          Number(nightly)
        );
      db.prepare('DELETE FROM expense_tags WHERE expense_id=?').run(expenseId);
      for (const member of selected)
        db.prepare('INSERT INTO expense_tags VALUES(?,?)').run(expenseId, member);
      db.prepare('UPDATE expenses SET share_explicit=? WHERE id=?').run(
        Number(explicit),
        expenseId
      );
      if (memberIds) {
        db.prepare('DELETE FROM expense_members WHERE expense_id=?').run(expenseId);
        for (const member of memberIds)
          db.prepare('INSERT INTO expense_members VALUES(?,?)').run(expenseId, member);
      }
      assertAllocations(s.trip_id);
    })();
  }),
  deleteExpense: wrap((event, f) => {
    const s = requireSession(event);
    db.prepare('DELETE FROM expenses WHERE id=? AND trip_id=?').run(text(f, 'id'), s.trip_id);
  }),
  deleteReceipt: wrap(async (event, f) => {
    const s = requireSession(event);
    await deleteReceipt(s.trip_id, text(f, 'id'));
  }),
  choice: wrap(async (event, f) => {
    const s = requireSession(event),
      expenseId = text(f, 'expense'),
      member = s.member_id!;
    memberExists(s.trip_id, member);
    const mode = text(f, 'mode');
    if (!['default', 'share', 'exclude', 'full', 'extra'].includes(mode))
      throw new Error('Choose how to split.');
    if (!db.prepare('SELECT 1 FROM expenses WHERE id=? AND trip_id=?').get(expenseId, s.trip_id))
      throw new Error('Expense not found.');
    const input =
      mode === 'extra'
        ? await amountInput(f.get('extra'), f.get('currency') ?? 'CZK')
        : { amount: 0, input_amount: 0, input_currency: 'CZK' };
    const extra = input.amount;
    if (mode === 'extra' && extra <= 0) throw new Error('Enter a positive extra contribution.');
    db.transaction(() => {
      db.prepare('DELETE FROM choices WHERE expense_id=? AND member_id=?').run(expenseId, member);
      if (mode !== 'default')
        db.prepare(
          'INSERT INTO choices(expense_id,member_id,mode,extra,input_extra,input_currency) VALUES(?,?,?,?,?,?)'
        ).run(expenseId, member, mode, extra, input.input_amount, input.input_currency);
      assertAllocations(s.trip_id);
    })();
  }),
  tag: wrap((event, f) => {
    const s = requireSession(event),
      name = text(f, 'name', 40),
      tagId = String(f.get('id') || '') || id();
    const people = [...new Set(f.getAll('members').map(String))];
    if (!people.length) throw new Error('Select at least one person.');
    people.forEach((m) => memberExists(s.trip_id, m));
    if (
      f.get('id') &&
      !db.prepare('SELECT 1 FROM tags WHERE id=? AND trip_id=?').get(tagId, s.trip_id)
    )
      throw new Error('Tag not found.');
    const duplicate = db
      .prepare('SELECT id FROM tags WHERE name=? AND trip_id=? AND id!=?')
      .get(name, s.trip_id, tagId);
    if (duplicate) throw new Error('Tag name is already used.');
    db.transaction(() => {
      db.prepare(
        'INSERT INTO tags VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name'
      ).run(tagId, s.trip_id, name);
      db.prepare('DELETE FROM tag_members WHERE tag_id=?').run(tagId);
      for (const m of people) db.prepare('INSERT INTO tag_members VALUES(?,?)').run(tagId, m);
      assertAllocations(s.trip_id);
    })();
  }),
  deleteTag: wrap((event, f) => {
    const s = requireSession(event);
    db.transaction(() => {
      db.prepare('DELETE FROM tags WHERE id=? AND trip_id=?').run(text(f, 'id'), s.trip_id);
      assertAllocations(s.trip_id);
    })();
  }),
  payment: wrap(async (event, f) => {
    const s = requireSession(event),
      from = text(f, 'from'),
      to = text(f, 'to');
    memberExists(s.trip_id, from);
    memberExists(s.trip_id, to);
    if (from === to) throw new Error('Choose two different people.');
    if (!s.member_id || (from !== s.member_id && to !== s.member_id))
      error(403, 'You can only record payments you send or receive.');
    const amount = await convertInput(f.get('amount'), f.get('currency') ?? 'CZK');
    if (amount <= 0) throw new Error('Enter a positive amount.');
    db.prepare(
      'INSERT INTO payments(id,trip_id,from_id,to_id,amount,date,note,confirmed_at) VALUES(?,?,?,?,?,?,?,?)'
    ).run(
      id(),
      s.trip_id,
      from,
      to,
      amount,
      validDate(text(f, 'date')),
      String(f.get('note') || '').slice(0, 200),
      to === s.member_id ? new Date().toISOString() : null
    );
  }),
  confirmPayment: wrap((event, f) => {
    const s = requireSession(event),
      paymentId = text(f, 'id');
    const payment = db
      .prepare('SELECT to_id,confirmed_at FROM payments WHERE id=? AND trip_id=?')
      .get(paymentId, s.trip_id) as { to_id: string; confirmed_at: string | null } | undefined;
    if (!payment) error(404, 'Payment not found.');
    if (payment.to_id !== s.member_id) error(403, 'Only the receiver can confirm a payment.');
    if (payment.confirmed_at !== null) throw new Error('Payment is already confirmed.');
    db.prepare(
      'UPDATE payments SET confirmed_at=? WHERE id=? AND trip_id=? AND confirmed_at IS NULL'
    ).run(new Date().toISOString(), paymentId, s.trip_id);
  }),
  undoPayment: wrap((event, f) => {
    const s = requireSession(event);
    const paymentId = text(f, 'id');
    const payment = db
      .prepare('SELECT from_id,to_id,confirmed_at FROM payments WHERE id=? AND trip_id=?')
      .get(paymentId, s.trip_id) as
      { from_id: string; to_id: string; confirmed_at: string | null } | undefined;
    if (!payment) error(404, 'Payment not found.');
    if (!s.member_id || ![payment.from_id, payment.to_id].includes(s.member_id))
      error(403, 'Only the sender or receiver can remove a payment.');
    // Include the observed state so stale forms cannot delete a payment that
    // another person has just confirmed or moved back to Pending.
    const expected = f.get('state');
    if (expected !== (payment.confirmed_at === null ? 'pending' : 'paid'))
      throw new Error('Payment changed. Refresh and try again.');
    if (payment.confirmed_at === null)
      db.prepare('DELETE FROM payments WHERE id=? AND trip_id=? AND confirmed_at IS NULL').run(
        paymentId,
        s.trip_id
      );
    else
      db.prepare(
        'UPDATE payments SET confirmed_at=NULL WHERE id=? AND trip_id=? AND confirmed_at=?'
      ).run(paymentId, s.trip_id, payment.confirmed_at);
  }),
  settings: wrap(async (event, f) => {
    const s = requireSession(event),
      name = text(f, 'name', 60),
      start = validDate(text(f, 'start')),
      nights = tripNights(start, text(f, 'departure'));
    if (
      db.prepare('SELECT 1 FROM trips WHERE name=? COLLATE NOCASE AND id!=?').get(name, s.trip_id)
    )
      throw new Error('That trip name is taken.');
    const posting = postingUrl(f);
    const location = locationUrl(f);
    const address = String(f.get('address') || '')
      .trim()
      .slice(0, 300);
    const current = db
      .prepare('SELECT location_url,location_resolved_url FROM trips WHERE id=?')
      .get(s.trip_id) as { location_url: string; location_resolved_url: string };
    const resolvedLocation =
      location === current.location_url
        ? current.location_resolved_url
        : location
          ? await resolveMapLocationUrl(location)
          : '';
    db.prepare(
      'UPDATE trips SET name=?,house=?,start=?,nights=?,posting_url=?,location_url=?,location_resolved_url=?,address=? WHERE id=?'
    ).run(
      name,
      String(f.get('house') || '')
        .trim()
        .slice(0, 100),
      start,
      nights,
      posting,
      location,
      resolvedLocation,
      address,
      s.trip_id
    );
  }),
  importReceipts: wrap(async (event, f) => {
    const session = requireSession(event);
    await commitReceipts(session.trip_id, JSON.parse(String(f.get('receipts') || '[]')));
  }),
  importReceipt: wrap(async (event, f) => {
    const s = requireSession(event);
    await commitReceipt(s.trip_id, f);
  }),
  shoppingList: wrap((event, f) => {
    const s = requireSession(event);
    const listId = saveShoppingList(db, s.trip_id, {
      id: String(f.get('id') || '') || undefined,
      name: text(f, 'name', 40),
      ...(f.has('is_food') ? { is_food: f.get('is_food') === 'true' } : {}),
      ...(f.has('kind') ? { kind: parseFoodKind(f.get('kind')) } : {})
    });
    return { success: true, id: listId };
  }),
  shoppingListFood: wrap((event, f) => {
    const s = requireSession(event);
    const isFood = f.get('is_food') === 'true';
    setShoppingListFood(db, s.trip_id, text(f, 'id'), isFood);
    return { success: true, is_food: isFood };
  }),
  shoppingListKind: wrap((event, f) => {
    const s = requireSession(event);
    setShoppingListKind(db, s.trip_id, text(f, 'id'), parseFoodKind(f.get('kind')));
  }),
  deleteShoppingList: wrap((event, f) => {
    const s = requireSession(event);
    deleteShoppingList(db, s.trip_id, text(f, 'id'));
  }),
  reorderShoppingLists: wrap((event, f) => {
    const s = requireSession(event);
    reorderShoppingLists(db, s.trip_id, parseReorderIds(f.get('ids')));
  }),
  shoppingItem: wrap((event, f) => {
    const s = requireSession(event);
    const existingId = String(f.get('id') || '') || undefined;
    const hasSubItems = f.has('sub_items');
    const subItemsInput = hasSubItems ? parseShoppingSubItems(f.get('sub_items')) : undefined;
    const rawPortions = f.get('portions');
    const portions =
      rawPortions !== null && String(rawPortions).trim() !== ''
        ? parseItemAmount(rawPortions)
        : undefined;
    const rawPortionSize = f.get('portion_size');
    const portionSize =
      rawPortionSize !== null && String(rawPortionSize).trim() !== ''
        ? parseItemAmount(rawPortionSize)
        : undefined;
    const rawAmount = f.get('amount');
    const amount =
      rawAmount !== null && String(rawAmount).trim() !== ''
        ? parseItemAmount(rawAmount)
        : undefined;
    const ownerId = f.has('owner_id') ? String(f.get('owner_id') || '').trim() || null : undefined;
    const result = db.transaction(() => {
      const itemId = saveShoppingItem(db, s.trip_id, {
        id: existingId,
        list_id: text(f, 'list_id'),
        title: text(f, 'title', 100),
        portions,
        portion_size: portionSize,
        amount,
        unit: String(f.get('unit') || '')
          .trim()
          .slice(0, 20),
        owner_id: ownerId,
        ...(f.has('emoji') ? { emoji: String(f.get('emoji') || '') } : {}),
        ...(f.has('serves') ? { serves: parseItemAmount(f.get('serves')) } : {})
      });
      const subItems =
        subItemsInput !== undefined
          ? saveShoppingSubItems(db, s.trip_id, itemId, subItemsInput)
          : undefined;
      return { id: itemId, sub_items: subItems };
    })();
    return {
      success: true,
      id: result.id,
      ...(result.sub_items !== undefined ? { sub_items: result.sub_items } : {})
    };
  }),
  shoppingItemQuantity: wrap((event, f) => {
    const s = requireSession(event);
    const rawPortions = f.get('portions');
    const rawPortionSize = f.get('portion_size');
    const updated = updateShoppingItemSpec(db, s.trip_id, text(f, 'id'), {
      ...(rawPortions !== null && String(rawPortions).trim() !== ''
        ? { portions: parseItemAmount(rawPortions) }
        : {}),
      ...(rawPortionSize !== null && String(rawPortionSize).trim() !== ''
        ? { portion_size: parseItemAmount(rawPortionSize) }
        : {}),
      ...(f.has('unit')
        ? {
            unit: String(f.get('unit') || '')
              .trim()
              .slice(0, 20)
          }
        : {})
    });
    return { success: true, ...updated };
  }),
  consumptionSlot: wrap((event, f) => {
    const s = requireSession(event);
    const slotId = saveConsumptionSlot(db, s.trip_id, {
      id: String(f.get('id') || '').trim() || undefined,
      day: String(f.get('day') || '').trim(),
      title: text(f, 'title', 40),
      time: String(f.get('time') || '')
        .trim()
        .slice(0, 20),
      seed_defaults: f.get('seed_defaults') === 'true',
      replace_default_title: String(f.get('replace_default_title') || '').trim() || undefined
    });
    return { success: true, id: slotId };
  }),
  deleteConsumptionSlot: wrap((event, f) => {
    const s = requireSession(event);
    deleteConsumptionSlot(db, s.trip_id, {
      id: String(f.get('id') || '').trim() || undefined,
      day: String(f.get('day') || '').trim(),
      default_title: String(f.get('default_title') || '').trim() || undefined
    });
  }),
  consumptionEntry: wrap((event, f) => {
    const s = requireSession(event);
    const existingItemId = String(f.get('item_id') || '').trim();
    const rawTitle = String(f.get('title') || '').trim();
    const result = db.transaction(() => {
      let itemId = existingItemId;
      if (!itemId) {
        if (!rawTitle) throw new Error('Choose an item.');
        let listId = String(f.get('list_id') || '').trim();
        if (!listId) {
          const firstFoodList = db
            .prepare(
              'SELECT id FROM shopping_lists WHERE trip_id=? AND is_food=1 ORDER BY position ASC, rowid ASC LIMIT 1'
            )
            .get(s.trip_id) as { id: string } | undefined;
          listId =
            firstFoodList?.id ?? saveShoppingList(db, s.trip_id, { name: 'Food', is_food: true });
        }
        itemId = saveShoppingItem(db, s.trip_id, {
          list_id: listId,
          title: rawTitle.slice(0, 100),
          unit: String(f.get('unit') || '')
            .trim()
            .slice(0, 20)
        });
      }
      const entry = addConsumptionEntry(db, s.trip_id, {
        slot_id: String(f.get('slot_id') || '').trim() || undefined,
        day: String(f.get('day') || '').trim(),
        slot_title: String(f.get('slot_title') || '').trim() || undefined,
        seed_defaults: f.get('seed_defaults') === 'true',
        item_id: itemId,
        note: f.has('note') ? String(f.get('note') || '') : undefined
      });
      return { ...entry, item_id: itemId };
    })();
    return { success: true, ...result };
  }),
  moveConsumptionEntry: wrap((event, f) => {
    const s = requireSession(event);
    const result = moveConsumptionEntry(db, s.trip_id, {
      entry_id: text(f, 'entry_id'),
      target_slot_id: String(f.get('target_slot_id') || '').trim() || undefined,
      target_day: String(f.get('target_day') || '').trim(),
      target_slot_title: String(f.get('target_slot_title') || '').trim() || undefined,
      seed_defaults: f.get('seed_defaults') === 'true',
      ordered_entry_ids: f.has('ids') ? parseReorderIds(f.get('ids')) : undefined
    });
    return { success: true, ...result };
  }),
  consumptionEntryNote: wrap((event, f) => {
    const s = requireSession(event);
    updateConsumptionEntryNote(db, s.trip_id, text(f, 'id'), String(f.get('note') || ''));
  }),
  deleteConsumptionEntry: wrap((event, f) => {
    const s = requireSession(event);
    deleteConsumptionEntry(db, s.trip_id, text(f, 'id'));
  }),
  consumptionPortion: wrap((event, f) => {
    const s = requireSession(event);
    const memberId = String(f.get('member_id') || '').trim() || s.member_id;
    if (!memberId) error(403, 'Join this trip first.');
    const updated = setConsumptionPortion(
      db,
      s.trip_id,
      text(f, 'entry_id'),
      memberId,
      parsePortionCount(f.get('portions'))
    );
    return { success: true, ...updated };
  }),
  foodPick: wrap((event, f) => {
    const s = requireSession(event);
    const memberId = String(f.get('member_id') || '').trim() || s.member_id;
    if (!memberId) error(403, 'Join this trip first.');
    const pick = setFoodPick(db, s.trip_id, {
      item_id: text(f, 'item_id'),
      member_id: memberId,
      portions: parsePortionCount(f.get('portions'))
    });
    return { success: true, ...pick };
  }),
  placeFood: wrap((event, f) => {
    const s = requireSession(event);
    const memberId = String(f.get('member_id') || '').trim() || s.member_id;
    if (!memberId) error(403, 'Join this trip first.');
    const meal = (side: 'from' | 'to') =>
      f.has(`${side}_meal`)
        ? { day: parseSlotDay(f.get(`${side}_day`)), meal: parseMeal(f.get(`${side}_meal`)) }
        : undefined;
    placeFood(db, s.trip_id, {
      item_id: text(f, 'item_id'),
      member_id: memberId,
      from: meal('from'),
      to: meal('to'),
      pick: f.get('pick') === 'true'
    });
  }),
  setMeal: wrap((event, f) => {
    const s = requireSession(event);
    setMeal(db, s.trip_id, {
      day: parseSlotDay(f.get('day')),
      meal: parseMeal(f.get('meal')),
      ...(f.has('on') ? { on: f.get('on') === 'true' } : {}),
      ...(f.has('needs') ? { needs: parsePortionCount(f.get('needs')) } : {})
    });
  }),
  crossOff: wrap((event, f) => {
    const s = requireSession(event);
    crossOff(db, s.trip_id, {
      item_ids: parseReorderIds(f.get('item_ids') || '[]'),
      sub_ids: parseReorderIds(f.get('sub_ids') || '[]'),
      state: parseCrossedState(f.get('state')),
      member_id: s.member_id
    });
  }),
  shoppingItemOwner: wrap((event, f) => {
    const s = requireSession(event);
    const ownerId = String(f.get('owner_id') || '').trim() || null;
    setShoppingItemOwner(db, s.trip_id, text(f, 'id'), ownerId);
    return { success: true, owner_id: ownerId };
  }),
  shoppingSubItemQuantity: wrap((event, f) => {
    const s = requireSession(event);
    updateShoppingSubItemQuantity(
      db,
      s.trip_id,
      text(f, 'id'),
      parseItemAmount(f.get('amount')),
      String(f.get('unit') || '')
        .trim()
        .slice(0, 20)
    );
  }),
  toggleShoppingItem: wrap((event, f) => {
    const s = requireSession(event);
    const rawBought = f.get('bought');
    const bought = rawBought === 'true' ? true : rawBought === 'false' ? false : undefined;
    toggleShoppingItem(db, s.trip_id, text(f, 'id'), bought, s.member_id);
  }),
  toggleShoppingSubItem: wrap((event, f) => {
    const s = requireSession(event);
    const rawBought = f.get('bought');
    const bought = rawBought === 'true' ? true : rawBought === 'false' ? false : undefined;
    toggleShoppingSubItem(db, s.trip_id, text(f, 'id'), bought, s.member_id);
  }),
  deleteShoppingItem: wrap((event, f) => {
    const s = requireSession(event);
    deleteShoppingItem(db, s.trip_id, text(f, 'id'));
  }),
  reorderShoppingItems: wrap((event, f) => {
    const s = requireSession(event);
    reorderShoppingItems(db, s.trip_id, text(f, 'list_id'), parseReorderIds(f.get('ids')));
  }),
  reorderShoppingSubItems: wrap((event, f) => {
    const s = requireSession(event);
    reorderShoppingSubItems(db, s.trip_id, text(f, 'item_id'), parseReorderIds(f.get('ids')));
  }),
  bringItem: wrap((event, f) => {
    const s = requireSession(event);
    const existingId = String(f.get('id') || '').trim();
    const memberId = String(f.get('member_id') || '').trim();
    const title = text(f, 'title', 100);
    const quantity = String(f.get('quantity') || '')
      .trim()
      .slice(0, 40);
    if (existingId) {
      const itemId = saveBringItem(db, s.trip_id, {
        id: existingId,
        member_id: memberId || null,
        title,
        quantity
      });
      return { success: true, id: itemId };
    }
    const everybody = f.get('everybody') === 'true';
    const count = everybody ? 1 : parseBringCount(f.get('count'));
    const items = addBringItems(db, s.trip_id, {
      member_id: memberId || null,
      title,
      quantity,
      count,
      everybody
    });
    return { success: true, id: items[0].id, items };
  }),
  toggleBringItem: wrap((event, f) => {
    const s = requireSession(event);
    const rawDone = f.get('done');
    const done = rawDone === 'true' ? true : rawDone === 'false' ? false : undefined;
    toggleBringItem(db, s.trip_id, text(f, 'id'), done);
  }),
  claimBringItem: wrap((event, f) => {
    const s = requireSession(event);
    if (!s.member_id) error(403, 'Join this trip first.');
    claimBringItem(db, s.trip_id, text(f, 'id'), s.member_id);
  }),
  deleteBringItem: wrap((event, f) => {
    const s = requireSession(event);
    deleteBringItem(db, s.trip_id, text(f, 'id'));
  }),
  reorderBringItems: wrap((event, f) => {
    const s = requireSession(event);
    const memberId = String(f.get('member_id') || '').trim() || null;
    reorderBringItems(db, s.trip_id, memberId, parseReorderIds(f.get('ids')));
  }),
  createNote: wrap((event, f) => {
    const s = requireSession(event);
    if (!s.member_id) error(403, 'Join this trip first.');
    createNote(db, s.trip_id, s.member_id, parseNoteContent(Object.fromEntries(f)));
  }),
  updateNote: wrap((event, f) => {
    const s = requireSession(event);
    updateNote(db, s.trip_id, text(f, 'id'), parseNoteContent(Object.fromEntries(f)));
  }),
  deleteNote: wrap((event, f) => {
    const s = requireSession(event);
    deleteNote(db, s.trip_id, text(f, 'id'));
  }),
  reorderNotes: wrap((event, f) => {
    const s = requireSession(event);
    reorderNotes(db, s.trip_id, parseReorderIds(f.get('ids')));
  }),
  savePoll: wrap((event, f) => {
    const s = requireSession(event);
    if (!s.member_id) error(403, 'Join this trip first.');
    savePoll(db, s.trip_id, parsePollInput(f));
  }),
  addPollOption: wrap((event, f) => {
    const s = requireSession(event);
    if (!s.member_id) error(403, 'Join this trip first.');
    addPollOption(db, s.trip_id, text(f, 'id'), String(f.get('title') ?? ''));
  }),
  answerPoll: wrap((event, f) => {
    const s = requireSession(event);
    if (!s.member_id) error(403, 'Join this trip first.');
    answerPoll(db, s.trip_id, text(f, 'id'), s.member_id, parseReorderIds(f.get('options')));
  }),
  closePoll: wrap((event, f) => {
    const s = requireSession(event);
    setPollClosed(db, s.trip_id, text(f, 'id'), f.get('closed') === 'true');
  }),
  deletePoll: wrap((event, f) => {
    const s = requireSession(event);
    deletePoll(db, s.trip_id, text(f, 'id'));
  })
};
