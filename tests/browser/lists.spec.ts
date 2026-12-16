import { expect, test } from '@playwright/test';
import { createFixtureTrip, loginWithTelegram, selectTripTab } from './fixtures';

test('shopping lists with quantity stepper, 3-dot split menu, bottom sort, and packing lists work across members', async ({
  page,
  browser
}) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '710000001' });
  const { path } = await createFixtureTrip(page, { people: false });

  const guestContext = await browser.newContext();
  const guest = await guestContext.newPage();
  try {
    await loginWithTelegram(guest, 'Anna', { telegramId: '710000002' });
    await guest.goto(path);
    await guest.getByRole('button', { name: 'Join trip', exact: true }).click();
    await expect(guest.locator('.trip-heading')).toBeVisible();

    await page.reload();
    await selectTripTab(page, 'Lists');

    await page.locator('.lists-heading').getByRole('button', { name: 'New list' }).click();
    await page.getByLabel('List name').fill('Groceries');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Groceries', exact: true })).toBeVisible();

    await page.locator('.lists-heading').getByRole('button', { name: 'New list' }).click();
    await page.getByLabel('List name').fill('Drinks');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Drinks', exact: true })).toBeVisible();

    const groceriesCard = page.getByRole('region', { name: 'Groceries' });
    await groceriesCard.getByLabel('Add item to Groceries').fill('Chicken thighs');
    await groceriesCard.getByLabel('Amount for Groceries').fill('2');
    await groceriesCard.getByLabel('Unit for Groceries').fill('kg');
    await groceriesCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(groceriesCard.getByText('Chicken thighs')).toBeVisible();

    await groceriesCard.getByLabel('Add item to Groceries').fill('Oat milk');
    await groceriesCard.getByLabel('Amount for Groceries').fill('2');
    await groceriesCard.getByLabel('Unit for Groceries').fill('L');
    await groceriesCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(groceriesCard.getByText('Oat milk')).toBeVisible();

    await groceriesCard.getByLabel('Add item to Groceries').fill('Eggs');
    await groceriesCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(groceriesCard.getByText('Eggs')).toBeVisible();

    const drinksCard = page.getByRole('region', { name: 'Drinks' });
    await drinksCard.getByLabel('Add item to Drinks').fill('Prosecco');
    await drinksCard.getByLabel('Amount for Drinks').fill('3');
    await drinksCard.getByLabel('Unit for Drinks').fill('bottles');
    await drinksCard.getByRole('button', { name: 'Add', exact: true }).click();

    const chickenRow = groceriesCard.locator('.buy-row', { hasText: 'Chicken thighs' });
    await chickenRow.getByRole('button', { name: 'Increase Chicken thighs', exact: true }).click();
    await expect(chickenRow.locator('.qty-value-btn')).toHaveText('3kg');

    await chickenRow
      .getByRole('button', { name: 'Edit quantity for Chicken thighs', exact: true })
      .click();
    await chickenRow.getByLabel('Amount for Chicken thighs').fill('500');
    await chickenRow.getByLabel('Unit for Chicken thighs').fill('g');
    await chickenRow.getByRole('button', { name: 'Save quantity', exact: true }).click();
    await expect(chickenRow.locator('.qty-value-btn')).toHaveText('500g');

    await chickenRow
      .getByRole('button', { name: 'Actions for Chicken thighs', exact: true })
      .click();
    await page.getByRole('menuitem', { name: 'Exclude me', exact: true }).click();
    await expect(chickenRow.locator('.split-line')).toContainText('Without');
    await expect(chickenRow.locator('.split-line')).toContainText('Mika');

    await chickenRow
      .getByRole('button', { name: 'Mark Chicken thighs bought', exact: true })
      .click();
    await expect(groceriesCard.locator('.buy-row').last()).toContainText('Chicken thighs');
    await chickenRow
      .getByRole('button', { name: 'Mark Chicken thighs not bought', exact: true })
      .click();

    const eggsRow = groceriesCard.locator('.buy-row', { hasText: 'Eggs' });
    await eggsRow.getByRole('button', { name: 'Mark Eggs bought', exact: true }).click();
    await expect(groceriesCard.locator('.buy-row').last()).toContainText('Eggs');

    await guest.reload();
    await selectTripTab(guest, 'Lists');
    const guestGroceries = guest.getByRole('region', { name: 'Groceries' });
    const guestOatRow = guestGroceries.locator('.buy-row', { hasText: 'Oat milk' });
    await guestOatRow.getByRole('button', { name: 'Actions for Oat milk', exact: true }).click();
    await guest.getByRole('menuitem', { name: 'Pay in full', exact: true }).click();
    await expect(guestOatRow.locator('.split-line')).toContainText('Paid in full by');
    await expect(guestOatRow.locator('.split-line')).toContainText('Anna');

    await page.reload();
    await selectTripTab(page, 'Lists');
    const oatRow = page
      .getByRole('region', { name: 'Groceries' })
      .locator('.buy-row', { hasText: 'Oat milk' });
    await expect(oatRow.locator('.split-line')).toContainText('Paid in full by');
    await expect(oatRow.locator('.split-line')).toContainText('Anna');
    await oatRow.getByRole('button', { name: 'Actions for Oat milk', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Exclude me', exact: true })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Split full', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Hide bought', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Groceries' }).getByText('Eggs')).toHaveCount(0);
    await page.getByRole('button', { name: 'Show bought (1)', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Groceries' }).getByText('Eggs')).toBeVisible();

    await page.screenshot({ path: 'test-results/lists-buy-light.png', fullPage: true });
    await page
      .getByRole('button', { name: 'Switch to dark theme', exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForTimeout(260);
    await page.screenshot({ path: 'test-results/lists-buy-dark.png', fullPage: true });
    await page
      .getByRole('button', { name: 'Switch to light theme', exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForTimeout(260);

    await page.getByRole('tab', { name: /To bring/i }).click();
    const mikaCard = page.locator('article[aria-label="Mika"]');
    await mikaCard.getByLabel('Add item for Mika').fill('JBL speaker');
    await mikaCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(mikaCard.getByText('JBL speaker')).toBeVisible();

    await mikaCard.getByRole('button', { name: 'Mark JBL speaker packed', exact: true }).click();
    await expect(mikaCard.locator('.list-progress')).toHaveText('1 / 1');

    const unassignedCard = page.locator('article[aria-label="Unassigned"]');
    const unassignedInput = unassignedCard.getByLabel('Add unassigned item');
    await unassignedInput.focus();
    const focusedBg = await unassignedInput.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(focusedBg).toBe('rgba(0, 0, 0, 0)');

    await unassignedInput.fill('Trash bags');
    await unassignedCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(unassignedCard.getByText('Trash bags')).toBeVisible();

    await unassignedInput.fill('Power strip');
    await unassignedCard.getByLabel('Amount', { exact: true }).fill('2');
    await unassignedCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(unassignedCard.locator('.bring-row', { hasText: 'Power strip' })).toHaveCount(2);

    await unassignedCard.getByRole('button', { name: 'Everybody', exact: true }).click();
    await expect(unassignedCard.getByLabel('Amount', { exact: true })).toBeDisabled();
    await unassignedInput.fill('Passport');
    await unassignedCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(mikaCard.getByText('Passport')).toBeVisible();
    await expect(page.locator('article[aria-label="Anna"]').getByText('Passport')).toBeVisible();
    await unassignedCard.getByRole('button', { name: 'Everybody', exact: true }).click();

    await page.screenshot({ path: 'test-results/lists-bring-light.png', fullPage: true });

    await page
      .getByRole('button', { name: 'Switch to dark theme', exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForTimeout(260);
    await unassignedInput.focus();
    await page.screenshot({ path: 'test-results/lists-bring-dark.png', fullPage: true });
    await page
      .getByRole('button', { name: 'Switch to light theme', exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForTimeout(260);

    await unassignedCard
      .locator('.bring-row', { hasText: 'Trash bags' })
      .getByRole('button', { name: "I'll bring", exact: true })
      .click();
    await expect(mikaCard.getByText('Trash bags')).toBeVisible();
    await expect(mikaCard.locator('.list-progress')).toHaveText('1 / 3');

    await mikaCard.getByRole('button', { name: 'Trash bags', exact: true }).click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByLabel('Quantity').fill('60 L');
    await dialog.getByLabel('Assigned to').selectOption({ label: 'Anna' });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('article[aria-label="Anna"]').getByText('Trash bags')).toBeVisible();
    await expect(page.locator('article[aria-label="Anna"]').getByText('60 L')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: 'test-results/lists-bring-mobile.png', fullPage: true });
    await page.getByRole('tab', { name: /To buy/i }).click();
    await page.screenshot({ path: 'test-results/lists-buy-mobile.png', fullPage: true });
  } finally {
    await guestContext.close();
  }
});
