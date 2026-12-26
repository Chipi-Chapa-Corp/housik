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

    await expect(groceriesCard.locator('.list-progress')).toHaveCount(0);

    await groceriesCard.getByLabel('Add item to Groceries').fill('Caesar salad');
    await groceriesCard.getByRole('button', { name: 'Add', exact: true }).click();
    const saladItem = groceriesCard.locator('.buy-item', { hasText: 'Caesar salad' });
    await saladItem.getByRole('button', { name: 'Actions for Caesar salad', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Add ingredients', exact: true }).click();
    const saladDialog = page.locator('dialog[open]');
    await saladDialog.getByLabel('New ingredient name').fill('Chicken breast');
    await saladDialog.getByLabel('New ingredient amount per 1').fill('300');
    await saladDialog.getByLabel('New ingredient unit').fill('g');
    await saladDialog.getByRole('button', { name: 'Add', exact: true }).click();
    await saladDialog.getByLabel('New ingredient name').fill('Iceberg');
    await saladDialog.getByLabel('New ingredient amount per 1').fill('1');
    await saladDialog.getByLabel('New ingredient unit').fill('pcs');
    await saladDialog.getByRole('button', { name: 'Add', exact: true }).click();
    await saladDialog.getByLabel('New ingredient name').fill('Parmesan');
    await saladDialog.getByLabel('New ingredient amount per 1').fill('80');
    await saladDialog.getByLabel('New ingredient unit').fill('g');
    await saladDialog.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(saladItem.locator('.sub-row')).toHaveCount(3);
    await expect(saladItem.locator('.sub-leader')).toHaveCount(3);
    await expect(saladItem.locator('.portion-val-btn')).toHaveText('1');
    await expect(saladItem.locator('.my-portion-join')).toHaveCount(0);
    await expect(
      saladItem.locator('.sub-row', { hasText: 'Chicken breast' }).locator('.sub-qty-btn')
    ).toHaveText('300g');

    await saladItem
      .getByRole('button', { name: 'Increase portions for Caesar salad', exact: true })
      .click();
    await expect(saladItem.locator('.portion-val-btn')).toHaveText('2');
    await expect(
      saladItem.locator('.sub-row', { hasText: 'Chicken breast' }).locator('.sub-qty-btn')
    ).toHaveText('600g');
    await expect(
      saladItem.locator('.sub-row', { hasText: 'Iceberg' }).locator('.sub-qty-btn')
    ).toHaveText('2pcs');
    await expect(
      saladItem.locator('.sub-row', { hasText: 'Parmesan' }).locator('.sub-qty-btn')
    ).toHaveText('160g');

    // Assign dish owner via 3-dot menu and verify pill appears next to title
    await saladItem.getByRole('button', { name: 'Actions for Caesar salad', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Set owner', exact: true }).click();
    const ownerDialog = page.getByRole('dialog', { name: 'Owner for Caesar salad' });
    await expect(ownerDialog).toBeVisible();
    await ownerDialog.getByRole('button', { name: 'Mika', exact: true }).click();
    await expect(saladItem.locator('.item-owner-btn')).toHaveText('Mika');

    const parmesanRow = saladItem.locator('.sub-row', { hasText: 'Parmesan' });
    await parmesanRow
      .getByRole('button', { name: 'Edit per-unit quantity for Parmesan', exact: true })
      .click();
    await parmesanRow.getByLabel('Per 1 amount for Parmesan').fill('100');
    await parmesanRow
      .getByRole('button', { name: 'Save ingredient quantity', exact: true })
      .click();
    await expect(parmesanRow.locator('.sub-qty-btn')).toHaveText('200g');

    await parmesanRow.getByRole('button', { name: 'Mark Parmesan bought', exact: true }).click();
    await expect(saladItem.locator('.sub-row').last()).toContainText('Parmesan');
    await expect(saladItem.locator('.sub-cue')).toContainText('1/3');

    await groceriesCard.getByRole('button', { name: 'Collapse all', exact: true }).click();
    await expect(saladItem.locator('.sub-row')).toHaveCount(0);
    await groceriesCard.getByRole('button', { name: 'Expand all', exact: true }).click();
    await expect(saladItem.locator('.sub-row')).toHaveCount(3);

    const drinksCard = page.getByRole('region', { name: 'Drinks' });
    await drinksCard.getByLabel('Add item to Drinks').fill('Prosecco');
    await drinksCard.getByLabel('Amount for Drinks').fill('3');
    await drinksCard.getByLabel('Unit for Drinks').fill('bottles');
    await drinksCard.getByRole('button', { name: 'Add', exact: true }).click();

    const chickenRow = groceriesCard.locator('.buy-row', { hasText: 'Chicken thighs' });
    await expect(chickenRow.locator('.portion-val-btn')).toHaveText('2');
    await expect(chickenRow.locator('.portion-total-btn')).toHaveText('kg');
    await chickenRow
      .getByRole('button', { name: 'Increase portions for Chicken thighs', exact: true })
      .click();
    await expect(chickenRow.locator('.portion-val-btn')).toHaveText('3');

    await chickenRow
      .getByRole('button', { name: 'Actions for Chicken thighs', exact: true })
      .click();
    await expect(page.getByRole('menuitem', { name: 'Exclude me', exact: true })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Pay in full', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await chickenRow
      .getByRole('button', { name: 'Portions for Chicken thighs', exact: true })
      .click();
    const chickenDialog = page.getByRole('dialog', { name: 'Portions for Chicken thighs' });
    await expect(chickenDialog).toBeVisible();
    await chickenDialog.getByLabel('Per portion amount for Chicken thighs').fill('250');
    await chickenDialog.getByLabel('Unit for Chicken thighs').fill('g');
    await chickenDialog.getByRole('button', { name: 'Save portion settings', exact: true }).click();
    await expect(chickenRow.locator('.portion-val-btn')).toHaveText('3');
    await expect(chickenRow.locator('.portion-total-val')).toHaveText('750g');
    await chickenRow
      .getByRole('button', { name: 'Increase portions for Chicken thighs', exact: true })
      .click();
    await expect(chickenRow.locator('.portion-val-btn')).toHaveText('4');
    await expect(chickenRow.locator('.portion-total-val')).toHaveText('1000g');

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

    // Add long Russian titles/units to verify mobile/iOS layout never crushes titles
    await groceriesCard
      .getByLabel('Add item to Groceries')
      .fill('Таблетки для посудомойки (купить, если хозяин не подтвердит запас)');
    await groceriesCard.getByLabel('Amount for Groceries').fill('6');
    await groceriesCard.getByLabel('Unit for Groceries').fill('шт.');
    await groceriesCard.getByRole('button', { name: 'Add', exact: true }).click();

    await groceriesCard
      .getByLabel('Add item to Groceries')
      .fill('Средство для ручной мойки посуды');
    await groceriesCard.getByLabel('Amount for Groceries').fill('1');
    await groceriesCard.getByLabel('Unit for Groceries').fill('маленький флакон');
    await groceriesCard.getByRole('button', { name: 'Add', exact: true }).click();

    await guest.reload();
    await selectTripTab(guest, 'Lists');
    const guestGroceries = guest.getByRole('region', { name: 'Groceries' });
    const guestSalad = guestGroceries.locator('.buy-item', { hasText: 'Caesar salad' });
    await expect(guestSalad.locator('.portion-val-btn')).toHaveText('2');
    await expect(guestSalad.locator('.item-owner-btn')).toHaveText('Mika');
    await guestSalad
      .getByRole('button', { name: 'Increase portions for Caesar salad', exact: true })
      .click();
    await expect(guestSalad.locator('.portion-val-btn')).toHaveText('3');
    await expect(
      guestSalad.locator('.sub-row', { hasText: 'Chicken breast' }).locator('.sub-qty-btn')
    ).toHaveText('900g');

    // Switch dish owner directly from the pill
    await guestSalad.locator('.item-owner-btn').click();
    const guestOwnerDialog = guest.getByRole('dialog', { name: 'Owner for Caesar salad' });
    await guestOwnerDialog.getByRole('button', { name: 'Anna', exact: true }).click();
    await expect(guestSalad.locator('.item-owner-btn')).toHaveText('Anna');

    const guestOatRow = guestGroceries.locator('.buy-row', { hasText: 'Oat milk' });
    await guestOatRow.getByRole('button', { name: 'Portions for Oat milk', exact: true }).click();
    const guestOatDialog = guest.getByRole('dialog', { name: 'Portions for Oat milk' });
    await guestOatDialog.getByLabel('Per portion amount for Oat milk').fill('0.5');
    await guestOatDialog.getByLabel('Unit for Oat milk').fill('L');
    await guestOatDialog
      .getByRole('button', { name: 'Save portion settings', exact: true })
      .click();
    await expect(guestOatRow.locator('.portion-val-btn')).toHaveText('2');
    await expect(guestOatRow.locator('.portion-total-val')).toHaveText('1L');

    await page.reload();
    await selectTripTab(page, 'Lists');
    const refreshedSalad = page
      .getByRole('region', { name: 'Groceries' })
      .locator('.buy-item', { hasText: 'Caesar salad' });
    await expect(refreshedSalad.locator('.portion-val-btn')).toHaveText('3');
    await expect(refreshedSalad.locator('.item-owner-btn')).toHaveText('Anna');
    await refreshedSalad
      .getByRole('button', { name: 'Increase portions for Caesar salad', exact: true })
      .click();
    await expect(refreshedSalad.locator('.portion-val-btn')).toHaveText('4');
    await expect(
      refreshedSalad.locator('.sub-row', { hasText: 'Parmesan' }).locator('.sub-qty-btn')
    ).toHaveText('400g');
    await refreshedSalad
      .getByRole('button', { name: 'Decrease portions for Caesar salad', exact: true })
      .click();
    await expect(refreshedSalad.locator('.portion-val-btn')).toHaveText('3');

    const oatRow = page
      .getByRole('region', { name: 'Groceries' })
      .locator('.buy-row', { hasText: 'Oat milk' });
    await expect(oatRow.locator('.portion-total-val')).toHaveText('1L');
    await expect(oatRow.locator('.split-line')).toHaveCount(0);

    await page.getByRole('button', { name: 'Hide bought', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Groceries' }).getByText('Eggs')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Groceries' }).getByText('Parmesan')).toHaveCount(
      0
    );
    await page.getByRole('button', { name: 'Show bought (2)', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Groceries' }).getByText('Eggs')).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Groceries' }).getByText('Parmesan')
    ).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'Groceries' })
        .locator('.buy-item', { hasText: 'Caesar salad' })
        .locator('.sub-row', { hasText: 'Parmesan' })
        .locator('.sub-qty-btn')
    ).toHaveText('300g');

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
    await expect(mikaCard.locator('.list-progress')).toHaveCount(0);
    await expect(
      mikaCard.getByRole('button', { name: 'Uncheck JBL speaker', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');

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
    await expect(mikaCard.locator('.bring-row')).toHaveCount(3);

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
    const mobileDetergentTitle = page
      .locator('.buy-row', { hasText: 'Средство для ручной мойки посуды' })
      .locator('.item-title');
    await expect(mobileDetergentTitle).toBeVisible();
    const detergentBox = (await mobileDetergentTitle.boundingBox())!;
    expect(detergentBox.width).toBeGreaterThan(180);
    expect(detergentBox.height).toBeLessThan(64);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.screenshot({ path: 'test-results/lists-buy-mobile-light.png', fullPage: true });
    await page
      .getByRole('button', { name: 'Switch to dark theme', exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForTimeout(260);
    await page.screenshot({ path: 'test-results/lists-buy-mobile-dark.png', fullPage: true });
  } finally {
    await guestContext.close();
  }
});

test('drag and drop reorders shopping items, cross-list items, ingredients, and packing items and persists after reload', async ({
  page
}) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '710000099' });
  await createFixtureTrip(page, { people: true });
  await selectTripTab(page, 'Lists');

  async function dragHandleTo(
    handleLocator: ReturnType<typeof page.locator>,
    targetY: number,
    targetX?: number
  ) {
    await expect(handleLocator).toBeVisible();
    const start = (await handleLocator.boundingBox())!;
    const fromX = start.x + start.width / 2;
    const fromY = start.y + start.height / 2;
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(targetX ?? fromX, targetY, { steps: 12 });
    await page.mouse.up();
  }

  // Create three shopping lists
  await page.locator('.lists-heading').getByRole('button', { name: 'New list' }).click();
  await page.getByLabel('List name').fill('Groceries');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.locator('.lists-heading').getByRole('button', { name: 'New list' }).click();
  await page.getByLabel('List name').fill('Drinks');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.locator('.lists-heading').getByRole('button', { name: 'New list' }).click();
  await page.getByLabel('List name').fill('Snacks');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(
    page.locator('[data-shopping-list-id]:not([data-shopping-list-id^="temp-"])')
  ).toHaveCount(3);

  const groceries = page.getByRole('region', { name: 'Groceries' });
  const drinks = page.getByRole('region', { name: 'Drinks' });
  const snacks = page.getByRole('region', { name: 'Snacks' });

  for (const title of ['Bread', 'Cheese', 'Salad']) {
    await groceries.getByLabel('Add item to Groceries').fill(title);
    await groceries.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(groceries.locator('.buy-item', { hasText: title })).toBeVisible();
  }
  await drinks.getByLabel('Add item to Drinks').fill('Water');
  await drinks.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(drinks.locator('.buy-item', { hasText: 'Water' })).toBeVisible();

  // Add 3 ingredients to Salad
  const salad = groceries.locator('.buy-item', { hasText: 'Salad' });
  await salad.getByRole('button', { name: 'Actions for Salad', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Add ingredients', exact: true }).click();
  const editDialog = page.locator('dialog[open]');
  for (const [name, amt, unit] of [
    ['Tomatoes', '300', 'g'],
    ['Cucumbers', '2', 'pcs'],
    ['Feta', '150', 'g']
  ]) {
    await editDialog.getByLabel('New ingredient name').fill(name);
    await editDialog.getByLabel('New ingredient amount per 1').fill(amt);
    await editDialog.getByLabel('New ingredient unit').fill(unit);
    await editDialog.getByRole('button', { name: 'Add', exact: true }).click();
  }
  // Reorder inside Edit item modal: drag Feta above Tomatoes
  const tomatoesDraft = (await editDialog.locator('.ing-editor-row').first().boundingBox())!;
  await dragHandleTo(
    editDialog.getByRole('button', { name: 'Reorder Feta', exact: true }),
    tomatoesDraft.y + 4
  );
  await expect
    .poll(() =>
      editDialog
        .locator('.ing-editor-row input[aria-label="Ingredient name"]')
        .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value))
    )
    .toEqual(['Feta', 'Tomatoes', 'Cucumbers']);
  await editDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(salad.locator('.sub-name')).toHaveText(['Feta', 'Tomatoes', 'Cucumbers']);
  await expect(salad.locator('[data-sub-item-id]:not([data-sub-item-id^="temp-"])')).toHaveCount(3);
  await page.waitForTimeout(220);

  // Reorder inline ingredients: drag Cucumbers above Feta
  const fetaRowBox = (await salad.locator('.sub-row', { hasText: 'Feta' }).boundingBox())!;
  await dragHandleTo(
    salad.getByRole('button', { name: 'Reorder Cucumbers', exact: true }),
    fetaRowBox.y + 4
  );
  await expect(salad.locator('.sub-name')).toHaveText(['Cucumbers', 'Feta', 'Tomatoes']);

  // Reorder shopping items within Groceries: drag Salad above Bread
  const breadBox = (await groceries.locator('.buy-item', { hasText: 'Bread' }).boundingBox())!;
  await dragHandleTo(
    groceries.getByRole('button', { name: 'Reorder Salad', exact: true }),
    breadBox.y + 4
  );
  await expect(groceries.locator('.item-title')).toHaveText(['Salad', 'Bread', 'Cheese']);

  // Drag Cheese from Groceries into Drinks above Water
  const waterBox = (await drinks.locator('.buy-item', { hasText: 'Water' }).boundingBox())!;
  await dragHandleTo(
    groceries.getByRole('button', { name: 'Reorder Cheese', exact: true }),
    waterBox.y + 4,
    waterBox.x + 60
  );
  await expect(groceries.locator('.item-title')).toHaveText(['Salad', 'Bread']);
  await expect(drinks.locator('.item-title')).toHaveText(['Cheese', 'Water']);

  // Reorder shopping lists: drag Snacks above Groceries and verify lists collapse to headers mid-drag
  const groceriesHeadBox = (await groceries.locator('.list-card-head').boundingBox())!;
  const snacksHandle = snacks.getByRole('button', { name: 'Reorder Snacks', exact: true });
  const snacksHandleBox = (await snacksHandle.boundingBox())!;
  await page.mouse.move(
    snacksHandleBox.x + snacksHandleBox.width / 2,
    snacksHandleBox.y + snacksHandleBox.height / 2
  );
  await page.mouse.down();
  await page.mouse.move(snacksHandleBox.x + snacksHandleBox.width / 2, snacksHandleBox.y - 24, {
    steps: 4
  });
  await expect(page.locator('.list-stack.dragging-lists')).toHaveCount(1);
  await expect(groceries.locator('.buy-item').first()).toBeHidden();
  await expect(groceries.locator('.write-row')).toBeHidden();
  await expect(groceries.locator('.list-drag-count')).toHaveText('2 items');
  const collapsedGroceriesBox = (await groceries.boundingBox())!;
  expect(collapsedGroceriesBox.height).toBeLessThan(90);
  await page.mouse.move(
    snacksHandleBox.x + snacksHandleBox.width / 2,
    Math.min(groceriesHeadBox.y + 8, collapsedGroceriesBox.y + 8),
    { steps: 10 }
  );
  await page.mouse.up();
  await expect(page.locator('.list-stack.dragging-lists')).toHaveCount(0);
  await expect(groceries.locator('.buy-item').first()).toBeVisible();
  await expect(groceries.locator('.write-row')).toBeVisible();
  await expect(page.locator('.list-card-head h3')).toHaveText(['Snacks', 'Groceries', 'Drinks']);
  await expect(page.locator('.lists-toolbar [aria-label="Shopping lists"] button')).toHaveText([
    'All',
    'Snacks',
    'Groceries',
    'Drinks'
  ]);

  // Keyboard reorder: move Drinks up above Groceries
  const drinksListHandle = drinks.getByRole('button', { name: 'Reorder Drinks', exact: true });
  await drinksListHandle.focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.list-card-head h3')).toHaveText(['Snacks', 'Drinks', 'Groceries']);
  await expect(page.locator('.lists-toolbar [aria-label="Shopping lists"] button')).toHaveText([
    'All',
    'Snacks',
    'Drinks',
    'Groceries'
  ]);

  // Filtering to a single list hides list reorder handle; returning to All restores it
  await page
    .locator('.lists-toolbar [aria-label="Shopping lists"]')
    .getByRole('button', { name: 'Drinks', exact: true })
    .click();
  await expect(drinks.getByRole('button', { name: 'Reorder Drinks', exact: true })).toHaveCount(0);
  await page
    .locator('.lists-toolbar [aria-label="Shopping lists"]')
    .getByRole('button', { name: 'All', exact: true })
    .click();
  await expect(drinks.getByRole('button', { name: 'Reorder Drinks', exact: true })).toBeVisible();

  // Reload and verify all list + shopping + ingredient + cross-list order persisted
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await expect(page.locator('.list-card-head h3')).toHaveText(['Snacks', 'Drinks', 'Groceries']);
  await expect(page.locator('.lists-toolbar [aria-label="Shopping lists"] button')).toHaveText([
    'All',
    'Snacks',
    'Drinks',
    'Groceries'
  ]);
  await expect(groceries.locator('.item-title')).toHaveText(['Salad', 'Bread']);
  await expect(drinks.locator('.item-title')).toHaveText(['Cheese', 'Water']);
  await expect(
    groceries.locator('.buy-item', { hasText: 'Salad' }).locator('.sub-name')
  ).toHaveText(['Cucumbers', 'Feta', 'Tomatoes']);

  // Switch to To bring: reorder Mika's items + drag Unassigned item into Mika's card
  await page.getByRole('tab', { name: /To bring/i }).click();
  const mikaCard = page.locator('article[aria-label="Mika"]');
  const unassignedCard = page.locator('article[aria-label="Unassigned"]');
  for (const title of ['Charger', 'Speaker', 'Flashlight']) {
    await mikaCard.getByLabel('Add item for Mika').fill(title);
    await mikaCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(mikaCard.locator('.bring-row', { hasText: title })).toBeVisible();
  }
  await expect(
    mikaCard.locator('[data-bring-item-id]:not([data-bring-item-id^="temp-"])')
  ).toHaveCount(3);
  for (const title of ['Cards', 'Matches']) {
    await unassignedCard.getByLabel('Add unassigned item').fill(title);
    await unassignedCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(unassignedCard.locator('.bring-row', { hasText: title })).toBeVisible();
  }
  await expect(
    unassignedCard.locator('[data-bring-item-id]:not([data-bring-item-id^="temp-"])')
  ).toHaveCount(2);

  // Reorder Mika's items: drag Flashlight above Charger
  const chargerBox = (await mikaCard.locator('.bring-row', { hasText: 'Charger' }).boundingBox())!;
  await dragHandleTo(
    mikaCard.getByRole('button', { name: 'Reorder Flashlight', exact: true }),
    chargerBox.y + 4
  );
  await expect(mikaCard.locator('.bring-label')).toHaveText(['Flashlight', 'Charger', 'Speaker']);

  // Reorder Unassigned: drag Matches above Cards
  const cardsBox = (await unassignedCard
    .locator('.bring-row', { hasText: 'Cards' })
    .boundingBox())!;
  await dragHandleTo(
    unassignedCard.getByRole('button', { name: 'Reorder Matches', exact: true }),
    cardsBox.y + 4
  );
  await expect(unassignedCard.locator('.bring-label')).toHaveText(['Matches', 'Cards']);

  // Drag Cards from Unassigned onto Mika's card above Flashlight
  const flashlightBox = (await mikaCard
    .locator('.bring-row', { hasText: 'Flashlight' })
    .boundingBox())!;
  await dragHandleTo(
    unassignedCard.getByRole('button', { name: 'Reorder Cards', exact: true }),
    flashlightBox.y + 4,
    flashlightBox.x + 40
  );
  await expect(mikaCard.locator('.bring-label')).toHaveText([
    'Cards',
    'Flashlight',
    'Charger',
    'Speaker'
  ]);
  await expect(unassignedCard.locator('.bring-label')).toHaveText(['Matches']);

  // Reload and verify To bring order persisted
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await expect(mikaCard.locator('.bring-label')).toHaveText([
    'Cards',
    'Flashlight',
    'Charger',
    'Speaker'
  ]);
  await expect(unassignedCard.locator('.bring-label')).toHaveText(['Matches']);

  // Mobile check: no horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('tab', { name: /To buy/i }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('mobile shopping list filter tabs stay single-line and scroll horizontally without page overflow', async ({
  page
}) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '710000019' });
  await createFixtureTrip(page, { people: false });
  await selectTripTab(page, 'Lists');

  for (const name of ['Салаты 🥗', 'Горячее 🍗', 'Закуски 🧀', 'Сладкое/фрукты 🍊', 'Напитки 🥂']) {
    await page.locator('.lists-heading').getByRole('button', { name: 'New list' }).click();
    await page.getByLabel('List name').fill(name);
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  }

  await page.setViewportSize({ width: 390, height: 844 });

  const layout = await page.evaluate(() => {
    const filters = document.querySelector<HTMLElement>('.lists-toolbar .filters')!;
    const buttons = [...filters.querySelectorAll<HTMLButtonElement>('button')];
    const filtersRect = filters.getBoundingClientRect();
    const firstCard = document.querySelector<HTMLElement>('.list-card')!;
    const cardRect = firstCard.getBoundingClientRect();
    return {
      docOverflow: document.documentElement.scrollWidth - innerWidth,
      filtersScrollable: filters.scrollWidth > filters.clientWidth,
      filtersRight: filtersRect.right,
      cardRight: cardRect.right,
      innerWidth,
      maxButtonHeight: Math.max(...buttons.map((b) => b.getBoundingClientRect().height))
    };
  });

  expect(layout.docOverflow).toBeLessThanOrEqual(0);
  expect(layout.filtersScrollable).toBe(true);
  expect(layout.filtersRight).toBeLessThanOrEqual(layout.innerWidth);
  expect(Math.abs(layout.filtersRight - layout.cardRight)).toBeLessThanOrEqual(2);
  expect(layout.maxButtonHeight).toBeLessThanOrEqual(44);

  const lastTab = page.locator('.lists-toolbar .filters button', { hasText: 'Напитки 🥂' });
  await lastTab.click();
  await expect(lastTab).toHaveClass(/active/);
  await expect(page.getByRole('region', { name: 'Напитки 🥂' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Салаты 🥗' })).toHaveCount(0);

  const scrolled = await page.evaluate(() => {
    const filters = document.querySelector<HTMLElement>('.lists-toolbar .filters')!;
    const active = filters.querySelector<HTMLElement>('button.active')!;
    const fRect = filters.getBoundingClientRect();
    const aRect = active.getBoundingClientRect();
    return {
      scrollLeft: filters.scrollLeft,
      visibleInStrip: aRect.left >= fRect.left - 1 && aRect.right <= fRect.right + 1
    };
  });
  expect(scrolled.scrollLeft).toBeGreaterThan(0);
  expect(scrolled.visibleInStrip).toBe(true);
});
