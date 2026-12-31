import { createFixtureTrip, loginWithTelegram, selectTripTab } from './fixtures';
import { test, expect, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { receiptPrompt } from '../../src/lib/server/receipt-scanner';
const directory = () => resolve(process.env.HOUSIK_RECEIPT_TEST_DIR!);
function rows(sql: string, ...params: string[]) {
  const db = new Database(join(directory(), 'housik.sqlite'), { readonly: true });
  try {
    return db.prepare(sql).all(...params) as Record<string, any>[];
  } finally {
    db.close();
  }
}
const calls = () => JSON.parse(readFileSync(join(directory(), 'provider-calls.json'), 'utf8'));
async function login(page: Page, name: string) {
  await loginWithTelegram(page, name);
  await expect(page.getByRole('button', { name: 'New trip', exact: true })).toBeVisible();
}
async function start(page: Page, name: string) {
  await login(page, name);
  await createFixtureTrip(page);
  const path = new URL(page.url()).pathname;
  await page.getByRole('button', { name: 'Receipts', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add receipt', exact: true }).click();
  return path;
}
async function receiptImage(page: Page, marker: string) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 340;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 240, 340);
    ctx.fillStyle = '#343434';
    ctx.font = '20px sans-serif';
    ctx.fillText('MARKET', 25, 40);
    ctx.font = '14px sans-serif';
    for (const [i, text] of [
      '11.11.2026',
      'Coffee             1.25 EUR',
      'Bread              3.50 CZK',
      '-------------------------',
      'Thank you'
    ].entries())
      ctx.fillText(text, 20, 90 + i * 35);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return {
    name: `${marker}.png`,
    mimeType: 'image/png',
    buffer: Buffer.concat([Buffer.from(base64, 'base64'), Buffer.from(marker)])
  };
}

test('batch previews, per-file scanning, manual failure review and atomic import', async ({
  page,
  browser
}) => {
  const tripPath = await start(page, 'Batch owner');
  const tripId = tripPath.split('/').at(-1)!;
  const origin = new URL(page.url()).origin;
  let dialog = page.locator('dialog[open]');
  const files = await Promise.all(
    ['first', 'fail', 'remove-a', 'remove-b', 'remove-c'].map((name) => receiptImage(page, name))
  );
  await dialog.locator('input[type=file]').setInputFiles(files);
  await expect(dialog.locator('.receipt-selection-card')).toHaveCount(5);
  expect(calls()).toHaveLength(0);
  expect(
    await dialog
      .locator('.receipt-selection')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
  ).toBe(2);
  expect(
    await dialog.locator('.receipt-selection').evaluate((el) => el.scrollHeight > el.clientHeight)
  ).toBe(true);
  await page.screenshot({
    path: '.test-data/receipt-work/batch-select-desktop.png',
    fullPage: true
  });
  for (const name of ['remove-a', 'remove-b', 'remove-c'])
    await dialog.getByRole('button', { name: `Remove receipt ${name}.png`, exact: true }).click();
  await expect(dialog.locator('.receipt-selection-card')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.locator('.receipt-scan').first()).toBeVisible();
  await expect(dialog.locator('.receipt-selection-card[data-status=succeeded]')).toHaveCount(1);
  await page.screenshot({ path: '.test-data/receipt-work/batch-processing.png', fullPage: true });
  await expect(dialog.getByRole('heading', { name: 'Review receipts', exact: true })).toBeVisible();
  await expect(dialog.getByRole('tab')).toHaveCount(2);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(dialog.getByRole('img', { name: 'Scan succeeded', exact: true })).toHaveCount(1);
  await expect(dialog.getByRole('img', { name: 'Scan failed', exact: true })).toHaveCount(1);
  expect(calls()).toHaveLength(2);
  for (const call of calls()) {
    expect(call.instructions).toBe(receiptPrompt);
    expect(call.text.format.strict).toBe(true);
    expect(call.text.format.schema.properties.products.type).toBe('array');
    expect(call.input[0].content).toHaveLength(1);
    expect(call.input[0].content[0].type).toBe('input_image');
  }
  const split = dialog.locator('.review-split');
  await expect(split).toHaveAttribute('data-status', 'succeeded');
  await expect(dialog.getByRole('combobox', { name: 'Paid by', exact: true })).toHaveText(
    'Batch owner'
  );
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(split.getByLabel('Item name', { exact: true })).toHaveCount(0);
  await expect(split.locator('.review-item-open')).toContainText('Scanned coffee');
  await split.getByRole('button', { name: 'Edit item', exact: true }).click();
  await expect(split.getByLabel('Item name', { exact: true })).toHaveValue('Scanned coffee');
  await expect(split.getByLabel('Item amount', { exact: true })).toHaveValue('1.25');
  await expect(split.getByRole('button', { name: 'EUR', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(split.getByRole('button', { name: 'EUR', exact: true })).toHaveText('€');
  await expect(split.getByRole('button', { name: 'CZK', exact: true })).toHaveText('Kč');
  await split.getByRole('button', { name: 'Rent', exact: true }).click();
  await split.getByLabel('Item amount', { exact: true }).fill('1.50');
  await split.getByRole('button', { name: 'Add item', exact: true }).click();
  await expect(split.locator('.review-product')).toHaveCount(2);
  await split.getByRole('button', { name: 'Remove item', exact: true }).last().click();

  await dialog.getByRole('tab').nth(1).click();
  await expect(split).toHaveAttribute('data-status', 'failed');
  await split.getByRole('button', { name: 'Extra', exact: true }).click();
  await expect(split.getByLabel('Item name', { exact: true })).toHaveValue('');
  await expect(split.getByAltText('fail.png', { exact: true })).toBeVisible();
  await split.getByLabel('Item name', { exact: true }).fill('Manual bread');
  await split.getByLabel('Item amount', { exact: true }).fill('3.50');
  await expect(dialog.getByRole('button', { name: /^Add 2 items for/ })).toHaveText(
    /Add 2 items for 41,00\sKč/
  );
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1050 });
    const layout = await dialog.evaluate((el) => {
      const overflowing = [
        ...el.querySelectorAll('.review-split,.review-items-pane,.review-product')
      ]
        .filter((element) => element.scrollWidth > element.clientWidth)
        .map((element) => element.className);
      return {
        horizontalScroll: el.scrollWidth > el.clientWidth,
        overflowing
      };
    });
    expect(layout).toEqual({
      horizontalScroll: false,
      overflowing: []
    });
  }
  await page.screenshot({
    path: '.test-data/receipt-work/batch-review-desktop.png',
    fullPage: true
  });
  await split.getByRole('button', { name: 'Enlarge receipt fail.png', exact: true }).click();
  const viewer = page.locator('dialog[open]').last();
  await expect(viewer.getByAltText('fail.png', { exact: true })).toBeVisible();
  const fittedWidth = (await viewer.locator('img').boundingBox())!.width;
  await viewer.locator('img').dblclick();
  await expect(viewer).toHaveClass(/zoomed/);
  expect((await viewer.locator('img').boundingBox())!.width).toBeGreaterThan(fittedWidth);
  await viewer.locator('img').dblclick();
  await expect(viewer).not.toHaveClass(/zoomed/);
  await expect(viewer.getByRole('heading')).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: 'Next image' })).toBeVisible();
  await viewer.getByRole('button', { name: 'Next image' }).click();
  await expect(viewer.getByAltText('fail.png', { exact: true })).toHaveCount(0);
  await viewer.getByRole('button', { name: 'Previous image' }).click();
  await expect(viewer.getByAltText('fail.png', { exact: true })).toBeVisible();
  await page.screenshot({ path: '.test-data/receipt-work/image-viewer.png', fullPage: false });
  await viewer.click({ position: { x: 1, y: 1 } });
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  const drafts = rows('SELECT * FROM receipt_drafts WHERE trip_id=? ORDER BY filename', tripId);
  expect(drafts).toHaveLength(2);
  for (const draft of drafts) {
    expect(statSync(join(directory(), 'receipts', draft.id)).mode & 0o777).toBe(0o600);
    const original = await page.request.get(`${tripPath}/receipt/${draft.id}`);
    expect(original.status()).toBe(200);
    expect(original.headers()['cache-control']).toBe('private, no-store');
  }
  expect(statSync(join(directory(), 'receipts')).mode & 0o777).toBe(0o700);
  const guestContext = await browser.newContext();
  const guest = await guestContext.newPage();
  await login(guest, 'Batch guest');
  expect((await guestContext.request.get(`${tripPath}/receipt/${drafts[0].id}`)).status()).toBe(
    403
  );
  expect(
    (
      await guestContext.request.post(`${tripPath}/scan`, {
        headers: { origin },
        multipart: { file: files[0] }
      })
    ).status()
  ).toBe(403);
  expect(
    (
      await guestContext.request.delete(`${tripPath}/receipt/${drafts[0].id}`, {
        headers: { origin }
      })
    ).status()
  ).toBe(403);
  await page.request.post(`${tripPath}?/member`, { form: { name: 'Batch guest' } });
  expect((await guestContext.request.get(`${tripPath}/receipt/${drafts[0].id}`)).status()).toBe(
    200
  );
  expect(
    (
      await guestContext.request.post(`${tripPath}?/importReceipts`, {
        form: { receipts: JSON.stringify([{ draft: drafts[0].id }]) }
      })
    ).status()
  ).toBe(400);
  expect(
    (
      await page.request.delete(`${tripPath}/receipt/${drafts[0].id}`, {
        headers: { origin: 'https://foreign.invalid' }
      })
    ).status()
  ).toBe(403);
  const prepared = drafts.map((draft) => ({
    draft: draft.id,
    merchant: draft.merchant,
    payer: draft.uploader_id,
    date: '2026-11-11',
    members: [draft.uploader_id],
    items: [{ title: 'Fixture item', amount: '1', currency: 'CZK' }]
  }));
  const invalid = await page.request.post(`${tripPath}?/importReceipts`, {
    form: { receipts: JSON.stringify([prepared[0], { ...prepared[1], items: [] }]) }
  });
  expect(invalid.status()).toBe(400);
  expect(rows('SELECT * FROM receipts WHERE trip_id=?', tripId)).toHaveLength(0);
  expect(rows('SELECT * FROM receipt_drafts WHERE trip_id=?', tripId)).toHaveLength(2);
  expect(
    (
      await page.request.post(`${tripPath}?/importReceipts`, {
        form: { receipts: JSON.stringify([prepared[0], prepared[0]]) }
      })
    ).status()
  ).toBe(400);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: '.test-data/receipt-work/batch-review-mobile.png',
    fullPage: true
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dialog.getByRole('button', { name: /^Add 2 items for/ }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('.receipt-card')).toHaveCount(2);
  expect(rows('SELECT * FROM receipts WHERE trip_id=?', tripId)).toHaveLength(2);
  expect(rows('SELECT * FROM receipt_drafts WHERE trip_id=?', tripId)).toHaveLength(0);
  expect(
    rows(
      'SELECT title,kind FROM expenses WHERE receipt_id IN (?,?) ORDER BY title',
      drafts[0].id,
      drafts[1].id
    )
  ).toEqual([
    { title: 'Manual bread', kind: 'other' },
    { title: 'Scanned coffee', kind: 'rent' }
  ]);
  expect(
    (
      await page.request.post(`${tripPath}?/importReceipts`, {
        form: { receipts: JSON.stringify(prepared) }
      })
    ).status()
  ).toBe(400);
  await page.request.delete(`${tripPath}/receipt/${drafts[0].id}`, { headers: { origin } });
  expect((await page.request.get(`${tripPath}/receipt/${drafts[0].id}`)).status()).toBe(200);
  await page.getByRole('button', { name: 'Expenses', exact: true }).last().click();
  await expect(
    page.locator('.expense-row').filter({ hasText: 'Scanned coffee' }).locator('.expense-total')
  ).toHaveText(/^37,50/);
  await expect(
    page.locator('.expense-row').filter({ hasText: 'Manual bread' }).locator('.expense-total')
  ).toHaveText(/^3,50/);
  await guestContext.close();
});

