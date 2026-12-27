import { expect, test } from '@playwright/test';
import { createFixtureTrip, loginWithTelegram, selectTripTab } from './fixtures';

test('consumption grid drives read-only shopping list portions across members and packing lists work', async ({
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
    await page.locator('.new-list-card').getByRole('button', { name: 'Food', exact: true }).click();
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Groceries', exact: true })).toBeVisible();

    await page.locator('.lists-heading').getByRole('button', { name: 'New list' }).click();
    await page.getByLabel('List name').fill('Drinks');
    await page.locator('.new-list-card').getByRole('button', { name: 'Food', exact: true }).click();
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Drinks', exact: true })).toBeVisible();

    await page.locator('.lists-heading').getByRole('button', { name: 'New list' }).click();
    await page.getByLabel('List name').fill('Household');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Household', exact: true })).toBeVisible();

    const groceriesCard = page.getByRole('region', { name: 'Groceries' });
    await groceriesCard.getByLabel('Add item to Groceries').fill('Chicken thighs');
    await groceriesCard.getByLabel('Per portion for Groceries').fill('250');
    await groceriesCard.getByLabel('Unit for Groceries').fill('g');
    await groceriesCard.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(groceriesCard.getByText('Chicken thighs')).toBeVisible();

    await groceriesCard.getByLabel('Add item to Groceries').fill('Oat milk');
    await groceriesCard.getByLabel('Per portion for Groceries').fill('0.5');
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
    await expect(saladDialog.getByLabel('Portions')).toHaveCount(0);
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

    // Unscheduled items have no portion controls and no portions badge in To buy.
    await expect(saladItem.locator('.portion-stepper')).toHaveCount(0);
    await expect(saladItem.locator('.row-qty')).toHaveCount(0);
    await expect(saladItem.locator('.sub-row')).toHaveCount(3);
    await expect(
      saladItem.locator('.sub-row', { hasText: 'Chicken breast' }).locator('.sub-qty-btn')
    ).toHaveText('0g');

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

    await parmesanRow.getByRole('button', { name: 'Mark Parmesan bought', exact: true }).click();
    await expect(saladItem.locator('.sub-row').last()).toContainText('Parmesan');
    await expect(saladItem.locator('.sub-cue')).toContainText('1/3');

    await groceriesCard.getByRole('button', { name: 'Collapse all', exact: true }).click();
    await expect(saladItem.locator('.sub-row')).toHaveCount(0);
    await groceriesCard.getByRole('button', { name: 'Expand all', exact: true }).click();
    await expect(saladItem.locator('.sub-row')).toHaveCount(3);

    const drinksCard = page.getByRole('region', { name: 'Drinks' });
    await drinksCard.getByLabel('Add item to Drinks').fill('Prosecco');
    await drinksCard.getByLabel('Unit for Drinks').fill('bottles');
    await drinksCard.getByRole('button', { name: 'Add', exact: true }).click();

    await drinksCard.getByLabel('Add item to Drinks').fill('Sparkling water');
    await drinksCard.getByLabel('Unit for Drinks').fill('L');
    await drinksCard.getByRole('button', { name: 'Add', exact: true }).click();

    // Non-food list items have editable quantities and stay outside Consumption.
    const householdCard = page.getByRole('region', { name: 'Household' });
    await householdCard
      .getByLabel('Add item to Household')
      .fill('Таблетки для посудомойки (купить, если хозяин не подтвердит запас)');
    await householdCard.getByLabel('Amount for Household').fill('6');
    await householdCard.getByLabel('Unit for Household').fill('pcs');
    await householdCard.getByRole('button', { name: 'Add', exact: true }).click();

    const tabsHouseholdRow = householdCard.locator('.buy-row', {
      hasText: 'Таблетки для посудомойки'
    });
    await expect(tabsHouseholdRow.locator('.qty-val-btn')).toHaveText('6');
    await tabsHouseholdRow
      .getByRole('button', {
        name: 'Increase quantity for Таблетки для посудомойки (купить, если хозяин не подтвердит запас)',
        exact: true
      })
      .click();
    await expect(tabsHouseholdRow.locator('.qty-val-btn')).toHaveText('7');
    await tabsHouseholdRow
      .getByRole('button', {
        name: 'Decrease quantity for Таблетки для посудомойки (купить, если хозяин не подтвердит запас)',
        exact: true
      })
      .click();
    await expect(tabsHouseholdRow.locator('.qty-val-btn')).toHaveText('6');

    await householdCard
      .getByLabel('Add item to Household')
      .fill('Средство для ручной мойки посуды');
    await householdCard.getByRole('button', { name: 'Add', exact: true }).click();

    const eggsRow = groceriesCard.locator('.buy-row', { hasText: 'Eggs' });
    await eggsRow.getByRole('button', { name: 'Mark Eggs bought', exact: true }).click();
    await expect(groceriesCard.locator('.buy-row').last()).toContainText('Eggs');

    // Switch to Consumption tab and verify Unscheduled list tabs + non-food exclusion + icons.
    await page.getByRole('tab', { name: 'Consumption', exact: true }).click();
    const board = page.getByRole('region', { name: 'Consumption schedule' });
    await expect(board).toBeVisible();
    await expect(board.locator('.day-ico svg').first()).toBeVisible();
    await expect(board.locator('.slot-ico svg').first()).toBeVisible();

    const unscheduledTray = page.getByRole('region', { name: 'Unscheduled items' });
    await expect(unscheduledTray).toContainText('Caesar salad');
    await expect(unscheduledTray).toContainText('Chicken thighs');
    await expect(unscheduledTray).toContainText('Prosecco');
    await expect(unscheduledTray).not.toContainText('Таблетки для посудомойки');

    const trayTabs = unscheduledTray.getByRole('tablist', { name: 'Unscheduled lists' });
    await expect(trayTabs).toBeVisible();
    await trayTabs.getByRole('tab', { name: /Drinks/ }).click();
    await expect(unscheduledTray).toContainText('Prosecco');
    await expect(unscheduledTray).toContainText('Sparkling water');
    await expect(unscheduledTray).not.toContainText('Caesar salad');
    await trayTabs.getByRole('tab', { name: 'All', exact: true }).click();
    await expect(unscheduledTray).toContainText('Caesar salad');

    // Place Caesar salad & Chicken thighs into Day 1 Dinner via the slot +Add picker.
    const day1 = board.locator('.day-row').first();
    const day1Dinner = day1.locator('.slot-cell[data-slot-title="Dinner"]');
    await day1Dinner.locator('.slot-add-btn').click();
    const pickerDialog = page.locator('.picker-popover:popover-open');
    await expect(pickerDialog).toBeVisible();
    await pickerDialog.getByRole('button', { name: /Caesar salad/ }).click();
    await pickerDialog.getByRole('button', { name: /Chicken thighs/ }).click();
    await page.keyboard.press('Escape');

    await expect(day1Dinner.locator('.entry-row', { hasText: 'Caesar salad' })).toBeVisible();
    await expect(day1Dinner.locator('.entry-row', { hasText: 'Chicken thighs' })).toBeVisible();

    // Place Oat milk into Day 1 Breakfast by clicking its chip in Unscheduled tray.
    await unscheduledTray.getByRole('button', { name: 'Oat milk', exact: true }).click();
    const assignDialog = page.locator('.assign-popover:popover-open');
    await expect(assignDialog).toBeVisible();
    await assignDialog
      .locator('.assign-day-group')
      .first()
      .getByRole('button', { name: 'Breakfast', exact: true })
      .click();
    const day1Breakfast = day1.locator('.slot-cell[data-slot-title="Breakfast"]');
    await expect(day1Breakfast.locator('.entry-row', { hasText: 'Oat milk' })).toBeVisible();

    // Drag Prosecco chip from Unscheduled into Anytime row.
    const proseccoChip = unscheduledTray.getByRole('button', { name: 'Prosecco', exact: true });
    const anytimeSlot = board.locator('.anytime-row .slot-cell').first();
    const chipBox = (await proseccoChip.boundingBox())!;
    const anytimeBox = (await anytimeSlot.boundingBox())!;
    await page.mouse.move(chipBox.x + chipBox.width / 2, chipBox.y + chipBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      anytimeBox.x + anytimeBox.width / 2,
      anytimeBox.y + anytimeBox.height / 2,
      {
        steps: 10
      }
    );
    await page.mouse.up();
    await expect(anytimeSlot.locator('.entry-row', { hasText: 'Prosecco' })).toBeVisible();

    // Also place Caesar salad in Day 2 Lunch to verify multi-slot summing!
    const day2Lunch = board
      .locator('.day-row')
      .nth(1)
      .locator('.slot-cell[data-slot-title="Lunch"]');
    await day2Lunch.locator('.slot-add-btn').click();
    await page
      .locator('.picker-popover:popover-open')
      .getByRole('button', { name: /Caesar salad/ })
      .click();
    await page.keyboard.press('Escape');
    await expect(day2Lunch.locator('.entry-row', { hasText: 'Caesar salad' })).toBeVisible();

    // Edit Day 1 Dinner slot to add a time label.
    await day1Dinner.locator('.slot-edit-btn').click({ force: true });
    const slotDialog = page.locator('dialog[open]');
    await slotDialog.getByLabel('Time').fill('20:30');
    await slotDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(day1Dinner.locator('.slot-time')).toHaveText('20:30');

    // Mika votes portions: Caesar salad (1 on Day 1 Dinner, 1 on Day 2 Lunch), Chicken thighs (2), Oat milk (1), Prosecco (2).
    const mikaSalad1 = day1Dinner.locator('.entry-row', { hasText: 'Caesar salad' });
    await mikaSalad1
      .getByRole('button', { name: 'Take 1 portion of Caesar salad', exact: true })
      .click();
    await expect(mikaSalad1.locator('.me-count')).toHaveText('1');

    const mikaSalad2 = day2Lunch.locator('.entry-row', { hasText: 'Caesar salad' });
    await mikaSalad2
      .getByRole('button', { name: 'Take 1 portion of Caesar salad', exact: true })
      .click();
    await expect(mikaSalad2.locator('.me-count')).toHaveText('1');

    const mikaChicken = day1Dinner.locator('.entry-row', { hasText: 'Chicken thighs' });
    await mikaChicken
      .getByRole('button', { name: 'Take 1 portion of Chicken thighs', exact: true })
      .click();
    await mikaChicken
      .getByRole('button', { name: 'Increase your portions for Chicken thighs', exact: true })
      .click();
    await expect(mikaChicken.locator('.me-count')).toHaveText('2');

    const mikaOat = day1Breakfast.locator('.entry-row', { hasText: 'Oat milk' });
    await mikaOat.getByRole('button', { name: 'Take 1 portion of Oat milk', exact: true }).click();
    await expect(mikaOat.locator('.me-count')).toHaveText('1');

    const mikaProsecco = anytimeSlot.locator('.entry-row', { hasText: 'Prosecco' });
    await mikaProsecco
      .getByRole('button', { name: 'Take 1 portion of Prosecco', exact: true })
      .click();
    await mikaProsecco
      .getByRole('button', { name: 'Increase your portions for Prosecco', exact: true })
      .click();
    await expect(mikaProsecco.locator('.me-count')).toHaveText('2');

    // Anna joins Consumption and votes her own portions.
    await guest.reload();
    await selectTripTab(guest, 'Lists');
    await guest.getByRole('tab', { name: 'Consumption', exact: true }).click();
    const guestBoard = guest.getByRole('region', { name: 'Consumption schedule' });
    const guestDay1Dinner = guestBoard
      .locator('.day-row')
      .first()
      .locator('.slot-cell[data-slot-title="Dinner"]');

    const guestSalad = guestDay1Dinner.locator('.entry-row', { hasText: 'Caesar salad' });
    await expect(guestSalad.locator('.entry-total')).toHaveText('1');
    await expect(guestSalad.locator('.entry-faces .avatar')).toHaveCount(1);
    await guestSalad
      .getByRole('button', { name: 'Take 1 portion of Caesar salad', exact: true })
      .click();
    await expect(guestSalad.locator('.entry-total')).toHaveText('2');
    await expect(guestSalad.locator('.entry-faces .avatar')).toHaveCount(2);

    const guestChicken = guestDay1Dinner.locator('.entry-row', { hasText: 'Chicken thighs' });
    await guestChicken
      .getByRole('button', { name: 'Take 1 portion of Chicken thighs', exact: true })
      .click();
    await guestChicken
      .getByRole('button', { name: 'Increase your portions for Chicken thighs', exact: true })
      .click();
    await expect(guestChicken.locator('.entry-total')).toHaveText('4');

    const guestOat = guestBoard
      .locator('.day-row')
      .first()
      .locator('.slot-cell[data-slot-title="Breakfast"]')
      .locator('.entry-row', { hasText: 'Oat milk' });
    await guestOat.getByRole('button', { name: 'Take 1 portion of Oat milk', exact: true }).click();
    await expect(guestOat.locator('.entry-total')).toHaveText('2');

    // Open breakdown popover on Caesar salad and verify both Mika and Anna appear.
    await guestSalad.locator('.entry-total').click();
    const breakdownPop = guest.locator('.entry-popover:popover-open');
    await expect(breakdownPop).toBeVisible();
    await expect(breakdownPop).toContainText('Mika');
    await expect(breakdownPop).toContainText('Anna');
    await expect(breakdownPop).toContainText('3 total');
    await guest.keyboard.press('Escape');

    // Guest checks To buy: portions are strictly read-only and equal exact consumption sums!
    await guest.getByRole('tab', { name: /To buy/i }).click();
    const guestGroceries = guest.getByRole('region', { name: 'Groceries' });
    const guestBuySalad = guestGroceries.locator('.buy-item', { hasText: 'Caesar salad' });
    await expect(guestBuySalad.locator('.portion-stepper')).toHaveCount(0);
    await expect(guestBuySalad.locator('.portion-ro')).toHaveText('3');
    await expect(guestBuySalad.locator('.item-owner-btn')).toHaveText('Mika');
    await expect(
      guestBuySalad.locator('.sub-row', { hasText: 'Chicken breast' }).locator('.sub-qty-btn')
    ).toHaveText('900g');
    await expect(
      guestBuySalad.locator('.sub-row', { hasText: 'Parmesan' }).locator('.sub-qty-btn')
    ).toHaveText('300g');

    // Switch dish owner directly from the pill
    await guestBuySalad.locator('.item-owner-btn').click();
    const guestOwnerDialog = guest.getByRole('dialog', { name: 'Owner for Caesar salad' });
    await guestOwnerDialog.getByRole('button', { name: 'Anna', exact: true }).click();
    await expect(guestBuySalad.locator('.item-owner-btn')).toHaveText('Anna');

    // Reload Mika's page on Consumption to capture light/dark screenshots.
    await page.reload();
    await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
    await expect(page.getByRole('region', { name: 'Consumption schedule' })).toBeVisible();
    await page.screenshot({ path: 'test-results/consumption-light.png', fullPage: true });
    await page
      .getByRole('button', { name: 'Switch to dark theme', exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForTimeout(260);
    await page.screenshot({ path: 'test-results/consumption-dark.png', fullPage: true });
    await page
      .getByRole('button', { name: 'Switch to light theme', exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForTimeout(260);

    // Switch Mika to To buy and verify read-only sums, units, and unscheduled items.
    await page.getByRole('tab', { name: /To buy/i }).click();
    const refreshedGroceries = page.getByRole('region', { name: 'Groceries' });
    const refreshedSalad = refreshedGroceries.locator('.buy-item', { hasText: 'Caesar salad' });
    await expect(refreshedSalad.locator('.portion-ro')).toHaveText('3');
    await expect(refreshedSalad.locator('.item-owner-btn')).toHaveText('Anna');
    await expect(
      refreshedSalad.locator('.sub-row', { hasText: 'Parmesan' }).locator('.sub-qty-btn')
    ).toHaveText('300g');

    const chickenRow = refreshedGroceries.locator('.buy-row', { hasText: 'Chicken thighs' });
    await expect(chickenRow.locator('.portion-ro')).toHaveText('4');
    await expect(chickenRow.locator('.portion-total-ro')).toHaveText('1000g');

    const oatRow = refreshedGroceries.locator('.buy-row', { hasText: 'Oat milk' });
    await expect(oatRow.locator('.portion-ro')).toHaveText('2');
    await expect(oatRow.locator('.portion-total-ro')).toHaveText('1L');

    // Non-food list items keep their editable quantity after reload.
    const refreshedHousehold = page.getByRole('region', { name: 'Household' });
    const tabsRow = refreshedHousehold.locator('.buy-row', {
      hasText: 'Таблетки для посудомойки'
    });
    await expect(tabsRow.locator('.qty-val-btn')).toHaveText('6');
    // Unscheduled food items have no portions displayed at all.
    const unscheduledEggs = refreshedGroceries.locator('.buy-row', { hasText: 'Eggs' });
    await expect(unscheduledEggs.locator('.row-qty')).toHaveCount(0);

    await page.getByRole('button', { name: 'Hide bought', exact: true }).click();
    await expect(refreshedGroceries.getByText('Eggs')).toHaveCount(0);
    await expect(refreshedGroceries.getByText('Parmesan')).toHaveCount(0);
    await page.getByRole('button', { name: 'Show bought (2)', exact: true }).click();
    await expect(refreshedGroceries.getByText('Eggs')).toBeVisible();
    await expect(refreshedGroceries.getByText('Parmesan')).toBeVisible();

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

    // Mobile checks: Consumption, To buy, and To bring all have zero horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: 'test-results/lists-bring-mobile.png', fullPage: true });
    await page.getByRole('tab', { name: 'Consumption', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Consumption schedule' })).toBeVisible();
    const modeTabTops = await page
      .locator('.lists-heading .filters button')
      .evaluateAll((buttons) =>
        buttons.map((button) => Math.round(button.getBoundingClientRect().top))
      );
    expect(new Set(modeTabTops).size).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.screenshot({ path: 'test-results/consumption-mobile-light.png', fullPage: true });
    await page
      .getByRole('button', { name: 'Switch to dark theme', exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForTimeout(260);
    await page.screenshot({ path: 'test-results/consumption-mobile-dark.png', fullPage: true });
    await page
      .getByRole('button', { name: 'Switch to light theme', exact: true })
      .filter({ visible: true })
      .click();
    await page.waitForTimeout(260);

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
