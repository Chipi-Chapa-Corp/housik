import { expect, test, type Page } from '@playwright/test';
import { createFixtureTrip, loginWithTelegram, selectTripTab } from './fixtures';
import { placePhotoFixture } from './place-photos';

async function installClipboardSpy(page: Page) {
  await page.addInitScript(() => {
    const copied: string[] = [];
    (window as unknown as { __copiedLinks: string[] }).__copiedLinks = copied;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          copied.push(text);
        }
      }
    });
  });
}

async function lastCopied(page: Page): Promise<string> {
  return page.evaluate(() => {
    const list = (window as unknown as { __copiedLinks?: string[] }).__copiedLinks ?? [];
    return list.at(-1) ?? '';
  });
}

test('deep links and copy-link buttons work across sections, lists, recipes, receipts, expenses, people, payments, photos, and auth', async ({
  page,
  browser
}) => {
  await installClipboardSpy(page);
  await loginWithTelegram(page, 'Mika', { telegramId: '790000001' });
  const fixture = await createFixtureTrip(page, { purchase: true });
  const tripId = fixture.path.split('/').at(-1)!;
  const origin = new URL(page.url()).origin;

  // Expenses tab URL + filter + search + specific expense copy link.
  await expect(page).toHaveURL(`${origin}/trip/${tripId}?tab=expenses`);
  await page.locator('.filters').getByRole('button', { name: 'Groceries', exact: true }).click();
  await page.getByLabel('Search expenses').fill('Shared');
  await expect(page).toHaveURL(`${origin}/trip/${tripId}?tab=expenses&filter=product&q=Shared`);
  await page.getByRole('button', { name: 'Copy section link', exact: true }).click();
  expect(await lastCopied(page)).toBe(
    `${origin}/trip/${tripId}?tab=expenses&filter=product&q=Shared`
  );

  await page.locator('.expense-row', { hasText: 'Shared purchase' }).click();
  const expenseDialog = page.locator('dialog[open]');
  await expect(expenseDialog).toBeVisible();
  await expect(page).toHaveURL(/tab=expenses.*expense=/);
  await expenseDialog.getByRole('button', { name: 'Copy expense link', exact: true }).click();
  const expenseUrl = await lastCopied(page);
  expect(expenseUrl).toMatch(new RegExp(`^${origin}/trip/${tripId}\\?tab=expenses&expense=[^&]+$`));
  await expenseDialog.getByRole('button', { name: 'Close', exact: true }).click();

  // Receipt upload (manual review) -> specific receipt URL & copy link from card and modal.
  await selectTripTab(page, 'Receipts');
  await expect(page).toHaveURL(`${origin}/trip/${tripId}?tab=receipts`);
  await page.getByRole('button', { name: 'Add receipt', exact: true }).click();
  const receiptModal = page.locator('dialog[open]');
  await receiptModal
    .locator('input[type=file]')
    .setInputFiles(await placePhotoFixture(120, 160, '#f4efe6'));
  await receiptModal.getByRole('button', { name: 'Continue', exact: true }).click();
  await receiptModal.getByLabel('Item name', { exact: true }).fill('Brie cheese');
  await receiptModal.getByLabel('Item amount', { exact: true }).fill('120');
  await receiptModal.getByRole('button', { name: /^Add 1 item for/ }).click();
  await expect(page.locator('.receipt-card')).toHaveCount(1);

  await page
    .locator('.receipt-card')
    .getByRole('button', { name: /Copy link to receipt/ })
    .click();
  const receiptUrl = await lastCopied(page);
  expect(receiptUrl).toMatch(new RegExp(`^${origin}/trip/${tripId}\\?tab=receipts&receipt=[^&]+$`));

  await page
    .locator('.receipt-card')
    .getByRole('button', { name: /View items/ })
    .click();
  const receiptDetail = page.locator('dialog[open]');
  await expect(receiptDetail).toBeVisible();
  await expect(page).toHaveURL(receiptUrl);
  await receiptDetail.getByRole('button', { name: 'Copy receipt link', exact: true }).click();
  expect(await lastCopied(page)).toBe(receiptUrl);

  // Open an item inside the receipt -> URL includes both receipt & expense; Back returns to receipt.
  await receiptDetail.locator('.receipt-item-open', { hasText: 'Brie cheese' }).click();
  await expect(page).toHaveURL(/tab=receipts&receipt=[^&]+&expense=[^&]+/);
  await page.goBack();
  await expect(page).toHaveURL(receiptUrl);
  await expect(page.locator('dialog[open]').locator('.receipt-item-open')).toContainText(
    'Brie cheese'
  );
  await page.goBack();
  await expect(page).toHaveURL(`${origin}/trip/${tripId}?tab=receipts`);
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // Place photo on Home -> ?photo=<id> deep link.
  await selectTripTab(page, 'Home');
  await expect(page).toHaveURL(`${origin}/trip/${tripId}`);
  await page.getByRole('button', { name: 'Copy trip link', exact: true }).click();
  expect(await lastCopied(page)).toBe(`${origin}/trip/${tripId}`);
  await page
    .locator('input[aria-label="Place photos"]')
    .setInputFiles(await placePhotoFixture(320, 220, '#8ba888'));
  await expect(page.locator('.place-photos .photo-tile')).toHaveCount(1);
  await page.locator('.place-photos .photo-tile').first().click();
  await expect(page.locator('dialog.image-viewer[open]')).toBeVisible();
  const photoUrl = page.url();
  expect(photoUrl).toMatch(new RegExp(`^${origin}/trip/${tripId}\\?photo=[^&]+$`));
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(`${origin}/trip/${tripId}`);

  // Lists: create two lists + compound recipe item with ingredients + packing items.
  await selectTripTab(page, 'Lists');
  await expect(page).toHaveURL(`${origin}/trip/${tripId}?tab=lists`);
  await page.locator('.lists-heading').getByRole('button', { name: 'New list' }).click();
  await page.getByLabel('List name').fill('Groceries');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.locator('.lists-heading').getByRole('button', { name: 'New list' }).click();
  await page.getByLabel('List name').fill('Drinks');
  await page.getByRole('button', { name: 'Create', exact: true }).click();

  const groceriesCard = page.getByRole('region', { name: 'Groceries' });
  await groceriesCard.getByLabel('Add item to Groceries').fill('Caesar salad');
  await groceriesCard.getByRole('button', { name: 'Add', exact: true }).click();
  const saladItem = groceriesCard.locator('.buy-item', { hasText: 'Caesar salad' });
  await saladItem.getByRole('button', { name: 'Actions for Caesar salad', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Add ingredients', exact: true }).click();
  const editDialog = page.locator('dialog[open]');
  await editDialog.getByLabel('New ingredient name').fill('Chicken breast');
  await editDialog.getByLabel('New ingredient amount per 1').fill('300');
  await editDialog.getByLabel('New ingredient unit').fill('g');
  await editDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(saladItem.locator('.sub-row')).toHaveCount(1);

  // Copy link to the specific list and to the specific compound recipe item.
  await groceriesCard.getByRole('button', { name: 'Copy link to Groceries', exact: true }).click();
  const groceriesListUrl = await lastCopied(page);
  expect(groceriesListUrl).toMatch(new RegExp(`^${origin}/trip/${tripId}\\?tab=lists&list=[^&]+$`));

  await saladItem.getByRole('button', { name: 'Actions for Caesar salad', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Copy link', exact: true }).click();
  const saladItemUrl = await lastCopied(page);
  expect(saladItemUrl).toMatch(
    new RegExp(`^${origin}/trip/${tripId}\\?tab=lists&list=[^&]+&item=[^&]+$`)
  );

  // Portions popover updates URL with view=portions.
  await saladItem.getByRole('button', { name: 'Portions for Caesar salad', exact: true }).click();
  const portionsDialog = page.getByRole('dialog', { name: 'Portions for Caesar salad' });
  await expect(portionsDialog).toBeVisible();
  await expect(page).toHaveURL(/tab=lists&item=[^&]+&view=portions/);
  await portionsDialog.getByRole('button', { name: 'Copy link to Caesar salad' }).click();
  const portionsUrl = await lastCopied(page);
  expect(portionsUrl).toMatch(/tab=lists&list=[^&]+&item=[^&]+&view=portions/);
  await page.keyboard.press('Escape');

  // Switch to To bring, add an item, and copy links to person list & unassigned list.
  await page.getByRole('tab', { name: /To bring/i }).click();
  await expect(page).toHaveURL(`${origin}/trip/${tripId}?tab=lists&mode=bring`);
  const mikaCard = page.locator('article[aria-label="Mika"]');
  await mikaCard.getByLabel('Add item for Mika').fill('Headlamp');
  await mikaCard.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(mikaCard.getByText('Headlamp')).toBeVisible();
  await mikaCard.getByRole('button', { name: "Copy link to Mika's list", exact: true }).click();
  const mikaBringUrl = await lastCopied(page);
  expect(mikaBringUrl).toMatch(
    new RegExp(`^${origin}/trip/${tripId}\\?tab=lists&mode=bring&person=[^&]+$`)
  );

  // People & Invite modal: Invite's "Copy trip link" copies clean /trip/<id>, person card copies person link.
  await selectTripTab(page, 'People');
  await expect(page).toHaveURL(`${origin}/trip/${tripId}?tab=people`);
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(page).toHaveURL(`${origin}/trip/${tripId}?tab=people&modal=invite`);
  await page.locator('dialog[open]').getByRole('button', { name: 'Copy trip link' }).click();
  expect(await lastCopied(page)).toBe(`${origin}/trip/${tripId}`);
  await page.locator('dialog[open]').getByRole('button', { name: 'Close', exact: true }).click();

  await page
    .locator('.person-card', { hasText: 'Jamie' })
    .getByRole('button', { name: 'Copy link to Jamie', exact: true })
    .click();
  const jamieUrl = await lastCopied(page);
  expect(jamieUrl).toMatch(new RegExp(`^${origin}/trip/${tripId}\\?tab=people&person=[^&]+$`));

  // Settle up: record a payment and copy link to that payment.
  await selectTripTab(page, 'Settle up');
  await expect(page).toHaveURL(`${origin}/trip/${tripId}?tab=settle`);
  await page
    .locator('.unpaid-panel')
    .getByRole('button', { name: 'Settle', exact: true })
    .first()
    .click();
  await page.locator('dialog[open] button.payment-submit').click();
  await expect(page.locator('.payment-row')).toHaveCount(1);
  await page
    .locator('.payment-row')
    .first()
    .getByRole('button', { name: 'Copy payment link', exact: true })
    .click();
  const paymentUrl = await lastCopied(page);
  expect(paymentUrl).toMatch(new RegExp(`^${origin}/trip/${tripId}\\?tab=settle&payment=[^&]+$`));

  // Open every copied URL directly in a fresh context (including signed-out guest -> OAuth -> Join trip!).
  const guestContext = await browser.newContext();
  const guest = await guestContext.newPage();
  try {
    // Signed-out guest opens the compound recipe item link -> sign in -> join -> lands on the recipe!
    await guest.goto(saladItemUrl);
    await expect(guest.locator('html[data-hydrated=true]')).toHaveCount(1);
    await loginWithTelegram(guest, 'Elena', { telegramId: '790000002', navigate: false });
    await expect(guest).toHaveURL(saladItemUrl);
    await guest.getByRole('button', { name: 'Join trip', exact: true }).click();
    await expect(guest).toHaveURL(saladItemUrl);
    await expect(guest.getByRole('region', { name: 'Groceries' })).toBeVisible();
    await expect(guest.getByRole('region', { name: 'Drinks' })).toHaveCount(0);
    await expect(
      guest
        .getByRole('region', { name: 'Groceries' })
        .locator('.buy-item', { hasText: 'Caesar salad' })
        .locator('.sub-row', { hasText: 'Chicken breast' })
    ).toBeVisible();

    // Direct link to specific receipt opens receipt modal immediately.
    await guest.goto(receiptUrl);
    await expect(guest.locator('dialog[open]').locator('.receipt-item-open')).toContainText(
      'Brie cheese'
    );

    // Direct link to specific expense opens expense detail modal immediately.
    await guest.goto(expenseUrl);
    await expect(
      guest.locator('dialog[open]').getByRole('heading', { name: 'Shares' })
    ).toBeVisible();
    await expect(guest.locator('dialog[open]')).toContainText('Shared purchase');

    // Direct link to portions popover opens it automatically.
    await guest.goto(portionsUrl);
    await expect(guest.getByRole('dialog', { name: 'Portions for Caesar salad' })).toBeVisible();

    // Direct link to place photo opens ImageViewer directly.
    await guest.goto(photoUrl);
    await expect(guest.locator('dialog.image-viewer[open]')).toBeVisible();

    // Direct link to specific shopping list filters to that list.
    await guest.goto(groceriesListUrl);
    await expect(guest.getByRole('region', { name: 'Groceries' })).toBeVisible();
    await expect(guest.getByRole('region', { name: 'Drinks' })).toHaveCount(0);

    // Direct link to person packing list, person card, and payment.
    await guest.goto(mikaBringUrl);
    await expect(guest.locator('article[aria-label="Mika"]')).toContainText('Headlamp');

    await guest.goto(jamieUrl);
    await expect(guest.locator('.person-card', { hasText: 'Jamie' })).toBeVisible();

    await guest.goto(paymentUrl);
    await expect(guest.locator('.payment-row')).toHaveCount(1);

    // Mobile layout check: no horizontal overflow on lists, receipts, people, settle.
    await guest.setViewportSize({ width: 390, height: 844 });
    for (const url of [groceriesListUrl, receiptUrl, jamieUrl, paymentUrl]) {
      await guest.goto(url);
      await expect(guest.locator('html[data-hydrated=true]')).toHaveCount(1);
      expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true
      );
    }
  } finally {
    await guestContext.close();
  }
});