test('empty scans remain attached, receipt removal deletes only its draft, and trip scope is enforced', async ({
  page
}) => {
  const tripPath = await start(page, 'Draft owner');
  const tripId = tripPath.split('/').at(-1)!;
  const dialog = page.locator('dialog[open]');
  const before = calls().length;
  await dialog
    .locator('input[type=file]')
    .setInputFiles(await Promise.all(['second', 'empty'].map((name) => receiptImage(page, name))));
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Review receipts', exact: true })).toBeVisible();
  expect(calls()).toHaveLength(before + 2);
  await dialog.getByRole('tab').nth(1).click();
  const failed = dialog.locator('.review-split[data-status=failed]');
  await expect(failed.getByAltText('empty.png', { exact: true })).toBeVisible();
  await expect(failed.getByLabel('Item name', { exact: true })).toHaveValue('');
  const empty = rows(
    'SELECT * FROM receipt_drafts WHERE trip_id=? AND filename=?',
    tripId,
    'empty.png'
  )[0];
  const success = rows(
    'SELECT * FROM receipt_drafts WHERE trip_id=? AND filename=?',
    tripId,
    'second.png'
  )[0];
  await page.request.post('/?/create', {
    form: { trip: 'Other receipt trip', start: '2026-11-20', departure: '2026-11-23' }
  });
  const otherId = rows('SELECT id FROM trips WHERE name=?', 'Other receipt trip')[0].id;
  expect((await page.request.get(`/trip/${otherId}/receipt/${success.id}`)).status()).toBe(404);
  expect(
    (
      await page.request.post(`/trip/${otherId}?/importReceipts`, {
        form: { receipts: JSON.stringify([{ draft: success.id }]) }
      })
    ).status()
  ).toBe(400);
  await failed.getByRole('button', { name: 'Remove receipt empty.png', exact: true }).click();
  await expect(dialog.getByRole('tab')).toHaveCount(0);
  await expect(dialog.getByRole('heading', { name: 'Review receipt', exact: true })).toBeVisible();
  await expect.poll(() => rows('SELECT * FROM receipt_drafts WHERE id=?', empty.id).length).toBe(0);
  expect(existsSync(join(directory(), 'receipts', empty.id))).toBe(false);
  expect((await page.request.get(`${tripPath}/receipt/${empty.id}`)).status()).toBe(404);
  await dialog.getByRole('button', { name: /^Add 1 item for/ }).click();
  await expect(page.locator('.receipt-card')).toHaveCount(1);
  expect((await page.request.get(`${tripPath}/receipt/${success.id}`)).status()).toBe(200);
});

