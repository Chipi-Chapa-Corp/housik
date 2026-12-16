import { expect, test } from '@playwright/test';
import { createFixtureTrip, loginWithTelegram, selectTripTab } from './fixtures';

test('shopping lists with exclude/full choices and per-person packing lists work across members', async ({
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
    await groceriesCard.getByLabel('Quantity for Groceries').fill('2 kg');
    await groceriesCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(groceriesCard.getByText('Chicken thighs')).toBeVisible();

    await groceriesCard.getByLabel('Add item to Groceries').fill('Oat milk');
    await groceriesCard.getByLabel('Quantity for Groceries').fill('2 L');
    await groceriesCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(groceriesCard.getByText('Oat milk')).toBeVisible();

    await groceriesCard.getByLabel('Add item to Groceries').fill('Eggs');
    await groceriesCard.getByRole('button', { name: 'Add', exact: true }).click();

    const drinksCard = page.getByRole('region', { name: 'Drinks' });
    await drinksCard.getByLabel('Add item to Drinks').fill('Prosecco');
    await drinksCard.getByLabel('Quantity for Drinks').fill('3 bottles');
    await drinksCard.getByRole('button', { name: 'Add', exact: true }).click();

    const chickenRow = groceriesCard.locator('.buy-row', { hasText: 'Chicken thighs' });
    await chickenRow.getByRole('button', { name: 'Exclude', exact: true }).click();
    await expect(chickenRow.locator('.split-line')).toContainText('Without');
    await expect(chickenRow.locator('.split-line')).toContainText('Mika');

    const eggsRow = groceriesCard.locator('.buy-row', { hasText: 'Eggs' });
    await eggsRow.getByRole('button', { name: 'Mark Eggs bought', exact: true }).click();
    await expect(eggsRow).toHaveClass(/bought/);

    await guest.reload();
    await selectTripTab(guest, 'Lists');
    const guestGroceries = guest.getByRole('region', { name: 'Groceries' });
    const guestOatRow = guestGroceries.locator('.buy-row', { hasText: 'Oat milk' });
    await guestOatRow.getByRole('button', { name: 'Pay full', exact: true }).click();
    await expect(guestOatRow.locator('.split-line')).toContainText('Paid in full by');
    await expect(guestOatRow.locator('.split-line')).toContainText('Anna');

    await page.reload();
    await selectTripTab(page, 'Lists');
    const oatRow = page
      .getByRole('region', { name: 'Groceries' })
      .locator('.buy-row', { hasText: 'Oat milk' });
    await expect(oatRow.locator('.split-line')).toContainText('Paid in full by');
    await expect(oatRow.locator('.split-line')).toContainText('Anna');
    await expect(oatRow.getByRole('button', { name: 'Exclude', exact: true })).toHaveCount(0);
    await expect(oatRow.getByRole('button', { name: 'Split full', exact: true })).toBeVisible();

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
    await unassignedCard.getByLabel('Add unassigned item').fill('Trash bags');
    await unassignedCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(unassignedCard.getByText('Trash bags')).toBeVisible();

    await page.screenshot({ path: 'test-results/lists-bring-light.png', fullPage: true });

    await unassignedCard.getByRole('button', { name: "I'll bring", exact: true }).click();
    await expect(mikaCard.getByText('Trash bags')).toBeVisible();
    await expect(mikaCard.locator('.list-progress')).toHaveText('1 / 2');

    await mikaCard.getByRole('button', { name: 'Trash bags', exact: true }).click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByLabel('Quantity').fill('60 L');
    await dialog.getByLabel('Assigned to').selectOption({ label: 'Anna' });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('article[aria-label="Anna"]').getByText('Trash bags')).toBeVisible();
    await expect(page.locator('article[aria-label="Anna"]').getByText('60 L')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('tab', { name: /To buy/i }).click();
    await page.screenshot({ path: 'test-results/lists-buy-mobile.png', fullPage: true });
  } finally {
    await guestContext.close();
  }
});
