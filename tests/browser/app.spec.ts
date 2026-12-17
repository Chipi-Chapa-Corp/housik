import {
  createFixtureTrip,
  loginWithTelegram,
  selectTripTab,
  selectPaymentMember
} from './fixtures';
import { test, expect, type Page } from '@playwright/test';
import { exercisePlacePhotos, placePhotoFixture } from './place-photos';
const owner = 'Álex Novák! +'.padEnd(20, '!'),
  guest = 'Jamie O’Neil & Co.';
async function login(page: Page, name: string, telegramId?: string) {
  await loginWithTelegram(page, name, { telegramId });
  await expect(page.locator('.trips-home')).toBeVisible();
  await expect(page.locator('.home-shell .brand')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Trips', exact: true })).toHaveCount(0);
}
async function close(page: Page) {
  await page.locator('dialog[open]').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}
test('complete trip lifecycle, receipts, exact shares and guest authorization', async ({
  page,
  browser
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/signin-desktop.png', fullPage: true });
  await login(page, owner);
  const cookies = await page.context().cookies();
  expect(cookies.find((c) => c.name === 'housik')?.httpOnly).toBe(true);
  expect(cookies.find((c) => c.name === 'housik')?.expires).toBeGreaterThan(
    Date.now() / 1000 + 300 * 86400
  );
  await page.getByRole('button', { name: 'New trip', exact: true }).click();
  let dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Trip name').fill('Mountain weekend');
  await dialog.getByLabel('House / place').fill('The Pine House · Šumava');
  await dialog.getByLabel('Posting link').fill('https://listings.example.com/pine-house');
  await dialog.getByLabel('Location link').fill('https://maps.example.com/pine-house');
  await dialog.getByLabel('Arrival').fill('2026-11-20');
  await expect(dialog.getByLabel('Nights', { exact: true })).toHaveCount(0);
  await dialog.getByLabel('Departure').fill('2026-11-23');
  await page.screenshot({ path: 'test-results/trip-dates.png', fullPage: true });
  await dialog.getByRole('button', { name: 'Create trip' }).click();
  await expect(page).toHaveURL(/\/trip\//);
  const tripUrl = page.url();
  const tripPath = new URL(tripUrl).pathname;
  await expect(page.getByRole('heading', { name: 'Mountain weekend' })).toBeVisible();
  await expect(
    page.locator('.trip-title-row').getByRole('button', { name: 'Trip settings' })
  ).toBeVisible();
  await expect(page.locator('.trip-meta-row .name-bubble').first()).toBeVisible();
  await expect(page.locator('.trip-meta-row .name-bubble').first()).toHaveText(owner);
  const avatar = page.locator('.trip-meta-row .name-bubble .name-avatar').first();
  await expect(avatar).toBeVisible();
  const avatarSrc = await avatar.getAttribute('src');
  expect(avatarSrc).toMatch(/^\/avatar\/.+\?v=[a-f0-9]{12}$/);
  await expect
    .poll(() =>
      avatar.evaluate(
        (img: HTMLImageElement) =>
          img.complete && img.naturalWidth === 96 && img.naturalHeight === 96
      )
    )
    .toBe(true);
  const anonymousContext = await browser.newContext();
  try {
    expect((await anonymousContext.request.get(avatarSrc!)).status()).toBe(401);
  } finally {
    await anonymousContext.close();
  }
  await expect(page.locator('.avatar')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'The Pine House · Šumava' })).toHaveAttribute(
    'href',
    'https://listings.example.com/pine-house'
  );
  await expect(page.getByRole('link', { name: 'Location link' })).toHaveAttribute(
    'href',
    'https://maps.example.com/pine-house'
  );
  const detailRows = page.locator('.trip-detail');
  await expect(detailRows).toHaveCount(3);
  for (let i = 0; i < 3; i++) await expect(detailRows.nth(i)).toBeVisible();
  await page.getByRole('button', { name: 'Trip settings' }).click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  await expect(page.locator('dialog[open]').getByLabel('Departure')).toHaveValue('2026-11-23');
  await expect(page.locator('dialog[open]').getByLabel('Nights', { exact: true })).toHaveCount(0);
  await expect(page.locator('dialog[open]').getByLabel('Posting link')).toHaveValue(
    'https://listings.example.com/pine-house'
  );
  await expect(page.locator('dialog[open]').getByLabel('Location link')).toHaveValue(
    'https://maps.example.com/pine-house'
  );
  await page
    .locator('dialog[open]')
    .getByLabel('Posting link')
    .fill('https://listings.example.com/cabin');
  await page
    .locator('dialog[open]')
    .getByLabel('Location link')
    .fill('https://www.google.com/maps/place/Cabin/@50.0755,14.4378,17z');
  await page.locator('dialog[open]').getByLabel('Text address').fill('Šumavská 12, Sušice');
  await page.locator('dialog[open]').getByRole('button', { name: 'Save trip' }).click();
  await expect(page.getByRole('link', { name: 'The Pine House · Šumava' })).toHaveAttribute(
    'href',
    'https://listings.example.com/cabin'
  );
  await expect(
    page.getByRole('link', { name: 'Google Maps (Šumavská 12, Sušice)' })
  ).toHaveAttribute('href', 'https://www.google.com/maps/place/Cabin/@50.0755,14.4378,17z');
  await expect(page.getByRole('link', { name: 'Mapy.cz', exact: true })).toHaveAttribute(
    'href',
    'https://mapy.com/fnc/v1/showmap?center=14.4378,50.0755&zoom=17&marker=true'
  );
  await page.screenshot({ path: 'test-results/trip-location-details.png', fullPage: true });
  await page.getByRole('button', { name: 'Trip settings' }).click();
  await page
    .locator('dialog[open]')
    .getByLabel('Location link')
    .fill('https://mapy.cz/turisticka?x=14.4378&y=50.0755&z=16');
  await page.locator('dialog[open]').getByRole('button', { name: 'Save trip' }).click();
  await expect(page.getByRole('link', { name: 'Mapy.cz (Šumavská 12, Sušice)' })).toHaveAttribute(
    'href',
    'https://mapy.cz/turisticka?x=14.4378&y=50.0755&z=16'
  );
  await expect(page.getByRole('link', { name: 'Google Maps', exact: true })).toHaveAttribute(
    'href',
    'https://www.google.com/maps/search/?api=1&query=50.0755%2C14.4378'
  );
  await page.getByRole('button', { name: 'Trip settings' }).click();
  await page
    .locator('dialog[open]')
    .getByLabel('Location link')
    .fill('https://maps.example.com/cabin');
  await page.locator('dialog[open]').getByRole('button', { name: 'Save trip' }).click();
  await expect(page.getByRole('link', { name: 'Šumavská 12, Sušice' })).toHaveAttribute(
    'href',
    'https://maps.example.com/cabin'
  );
  await expect(page.getByRole('link', { name: 'Location link' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Trip settings' }).click();
  await page.locator('dialog[open]').getByLabel('Location link').fill('');
  await page.locator('dialog[open]').getByRole('button', { name: 'Save trip' }).click();
  await expect(page.locator('.trip-detail').nth(2)).toContainText('Šumavská 12, Sušice');
  await expect(page.locator('.trip-detail').nth(2).locator('a')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'People', exact: true }).first().click();
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  dialog = page.locator('dialog[open]');
  const tooLongInvite = await page.request.post(`${tripPath}?/member`, {
    form: { name: 'a'.repeat(21) }
  });
  expect(tooLongInvite.status()).toBe(400);
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveAttribute('maxlength', '20');
  await close(page);
  const guestContext = await browser.newContext();
  const gp = await guestContext.newPage();
  await login(gp, guest);
  await gp.goto(tripUrl);
  await gp.getByRole('button', { name: 'Join trip', exact: true }).click();
  await expect(gp).toHaveURL(tripUrl);
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Expenses', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  dialog = page.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Stay', exact: true }).click();
  const ownerMember = await dialog.locator('select[name=payer]').inputValue();
  await expect(dialog.locator('.selected-people')).toContainText('Everyone');
  await dialog.getByLabel('Name', { exact: true }).fill('House rent');
  await dialog.getByLabel('Amount · CZK', { exact: true }).fill('240');
  await dialog.getByLabel('Amount per night', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Add expense', exact: true }).click();
  await expect(page.locator('.expense-row')).toHaveCount(1);
  await selectTripTab(page, 'Home');
  await expect(page.locator('.stats')).toContainText('720,00');
  await selectTripTab(page, 'Expenses');
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Name', { exact: true }).fill('Groceries');
  await dialog.getByLabel('Amount · CZK', { exact: true }).fill('40');
  await dialog.getByRole('button', { name: 'Add expense', exact: true }).click();
  await expect(page.locator('.expense-row')).toHaveCount(2);
  // Edit retains the expense identity and recalculates the ledger.
  await page.getByRole('button', { name: /Groceries.*40,00/ }).click();
  dialog = page.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Edit expense' }).click();
  dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Amount · CZK', { exact: true }).fill('60');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await selectTripTab(page, 'Home');
  await expect(page.locator('.stats')).toContainText('780,00');
  await selectTripTab(page, 'Expenses');
  await gp.goto('/');
  await gp.getByRole('link', { name: new RegExp('Mountain weekend') }).click();
  await expect(gp).toHaveURL(tripUrl);
  await selectTripTab(gp, 'Expenses');
  await expect(gp.getByRole('button', { name: 'Add expense', exact: true })).toBeVisible();
  await expect(
    gp.locator('.expense-row').filter({ hasText: 'Groceries' }).locator('.expense-total')
  ).toHaveText(/^60,00/);
  await expect(
    gp.locator('.expense-row').filter({ hasText: 'Groceries' }).locator('.expense-total')
  ).not.toHaveClass(/positive|negative/);
  await gp.locator('.expense-row').filter({ hasText: 'Groceries' }).click();
  dialog = gp.locator('dialog[open]');
  await dialog.getByLabel('Participation').selectOption('exclude');
  await dialog.getByRole('button', { name: 'Update share' }).click();
  await expect(dialog.locator('.split-person').filter({ hasText: guest })).toContainText('0,00');
  await expect(gp.locator('.toast')).toHaveJSProperty('popover', 'manual');
  await expect
    .poll(() => gp.locator('.toast').evaluate((el) => el.matches(':popover-open')))
    .toBe(true);
  await close(gp);
  await gp.reload();
  await expect(gp.locator('html[data-hydrated=true]')).toHaveCount(1);
  await expect(gp.getByRole('heading', { name: 'Expenses', exact: true })).toBeVisible();
  await selectTripTab(gp, 'Expenses');
  // Members can manage expenses, but the payer must belong to this trip.
  const forged = await guestContext.request.post(`${tripPath}?/expense`, {
    form: { title: 'forged', amount: '99', payer: 'x', kind: 'other', date: '2026-11-20' },
    headers: {
      origin: 'http://127.0.0.1:5180',
      'x-sveltekit-action': 'true',
      accept: 'application/json'
    }
  });
  expect(forged.status()).toBe(400);
  const outsider = await browser.newContext();
  const outsiderPage = await outsider.newPage();
  await login(outsiderPage, 'outsider');
  const denied = await outsider.request.get(tripPath);
  expect(denied.status()).toBe(200);
  expect(await denied.text()).toContain('Join trip');
  await outsider.close();
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await selectTripTab(page, 'Expenses');
  await page.getByRole('button', { name: /Groceries.*60,00/ }).click();
  dialog = page.locator('dialog[open]');
  await expect(dialog.locator('.split-person').filter({ hasText: guest })).toContainText('0,00');
  // A forged member ID cannot change another person's participation.
  const expenseId = await dialog.locator('input[name=expense]').inputValue();
  const forgedChoice = await guestContext.request.post(`${tripPath}?/choice`, {
    form: { expense: expenseId, member: ownerMember, mode: 'exclude' },
    headers: {
      origin: 'http://127.0.0.1:5180',
      'x-sveltekit-action': 'true',
      accept: 'application/json'
    }
  });
  expect(forgedChoice.status()).toBe(200);
  await close(page);
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await selectTripTab(page, 'Expenses');
  await page.getByRole('button', { name: /Groceries.*60,00/ }).click();
  dialog = page.locator('dialog[open]');
  await expect(dialog.locator('.split-person').filter({ hasText: owner })).toContainText('60,00');
  await expect(dialog.locator('.split-person').filter({ hasText: guest })).toContainText('0,00');
  await close(page);
  // Extra is the volunteer's original share plus exactly the chosen extra.
  await gp.locator('.expense-row').filter({ hasText: 'Groceries' }).click();
  let volunteer = gp.locator('dialog[open]');
  await volunteer.getByLabel('Participation').selectOption('extra');
  await volunteer.getByLabel('Extra · CZK').fill('10');
  await volunteer.getByRole('button', { name: 'Update share' }).click();
  await expect(volunteer.locator('.split-person').filter({ hasText: guest })).toContainText(
    '40,00'
  );
  await expect(volunteer.locator('.split-person').filter({ hasText: owner })).toContainText(
    '20,00'
  );
  await volunteer.getByLabel('Participation').selectOption('exclude');
  await volunteer.getByRole('button', { name: 'Update share' }).click();
  await close(gp);
  // Groups have their own default payers.
  await page.getByRole('button', { name: 'Tags' }).click();
  dialog = page.locator('dialog[open]');
  await dialog.getByLabel('New tag').fill('Drivers');
  await dialog.getByRole('checkbox', { name: guest, exact: true }).uncheck();
  await dialog.getByRole('button', { name: 'Create tag' }).click();
  await expect(dialog.getByRole('button', { name: /Drivers/ })).toBeVisible();
  await dialog.getByLabel('New tag').fill('Everyone else');
  await dialog.getByRole('checkbox', { name: guest, exact: true }).check();
  await dialog.getByRole('button', { name: 'Create tag' }).click();
  await expect(dialog.getByRole('button', { name: /Everyone else/ })).toBeVisible();
  await close(page);
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  dialog = page.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Extra', exact: true }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Fuel and benefit credits');
  await dialog.getByLabel('Amount · CZK', { exact: true }).fill('30');
  await dialog.getByRole('button', { name: 'Share with', exact: true }).click();
  const groups = dialog.locator('.people-options.open');
  await groups.getByRole('checkbox', { name: 'Drivers', exact: true }).check();
  await groups.getByRole('checkbox', { name: 'Everyone else', exact: true }).check();
  await dialog.getByRole('button', { name: 'Share with', exact: true }).click();
  await expect(dialog.locator('.selected-people .tag-pill')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Add expense', exact: true }).click();
  await expect(page.locator('.expense-row')).toHaveCount(3);
  await page.getByRole('button', { name: /Fuel and benefit credits/ }).click();
  dialog = page.locator('dialog[open]');
  await expect(dialog.locator('.split-person').filter({ hasText: guest })).toContainText('15,00');
  await dialog.getByRole('button', { name: 'Edit expense' }).click();
  dialog = page.locator('dialog[open]');
  await expect(dialog.locator('.selected-people .tag-pill')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Share with', exact: true }).click();
  await dialog
    .locator('.people-options.open')
    .getByRole('checkbox', { name: 'Everyone else', exact: true })
    .uncheck();
  await dialog.getByRole('button', { name: 'Share with', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: /Fuel and benefit credits/ }).click();
  dialog = page.locator('dialog[open]');
  await expect(dialog.locator('.split-person').filter({ hasText: guest })).toContainText('0,00');
  await close(page);
  // Manual receipt import exercises authenticated file storage and atomic review/import.
  await page.getByRole('button', { name: 'Receipts', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add receipt', exact: true }).click();
  dialog = page.locator('dialog[open]');
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=',
      'base64'
    )
  });
  await expect(dialog.getByText('Enter items manually', { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Review receipt' })).toBeVisible();
  await dialog.getByLabel('Item name', { exact: true }).fill('Coffee');
  await dialog.getByLabel('Item amount', { exact: true }).fill('8.50');
  await dialog.getByRole('button', { name: 'Add item', exact: true }).click();
  await dialog.getByLabel('Item name', { exact: true }).nth(1).fill('Bread');
  await dialog.getByLabel('Item amount', { exact: true }).nth(1).fill('3.50');
  await dialog.getByRole('button', { name: 'Add 2 items' }).click();
  await expect(page.locator('.receipt-card')).toContainText('12,00');
  const receiptHref = await page.getByRole('link', { name: 'Original' }).getAttribute('href');
  const receipt = await page.request.get(receiptHref!);
  expect(receipt.status()).toBe(200);
  expect(receipt.headers()['content-type']).toBe('image/png');
  await page.getByRole('button', { name: 'Expenses', exact: false }).first().click();
  await expect(page.locator('.expense-row')).toHaveCount(5);
  await selectTripTab(page, 'Home');
  await expect(page.locator('.stats')).toContainText('You receive');
  await expect(page.locator('.stats .positive')).toHaveText(/366,00/);
  await expect(page.locator('.stats')).not.toContainText('Average');
  await expect(page.locator('.stats')).not.toContainText('Your share');
  await selectTripTab(page, 'Expenses');
  await expect(
    page.locator('.expense-row').filter({ hasText: 'House rent' }).locator('.expense-total')
  ).toHaveText(/^720,00/);
  await expect(page.locator('.stats')).toHaveCount(0);
  await expect(page.locator('.right-rail')).toHaveCount(0);
  await expect(page.locator('.field-note,.optional,.nav-count,.balance-legend')).toHaveCount(0);
  const tooSmallSizes = await page.evaluate(() =>
    [...document.querySelectorAll('body *')]
      .filter(
        (el) =>
          el.getBoundingClientRect().height > 0 &&
          [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())
      )
      .map((el) => parseFloat(getComputedStyle(el).fontSize))
      .filter((size) => size < 13)
  );
  expect(tooSmallSizes).toEqual([]);
  const contrastFailures = await page.evaluate(() => {
    const rgb = (value: string) => (value.match(/[\d.]+/g) || []).map(Number);
    const luminance = (values: number[]) =>
      values
        .slice(0, 3)
        .map((v) => v / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    return [...document.querySelectorAll<HTMLElement>('body *')]
      .filter(
        (el) =>
          el.getBoundingClientRect().height > 0 &&
          [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()) &&
          !el.closest('button:disabled')
      )
      .flatMap((el) => {
        const color = rgb(getComputedStyle(el).color);
        let parent: HTMLElement | null = el,
          background = [255, 255, 255];
        while (parent) {
          const c = rgb(getComputedStyle(parent).backgroundColor);
          if (c.length >= 3 && (c.length === 3 || c[3] === 1)) {
            background = c;
            break;
          }
          parent = parent.parentElement;
        }
        const a = luminance(color),
          b = luminance(background),
          ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        return ratio < 4.5 ? [{ text: el.textContent?.trim().slice(0, 50), ratio }] : [];
      });
  });
  expect(contrastFailures).toEqual([]);
  await selectTripTab(page, 'Home');
  const backgrounds = await page
    .locator('.trip-meta-row .name-bubble')
    .evaluateAll((elements) => elements.map((el) => getComputedStyle(el).backgroundColor));
  expect(new Set(backgrounds).size).toBe(2);

  await page.screenshot({ path: 'test-results/trip-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/trip-mobile.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  await page.getByRole('button', { name: 'Settle up', exact: true }).last().click();
  await page.getByRole('button', { name: 'Payment', exact: true }).click();
  dialog = page.locator('dialog[open]');
  await dialog.getByRole('combobox', { name: 'Sender' }).click();
  await expect(dialog.getByRole('option')).toHaveCount(2);
  await page.screenshot({ path: 'test-results/payment-picker-open-mobile.png', fullPage: false });
  await dialog.getByRole('combobox', { name: 'Sender' }).press('Escape');
  await dialog.getByRole('combobox', { name: 'Receiver' }).click();
  await expect(dialog.getByRole('option')).toHaveCount(2);
  await dialog.getByRole('combobox', { name: 'Receiver' }).press('Escape');
  const senderBounds = await dialog.getByRole('combobox', { name: 'Sender' }).boundingBox();
  const receiverBounds = await dialog.getByRole('combobox', { name: 'Receiver' }).boundingBox();
  const partyBounds = await dialog.locator('.payment-entry-parties').boundingBox();
  const submitBounds = await dialog.locator('.payment-submit').boundingBox();
  expect(
    Math.abs(
      (senderBounds!.x + receiverBounds!.x + receiverBounds!.width) / 2 -
        (partyBounds!.x + partyBounds!.width / 2)
    )
  ).toBeLessThan(1);
  expect(
    Math.abs(submitBounds!.x + submitBounds!.width / 2 - (partyBounds!.x + partyBounds!.width / 2))
  ).toBeLessThan(1);
  await page.screenshot({ path: 'test-results/payment-picker-mobile.png', fullPage: true });
  await selectPaymentMember(dialog, 'Receiver', owner);
  await expect(dialog.getByRole('button', { name: 'Confirm received' })).toBeDisabled();
  await selectPaymentMember(dialog, 'Sender', guest);
  await dialog.getByLabel('Amount · CZK', { exact: true }).fill('100');
  await dialog.getByLabel('Note', { exact: true }).fill('Partial settlement');
  await dialog.getByRole('button', { name: 'Confirm received' }).click();
  await expect(page.locator('.paid-panel .payment-amount')).toHaveText(/100,00/);
  await expect(page.locator('.paid-panel .payment-amount')).not.toHaveClass(/positive|negative/);
  await expect(page.locator('.transfer-amount .positive')).toHaveText(/266,00/);
  await expect(page.locator('.transfer-amount .settled-amount')).toHaveText(/366,00/);
  await expect(page.locator('.paid-panel .payment-timeline time')).toHaveCount(2);
  const amountPosition = await page.locator('.paid-panel .payment-amount').boundingBox();
  const notePosition = await page.locator('.paid-panel .payment-note').boundingBox();
  expect(notePosition!.y).toBeGreaterThanOrEqual(amountPosition!.y + amountPosition!.height);
  await selectTripTab(page, 'People');
  const card = page
    .locator('.person-card')
    .filter({ has: page.locator('.name-bubble', { hasText: owner }) });
  await expect(card.locator('.person-net .positive')).toHaveText(/266,00/);
  await expect(card.locator('.person-net .settled-amount')).toHaveText(/366,00/);
  for (const [label, amount] of [
    ['Share', '456,00'],
    ['Purchases paid', '822,00'],
    ['Received', '100,00']
  ]) {
    const value = card
      .locator('.person-details > span')
      .filter({ hasText: label })
      .locator('strong');
    await expect(value).toHaveText(new RegExp(amount));
    await expect(value).not.toHaveClass(/positive|negative/);
  }
  await page.screenshot({ path: 'test-results/people-partial-mobile.png', fullPage: true });
  await selectTripTab(page, 'Settle up');
  await page.getByRole('button', { name: 'Payment', exact: true }).first().click();
  dialog = page.locator('dialog[open]');
  await selectPaymentMember(dialog, 'Sender', guest);
  await expect(dialog.getByRole('combobox', { name: 'Receiver' })).toBeDisabled();
  await expect(dialog.getByRole('combobox', { name: 'Receiver' })).toHaveText(owner);
  await dialog.getByLabel('Amount · CZK', { exact: true }).fill('100');
  await expect(dialog.getByRole('status')).toHaveText('Same amount is already Received');
  await close(page);

  // The sender records a pending transfer. Only the receiver can approve it.
  await gp.reload();
  await selectTripTab(gp, 'Settle up');
  await gp.locator('.unpaid-panel').getByRole('button', { name: 'Settle', exact: true }).click();
  let receiverDialog = gp.locator('dialog[open]');
  await expect(receiverDialog.getByRole('combobox', { name: 'Sender' })).toHaveText(guest);
  await expect(receiverDialog.getByRole('combobox', { name: 'Receiver' })).toHaveText(owner);
  await receiverDialog.getByRole('button', { name: 'Add payment', exact: true }).click();
  await expect(gp.locator('.pending-panel .payment-row')).toHaveCount(1);
  await expect(gp.locator('.pending-panel .payment-timeline time')).toHaveCount(1);
  await expect(
    gp.locator('.pending-panel').getByRole('button', { name: 'Confirm received' })
  ).toHaveCount(0);
  await expect(gp.locator('.success-state')).toContainText('Awaiting confirmation');
  await page.reload();
  await selectTripTab(page, 'Settle up');
  const pendingId = await page.locator('.pending-panel input[name=id]').inputValue();
  expect(
    (
      await guestContext.request.post(`${tripPath}?/confirmPayment`, { form: { id: pendingId } })
    ).status()
  ).toBe(403);
  await page.getByRole('button', { name: 'Payment', exact: true }).click();
  dialog = page.locator('dialog[open]');
  await selectPaymentMember(dialog, 'Sender', guest);
  await expect(dialog.getByRole('combobox', { name: 'Receiver' })).toBeDisabled();
  await expect(dialog.getByRole('combobox', { name: 'Receiver' })).toHaveText(owner);
  await dialog.getByLabel('Amount · CZK', { exact: true }).fill('266');
  await expect(dialog.getByRole('status')).toHaveText('Same amount is already Pending');
  await close(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const pendingAmountPosition = await page.locator('.pending-panel .payment-amount').boundingBox();
  const confirmationPosition = await page
    .locator('.pending-panel')
    .getByRole('button', { name: 'Confirm received' })
    .boundingBox();
  expect(confirmationPosition!.y).toBeGreaterThanOrEqual(
    pendingAmountPosition!.y + pendingAmountPosition!.height
  );
  await page.screenshot({ path: 'test-results/payment-pending-mobile.png', fullPage: true });
  await page.locator('.pending-panel').getByRole('button', { name: 'Confirm received' }).click();
  await expect(page.locator('.paid-panel .payment-row')).toHaveCount(2);
  await expect(page.locator('.pending-panel .payment-row')).toHaveCount(0);
  await expect(page.locator('.success-state')).toContainText('All square.');
  await gp.reload();
  await selectTripTab(gp, 'Settle up');
  await gp.getByRole('button', { name: 'Payment', exact: true }).click();
  receiverDialog = gp.locator('dialog[open]');
  await receiverDialog.getByLabel('Amount · CZK', { exact: true }).fill('266');
  await expect(receiverDialog.getByRole('status')).toHaveText('Same amount is already Sent');
  await gp.screenshot({ path: 'test-results/payment-duplicate-sent.png', fullPage: true });
  await close(gp);
  await selectTripTab(page, 'People');
  await expect(card.locator('.person-net')).toHaveText(/366,00/);
  await expect(card.locator('.person-net .positive,.person-net .negative')).toHaveCount(0);
  await expect(card.locator('.person-status')).toHaveText('All square');
  await selectTripTab(page, 'Settle up');
  await page.screenshot({ path: 'test-results/settlements-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.screenshot({ path: 'test-results/settlements-desktop.png', fullPage: true });

  // Both parties can move Paid back to Pending; removing Pending deletes it.
  await page
    .locator('.paid-panel .payment-row')
    .filter({ hasText: '266,00' })
    .getByRole('button', { name: 'Move to Pending' })
    .click();
  await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.paid-panel .payment-row')).toHaveCount(2);
  await page
    .locator('.paid-panel .payment-row')
    .filter({ hasText: '266,00' })
    .getByRole('button', { name: 'Move to Pending' })
    .click();
  await page
    .locator('dialog[open]')
    .getByRole('button', { name: 'Move to Pending', exact: true })
    .click();
  await expect(page.locator('.pending-panel .payment-row')).toHaveCount(1);
  await gp.reload();
  await selectTripTab(gp, 'Settle up');
  await gp.locator('.pending-panel').getByRole('button', { name: 'Remove payment' }).click();
  await gp
    .locator('dialog[open]')
    .getByRole('button', { name: 'Remove payment', exact: true })
    .click();
  await expect(gp.locator('.pending-panel .payment-row')).toHaveCount(0);
  await expect(gp.locator('.transfer-amount .negative')).toHaveText(/266,00/);
  await gp.locator('.paid-panel').getByRole('button', { name: 'Move to Pending' }).click();
  await gp
    .locator('dialog[open]')
    .getByRole('button', { name: 'Move to Pending', exact: true })
    .click();
  await page.reload();
  await selectTripTab(page, 'Settle up');
  await page.locator('.pending-panel').getByRole('button', { name: 'Remove payment' }).click();
  await page
    .locator('dialog[open]')
    .getByRole('button', { name: 'Remove payment', exact: true })
    .click();
  await expect(page.locator('.payment-row')).toHaveCount(0);
  await expect(page.locator('.transfer-amount .positive')).toHaveText(/366,00/);

  // Settlement actions and recording payments are limited to your own transfers.
  await page.goto('/');
  const permissions = await createFixtureTrip(page, { purchase: true });
  await guestContext.request.post(`${permissions.path}?/join`, { form: {} });
  await page.reload();
  await selectTripTab(page, 'Settle up');
  await expect(page.locator('.transfer-row')).toHaveCount(3);
  await expect(
    page.locator('.unpaid-panel').getByRole('button', { name: 'Settle', exact: true })
  ).toHaveCount(1);
  for (const row of await page.locator('.transfer-row').all()) {
    const involved = (await row.innerText()).includes(owner);
    await expect(row.getByRole('button', { name: 'Settle', exact: true })).toHaveCount(
      involved ? 1 : 0
    );
  }
  await page.getByRole('button', { name: 'Payment', exact: true }).click();
  dialog = page.locator('dialog[open]');
  const localOwner = await dialog.locator('input[name=from]').inputValue();
  await dialog.getByRole('combobox', { name: 'Receiver' }).click();
  await page.screenshot({ path: 'test-results/payment-picker-open-desktop.png', fullPage: false });
  await selectPaymentMember(dialog, 'Receiver', guest);
  const receiver = await dialog.locator('input[name=to]').inputValue();
  await selectPaymentMember(dialog, 'Sender', 'Jamie');
  const thirdSender = await dialog.locator('input[name=from]').inputValue();
  await expect(dialog.getByRole('combobox', { name: 'Receiver' })).toBeDisabled();
  await expect(dialog.getByRole('combobox', { name: 'Receiver' })).toHaveText(owner);
  await expect(dialog.locator('input[name=to]')).toHaveValue(localOwner);
  await selectPaymentMember(dialog, 'Sender', owner);
  await expect(dialog.getByRole('combobox', { name: 'Receiver' })).toBeEnabled();
  await selectPaymentMember(dialog, 'Receiver', guest);
  await close(page);
  expect(
    (
      await page.request.post(`${permissions.path}?/payment`, {
        form: { from: thirdSender, to: receiver, amount: '10', date: '2026-11-20' }
      })
    ).status()
  ).toBe(403);

  // A trip owner outside the payment cannot confirm, undo or delete it either.
  await gp.goto(permissions.path);
  expect(
    (
      await guestContext.request.post(`${permissions.path}?/payment`, {
        form: {
          from: thirdSender,
          to: localOwner,
          amount: '10',
          date: '2026-11-20'
        }
      })
    ).status()
  ).toBe(403);
  expect(
    (
      await guestContext.request.post(`${permissions.path}?/payment`, {
        form: { from: thirdSender, to: receiver, amount: '10', date: '2026-11-20' }
      })
    ).status()
  ).toBe(200);
  await gp.reload();
  await selectTripTab(gp, 'Settle up');
  await gp.locator('.paid-panel').getByRole('button', { name: 'Move to Pending' }).click();
  const thirdId = await gp.locator('dialog[open] input[name=id]').inputValue();
  await gp
    .locator('dialog[open]')
    .getByRole('button', { name: 'Move to Pending', exact: true })
    .click();
  expect(
    (
      await page.request.post(`${permissions.path}?/confirmPayment`, { form: { id: thirdId } })
    ).status()
  ).toBe(403);
  expect(
    (
      await page.request.post(`${permissions.path}?/undoPayment`, {
        form: { id: thirdId, state: 'pending' }
      })
    ).status()
  ).toBe(403);
  await gp.locator('.pending-panel').getByRole('button', { name: 'Confirm received' }).click();
  expect(
    (
      await page.request.post(`${permissions.path}?/undoPayment`, {
        form: { id: thirdId, state: 'paid' }
      })
    ).status()
  ).toBe(403);
  expect(
    (
      await guestContext.request.post(`${permissions.path}?/undoPayment`, {
        form: { id: thirdId, state: 'pending' }
      })
    ).status()
  ).toBe(400);
  expect(
    (
      await guestContext.request.post(`${permissions.path}?/undoPayment`, {
        form: { id: thirdId, state: 'paid' }
      })
    ).status()
  ).toBe(200);
  expect(
    (
      await guestContext.request.post(`${permissions.path}?/undoPayment`, {
        form: { id: thirdId, state: 'pending' }
      })
    ).status()
  ).toBe(200);
  // The owner may record sent payments, but cannot forge receiver confirmation.
  expect(
    (
      await page.request.post(`${permissions.path}?/payment`, {
        form: {
          from: localOwner,
          to: receiver,
          amount: '20',
          date: '2026-11-20',
          confirmed_at: '2026-11-20'
        }
      })
    ).status()
  ).toBe(200);
  await gp.reload();
  await selectTripTab(gp, 'Settle up');
  const ownerPending = await gp.locator('.pending-panel input[name=id]').inputValue();
  expect(
    (
      await page.request.post(`${permissions.path}?/confirmPayment`, { form: { id: ownerPending } })
    ).status()
  ).toBe(403);
  expect(
    (
      await page.request.post(`${permissions.path}?/payment`, {
        form: { from: thirdSender, to: ownerMember, amount: '20', date: '2026-11-20' }
      })
    ).status()
  ).toBe(400);
  expect(
    (
      await page.request.post(`${permissions.path}?/payment`, {
        form: { from: receiver, to: receiver, amount: '20', date: '2026-11-20' }
      })
    ).status()
  ).toBe(400);
  expect(errors).toEqual([]);
  await guestContext.close();
});

test('all trip members can manage settings, invitations, expenses and tags', async ({
  page,
  browser
}) => {
  await login(page, 'Shared owner');
  await createFixtureTrip(page);
  const tripPath = new URL(page.url()).pathname;
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  let dialog = page.locator('dialog[open]');
  const ownerId = await dialog.locator('select[name=payer]').inputValue();
  await dialog.getByLabel('Name', { exact: true }).fill('Owner purchase');
  await dialog.getByLabel('Amount · CZK', { exact: true }).fill('10');
  await dialog.getByRole('button', { name: 'Add expense', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  const memberContext = await browser.newContext();
  try {
    const member = await memberContext.newPage();
    await login(member, 'Shared member');
    // Signing in alone does not grant access to a private trip.
    for (const action of ['member', 'expense', 'deleteExpense', 'tag', 'deleteTag', 'settings'])
      expect(
        (
          await memberContext.request.post(`${tripPath}?/${action}`, { form: { id: 'other-trip' } })
        ).status()
      ).toBe(403);
    await member.goto(tripPath);
    await expect(member.locator('html[data-hydrated=true]')).toHaveCount(1);
    await member.getByRole('button', { name: 'Join trip', exact: true }).click();
    await expect(member.locator('html[data-hydrated=true]')).toHaveCount(1);
    await member.getByRole('button', { name: 'Trip settings', exact: true }).click();
    dialog = member.locator('dialog[open]');
    await dialog.getByLabel('Trip name', { exact: true }).fill('Shared permissions trip');
    await dialog.getByLabel('House / place', { exact: true }).fill('Shared cabin');
    await dialog
      .getByLabel('Posting link', { exact: true })
      .fill('https://listings.example.com/shared');
    await dialog
      .getByLabel('Location link', { exact: true })
      .fill('https://maps.example.com/shared');
    await dialog.getByLabel('Arrival', { exact: true }).fill('2026-11-21');
    await dialog.getByLabel('Departure', { exact: true }).fill('2026-11-24');
    await dialog.getByRole('button', { name: 'Save trip', exact: true }).click();
    await expect(
      member.getByRole('heading', { name: 'Shared permissions trip', exact: true })
    ).toBeVisible();
    await expect(member.getByRole('link', { name: 'Shared cabin' })).toHaveAttribute(
      'href',
      'https://listings.example.com/shared'
    );
    await expect(member.getByRole('link', { name: 'Location link' })).toHaveAttribute(
      'href',
      'https://maps.example.com/shared'
    );
    await member
      .getByLabel('Place photos', { exact: true })
      .setInputFiles(await placePhotoFixture(800, 600));
    await expect(member.locator('.place-photos .photo-tile')).toHaveCount(1);
    await member.getByRole('button', { name: 'People', exact: true }).first().click();
    await member.getByRole('button', { name: 'Invite', exact: true }).click();
    dialog = member.locator('dialog[open]');
    await dialog.getByLabel('Name', { exact: true }).fill('Shared invite');
    await dialog.getByRole('button', { name: 'Invite to trip', exact: true }).click();
    await expect(member.locator('.person-card').filter({ hasText: 'Shared invite' })).toBeVisible();
    await member.getByRole('button', { name: 'Expenses', exact: true }).first().click();
    await member.getByRole('button', { name: 'Add expense', exact: true }).click();
    dialog = member.locator('dialog[open]');
    expect(await dialog.locator('select[name=payer]').inputValue()).not.toBe(ownerId);
    await dialog.getByLabel('Name', { exact: true }).fill('Member purchase');
    await dialog.getByLabel('Amount · CZK', { exact: true }).fill('23.50');
    await dialog.getByRole('button', { name: 'Add expense', exact: true }).click();
    await expect(
      member.locator('.expense-row').filter({ hasText: 'Member purchase' })
    ).toBeVisible();
    await member.locator('.expense-row').filter({ hasText: 'Owner purchase' }).click();
    await member
      .locator('dialog[open]')
      .getByRole('button', { name: 'Edit expense', exact: true })
      .click();
    dialog = member.locator('dialog[open]');
    await dialog.getByLabel('Name', { exact: true }).fill('Reviewed purchase');
    await dialog.getByLabel('Amount · CZK', { exact: true }).fill('12.34');
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(
      member
        .locator('.expense-row')
        .filter({ hasText: 'Reviewed purchase' })
        .locator('.expense-total')
    ).toHaveText(/^12,34/);
    await member.getByRole('button', { name: 'Tags', exact: true }).click();
    dialog = member.locator('dialog[open]');
    await dialog.getByLabel('New tag', { exact: true }).fill('Shared group');
    await dialog.getByRole('button', { name: 'Create tag', exact: true }).click();
    await dialog.locator('.tag-list button').filter({ hasText: 'Shared group' }).click();
    await dialog.getByLabel('Edit tag', { exact: true }).fill('Updated shared group');
    await dialog.getByRole('checkbox', { name: 'Shared invite', exact: true }).uncheck();
    await dialog.getByRole('button', { name: 'Save tag', exact: true }).click();
    const tag = dialog.locator('.tag-list button').filter({ hasText: 'Updated shared group' });
    await expect(tag).not.toContainText('Shared invite');
    await tag.click();
    await dialog.getByRole('button', { name: 'Remove tag', exact: true }).click();
    await expect(dialog.locator('.tag-list')).not.toContainText('Updated shared group');
    await close(member);
    for (const name of ['Member purchase', 'Reviewed purchase']) {
      const row = member.locator('.expense-row').filter({ hasText: name });
      await row.click();
      await member
        .locator('dialog[open]')
        .getByRole('button', { name: 'Delete', exact: true })
        .click();
      await expect(row).toHaveCount(0);
    }
    await page.reload();
    await selectTripTab(page, 'Home');
    await expect(
      page.getByRole('heading', { name: 'Shared permissions trip', exact: true })
    ).toBeVisible();
    await expect(page.locator('.trip-meta-row')).toContainText('Shared invite');
    await expect(page.locator('.place-photos .photo-tile')).toHaveCount(1);
    await selectTripTab(page, 'Expenses');
    await expect(page.locator('.expense-row').filter({ hasText: 'Reviewed purchase' })).toHaveCount(
      0
    );
  } finally {
    await memberContext.close();
  }
});

test('Home navigation, place photos, expense buyers and personal participation', async ({
  page
}) => {
  await login(page, 'taylor');
  await page.screenshot({ path: 'test-results/home-desktop.png', fullPage: true });
  await expect(page.getByRole('button', { name: 'Sample trip', exact: true })).toHaveCount(0);
  expect((await page.request.post('/?/demo')).status()).toBe(404);
  const trip = await createFixtureTrip(page, { purchase: true });
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Expenses', exact: true })).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await selectTripTab(page, 'Home');
    if (width === 390)
      expect(
        await page.locator('.mobile-tabs').evaluate((el) => el.scrollWidth <= el.clientWidth)
      ).toBe(true);
    await expect(page.getByRole('heading', { name: trip.name, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Home', exact: true })).toHaveClass('active');
    await expect(page.getByRole('button', { name: 'Trip settings', exact: true })).toBeVisible();
    await expect(page.locator('.trip-subtitle')).toContainText('3 nights');
    await expect(page.locator('.trip-meta-row .name-bubble')).toHaveCount(4);
    await expect(page.getByRole('region', { name: 'Trip totals' })).toContainText('86,40');
    await expect(page.locator('.expense-table')).toHaveCount(0);
    const details = await page.locator('.trip-subtitle').boundingBox();
    const people = await page.locator('.name-list').boundingBox();
    expect(people!.y).toBeGreaterThan(details!.y + details!.height);
    await page.screenshot({ path: `test-results/trip-home-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Settle', exact: true }).click();
    await expect(page.locator('.trip-heading,.stats')).toHaveCount(0);
    for (const name of ['Expenses', 'People', 'Receipts', 'Settle up']) {
      await selectTripTab(page, name);
      await expect(page.locator('.trip-heading,.stats')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Trip settings' })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true
      );
    }
    await selectTripTab(page, 'Expenses');
    await expect(page.locator('.expense-row')).toContainText('Shared purchase');
    await page.screenshot({ path: `test-results/trip-expenses-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 1050 });
  const groceries = page.locator('.expense-row').filter({ hasText: 'Shared purchase' });
  await expect(groceries.locator('.paid-by')).toContainText('Jamie');
  await groceries.click();
  let dialog = page.locator('dialog[open]');
  await expect(dialog.locator('.detail-total')).toContainText('Jamie');
  await expect(dialog.getByRole('heading', { name: 'Shares', exact: true })).toBeVisible();
  await expect(dialog.getByText('Adjust share for', { exact: true })).toHaveCount(0);
  await expect(dialog.locator('select[name=member]')).toHaveCount(0);
  await dialog.getByLabel('Participation').selectOption('exclude');
  await dialog.getByRole('button', { name: 'Update share' }).click();
  await expect(dialog.locator('.detail-total')).toContainText('Jamie');
  await expect(dialog.locator('.split-person').first()).toContainText('0,00');
  await page.screenshot({ path: 'test-results/expense-detail.png', fullPage: true });
  await close(page);
  await page.getByRole('button', { name: 'People', exact: true }).first().click();
  await expect(page.locator('.people-grid')).not.toContainText(/sample-\d-[a-f0-9]+/);
  await exercisePlacePhotos(page, trip.path);
});

test('Leave trip confirmation, membership cleanup, ownership transfer, theme toggle, and third-party neutral transfers', async ({
  page,
  browser
}) => {
  await login(page, 'Leave Owner');
  await page.getByRole('button', { name: 'New trip' }).click();
  let dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Trip name').fill('Leave flow trip');
  await dialog.getByLabel('Arrival').fill('2026-12-01');
  await dialog.getByLabel('Departure').fill('2026-12-03');
  await dialog.getByRole('button', { name: 'Create trip' }).click();
  await page.waitForURL(/\/trip\/.+/);
  const tripPath = new URL(page.url()).pathname;

  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.balance-plaque')).toHaveCSS('background-color', 'rgb(28, 31, 38)');
  await expect(page.locator('.top-dock')).toHaveCSS('background-color', 'rgb(28, 31, 38)');
  await page.screenshot({ path: 'test-results/trip-home-dark.png', fullPage: true });
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.balance-plaque')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.top-dock')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.balance-plaque')).toHaveCSS('color', 'rgb(22, 24, 28)');

  const outsiderContext = await browser.newContext();
  const guestOneContext = await browser.newContext();
  const guestTwoContext = await browser.newContext();
  try {
    const outsider = await outsiderContext.newPage();
    await login(outsider, 'Outsider');
    expect((await outsiderContext.request.post(`${tripPath}?/leave`, { form: {} })).status()).toBe(
      403
    );

    const guestOne = await guestOneContext.newPage();
    await login(guestOne, 'Quiet Guest');
    await guestOne.goto(tripPath);
    await expect(guestOne.locator('html[data-hydrated=true]')).toHaveCount(1);
    await guestOne.getByRole('button', { name: 'Join trip', exact: true }).click();
    await expect(guestOne.locator('html[data-hydrated=true]')).toHaveCount(1);
    await expect(guestOne.getByRole('heading', { name: 'Leave flow trip' })).toBeVisible();

    await guestOne.getByRole('button', { name: 'Trip settings' }).click();
    await guestOne.locator('dialog[open]').getByRole('button', { name: 'Leave trip' }).click();
    await guestOne.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click();
    await expect(guestOne.getByRole('heading', { name: 'Leave flow trip' })).toBeVisible();

    await guestOne.getByRole('button', { name: 'Trip settings' }).click();
    await guestOne.locator('dialog[open]').getByRole('button', { name: 'Leave trip' }).click();
    await guestOne.locator('dialog[open]').getByRole('button', { name: 'Leave trip' }).click();
    await guestOne.waitForURL('/');
    await expect(guestOne.getByRole('link', { name: /Leave flow trip/ })).toHaveCount(0);

    await page.reload();
    await selectTripTab(page, 'People');
    await expect(page.locator('.person-card')).toHaveCount(1);

    const guestTwo = await guestTwoContext.newPage();
    await login(guestTwo, 'Active Guest');
    await guestTwo.goto(tripPath);
    await expect(guestTwo.locator('html[data-hydrated=true]')).toHaveCount(1);
    await guestTwo.getByRole('button', { name: 'Join trip', exact: true }).click();
    await expect(guestTwo.locator('html[data-hydrated=true]')).toHaveCount(1);
    await expect(guestTwo.getByRole('heading', { name: 'Leave flow trip' })).toBeVisible();

    await page.reload();
    await selectTripTab(page, 'People');
    await page.getByRole('button', { name: 'Invite', exact: true }).click();
    dialog = page.locator('dialog[open]');
    await dialog.getByLabel('Name', { exact: true }).fill('Third Person');
    await dialog.getByRole('button', { name: 'Invite to trip', exact: true }).click();
    await expect(page.locator('.person-card')).toHaveCount(3);

    await selectTripTab(page, 'Expenses');
    await page.getByRole('button', { name: 'Add expense', exact: true }).click();
    dialog = page.locator('dialog[open]');
    await dialog.getByLabel('Name', { exact: true }).fill('Dinner for two');
    await dialog.getByLabel('Amount · CZK', { exact: true }).fill('300');
    await dialog.locator('select[name=payer]').selectOption({ label: 'Active Guest' });
    await dialog.getByRole('button', { name: 'Share with' }).click();
    await dialog.getByRole('checkbox', { name: 'Active Guest' }).check();
    await dialog.getByRole('checkbox', { name: 'Third Person' }).check();
    await dialog.getByRole('button', { name: 'Share with' }).click();
    await dialog.getByRole('button', { name: 'Add expense', exact: true }).click();

    await selectTripTab(page, 'Settle up');
    const thirdPartyRow = page.locator('.unpaid-panel .transfer-row').first();
    await expect(thirdPartyRow).toContainText('Third Person');
    await expect(thirdPartyRow).toContainText('Active Guest');
    await expect(
      thirdPartyRow.locator('.transfer-amount .positive,.transfer-amount .negative')
    ).toHaveCount(0);
    await expect(thirdPartyRow.getByRole('button', { name: 'Settle' })).toHaveCount(0);

    await selectTripTab(page, 'Home');
    await page.getByRole('button', { name: 'Trip settings' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Leave trip' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Leave trip' }).click();
    await page.waitForURL('/');
    await expect(page.getByRole('link', { name: /Leave flow trip/ })).toHaveCount(0);

    await guestTwo.reload();
    await expect(guestTwo.locator('html[data-hydrated=true]')).toHaveCount(1);
    await expect(guestTwo.getByRole('heading', { name: 'Leave flow trip' })).toBeVisible();
    await guestTwo.getByRole('button', { name: 'Trip settings' }).click();
    await guestTwo.locator('dialog[open]').getByRole('button', { name: 'Leave trip' }).click();
    await guestTwo.locator('dialog[open]').getByRole('button', { name: 'Leave trip' }).click();
    await guestTwo.waitForURL('/');
    await expect(guestTwo.getByRole('link', { name: /Leave flow trip/ })).toHaveCount(0);
    expect((await guestTwoContext.request.get(tripPath)).status()).toBe(404);
  } finally {
    await outsiderContext.close();
    await guestOneContext.close();
    await guestTwoContext.close();
  }
});