test('receipt defaults, item overrides and undetected currency survive import', async ({
  page
}) => {
  const tripPath = await start(page, 'Receipt settings owner');
  const tripId = tripPath.split('/').at(-1)!;
  const dialog = page.locator('dialog[open]');
  await dialog.locator('input[type=file]').setInputFiles(await receiptImage(page, 'unknown'));
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Review receipt', exact: true })).toBeVisible();
  const card = dialog.locator('.review-split');
  const common = card.locator('.review-controls');
  const people = rows('SELECT id,name FROM members WHERE trip_id=? ORDER BY rowid', tripId);
  expect(people.length).toBeGreaterThan(1);
  const draft = rows('SELECT * FROM receipt_drafts WHERE trip_id=?', tripId)[0];
  await card.getByRole('button', { name: 'Edit item', exact: true }).click();
  await expect(card.getByLabel('Item amount', { exact: true })).toHaveValue('1.25');
  await expect(card.getByRole('button', { name: 'CZK', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await common.getByLabel('Date', { exact: true }).fill('2026-11-10');
  const first = card.locator('.review-product').first();
  await first.getByLabel('Item name', { exact: true }).fill('Individual item');

  const settings = first.locator('.review-inline-editor');
  await expect(settings.getByLabel('Date', { exact: true })).toHaveValue('2026-11-10');
  // Untouched item fields follow subsequent edits to the receipt.
  await common.getByLabel('Date', { exact: true }).fill('2026-11-09');
  await expect(settings.getByLabel('Date', { exact: true })).toHaveValue('2026-11-09');
  await settings.getByLabel('Date', { exact: true }).fill('2026-11-08');
  const itemShareBtn = settings.getByRole('button', { name: 'Share with', exact: true });
  await itemShareBtn.click();
  for (const member of people.slice(1))
    await settings.getByRole('option', { name: member.name, exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(itemShareBtn).toContainText(people[0].name);
  await first.getByRole('button', { name: 'Use receipt defaults', exact: true }).click();
  await expect(settings.getByLabel('Date', { exact: true })).toHaveValue('2026-11-09');
  await expect(itemShareBtn).toContainText('Everyone');
  await settings.getByLabel('Date', { exact: true }).fill('2026-11-08');
  await itemShareBtn.click();
  for (const member of people.slice(1))
    await settings.getByRole('option', { name: member.name, exact: true }).click();
  await page.keyboard.press('Escape');
  await first.getByRole('button', { name: 'Done editing item', exact: true }).click();
  await card.getByRole('button', { name: 'Add item', exact: true }).click();
  const second = card.locator('.review-product').nth(1);
  await second.getByLabel('Item name', { exact: true }).fill('Shared item');
  await second.getByLabel('Item amount', { exact: true }).fill('2');
  await second.getByRole('button', { name: 'EUR', exact: true }).click();
  // Exercise search, keyboard selection and the compact Share with pill.
  const commonShareBtn = common.getByRole('button', { name: 'Share with', exact: true });
  await commonShareBtn.click();
  const sharedPeople = common.getByRole('combobox', { name: 'Share with', exact: true });
  await common.getByRole('option', { name: people[0].name, exact: true }).click();
  await sharedPeople.fill(people[0].name);
  await sharedPeople.press('ArrowDown');
  await sharedPeople.press('Enter');
  await expect(commonShareBtn).toContainText('Everyone');
  await common.getByRole('option', { name: people[0].name, exact: true }).click();
  await sharedPeople.press('Escape');
  await common.getByLabel('Date', { exact: true }).fill('2026-11-07');

  await expect(second.getByLabel('Date', { exact: true })).toHaveValue('2026-11-07');
  await expect(second.getByRole('button', { name: 'Share with', exact: true })).not.toContainText(
    'Everyone'
  );
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1050 });
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (width === 320)
      await page.screenshot({ path: '.test-data/receipt-work/settings-320.png', fullPage: true });
  }
  await page.screenshot({ path: '.test-data/receipt-work/settings-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 1050 });
  await page.screenshot({ path: '.test-data/receipt-work/settings-mobile.png', fullPage: true });
  const imported = page.waitForRequest((request) => request.url().includes('?/importReceipts'));
  await dialog.getByRole('button', { name: /^Add 2 items for/ }).click();
  const submitted = JSON.parse(
    new URLSearchParams((await imported).postData()!).get('receipts')!
  )[0];
  expect(submitted.payer).toBe(draft.uploader_id);
  expect(submitted.items[0]).not.toHaveProperty('expanded');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  const expenses = rows('SELECT * FROM expenses WHERE receipt_id=? ORDER BY rowid', draft.id);
  expect(
    expenses.map(({ title, amount, input_amount, input_currency, date, payer_id }) => ({
      title,
      amount,
      input_amount,
      input_currency,
      date,
      payer_id
    }))
  ).toEqual([
    {
      title: 'Individual item',
      amount: 125,
      input_amount: 125,
      input_currency: 'CZK',
      date: '2026-11-08',
      payer_id: draft.uploader_id
    },
    {
      title: 'Shared item',
      amount: 5000,
      input_amount: 200,
      input_currency: 'EUR',
      date: '2026-11-07',
      payer_id: draft.uploader_id
    }
  ]);
  expect(rows('SELECT member_id FROM expense_members WHERE expense_id=?', expenses[0].id)).toEqual([
    { member_id: people[0].id }
  ]);
  expect(
    rows('SELECT member_id FROM expense_members WHERE expense_id=?', expenses[1].id)
      .map((row) => row.member_id)
      .sort()
  ).toEqual(
    people
      .slice(1)
      .map((person) => person.id)
      .sort()
  );
  expect(
    rows('SELECT member_id FROM tag_members WHERE tag_id=?', expenses[1].tag_id)
      .map(({ member_id }) => member_id)
      .sort()
  ).toEqual(
    people
      .slice(1)
      .map(({ id }) => id)
      .sort()
  );
});

test('members can upload receipts and manage drafts from other members', async ({
  page,
  browser
}) => {
  const tripPath = await start(page, 'Guest upload owner');
  const tripId = tripPath.split('/').at(-1)!;
  const origin = new URL(page.url()).origin;
  const file = await receiptImage(page, 'guest-upload');
  const ownerUpload = await page.request.post(`${tripPath}/scan`, {
    headers: { origin },
    multipart: { file, manual: 'true' }
  });
  expect(ownerUpload.status()).toBe(200);
  const ownerDraft = await ownerUpload.json();
  const batchUpload = await page.request.post(`${tripPath}/scan`, {
    headers: { origin },
    multipart: { file, manual: 'true' }
  });
  const batchDraft = await batchUpload.json();
  const removeUpload = await page.request.post(`${tripPath}/scan`, {
    headers: { origin },
    multipart: { file, manual: 'true' }
  });
  const removeDraft = await removeUpload.json();
  const ownerId = rows('SELECT uploader_id FROM receipt_drafts WHERE id=?', ownerDraft.id)[0]
    .uploader_id;
  const guestContext = await browser.newContext();
  try {
    const guest = await guestContext.newPage();
    await login(guest, 'Receipt guest');
    await page.request.post(`${tripPath}?/member`, { form: { name: 'Receipt guest' } });
    const guestId = rows(
      'SELECT id FROM members WHERE trip_id=? AND name=?',
      tripId,
      'Receipt guest'
    )[0].id;
    expect(
      (
        await guestContext.request.delete(`${tripPath}/receipt/${removeDraft.id}`, {
          headers: { origin }
        })
      ).status()
    ).toBe(200);
    expect(rows('SELECT * FROM receipt_drafts WHERE id=?', removeDraft.id)).toHaveLength(0);
    expect(
      (
        await guestContext.request.post(`${tripPath}?/importReceipts`, {
          form: {
            receipts: JSON.stringify([
              {
                draft: batchDraft.id,
                merchant: 'Shared batch',
                members: [guestId, ownerId],
                date: '2026-11-11',
                items: [{ title: 'Shared batch item', amount: '3', currency: 'CZK' }]
              }
            ])
          }
        })
      ).status()
    ).toBe(200);
    const forged = await guestContext.request.post(`${tripPath}/scan`, {
      headers: { origin },
      multipart: { file, manual: 'true', payer: ownerId }
    });
    expect(forged.status()).toBe(200);
    const ownDraft = await forged.json();
    expect(
      rows('SELECT uploader_id FROM receipt_drafts WHERE id=?', ownDraft.id)[0].uploader_id
    ).toBe(guestId);
    expect(
      (
        await guestContext.request.delete(`${tripPath}/receipt/${ownDraft.id}`, {
          headers: { origin }
        })
      ).status()
    ).toBe(200);
    expect(rows('SELECT * FROM receipt_drafts WHERE id=?', ownDraft.id)).toEqual([]);
    expect(
      (
        await guestContext.request.post(`${tripPath}?/importReceipt`, {
          form: {
            draft: ownerDraft.id,
            merchant: 'Shared receipt',
            members: ownerId,
            date: '2026-11-11',
            items: JSON.stringify([{ title: 'Shared receipt item', amount: '2', currency: 'CZK' }])
          }
        })
      ).status()
    ).toBe(200);
    for (const draft of [ownerDraft, batchDraft])
      expect(rows('SELECT payer_id FROM expenses WHERE receipt_id=?', draft.id)).toEqual([
        { payer_id: ownerId }
      ]);
    await guest.goto(tripPath);
    await expect(guest.locator('html[data-hydrated=true]')).toHaveCount(1);
    await guest.getByRole('button', { name: 'Receipts', exact: true }).first().click();
    await guest.getByRole('button', { name: 'Add receipt', exact: true }).click();
    const dialog = guest.locator('dialog[open]');
    await dialog.locator('input[type=file]').setInputFiles(file);
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(
      dialog.getByRole('heading', { name: 'Review receipt', exact: true })
    ).toBeVisible();
    const draft = rows(
      'SELECT id FROM receipt_drafts WHERE trip_id=? AND uploader_id=?',
      tripId,
      guestId
    )[0];
    const invalid = {
      draft: draft.id,
      merchant: 'Guest receipt',
      kind: 'invalid',
      date: '2026-11-11',
      members: [guestId],
      items: [{ title: 'Coffee', amount: '1.25', currency: 'EUR' }]
    };
    expect(
      (
        await guestContext.request.post(`${tripPath}?/importReceipts`, {
          form: { receipts: JSON.stringify([invalid]) }
        })
      ).status()
    ).toBe(400);
    await expect(dialog.getByRole('button', { name: 'Groceries', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await guest.setViewportSize({ width: 390, height: 1050 });
    await guest.screenshot({ path: '.test-data/receipt-work/guest-review.png', fullPage: true });
    await dialog.getByRole('button', { name: /^Add 1 item for 31,25\sKč/ }).click();
    await expect(guest.locator('dialog[open]')).toHaveCount(0);
    await expect(guest.locator('.receipt-card')).toHaveCount(3);
    expect(rows('SELECT payer_id,kind,amount FROM expenses WHERE receipt_id=?', draft.id)).toEqual([
      { payer_id: guestId, kind: 'product', amount: 3125 }
    ]);
    expect(rows('SELECT uploader_id FROM receipts WHERE id=?', draft.id)).toEqual([
      { uploader_id: guestId }
    ]);
    expect(rows('SELECT * FROM receipt_drafts WHERE id=?', ownerDraft.id)).toHaveLength(0);
  } finally {
    await guestContext.close();
  }
});

test('five receipt scans run in parallel and the total includes every receipt', async ({
  page
}) => {
  await start(page, 'Parallel scanner owner');
  const before = calls().length;
  const dialog = page.locator('dialog[open]');
  await dialog
    .locator('input[type=file]')
    .setInputFiles(
      await Promise.all(
        Array.from({ length: 6 }, (_, index) => receiptImage(page, `parallel-${index}`))
      )
    );
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.locator('.receipt-scan')).toHaveCount(5);
  const scan = dialog.locator('.receipt-scan').first();
  const preview = dialog.locator('.receipt-selection-card').first().locator('.receipt-preview');
  const scanBox = await scan.boundingBox(),
    previewBox = await preview.boundingBox();
  expect(scanBox!.width).toBeCloseTo(previewBox!.width, 0);
  expect(scanBox!.height).toBeCloseTo(previewBox!.height, 0);
  const band = scan.locator('.receipt-scan-band');
  expect(await band.evaluate((el) => getComputedStyle(el).animationName)).toMatch(/receipt-sweep$/);
  await expect
    .poll(() => band.evaluate((el) => el.getBoundingClientRect().bottom))
    .toBeGreaterThan(scanBox!.y + scanBox!.height * 0.3);
  await page.screenshot({ path: '.test-data/receipt-work/full-image-scan.png', fullPage: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await band.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  await expect(dialog.getByRole('heading', { name: 'Review receipts', exact: true })).toBeVisible();
  expect(calls()).toHaveLength(before + 6);
  expect(JSON.parse(readFileSync(join(directory(), 'provider-stats.json'), 'utf8'))).toEqual({
    activeScans: 0,
    maximumScans: 5
  });
  await expect(dialog.getByRole('button', { name: /^Add 6 items for/ })).toHaveText(
    /Add 6 items for 187,50\sKč/
  );
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('receipt cards, expense previews and modal padding use the simplified presentation', async ({
  page
}) => {
  const tripPath = await start(page, 'Receipt display');
  const tripId = tripPath.split('/').at(-1)!;
  const dialog = page.locator('dialog[open]');
  await dialog
    .locator('input[type=file]')
    .setInputFiles(await receiptImage(page, 'long-original-filename'));
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Review receipt', exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Receipt name')).toHaveCount(0);
  await expect(dialog.locator('.review-product').getByRole('textbox')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Edit item', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Remove item', exact: true })).toBeVisible();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 1050 });
    const layout = await dialog.evaluate((el) => ({
      fits: el.scrollWidth <= el.clientWidth,
      total: el.querySelector('.summary-total')!.getBoundingClientRect().width > 0,
      preview: el.querySelector('.receipt-preview')!.getBoundingClientRect().width > 0
    }));
    expect(layout).toEqual({ fits: true, total: true, preview: true });
    await page.screenshot({
      path: `.test-data/receipt-work/compact-review-${width}.png`,
      fullPage: true
    });
  }

  await dialog.getByRole('button', { name: /^Add 1 item for/ }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  const receipt = rows('SELECT * FROM receipts WHERE trip_id=?', tripId)[0];
  const uploader = rows('SELECT name FROM members WHERE id=?', receipt.uploader_id)[0];
  expect(receipt.merchant).toBe(`${uploader.name} 1`);
  expect(receipt.sequence).toBe(1);
  expect(
    rows('SELECT name FROM tags WHERE trip_id=? AND name=?', tripId, receipt.merchant)
  ).toHaveLength(1);
  const card = page.locator('.receipt-card');
  await expect(card.locator('h3')).toHaveCount(0);
  await expect(card).not.toContainText('long-original-filename');
  await expect(card.locator('.receipt-summary-total')).toHaveText(/^31,25/);
  await expect(card.locator('.receipt-card-bottom')).not.toContainText('31,25');
  const presentation = await card.evaluate((el) => {
    const preview = getComputedStyle(el.querySelector('.receipt-preview')!);
    const badges = [...el.querySelectorAll('.receipt-card-summary > *')].map((badge) =>
      getComputedStyle(badge)
    );
    return {
      previewCorners: [preview.borderBottomLeftRadius, preview.borderBottomRightRadius],
      topCorners: badges.flatMap((badge) => [
        badge.borderTopLeftRadius,
        badge.borderTopRightRadius
      ]),
      backgrounds: [preview.backgroundColor, ...badges.map((badge) => badge.backgroundColor)]
    };
  });
  expect(presentation.previewCorners).toEqual(['0px', '0px']);
  expect(new Set(presentation.topCorners)).toEqual(new Set(['0px']));
  expect(new Set(presentation.backgrounds).size).toBe(1);
  const footerLayout = await card.evaluate((el) => {
    const paper = el.querySelector<HTMLElement>('.joined-receipt-paper')!;
    const author = el.querySelector<HTMLElement>('.receipt-author')!;
    const bubble = author.querySelector<HTMLElement>('.name-bubble')!;
    const textRange = document.createRange();
    textRange.selectNodeContents(author.firstChild!);
    const textRect = textRange.getBoundingClientRect();
    const bubbleRect = bubble.getBoundingClientRect();
    const orig = el.querySelector<HTMLElement>('.receipt-card-bottom > a.text-btn')!;
    const viewBtn = el.querySelector<HTMLElement>('.receipt-items-link')!;
    const delBtn = el.querySelector<HTMLElement>('.receipt-card-icons .danger')!;
    const paperRect = paper.getBoundingClientRect();
    const origRect = orig.getBoundingClientRect();
    const viewRect = viewBtn.getBoundingClientRect();
    const delRect = delBtn.getBoundingClientRect();
    const midY = (r: DOMRect) => r.top + r.height / 2;
    return {
      authorAlignmentDiff: Math.abs(midY(textRect) - midY(bubbleRect)),
      viewHeight: viewRect.height,
      rowMidYSpread:
        Math.max(midY(origRect), midY(viewRect), midY(delRect)) -
        Math.min(midY(origRect), midY(viewRect), midY(delRect)),
      fitsPaperWidth: delRect.right <= paperRect.right + 1 && origRect.left >= paperRect.left - 1
    };
  });
  expect(footerLayout.authorAlignmentDiff).toBeLessThanOrEqual(3);
  expect(footerLayout.viewHeight).toBeLessThanOrEqual(36);
  expect(footerLayout.rowMidYSpread).toBeLessThanOrEqual(3);
  expect(footerLayout.fitsPaperWidth).toBe(true);
  await page.screenshot({
    path: '.test-data/receipt-work/receipt-card-desktop.png',
    fullPage: true
  });
  await page.setViewportSize({ width: 390, height: 1050 });
  await page.screenshot({
    path: '.test-data/receipt-work/receipt-card-mobile.png',
    fullPage: true
  });
  await card.getByRole('button', { name: 'View items', exact: true }).click();
  await expect(dialog.locator('.receipt-detail-item')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Expenses', exact: true }).first().click();
  const row = page.locator('.expense-row').filter({ hasText: 'Scanned coffee' });
  await expect(row).toHaveCount(1);
  await expect(row.locator('.with-receipt')).toHaveText('With receipt');
  await expect(row.locator('.expense-meta')).not.toContainText(receipt.merchant);
  await row.locator('.with-receipt').click();
  await expect(dialog.locator('.expense-receipt-preview')).toBeVisible();
  await dialog.click({ position: { x: 10, y: 70 } });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole('button', { name: `Enlarge receipt ${receipt.merchant}`, exact: true })
    .click();
  const viewer = page.locator('dialog[open]').last();
  await expect(page.locator('dialog[open]')).toHaveCount(2);
  await viewer.locator('img').click();
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Next image' })).toHaveCount(0);
  await viewer.click({ position: { x: 1, y: 1 } });
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await page.screenshot({
    path: '.test-data/receipt-work/expense-receipt-preview.png',
    fullPage: true
  });
  await page.mouse.click(4, 4);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('group receipts, edit through the shared popup, and confirm deletion as a trip member', async ({
  page,
  browser
}) => {
  const tripPath = await start(page, 'Grouping owner');
  const tripId = tripPath.split('/').at(-1)!;
  const baselineExpenses = rows('SELECT id,title FROM expenses WHERE trip_id=?', tripId);
  const dialog = page.locator('dialog[open]');
  await dialog.locator('input[type=file]').setInputFiles(await receiptImage(page, 'grouped'));
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Review receipt', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Add item', exact: true }).click();
  const added = dialog.locator('.review-product').last();
  await added.getByLabel('Item name', { exact: true }).fill('Receipt bread');
  await added.getByLabel('Item amount', { exact: true }).fill('2');
  await added.getByRole('button', { name: 'CZK', exact: true }).click();
  await dialog.getByRole('button', { name: /^Add 2 items for/ }).click();
  await expect(dialog).toHaveCount(0);
  const receipt = rows('SELECT * FROM receipts WHERE trip_id=?', tripId)[0];
  const items = rows('SELECT * FROM expenses WHERE receipt_id=? ORDER BY rowid', receipt.id);
  const owner = rows('SELECT * FROM members WHERE id=?', receipt.uploader_id)[0];
  expect(
    (
      await page.request.post(`${tripPath}?/expense`, {
        form: {
          title: 'Separate expense',
          amount: '5',
          payer: owner.id,
          kind: 'other',
          date: '2026-11-11'
        }
      })
    ).ok()
  ).toBe(true);
  expect(
    (
      await page.request.post(`${tripPath}?/choice`, {
        form: {
          expense: items[0].id,
          mode: 'extra',
          extra: '1',
          currency: 'CZK'
        }
      })
    ).ok()
  ).toBe(true);
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await selectTripTab(page, 'Expenses');
  await expect(page.locator('.expense-row')).toHaveCount(baselineExpenses.length + 3);
  const toggle = page.getByRole('checkbox', { name: 'Group receipts', exact: true });
  await toggle.check();
  await expect(page.locator('.expense-row')).toHaveCount(baselineExpenses.length + 2);
  const grouped = page.locator('.expense-row').filter({ hasText: `${owner.name}: 2 items` });
  await expect(grouped.locator('.expense-total')).toHaveText(/^33,25/);
  await expect(page.locator('.expense-row').filter({ hasText: 'Separate expense' })).toHaveCount(1);
  // A matching product finds its whole receipt, including all its items and total.
  await page.getByLabel('Search expenses', { exact: true }).fill('Receipt bread');
  await expect(page.locator('.expense-row')).toHaveCount(1);
  await expect(grouped.locator('.expense-total')).toHaveText(/^33,25/);
  await page.getByLabel('Search expenses', { exact: true }).fill('');
  await page.screenshot({
    path: '.test-data/receipt-work/grouped-expenses-desktop.png',
    fullPage: true
  });
  await grouped.click();
  await expect(
    dialog.getByRole('heading', { name: `${owner.name}: 2 items`, exact: true })
  ).toBeVisible();
  await expect(dialog.locator('.receipt-detail-item')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Edit Receipt bread', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Edit expense', exact: true })).toBeVisible();
  await dialog.getByLabel('Name', { exact: true }).fill('Updated bread');
  await dialog.getByLabel('Amount · CZK', { exact: true }).fill('3');
  await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(
    dialog.getByRole('heading', { name: `${owner.name}: 2 items`, exact: true })
  ).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Edit Updated bread', exact: true })
  ).toBeVisible();
  await expect(dialog.locator('.receipt-summary-total')).toHaveText(/^34,25/);
  await dialog.locator('.receipt-item-open').filter({ hasText: 'Updated bread' }).click();
  await expect(dialog.getByRole('heading', { name: 'Updated bread', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(
    dialog.getByRole('heading', { name: `${owner.name}: 2 items`, exact: true })
  ).toBeVisible();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 1050 });
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(
      await dialog.evaluate(
        (el) =>
          el.querySelector('.receipt-summary-total')!.getBoundingClientRect().width <
          el.querySelector('.receipt-preview')!.getBoundingClientRect().width * 0.6
      )
    ).toBe(true);
    await expect(dialog.locator('.receipt-detail-item form button')).toHaveCount(2);
    await page.screenshot({
      path: `.test-data/receipt-work/receipt-popup-${width}.png`,
      fullPage: true
    });
  }
  await dialog.getByRole('button', { name: 'Delete Updated bread', exact: true }).click();
  await expect(
    dialog.getByRole('heading', { name: `${owner.name}: 1 items`, exact: true })
  ).toBeVisible();
  await expect(dialog.locator('.receipt-detail-item')).toHaveCount(1);
  await expect(dialog.locator('.receipt-summary-total')).toHaveText(/^31,25/);
  await expect(grouped).toHaveCount(0);
  expect(rows('SELECT id FROM expenses WHERE receipt_id=?', receipt.id)).toHaveLength(1);
  await dialog
    .getByRole('button', { name: `Delete receipt ${receipt.merchant}`, exact: true })
    .click();
  await expect(
    dialog.getByText('Delete this receipt and its 1 item?', { exact: true })
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog.locator('.receipt-detail-item')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await toggle.uncheck();
  await expect(page.locator('.expense-row')).toHaveCount(baselineExpenses.length + 2);
  await page.getByRole('button', { name: 'Receipts', exact: true }).first().click();
  const card = page.locator('.receipt-card');
  await card.getByRole('button', { name: `Open receipt ${receipt.merchant}`, exact: true }).click();
  await expect(dialog.locator('.receipt-detail-item')).toHaveCount(1);
  await expect(
    dialog.getByRole('button', { name: 'Edit Scanned coffee', exact: true })
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await card
    .getByRole('button', { name: `Delete receipt ${receipt.merchant}`, exact: true })
    .click();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(card).toHaveCount(1);
  expect(existsSync(join(directory(), 'receipts', receipt.id))).toBe(true);

  const guestContext = await browser.newContext();
  try {
    const guest = await guestContext.newPage();
    await login(guest, 'Grouping guest');
    expect(
      (
        await guest.request.post(`${tripPath}?/deleteReceipt`, { form: { id: receipt.id } })
      ).status()
    ).toBe(403);
    await createFixtureTrip(guest);
    const otherTrip = new URL(guest.url()).pathname;
    expect(
      (
        await guest.request.post(`${otherTrip}?/deleteReceipt`, { form: { id: receipt.id } })
      ).status()
    ).toBe(400);
    expect(rows('SELECT id FROM receipts WHERE id=?', receipt.id)).toHaveLength(1);
    expect(existsSync(join(directory(), 'receipts', receipt.id))).toBe(true);
    await page.request.post(`${tripPath}?/member`, { form: { name: 'Grouping guest' } });
    await guest.goto(tripPath);
    await expect(guest.locator('html[data-hydrated=true]')).toHaveCount(1);
    await guest.getByRole('button', { name: 'Receipts', exact: true }).first().click();
    const guestCard = guest.locator('.receipt-card');
    await guestCard
      .getByRole('button', { name: `Delete receipt ${receipt.merchant}`, exact: true })
      .click();
    await guest
      .locator('dialog[open]')
      .getByRole('button', { name: 'Delete receipt', exact: true })
      .click();
    await expect(guest.locator('dialog[open]')).toHaveCount(0);
    await expect(guestCard).toHaveCount(0);
    expect(rows('SELECT id FROM receipts WHERE id=?', receipt.id)).toHaveLength(0);
    expect(rows('SELECT id FROM expenses WHERE receipt_id=?', receipt.id)).toHaveLength(0);
    for (const item of items) {
      expect(rows('SELECT * FROM choices WHERE expense_id=?', item.id)).toHaveLength(0);
      expect(rows('SELECT * FROM expense_tags WHERE expense_id=?', item.id)).toHaveLength(0);
      expect(rows('SELECT * FROM expense_members WHERE expense_id=?', item.id)).toHaveLength(0);
    }
    expect(
      rows('SELECT name FROM tags WHERE trip_id=? AND name=?', tripId, receipt.merchant)
    ).toHaveLength(0);
    const remaining = rows('SELECT id,title FROM expenses WHERE trip_id=?', tripId);
    expect(remaining).toHaveLength(baselineExpenses.length + 1);
    expect(remaining).toEqual(expect.arrayContaining(baselineExpenses));
    expect(remaining.filter((item) => item.title === 'Separate expense')).toHaveLength(1);
    expect(existsSync(join(directory(), 'receipts', receipt.id))).toBe(false);
    expect((await guest.request.get(`${tripPath}/receipt/${receipt.id}`)).status()).toBe(404);
  } finally {
    await guestContext.close();
  }
});

test('receipt Share with combines people and tags at receipt and item level and survives editing', async ({
  page
}) => {
  const tripPath = await start(page, 'Receipt mixed share');
  const tripId = tripPath.split('/').at(-1)!;
  const dialog = page.locator('dialog[open]');
  await dialog.locator('input[type=file]').setInputFiles(await receiptImage(page, 'unknown'));
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Review receipt', exact: true })).toBeVisible();
  const card = dialog.locator('.review-split');
  const common = card.locator('.review-controls');
  const people = rows('SELECT id,name FROM members WHERE trip_id=? ORDER BY rowid', tripId);
  const groceries = rows('SELECT id FROM tags WHERE trip_id=? AND name=?', tripId, 'Groceries')[0];
  const jamie = people.find((person) => person.name === 'Jamie')!;
  const commonShareBtn = common.getByRole('button', { name: 'Share with', exact: true });
  await commonShareBtn.click();
  await common.getByRole('option', { name: 'Everyone', exact: true }).click();
  const chooser = common.getByRole('combobox', { name: 'Share with', exact: true });
  await expect(common.getByRole('option', { name: 'Groceries', exact: true })).toBeVisible();
  const optionNames = await common.getByRole('option').allTextContents();
  expect(optionNames.findIndex((name) => name.includes('Groceries'))).toBeLessThan(
    optionNames.findIndex((name) => name.includes('Jamie'))
  );
  await page.screenshot({ path: '.test-data/receipt-options-tags-first.png', fullPage: true });
  await chooser.fill('Groceries');
  await chooser.press('ArrowDown');
  await chooser.press('Enter');
  await chooser.press('Escape');
  await expect(commonShareBtn).toContainText('Groceries');
  const item = card.locator('.review-product');
  await item.getByRole('button', { name: 'Edit item', exact: true }).click();
  const itemShareBtn = item.getByRole('button', { name: 'Share with', exact: true });
  await itemShareBtn.click();
  const itemChooser = item.getByRole('combobox', { name: 'Share with', exact: true });
  await itemChooser.fill('Jamie');
  await itemChooser.press('ArrowDown');
  await itemChooser.press('Enter');
  await itemChooser.press('Escape');
  await expect(itemShareBtn).toContainText('Groceries, Jamie');
  await expect(item.locator('.override-badge')).toHaveText('Groceries, Jamie');
  const draft = rows('SELECT id FROM receipt_drafts WHERE trip_id=?', tripId)[0];
  expect(
    (
      await page.request.post(`${tripPath}?/importReceipts`, {
        form: {
          receipts: JSON.stringify([
            {
              draft: draft.id,
              date: '2026-11-11',
              members: [],
              tag_ids: ['foreign-tag'],
              items: [{ title: 'Invalid', amount: '1', currency: 'CZK' }]
            }
          ])
        }
      })
    ).status()
  ).toBe(400);
  await dialog.getByRole('button', { name: /^Add 1 item for/ }).click();
  await expect(dialog).toHaveCount(0);
  const saved = rows('SELECT * FROM expenses WHERE receipt_id=?', draft.id)[0];
  expect(saved.share_explicit).toBe(1);
  expect(rows('SELECT member_id FROM expense_members WHERE expense_id=?', saved.id)).toEqual([
    { member_id: jamie.id }
  ]);
  expect(rows('SELECT tag_id FROM expense_tags WHERE expense_id=?', saved.id)).toEqual([
    { tag_id: groceries.id }
  ]);
  await page.getByRole('button', { name: 'Expenses', exact: true }).first().click();
  const row = page.locator('.expense-row').filter({ hasText: 'Scanned coffee' });
  await row.click();
  for (const person of people)
    await expect(
      dialog.locator('.split-person').filter({ hasText: person.name }).locator('strong')
    ).toHaveText(/^0,(31|32)/);
  await dialog.getByRole('button', { name: 'Edit expense', exact: true }).click();
  await expect(dialog.locator('.selected-people .name-bubble')).toHaveText('Jamie');
  await expect(dialog.locator('.selected-people .tag-pill')).toHaveText('Groceries');
  await dialog.getByRole('button', { name: 'Share with', exact: true }).click();
  await dialog
    .locator('.people-options.open')
    .getByRole('checkbox', { name: 'Jamie', exact: true })
    .uncheck();
  await dialog.getByRole('button', { name: 'Share with', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  await row.click();
  for (const person of people)
    await expect(
      dialog.locator('.split-person').filter({ hasText: person.name }).locator('strong')
    ).toHaveText(/^0,(31|32)/);
});

test('deleting a legacy receipt after viewing an item never recalculates the deleted item', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const tripPath = await start(page, 'Legacy deletion');
  const tripId = tripPath.split('/').at(-1)!;
  const dialog = page.locator('dialog[open]');
  await dialog.locator('input[type=file]').setInputFiles(await receiptImage(page, 'unknown'));
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Review receipt', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: /^Add 1 item for/ }).click();
  await expect(dialog).toHaveCount(0);
  const receipt = rows('SELECT * FROM receipts WHERE trip_id=?', tripId)[0];
  const item = rows('SELECT * FROM expenses WHERE receipt_id=?', receipt.id)[0];
  // Older receipt items derive their participants from the generated tag.
  const fixture = new Database(join(directory(), 'housik.sqlite'));
  try {
    fixture.transaction(() => {
      fixture.prepare('UPDATE expenses SET share_explicit=0 WHERE id=?').run(item.id);
      fixture.prepare('DELETE FROM expense_members WHERE expense_id=?').run(item.id);
      fixture.prepare('INSERT OR IGNORE INTO expense_tags VALUES(?,?)').run(item.id, item.tag_id);
    })();
  } finally {
    fixture.close();
  }
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Receipts', exact: true }).first().click();
  await page.getByRole('button', { name: `Open receipt ${receipt.merchant}`, exact: true }).click();
  await dialog.locator('.receipt-item-open').click();
  await expect(dialog.getByRole('heading', { name: 'Shares', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog.locator('.receipt-detail-item')).toHaveCount(1);
  await dialog
    .getByRole('button', { name: `Delete receipt ${receipt.merchant}`, exact: true })
    .click();
  await dialog.getByRole('button', { name: 'Delete receipt', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'No receipts', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
  expect(rows('SELECT id FROM receipts WHERE id=?', receipt.id)).toHaveLength(0);
  expect(rows('SELECT id FROM expenses WHERE id=?', item.id)).toHaveLength(0);
  expect(rows('SELECT id FROM tags WHERE id=?', item.tag_id)).toHaveLength(0);
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'No receipts', exact: true })).toBeVisible();
});

test('scanned receipts show translated name, original line, and product photo with removal', async ({
  page
}) => {
  await start(page, 'Enriched receipts');
  const dialog = page.locator('dialog[open]');
  await dialog.locator('input[type=file]').setInputFiles(await receiptImage(page, 'enriched'));
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Review receipt', exact: true })).toBeVisible();
  await expect(dialog.locator('.review-item-name')).toHaveText('Scanned coffee');
  await expect(dialog.locator('.review-item-orig')).toHaveText('Káva zrnková 250g');
  const reviewImg = dialog.locator('.review-item-open .expense-thumb img');
  await expect(reviewImg).toBeVisible();
  expect(await reviewImg.evaluate((img: HTMLImageElement) => img.naturalWidth > 0)).toBe(true);

  await dialog.getByRole('button', { name: /^Add 1 item for/ }).click();
  await expect(dialog).toHaveCount(0);

  await selectTripTab(page, 'Expenses');
  const row = page.locator('.expense-row').first();
  await expect(row).toContainText('Scanned coffee');
  await expect(row.locator('.expense-orig')).toHaveText('Káva zrnková 250g');
  const rowImg = row.locator('.expense-thumb img');
  await expect(rowImg).toBeVisible();
  expect(await rowImg.evaluate((img: HTMLImageElement) => img.naturalWidth > 0)).toBe(true);

  await page.getByLabel('Search expenses').fill('zrnková');
  await expect(page.locator('.expense-row')).toHaveCount(1);
  await page.getByLabel('Search expenses').fill('');

  await row.click();
  await expect(dialog.locator('.detail-orig')).toHaveText('Káva zrnková 250g');
  const detailImg = dialog.locator('.detail-thumb-col .expense-thumb img');
  await expect(detailImg).toBeVisible();
  expect(await detailImg.evaluate((img: HTMLImageElement) => img.naturalWidth > 0)).toBe(true);

  await dialog.getByRole('button', { name: 'Remove photo', exact: true }).click();
  await expect(dialog.locator('.detail-thumb-col')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('.expense-row .expense-thumb')).toHaveCount(0);
});

test('choosing who paid works per receipt, validates payer on server, and updates balances and displays', async ({
  page
}) => {
  const tripPath = await start(page, 'Payer owner');
  const tripId = tripPath.split('/').at(-1)!;
  const people = rows('SELECT id,name FROM members WHERE trip_id=? ORDER BY rowid', tripId);
  const owner = people.find((person) => person.name === 'Payer owner')!;
  const jamie = people.find((person) => person.name === 'Jamie')!;
  const sam = people.find((person) => person.name === 'Sam')!;
  const baselineSpent = (memberId: string) =>
    rows(
      'SELECT COALESCE(SUM(amount),0) AS total FROM expenses WHERE trip_id=? AND payer_id=?',
      tripId,
      memberId
    )[0].total as number;
  const ownerSpentBefore = baselineSpent(owner.id);
  const jamieSpentBefore = baselineSpent(jamie.id);
  const samSpentBefore = baselineSpent(sam.id);

  const dialog = page.locator('dialog[open]');
  const selectPayer = dialog.getByRole('combobox', { name: 'Paid by', exact: true });
  await expect(selectPayer).toHaveText('Payer owner');

  const files = await Promise.all(['payer-a', 'payer-b'].map((name) => receiptImage(page, name)));
  await dialog.locator('input[type=file]').setInputFiles(files);
  await selectPayer.click();
  await page.getByRole('option', { name: 'Jamie', exact: true }).click();
  await expect(selectPayer).toHaveText('Jamie');
  await page.screenshot({
    path: '.test-data/receipt-work/payer-select-desktop.png',
    fullPage: true
  });

  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Review receipts', exact: true })).toBeVisible();

  const reviewPayer = dialog.getByRole('combobox', { name: 'Paid by', exact: true });
  await expect(reviewPayer).toHaveText('Jamie');

  await dialog.getByRole('tab').nth(1).click();
  await expect(reviewPayer).toHaveText('Jamie');
  await reviewPayer.click();
  await page.getByRole('option', { name: 'Sam', exact: true }).click();
  await expect(reviewPayer).toHaveText('Sam');

  await dialog.getByRole('tab').nth(0).click();
  await expect(reviewPayer).toHaveText('Jamie');

  await page.request.post('/?/create', {
    form: { trip: 'Foreign payer trip', start: '2026-11-20', departure: '2026-11-23' }
  });
  const foreignTripId = rows('SELECT id FROM trips WHERE name=?', 'Foreign payer trip')[0].id;
  const foreignMemberId = rows('SELECT id FROM members WHERE trip_id=? LIMIT 1', foreignTripId)[0]
    .id;
  const drafts = rows(
    'SELECT id,filename FROM receipt_drafts WHERE trip_id=? ORDER BY filename',
    tripId
  );
  expect(drafts).toHaveLength(2);
  for (const invalidPayer of ['', 'missing-member', foreignMemberId, 123]) {
    const response = await page.request.post(`${tripPath}?/importReceipts`, {
      form: {
        receipts: JSON.stringify([
          {
            draft: drafts[0].id,
            payer: invalidPayer,
            date: '2026-11-11',
            members: [jamie.id],
            items: [{ title: 'Invalid payer item', amount: '1', currency: 'CZK' }]
          }
        ])
      }
    });
    expect(response.status()).toBe(400);
  }
  expect(rows('SELECT * FROM receipts WHERE trip_id=?', tripId)).toHaveLength(0);

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1050 });
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.screenshot({
    path: '.test-data/receipt-work/payer-review-desktop.png',
    fullPage: true
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: '.test-data/receipt-work/payer-review-mobile.png',
    fullPage: true
  });

  await dialog.getByRole('button', { name: /^Add 2 items for/ }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  const savedReceipts = rows(
    'SELECT id,filename,uploader_id,merchant FROM receipts WHERE trip_id=? ORDER BY filename',
    tripId
  );
  expect(savedReceipts).toEqual([
    { id: drafts[0].id, filename: 'payer-a.png', uploader_id: jamie.id, merchant: 'Jamie 1' },
    { id: drafts[1].id, filename: 'payer-b.png', uploader_id: sam.id, merchant: 'Sam 1' }
  ]);
  expect(rows('SELECT payer_id,amount FROM expenses WHERE receipt_id=?', drafts[0].id)).toEqual([
    { payer_id: jamie.id, amount: 3125 }
  ]);
  expect(rows('SELECT payer_id,amount FROM expenses WHERE receipt_id=?', drafts[1].id)).toEqual([
    { payer_id: sam.id, amount: 3125 }
  ]);

  expect(baselineSpent(owner.id)).toBe(ownerSpentBefore);
  expect(baselineSpent(jamie.id)).toBe(jamieSpentBefore + 3125);
  expect(baselineSpent(sam.id)).toBe(samSpentBefore + 3125);

  await page.setViewportSize({ width: 1440, height: 1050 });
  await expect(page.locator('.receipt-card .receipt-author')).toHaveCount(2);
  await expect(
    page.locator('.receipt-card .receipt-author').filter({ hasText: 'Paid by Jamie' })
  ).toHaveCount(1);
  await expect(
    page.locator('.receipt-card .receipt-author').filter({ hasText: 'Paid by Sam' })
  ).toHaveCount(1);
  await page.screenshot({
    path: '.test-data/receipt-work/payer-cards-desktop.png',
    fullPage: true
  });

  await page.getByRole('button', { name: 'Open receipt Jamie 1', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Jamie: 1 items', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

  await selectTripTab(page, 'Expenses');
  const receiptRows = page.locator('.expense-row').filter({ hasText: 'Scanned coffee' });
  await expect(receiptRows).toHaveCount(2);
  await expect(receiptRows.locator('.paid-by').filter({ hasText: 'Jamie' })).toHaveCount(1);
  await expect(receiptRows.locator('.paid-by').filter({ hasText: 'Sam' })).toHaveCount(1);

  await page.getByRole('checkbox', { name: 'Group receipts', exact: true }).check();
  await expect(
    page.locator('.expense-row').filter({ hasText: 'Jamie: 1 items' }).locator('.paid-by')
  ).toHaveText('Jamie');
  await expect(
    page.locator('.expense-row').filter({ hasText: 'Sam: 1 items' }).locator('.paid-by')
  ).toHaveText('Sam');

  await selectTripTab(page, 'People');
  await expect(page.locator(`[data-person-id="${owner.id}"] .person-details`)).toContainText(
    'Purchases paid0,00'
  );
  await expect(page.locator(`[data-person-id="${jamie.id}"] .person-details`)).toContainText(
    'Purchases paid31,25'
  );
  await expect(page.locator(`[data-person-id="${sam.id}"] .person-details`)).toContainText(
    'Purchases paid31,25'
  );
});
