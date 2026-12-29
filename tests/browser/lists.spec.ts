import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { createFixtureTrip, loginWithTelegram, selectTripTab } from './fixtures';

const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const saved = (page: Page, action: string) =>
  page.waitForResponse((response) => response.url().includes(`?/${action}`) && response.ok());

async function addList(page: Page, name: string) {
  await page.getByRole('button', { name: 'New list', exact: true }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Add', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
}

/** Chooses one of the emojis that are the same for all food. */
async function pickEmoji(page: Page, button: string, emoji: string) {
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await dialog
    .getByRole('group', { name: 'Picture or emoji' })
    .getByRole('button', { name: emoji })
    .click();
}

/** Chooses By portions / Fixed amount (and optional switches) in the open window. */
async function pickType(
  page: Page,
  mode: 'By portions' | 'Fixed amount',
  options?: { inTable?: boolean; countAsMeal?: boolean }
) {
  const dialog = page.locator('dialog[open]');
  const btn = dialog.getByRole('button', { name: mode, exact: true });
  if ((await btn.getAttribute('aria-pressed')) !== 'true') await btn.click();
  if (options?.inTable !== undefined) {
    const sw = dialog.getByRole('switch', { name: 'In meal table' });
    if ((await sw.getAttribute('aria-checked')) !== String(options.inTable)) await sw.click();
  }
  if (options?.countAsMeal !== undefined) {
    const sw = dialog.getByRole('switch', { name: 'Count as meal' });
    if ((await sw.getAttribute('aria-checked')) !== String(options.countAsMeal)) await sw.click();
  }
}

/** Adds something to a list and leaves its panel open. */
async function addFood(
  page: Page,
  list: string,
  title: string,
  kind: 'By portions' | 'Fixed amount' = 'By portions',
  options?: { inTable?: boolean; countAsMeal?: boolean }
) {
  await page.getByRole('button', { name: `Add to ${list}`, exact: true }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Name', { exact: true }).fill(title);
  await pickEmoji(page, 'Choose an emoji', '🍲');
  await pickType(page, kind, options);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible();
  return dialog;
}

const done = (page: Page) =>
  page.locator('dialog[open]').getByRole('button', { name: 'Done', exact: true }).click();
const tile = (page: Page, title: string) =>
  page.locator('[data-food-id]', { has: page.getByText(title, { exact: true }) });
const meal = (page: Page, day: string, key: string) => page.locator(`[data-at="${day} ${key}"]`);

test('people pick food, put it in meals and get one shopping list', async ({ page, browser }) => {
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
    await addList(page, 'Hot food');
    await addList(page, 'Drinks');
    await addList(page, 'Fridge');

    // One recipe for two portions.
    const dish = await addFood(page, 'Hot food', 'Pancakes');
    await dish.getByRole('button', { name: 'Add ingredient', exact: true }).click();
    await dish.getByLabel('Ingredient', { exact: true }).fill('Milk');
    await dish.getByLabel('Milk: amount').fill('500');
    await Promise.all([saved(page, 'shoppingItem'), dish.getByLabel('Milk: amount').press('Tab')]);
    await dish.getByRole('button', { name: 'Ingredients for portions: one more' }).click();
    // A typed number works as well as the buttons, and nothing stops at 9.
    await dish.getByLabel('You: how many').fill('24');
    await dish.getByLabel('You: how many').press('Enter');
    await expect(dish.getByLabel('You: how many')).toHaveValue('24');
    await done(page);
    await expect(tile(page, 'Pancakes')).toContainText('×24');
    await expect(page.getByText('24 meal portions picked')).toBeVisible();

    // Only a real number counts.
    await tile(page, 'Pancakes').click();
    const mine = page.getByLabel('You: how many');
    await mine.fill('lots');
    await mine.press('Enter');
    await expect(mine).toHaveValue('24');
    await mine.fill('3');
    await mine.press('Enter');
    await done(page);

    // Drinks with In meal table off are picked in portions, but stay out of Anytime and the table.
    await addFood(page, 'Drinks', 'Cola', 'By portions', { inTable: false });
    await done(page);
    await expect(page.locator('[data-at="anytime"] .chip')).toHaveCount(1);
    await expect(page.locator('.row.head')).not.toContainText('Drinks');

    // Fixed amount has one amount for everyone and joins the milk of the recipe.
    const milk = await addFood(page, 'Fridge', 'milk', 'Fixed amount');
    await expect(milk.getByText('Portions', { exact: true })).toHaveCount(0);
    await done(page);

    // Tap a meal on the shared board to add a dish, then adjust portions via the popover.
    await meal(page, '2026-11-20', 'dinner').click();
    await Promise.all([
      saved(page, 'setMealPortions'),
      page
        .locator('dialog[open]')
        .getByRole('button', { name: /Pancakes/ })
        .click()
    ]);
    const dinnerPancakes = meal(page, '2026-11-20', 'dinner').getByRole('button', {
      name: 'Pancakes, 1'
    });
    await expect(dinnerPancakes).toBeVisible();
    await expect(tile(page, 'Pancakes')).toContainText('×4');

    // Removing it from the meal removes it completely without putting it into Anytime.
    await dinnerPancakes.click();
    const pop = page.getByRole('dialog', { name: 'Pancakes' });
    await Promise.all([
      saved(page, 'setMealPortions'),
      pop.getByRole('button', { name: 'Fewer portions' }).click()
    ]);
    await expect(dinnerPancakes).toHaveCount(0);
    await expect(tile(page, 'Pancakes')).toContainText('×3');
    await expect(page.locator('[data-at="anytime"] .chip')).toHaveCount(1);

    // Add to breakfast and bump up to 2 portions from the shared board.
    await meal(page, '2026-11-21', 'breakfast').click();
    await Promise.all([
      saved(page, 'setMealPortions'),
      page
        .locator('dialog[open]')
        .getByRole('button', { name: /Pancakes/ })
        .click()
    ]);
    const bfPancakes = meal(page, '2026-11-21', 'breakfast').getByRole('button', {
      name: 'Pancakes, 1'
    });
    await expect(bfPancakes).toBeVisible();
    await expect(tile(page, 'Pancakes')).toContainText('×4');

    // Trim back down in the dish view: Anytime shrinks first, breakfast stays placed.
    await tile(page, 'Pancakes').click();
    await page
      .locator('dialog[open]')
      .getByRole('button', { name: 'You: one less', exact: true })
      .click();
    await done(page);
    await expect(page.locator('[data-at="anytime"] .chip[data-name="Pancakes"] i')).toHaveText('2');
    await expect(meal(page, '2026-11-21', 'breakfast').locator('.chip')).toHaveCount(1);

    // A meal can be turned off for everyone. Nobody is told how much to pick.
    await page.getByRole('button', { name: /^Mon 23 Nov: change/ }).click();
    await Promise.all([
      saved(page, 'setMeal'),
      page.locator('dialog[open]').getByRole('switch', { name: 'Dinner' }).click()
    ]);
    await done(page);
    await expect(meal(page, '2026-11-23', 'dinner')).toHaveCount(0);
    await expect(page.getByText(/too (little|few|much|many)|enough|short/i)).toHaveCount(0);

    // Someone else opens the shared board, sees Mika's breakfast, and joins right from the chip.
    await guest.goto('/');
    await expect(guest.locator('html[data-hydrated=true]')).toHaveCount(1);
    await expect(guest.getByText('Pick your food')).toBeVisible();
    await guest.goto(`${path}?tab=lists`);
    await expect(guest.locator('html[data-hydrated=true]')).toHaveCount(1);
    await expect(
      meal(guest, '2026-11-21', 'breakfast').getByRole('button', { name: 'Pancakes, 1' })
    ).toBeVisible();
    await meal(guest, '2026-11-21', 'breakfast')
      .getByRole('button', { name: 'Pancakes, 1' })
      .click();
    await Promise.all([
      saved(guest, 'setMealPortions'),
      guest
        .getByRole('dialog', { name: 'Pancakes' })
        .getByRole('button', { name: 'More portions' })
        .click()
    ]);
    await expect(
      meal(guest, '2026-11-21', 'breakfast').getByRole('button', { name: 'Pancakes, 2' })
    ).toBeVisible();
    await expect(guest.getByText('4 meal portions picked')).toBeVisible();
    await guest.keyboard.press('Escape');

    // 4 portions of 250 g and one bought by itself.
    await guest.getByRole('button', { name: /^Shopping list/ }).click();
    await expect(guest).toHaveURL(/view=shopping/);
    const row = guest.locator('.line', { hasText: 'Milk' });
    await expect(row).toHaveCount(1);
    await expect(row.locator('.amount')).toHaveText('1 kg + 1');
    await guest.getByRole('button', { name: 'How is this list made?' }).click();
    await expect(guest.locator('dialog[open]')).toContainText(
      /Pancakes.*4\s+portions × 250 g.*1 kg.*Fixed amount.*Milk.*1 kg \+ 1/s
    );
    await guest.keyboard.press('Escape');
    await expect(guest.locator('dialog[open]')).toHaveCount(0);
    // What it is for only shows when it is open.
    await expect(row).not.toContainText('Pancakes');
    await expect(row).not.toContainText('Fixed amount');
    // Anywhere but the circle shows what it is for.
    await row.getByText('Milk', { exact: true }).first().click();
    await expect(row.locator('.uses > div')).toHaveCount(3);
    await expect(row.locator('.uses > div').first()).toContainText(/4\s+portions × 250 g/);
    await expect(row.locator('.uses > div').nth(1)).toContainText('Fixed amount');
    await expect(row.locator('.sum')).toContainText('Together');
    await expect(guest.locator('.line.bought')).toHaveCount(0);
    // It only comes from the lists.
    await expect(guest.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
    await Promise.all([saved(guest, 'crossOff'), row.locator('.tick').click()]);
    await expect(guest.getByText('1 left')).toBeVisible();
    await row.locator('.amount').click();
    await expect(row.locator('.uses')).toHaveCount(0);
    await row.getByText('Milk', { exact: true }).click();
    await expect(row.locator('.uses > div')).toHaveCount(3);
    await expect(guest.locator('.line.bought', { hasText: 'Milk' })).toBeVisible();

    await page.reload();
    await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
    await expect(
      meal(page, '2026-11-21', 'breakfast').getByRole('button', { name: 'Pancakes, 2' })
    ).toBeVisible();
    await page.getByRole('button', { name: /^Shopping list/ }).click();
    await expect(page.locator('.line.bought', { hasText: 'Milk' })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await fits(page)).toBe(true);
    await page.getByRole('button', { name: 'Back to Lists' }).click();
    expect(await fits(page)).toBe(true);
    await tile(page, 'Pancakes').click();
    expect(await fits(page)).toBe(true);
  } finally {
    await guestContext.close();
  }
});

test('shared board portions, Anytime, Food to buy, and dish pictures work on mobile', async ({
  browser
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true
  });
  const page = await context.newPage();
  try {
    await loginWithTelegram(page, 'Mika', { telegramId: '710000019' });
    await createFixtureTrip(page, { people: true });
    await selectTripTab(page, 'Lists');
    await addList(page, 'Hot food');
    await addList(page, 'Sweets');
    const soup = await addFood(page, 'Hot food', 'Soup');
    await done(page);
    await expect(page.locator('[data-at="anytime"] .chip')).toHaveCount(1);

    // Add to a meal, bump to 2, then remove back to 0 without changing Anytime.
    await meal(page, '2026-11-20', 'lunch').click();
    await Promise.all([
      saved(page, 'setMealPortions'),
      page.locator('dialog[open]').getByRole('button', { name: /Soup/ }).click()
    ]);
    await expect(meal(page, '2026-11-20', 'lunch').locator('.chip')).toHaveCount(1);
    await expect(tile(page, 'Soup')).toContainText('×2');

    // On mobile, tapping anywhere on a filled meal cell opens the slot sheet (no tiny + button).
    await expect(meal(page, '2026-11-20', 'lunch').locator('.add')).toBeHidden();
    await meal(page, '2026-11-20', 'lunch').locator('.chip').click();
    const slot = page.locator('dialog[open]');
    await expect(slot.locator('.who-pill')).toHaveCount(1);
    await expect(slot).not.toContainText('·');
    await Promise.all([
      saved(page, 'setMealPortions'),
      slot.getByRole('button', { name: 'Soup: more portions' }).click()
    ]);
    await expect(tile(page, 'Soup')).toContainText('×3');
    await Promise.all([
      saved(page, 'setMealPortions'),
      slot.getByRole('button', { name: 'Soup: fewer portions' }).click()
    ]);
    await Promise.all([
      saved(page, 'setMealPortions'),
      slot.getByRole('button', { name: 'Soup: fewer portions' }).click()
    ]);
    await slot.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(meal(page, '2026-11-20', 'lunch').locator('.chip')).toHaveCount(0);
    await expect(page.locator('[data-at="anytime"] .chip i')).toHaveText('1');

    // Bump Anytime to 2 portions, then drag all 2 straight into a meal cell.
    await page.locator('[data-at="anytime"] .chip').click();
    await Promise.all([
      saved(page, 'setAnytimePortions'),
      page
        .getByRole('dialog', { name: 'Soup' })
        .getByRole('button', { name: 'More portions' })
        .click()
    ]);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-at="anytime"] .chip[data-name="Soup"] i')).toHaveText('2');

    const dragChip = async (
      source: ReturnType<Page['locator']>,
      dest: ReturnType<Page['locator']>
    ) => {
      await source.scrollIntoViewIfNeeded();
      const from = (await source.boundingBox())!;
      const target = (await dest.boundingBox())!;
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, {
        steps: 10
      });
      await page.mouse.up();
    };

    // Dragging >1 portions opens the partial-move popover (starting at 2): move 1 first.
    await dragChip(page.locator('[data-at="anytime"] .chip'), meal(page, '2026-11-21', 'dinner'));
    const movePop = page.getByRole('dialog', { name: 'Move Soup' });
    await expect(movePop).toBeVisible();
    await expect(movePop.locator('.stepper b')).toHaveText('2');
    await Promise.all([
      saved(page, 'placeFood'),
      movePop.getByRole('button', { name: '1', exact: true }).click()
    ]);
    await expect(
      meal(page, '2026-11-21', 'dinner').getByRole('button', { name: 'Soup, 1' })
    ).toBeVisible();
    await expect(page.locator('[data-at="anytime"] .chip[data-name="Soup"] i')).toHaveText('1');

    // Dragging the remaining 1 merges directly into dinner (no popover for 1 portion).
    await Promise.all([
      saved(page, 'placeFood'),
      dragChip(page.locator('[data-at="anytime"] .chip'), meal(page, '2026-11-21', 'dinner'))
    ]);
    await expect(
      meal(page, '2026-11-21', 'dinner').getByRole('button', { name: 'Soup, 2' })
    ).toBeVisible();
    await expect(page.locator('[data-at="anytime"] .chip')).toHaveCount(0);

    // Drag back from dinner to Anytime: popover starts at 2, clicking Move returns both.
    await dragChip(
      meal(page, '2026-11-21', 'dinner').locator('.chip'),
      page.locator('[data-at="anytime"]')
    );
    await expect(movePop).toBeVisible();
    await Promise.all([
      saved(page, 'placeFood'),
      movePop.getByRole('button', { name: 'Move', exact: true }).click()
    ]);
    await expect(meal(page, '2026-11-21', 'dinner').locator('.chip')).toHaveCount(0);
    await expect(page.locator('[data-at="anytime"] .chip[data-name="Soup"] i')).toHaveText('2');

    // Trim Soup down to 1 in Anytime for the count-as-meal / fixed-amount check below.
    await Promise.all([
      saved(page, 'setAnytimePortions'),
      page.getByRole('button', { name: 'You: one less Soup' }).click()
    ]);
    await expect(page.locator('[data-at="anytime"] .chip')).toHaveCount(1);

    // Add Chips with Count as meal off: tile gets + / - stepper (adds to Anytime), synced with board.
    await addFood(page, 'Sweets', 'Chips', 'By portions', { countAsMeal: false });
    await Promise.all([
      saved(page, 'foodPick'),
      page.locator('dialog[open]').getByRole('button', { name: 'You: one less' }).click()
    ]);
    await done(page);
    await Promise.all([
      saved(page, 'setAnytimePortions'),
      page.getByRole('button', { name: 'You: add Chips' }).click()
    ]);
    await expect(page.locator('[data-at="anytime"] .chip[data-name="Chips"]')).toHaveCount(1);
    await Promise.all([
      saved(page, 'setAnytimePortions'),
      page.getByRole('button', { name: 'You: one more Chips' }).click()
    ]);
    await expect(page.locator('[data-at="anytime"] .chip[data-name="Chips"] i')).toHaveText('2');
    await Promise.all([
      saved(page, 'setAnytimePortions'),
      page.getByRole('button', { name: 'You: one less Chips' }).click()
    ]);
    await Promise.all([
      saved(page, 'setAnytimePortions'),
      page.getByRole('button', { name: 'You: one less Chips' }).click()
    ]);
    await expect(page.locator('[data-at="anytime"] .chip[data-name="Chips"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'You: add Chips' })).toBeVisible();

    // Turning Count as meal off excludes it from meal portions; Fixed amount leaves the table.
    await expect(page.getByText('1 meal portion picked')).toBeVisible();
    await tile(page, 'Soup').click();
    const sheet = page.locator('dialog[open]');
    await Promise.all([
      saved(page, 'shoppingItem'),
      sheet.getByRole('combobox', { name: /^List/ }).selectOption('Sweets')
    ]);
    await Promise.all([
      saved(page, 'shoppingItem'),
      sheet.getByRole('switch', { name: 'Count as meal' }).click()
    ]);
    await done(page);
    await expect(page.getByText('0 meal portions picked')).toBeVisible();
    await expect(page.locator('[data-at="anytime"] .chip')).toHaveCount(1);

    await tile(page, 'Soup').click();
    await Promise.all([saved(page, 'shoppingItem'), pickType(page, 'Fixed amount')]);
    await expect(page.locator('[data-at="anytime"] .chip')).toHaveCount(0);

    // Its amount is for everyone, with the unit right next to it.
    const amount = sheet.getByRole('textbox', { name: 'How much to buy: how many' });
    await amount.fill('2,5');
    await Promise.all([saved(page, 'shoppingItem'), amount.press('Enter')]);
    const unit = sheet.getByRole('combobox', { name: 'Unit' });
    await Promise.all([saved(page, 'shoppingItem'), unit.selectOption('pack')]);
    await done(page);
    await expect(tile(page, 'Soup')).toContainText('2.5 pack');
    await page.getByRole('button', { name: 'Edit Sweets', exact: true }).click();
    await sheet.getByLabel('Name', { exact: true }).fill('Party');
    await Promise.all([
      saved(page, 'shoppingList'),
      sheet.getByRole('button', { name: 'Save', exact: true }).click()
    ]);
    await expect(page.getByRole('heading', { name: 'Party', exact: true })).toBeVisible();
    expect(await fits(page)).toBe(true);
  } finally {
    await context.close();
  }
});

test('an item says what it is, whatever list it is in', async ({ page }) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '710000025' });
  await createFixtureTrip(page, { people: true });
  await selectTripTab(page, 'Lists');
  // The table is there before there is any food.
  await expect(page.locator('.table .row')).not.toHaveCount(0);
  await expect(page.getByText('No food to pick yet')).toBeVisible();

  await addList(page, 'Party');
  const dialog = page.locator('dialog[open]');
  await addFood(page, 'Party', 'Napkins', 'Fixed amount');
  const amount = dialog.getByRole('textbox', { name: 'How much to buy: how many' });
  // A typed amount is saved without Enter too.
  await amount.click();
  await page.keyboard.type('90');
  await Promise.all([saved(page, 'shoppingItem'), done(page)]);
  await expect(page.getByText('No food to pick yet')).toBeVisible();
  // With ingredients only they are bought, as they are written. Without them it's the same again.
  await tile(page, 'Napkins').click();
  await dialog.getByRole('button', { name: 'Add ingredient', exact: true }).click();
  await dialog.getByLabel('Ingredient', { exact: true }).fill('Red ones');
  const red = dialog.getByLabel('Red ones: amount');
  await red.fill('20');
  await Promise.all([saved(page, 'shoppingItem'), red.press('Tab')]);
  await expect(dialog.getByRole('button', { name: /one more$/ })).toHaveCount(0);
  await dialog.getByRole('combobox', { name: 'Red ones: unit' }).selectOption('');
  await done(page);
  await expect(tile(page, 'Napkins')).not.toContainText('90');
  await page.getByRole('button', { name: /^Shopping list/ }).click();
  await expect(page.locator('.line', { hasText: 'Red ones' }).locator('.amount')).toHaveText('20');
  await expect(page.locator('.line', { hasText: 'Napkins' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to Lists' }).click();
  await tile(page, 'Napkins').click();
  await dialog.getByRole('button', { name: 'Remove Red ones' }).click();
  await expect(amount).toHaveValue('90');
  await done(page);
  // The next thing starts with the same options as the last one in the list.
  await page.getByRole('button', { name: 'Add to Party', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Fixed amount', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await addFood(page, 'Party', 'Cola', 'By portions', { inTable: false });
  await done(page);
  await expect(tile(page, 'Cola')).toContainText('×1');
  await expect(tile(page, 'Napkins')).toContainText('90');

  await tile(page, 'Napkins').click();
  await Promise.all([saved(page, 'shoppingItem'), pickType(page, 'By portions')]);
  await expect(dialog.getByRole('button', { name: 'You: one more' })).toBeVisible();
  await page.reload();
  await expect(dialog.getByRole('button', { name: 'By portions', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  // Going back shows the old amount again.
  await Promise.all([saved(page, 'shoppingItem'), pickType(page, 'Fixed amount')]);
  await page.reload();
  await expect(amount).toHaveValue('90');
  await done(page);

  // Adding directly from Snacks defaults to Count as meal off.
  await meal(page, '2026-11-20', 'snacks').click();
  await dialog.getByRole('button', { name: 'Something new', exact: true }).click();
  await expect(dialog.getByRole('switch', { name: 'Count as meal' })).toHaveAttribute(
    'aria-checked',
    'false'
  );
});

test('people say that they want something that is just bought', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginWithTelegram(page, 'Mika', { telegramId: '710000026' });
  await createFixtureTrip(page, { people: true });
  await selectTripTab(page, 'Lists');
  await addList(page, 'Snacks');
  const dialog = page.locator('dialog[open]');
  await addFood(page, 'Snacks', 'Pickles', 'Fixed amount');
  const amount = dialog.getByRole('textbox', { name: 'How much to buy: how many' });
  await amount.fill('2');
  await Promise.all([saved(page, 'shoppingItem'), amount.press('Enter')]);
  const wants = (name: string) => dialog.getByRole('button', { name, exact: true });
  await Promise.all([saved(page, 'foodPick'), wants('Jamie').click()]);
  await expect(wants('Jamie')).toHaveAttribute('aria-pressed', 'true');
  await expect(wants('Sam')).toHaveAttribute('aria-pressed', 'false');
  await expect(amount).toHaveValue('2');
  await done(page);

  // One tap on the page is enough, and it is only for one person.
  const thumb = page.getByRole('button', { name: 'You: want Pickles' });
  const area = (await thumb.boundingBox())!;
  expect(Math.min(area.width, area.height)).toBeGreaterThanOrEqual(48);
  await expect(thumb).toHaveText('1');
  await Promise.all([saved(page, 'foodPick'), thumb.click()]);
  await expect(dialog).toHaveCount(0);
  await expect(thumb).toHaveText('2');
  await expect(thumb).toHaveAttribute('aria-pressed', 'true');
  await expect(tile(page, 'Pickles')).toContainText('2');
  await expect(page.getByText('No food to pick yet')).toBeVisible();
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await expect(thumb).toHaveText('2');
  await Promise.all([saved(page, 'foodPick'), thumb.click()]);
  await expect(thumb).toHaveText('1');
  // Shopping list shows the like count for Not Pickable items that have likes.
  await page.getByRole('button', { name: /^Shopping list/ }).click();
  await expect(page.locator('.line', { hasText: 'Pickles' }).locator('.likes')).toHaveText('1');
  await page.getByRole('button', { name: 'Back to Lists' }).click();
  await page
    .getByRole('group', { name: 'Whose food' })
    .getByRole('button', { name: 'Jamie' })
    .click();
  await expect(page.getByRole('button', { name: 'Jamie: want Pickles' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  expect(await fits(page)).toBe(true);
});

test('cards show only some of the food, and the shopping list is searched', async ({ page }) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '710000031' });
  await createFixtureTrip(page, { people: true });
  await selectTripTab(page, 'Lists');
  const cards = page.getByRole('group', { name: 'Show only' }).getByRole('button');
  const card = (name: string) => cards.filter({ hasText: new RegExp(`^\\s*${name}`) });
  const names = page.locator('.list h3');
  const tiles = page.locator('[data-food-id] .title');

  await addList(page, 'Party');
  for (const [title, options] of [
    ['Olivier', {}],
    ['Crisps', { countAsMeal: false }],
    ['Cola', { inTable: false }]
  ] as const) {
    await addFood(page, 'Party', title, 'By portions', options);
    await done(page);
  }
  // Nothing can be liked yet.
  await expect(cards).toHaveText([/^\s*Picked 3/, /^\s*Not picked 0/]);
  await addFood(page, 'Party', 'Napkins', 'Fixed amount');
  await done(page);
  await addList(page, 'Home');
  await addFood(page, 'Home', 'Bin bags', 'Fixed amount');
  await done(page);
  await addList(page, 'Sweets');
  await expect(tiles).toHaveText(['Olivier', 'Crisps', 'Cola', 'Napkins', 'Bin bags']);

  // Food stays when nobody picked it, and an empty list stays to add food to it.
  await tile(page, 'Cola').click();
  await Promise.all([
    saved(page, 'foodPick'),
    page.locator('dialog[open]').getByRole('button', { name: 'You: one less', exact: true }).click()
  ]);
  await done(page);
  await expect(cards).toHaveText([
    /^\s*Picked 2/,
    /^\s*Not picked 1/,
    /^\s*Liked 0/,
    /^\s*Not liked 2/
  ]);
  await card('Not picked').click();
  await expect(tiles).toHaveText(['Cola']);
  await expect(names).toHaveText(['Party', 'Sweets']);
  await card('Picked').click();
  await expect(tiles).toHaveText(['Olivier', 'Crisps']);
  // Lists only move when all of them are there.
  await expect(page.getByRole('button', { name: 'Move Party', exact: true })).toHaveCount(0);
  expect(await fits(page)).toBe(true);

  // The shopping list still has everything, and coming back keeps the choice.
  await page.getByRole('button', { name: /^Shopping list/ }).click();
  // Something is found by its name, and is crossed off right there.
  const line = page.locator('.line .name b');
  const search = page.getByRole('textbox', { name: 'Search the shopping list' });
  await expect(line).toHaveText(['Bin bags', 'Crisps', 'Napkins', 'Olivier']);
  await search.fill('nap');
  await expect(line).toHaveText(['Napkins']);
  await Promise.all([
    saved(page, 'crossOff'),
    page.getByRole('button', { name: 'Napkins: bought' }).click()
  ]);
  await expect(page.getByText('3 left')).toBeVisible();
  await search.fill('coffee');
  await expect(page.getByText('Nothing found')).toBeVisible();
  await page.getByRole('button', { name: 'Clear the search' }).click();
  await expect(search).toBeFocused();
  // What is bought is at the bottom, until it's not.
  await expect(line).toHaveText(['Bin bags', 'Crisps', 'Olivier', 'Napkins']);
  await page.getByRole('button', { name: 'Bin bags: not needed' }).click();
  await expect(line).toHaveText(['Crisps', 'Olivier', 'Bin bags', 'Napkins']);
  await page.getByRole('button', { name: 'Napkins: bought' }).click();
  await expect(line).toHaveText(['Crisps', 'Napkins', 'Olivier', 'Bin bags']);
  expect(await fits(page)).toBe(true);
  await page.getByRole('button', { name: 'Back to Lists' }).click();
  await expect(tiles).toHaveText(['Olivier', 'Crisps']);

  // Something new is never hidden right away, and another tap on the card shows everything.
  await addFood(page, 'Sweets', 'Candles', 'Fixed amount');
  await done(page);
  await expect(tiles).toHaveText(['Olivier', 'Crisps', 'Candles']);
  await card('Picked').click();
  await expect(tiles).toHaveCount(6);
  await expect(names).toHaveText(['Party', 'Home', 'Sweets']);
  await expect(page.getByRole('button', { name: 'Move Party', exact: true })).toBeVisible();

  // A thumb doesn't take the item away under the finger, only the next choice does.
  await card('Not liked').click();
  await expect(tiles).toHaveText(['Napkins', 'Bin bags', 'Candles']);
  await Promise.all([
    saved(page, 'foodPick'),
    page.getByRole('button', { name: 'You: want Napkins' }).click()
  ]);
  await expect(card('Liked')).toHaveText(/Liked 1/);
  await expect(tiles).toHaveText(['Napkins', 'Bin bags', 'Candles']);
  await card('Liked').click();
  await expect(tiles).toHaveText(['Napkins']);

  // The cards are about the chosen person.
  const whose = page.getByRole('group', { name: 'Whose food' });
  await whose.getByRole('button', { name: 'Jamie' }).click();
  await expect(cards).toHaveText([
    /^\s*Picked 0/,
    /^\s*Not picked 3/,
    /^\s*Liked 0/,
    /^\s*Not liked 3/
  ]);
  await expect(page.getByText('Nothing here')).toBeVisible();
  await whose.getByRole('button', { name: 'Everyone' }).click();
  await expect(tiles).toHaveText(['Napkins']);
  await card('Liked').click();
  await expect(tiles).toHaveCount(6);
});

test('picking for one person changes nobody else', async ({ page }) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '710000026' });
  await createFixtureTrip(page, { people: true });
  await selectTripTab(page, 'Lists');
  await addList(page, 'Salads');
  const dish = await addFood(page, 'Salads', 'Olivier');
  await expect(dish.getByRole('region', { name: 'Who wants it' })).toContainText('Portions');
  const fields = dish.locator('.person .stepper input');
  const shows = (you: number, jamie: number, sam: number, robin: number) =>
    expect
      .poll(() => fields.evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value)))
      .toEqual([you, jamie, sam, robin].map(String));
  const press = (name: string, change: 'more' | 'less') =>
    Promise.all([
      saved(page, 'foodPick'),
      dish.getByRole('button', { name: `${name}: one ${change}` }).click()
    ]);
  const face = (name: string) =>
    page.getByRole('group', { name: 'Whose food' }).getByRole('button', { name });

  await shows(1, 0, 0, 0);
  await press('Jamie', 'more');
  await shows(1, 1, 0, 0);
  await press('Jamie', 'more');
  await press('You', 'less');
  await shows(0, 2, 0, 0);
  const robin = dish.getByLabel('Robin: how many');
  await robin.fill('3');
  await Promise.all([saved(page, 'foodPick'), robin.press('Enter')]);
  await shows(0, 2, 0, 3);
  await press('Jamie', 'less');
  await press('Jamie', 'less');
  await shows(0, 0, 0, 3);
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await shows(0, 0, 0, 3);
  await done(page);

  // The tile, the table and the shopping list count the same, and you see who still has to pick.
  await expect(face('You')).toHaveText('You');
  await expect(face('Sam')).toContainText('No picks');
  await expect(face('Robin')).toHaveText('Robin');
  await face('Everyone').click();
  await expect(tile(page, 'Olivier')).toContainText('×3');
  await face('Sam').click();
  await expect(tile(page, 'Olivier')).not.toContainText('×');
  await expect(page.locator('.table .chip, .tray .chip')).toHaveCount(0);
  await page.getByRole('button', { name: /^Shopping list/ }).click();
  await expect(page.locator('.line', { hasText: 'Olivier' }).locator('.amount')).toHaveText('3');
});

test('people choose the emoji of food, any emoji they like', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await loginWithTelegram(page, 'Mika', { telegramId: '710000024' });
  await createFixtureTrip(page, { people: true });
  await selectTripTab(page, 'Lists');
  await addList(page, 'Sweets');
  await page.getByRole('button', { name: 'Add to Sweets', exact: true }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Name', { exact: true }).fill('Конфеты');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByText('Choose an emoji')).toBeVisible();

  // The list to choose from opens by itself. Text isn't an emoji.
  const own = dialog.getByRole('textbox', { name: 'Paste or type any emoji' });
  await own.fill('cheese');
  await expect(dialog.getByText('That’s not an emoji')).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText('👩🏽‍🍳'));
  await own.fill('');
  await own.press('ControlOrMeta+v');
  await expect(own).toHaveCount(0);
  await expect(dialog.getByText('Choose an emoji')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Конфеты', exact: true })).toBeVisible();
  await expect(tile(page, 'Конфеты').locator('.picture')).toContainText('👩🏽‍🍳');

  // A new one replaces it, and stays after a reload.
  const change = dialog.getByRole('button', { name: 'Change the picture or emoji of Конфеты' });
  await change.click();
  await Promise.all([saved(page, 'shoppingItem'), own.fill('🇫🇮')]);
  await expect(change).toContainText('🇫🇮');
  await expect(change).not.toContainText('👩🏽‍🍳');
  await page.reload();
  await expect(tile(page, 'Конфеты').locator('.picture')).toContainText('🇫🇮');
});

test('a dish says how big its portion is', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true
  });
  const page = await context.newPage();
  try {
    await loginWithTelegram(page, 'Mika', { telegramId: '710000031' });
    await createFixtureTrip(page, { people: false });
    await page.reload();
    await selectTripTab(page, 'Lists');
    await addList(page, 'Hot food');
    await addList(page, 'Drinks');

    const dish = await addFood(page, 'Hot food', 'Stew');
    const plate = (name: string) => dish.getByRole('button', { name: new RegExp(`^${name}`) });
    await expect(plate('Normal')).toHaveAttribute('aria-pressed', 'false');
    await dish.getByRole('button', { name: 'Add ingredient', exact: true }).click();
    await dish.getByLabel('Ingredient', { exact: true }).fill('Beans');
    await dish.getByLabel('Beans: amount').fill('200');
    await Promise.all([saved(page, 'shoppingItem'), dish.getByLabel('Beans: amount').press('Tab')]);
    // The recipe says it until someone does.
    await expect(plate('Normal')).toHaveAttribute('aria-pressed', 'true');
    await Promise.all([saved(page, 'shoppingItem'), plate('Big').click()]);
    await expect(plate('Big')).toHaveAttribute('aria-pressed', 'true');
    await expect(plate('Normal')).toHaveAttribute('aria-pressed', 'false');
    expect(await fits(page)).toBe(true);
    await done(page);
    // The size stays in the dish.
    await expect(tile(page, 'Stew')).not.toContainText('Big');
    await page.reload();
    await selectTripTab(page, 'Lists');
    await tile(page, 'Stew').click();
    await expect(plate('Big')).toHaveAttribute('aria-pressed', 'true');

    // Tapping any size again leaves nothing chosen, whatever the recipe says.
    const chosen = dish.locator('.plates [aria-pressed="true"]');
    await Promise.all([saved(page, 'shoppingItem'), plate('Big').click()]);
    await expect(chosen).toHaveCount(0);
    for (const size of ['Normal', 'No size']) {
      await Promise.all([saved(page, 'shoppingItem'), plate(size).click()]);
      await expect(chosen).toHaveCount(1);
      await expect(plate(size)).toHaveAttribute('aria-pressed', 'true');
      await Promise.all([saved(page, 'shoppingItem'), plate(size).click()]);
      await expect(chosen).toHaveCount(0);
    }
    await page.reload();
    await page.locator('html[data-hydrated=true]').waitFor();
    await expect(dish.getByText('One portion is')).toBeVisible();
    await expect(chosen).toHaveCount(0);
    await done(page);

    await addFood(page, 'Drinks', 'Juice', 'By portions', { inTable: false });
    await expect(dish.getByText('One portion is')).toHaveCount(0);
    await done(page);

    // The ? explains it with the dishes of the trip.
    await tile(page, 'Stew').click();
    await Promise.all([saved(page, 'shoppingItem'), plate('Normal').click()]);
    await done(page);
    const pie = await addFood(page, 'Hot food', 'Pie');
    await Promise.all([
      saved(page, 'shoppingItem'),
      pie.getByRole('button', { name: /^Big/ }).click()
    ]);
    await done(page);
    await page.getByRole('button', { name: 'What is a portion?' }).click();
    const size = (name: string) =>
      page.locator('dialog[open]').getByRole('listitem').filter({ hasText: name });
    await expect(size('Normal')).toContainText('Stew');
    await expect(size('Big')).toContainText('Pie');
    await expect(size('No size yet')).toHaveCount(0);
    await expect(page.locator('dialog[open]')).not.toContainText('Juice');
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);

    // What people picked weighs as much as its sizes say, until one of them is missing.
    const weight = page.locator('.weight');
    await expect(weight).toHaveText(/^≈ [\d.]+ k?g · [\d,]+–[\d,]+ kcal$/);
    await addFood(page, 'Hot food', 'Risotto');
    await done(page);
    await expect(weight).toHaveText(/^≈ [\d.]+ k?g\+ · [\d,]+–[\d,]+\+ kcal$/);
    await page.getByRole('button', { name: 'What is a portion?' }).click();
    await expect(size('No size yet')).toContainText('Risotto');
    await expect(page.locator('dialog[open]')).toContainText('only a rough guide');
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);

    // The window for a day only turns meals on and off.
    await page.getByRole('button', { name: /^Fri 20 Nov: change/ }).click();
    const day = page.locator('dialog[open]');
    await expect(day.getByRole('switch', { name: 'Dinner' })).toBeVisible();
    await expect(day.getByText(/portion/i)).toHaveCount(0);
    expect(await fits(page)).toBe(true);
  } finally {
    await context.close();
  }
});

test('a dish picture can be uploaded, shown in the table, and removed back to emoji', async ({
  page
}) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '710000023' });
  await createFixtureTrip(page, { people: true });
  await selectTripTab(page, 'Lists');
  await addList(page, 'Salads');
  const dish = await addFood(page, 'Salads', 'Crab salad');
  await dish.getByRole('button', { name: 'Change the picture or emoji of Crab salad' }).click();
  const png = await sharp({
    create: { width: 16, height: 16, channels: 4, background: { r: 220, g: 80, b: 40, alpha: 1 } }
  })
    .png()
    .toBuffer();
  const [uploadRes] = await Promise.all([
    page.waitForResponse(
      (res) => res.url().includes('/food-item/') && res.request().method() === 'POST'
    ),
    dish
      .locator('input[type="file"]')
      .setInputFiles({ name: 'crab.png', mimeType: 'image/png', buffer: png })
  ]);
  expect(uploadRes.status()).toBe(201);
  await done(page);

  await expect(tile(page, 'Crab salad').locator('img.pic')).toBeVisible();
  await expect(page.locator('[data-at="anytime"] .chip img.pic')).toBeVisible();
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await expect(tile(page, 'Crab salad').locator('img.pic')).toBeVisible();

  await tile(page, 'Crab salad').click();
  const reopened = page.locator('dialog[open]');
  await reopened.getByRole('button', { name: 'Change the picture or emoji of Crab salad' }).click();
  await Promise.all([
    page.waitForResponse(
      (res) => res.url().includes('/food-item/') && res.request().method() === 'DELETE'
    ),
    reopened.getByRole('button', { name: 'Use emoji' }).click()
  ]);
  await done(page);
  await expect(tile(page, 'Crab salad').locator('img.pic')).toHaveCount(0);
  await expect(tile(page, 'Crab salad').locator('.picture')).toContainText('🍲');
});

test('lists can be moved with the mouse, by touch and with arrow keys', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true
  });
  const page = await context.newPage();
  const order = () =>
    page
      .locator('[data-food-list]')
      .evaluateAll((lists) => lists.map((list) => list.getAttribute('aria-label')));
  const handle = (name: string) => page.getByRole('button', { name: `Move ${name}`, exact: true });
  /** Away from the bars at the top and bottom of the window. */
  const center = (name: string) =>
    handle(name).evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const middle = async (name: string) => {
    const box = (await handle(name).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  try {
    await loginWithTelegram(page, 'Mika', { telegramId: '710000024' });
    await createFixtureTrip(page, { people: true });
    await selectTripTab(page, 'Lists');
    await addList(page, 'Salads');
    await expect(handle('Salads')).toHaveCount(0);
    await addList(page, 'Hot food');
    await addList(page, 'Sweets');
    for (const title of ['Greek', 'Caesar', 'Olivier']) {
      await addFood(page, 'Salads', title);
      await done(page);
    }
    expect(await order()).toEqual(['Salads', 'Hot food', 'Sweets']);

    // While one is held, the lists close to their names and it stays under the pointer.
    await center('Hot food');
    const [x, y] = await middle('Hot food');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 8);
    await expect(tile(page, 'Greek')).toBeHidden();
    expect(Math.abs((await middle('Hot food'))[1] - (y - 8))).toBeLessThan(2);
    await page.mouse.move(x, (await middle('Salads'))[1] - 4, { steps: 6 });
    await Promise.all([saved(page, 'reorderShoppingLists'), page.mouse.up()]);
    await expect(tile(page, 'Greek')).toBeVisible();
    expect(await order()).toEqual(['Hot food', 'Salads', 'Sweets']);
    await expect(handle('Hot food')).toBeInViewport();

    // Escape leaves them as they were.
    await center('Sweets');
    const [sweetsX, sweetsY] = await middle('Sweets');
    await page.mouse.move(sweetsX, sweetsY);
    await page.mouse.down();
    await page.mouse.move(sweetsX, sweetsY - 110, { steps: 6 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(tile(page, 'Greek')).toBeVisible();
    expect(await order()).toEqual(['Hot food', 'Salads', 'Sweets']);

    const touch = await context.newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', atY = 0) =>
      touch.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y: atY }]
      });
    const [, from] = await middle('Hot food');
    await send('touchStart', from);
    for (let step = 1; step <= 12; step++) await send('touchMove', from + step * 12);
    await Promise.all([saved(page, 'reorderShoppingLists'), send('touchEnd')]);
    expect(await order()).toEqual(['Salads', 'Sweets', 'Hot food']);

    await handle('Hot food').focus();
    await Promise.all([saved(page, 'reorderShoppingLists'), page.keyboard.press('ArrowUp')]);
    await expect(handle('Hot food')).toBeFocused();
    expect(await order()).toEqual(['Salads', 'Hot food', 'Sweets']);
    expect(await fits(page)).toBe(true);

    await page.reload();
    await selectTripTab(page, 'Lists');
    await expect(handle('Sweets')).toBeVisible();
    expect(await order()).toEqual(['Salads', 'Hot food', 'Sweets']);
  } finally {
    await context.close();
  }
});

test('things to bring can be added, claimed, assigned and packed', async ({ page, browser }) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '710000003' });
  const { path } = await createFixtureTrip(page, { people: false });
  const guestContext = await browser.newContext();
  const guest = await guestContext.newPage();
  try {
    await loginWithTelegram(guest, 'Anna', { telegramId: '710000004' });
    await guest.goto(path);
    await guest.getByRole('button', { name: 'Join trip', exact: true }).click();
    await expect(guest.locator('.trip-heading')).toBeVisible();
    await page.reload();
    await selectTripTab(page, 'Lists');
    await page.getByRole('tab', { name: 'Bring', exact: true }).click();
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
    expect(await fits(page)).toBe(true);
  } finally {
    await guestContext.close();
  }
});

test('dragging reorders things to bring and moves them between people', async ({ page }) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '710000099' });
  await createFixtureTrip(page, { people: true });
  await selectTripTab(page, 'Lists');
  await page.getByRole('tab', { name: 'Bring', exact: true }).click();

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
  expect(await fits(page)).toBe(true);
});

test('shopping list sections group items by store aisle and persist', async ({ page }) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '710000041' });
  await createFixtureTrip(page, { people: true });
  await selectTripTab(page, 'Lists');

  await addList(page, 'Groceries');
  await addFood(page, 'Groceries', 'Carrots', 'Fixed amount');
  await done(page);
  await addFood(page, 'Groceries', 'Milk', 'Fixed amount');
  await done(page);
  await addFood(page, 'Groceries', 'Napkins', 'Fixed amount');
  await done(page);

  await page.getByRole('button', { name: /^Shopping list/ }).click();
  await expect(page.locator('.section-block')).toHaveCount(0);

  const dialog = page.locator('dialog[open]');
  await page.getByRole('button', { name: 'Section', exact: true }).click();
  await dialog.getByLabel('Section name').fill('Dairy');
  await Promise.all([
    saved(page, 'shoppingSection'),
    dialog.getByRole('button', { name: 'Add', exact: true }).click()
  ]);
  await page.getByRole('button', { name: 'Section', exact: true }).click();
  await dialog.getByLabel('Section name').fill('Produce');
  await Promise.all([
    saved(page, 'shoppingSection'),
    dialog.getByRole('button', { name: 'Add', exact: true }).click()
  ]);

  await expect(page.locator('.section-head h3')).toHaveText(['Dairy', 'Produce', 'Unsorted']);

  // Assign Milk -> Dairy and Carrots -> Produce from the expanded row
  await page.locator('.line', { hasText: 'Milk' }).locator('.about').click();
  await Promise.all([
    saved(page, 'shoppingRowSection'),
    page.getByLabel('Section for Milk').selectOption({ label: 'Dairy' })
  ]);
  await page.locator('.line', { hasText: 'Carrots' }).locator('.about').click();
  await Promise.all([
    saved(page, 'shoppingRowSection'),
    page.getByLabel('Section for Carrots').selectOption({ label: 'Produce' })
  ]);

  // Move Produce ahead of Dairy in aisle order
  await page.getByRole('button', { name: 'Edit Produce', exact: true }).click();
  await Promise.all([
    saved(page, 'reorderShoppingSections'),
    dialog.getByRole('button', { name: 'Move section up', exact: true }).click()
  ]);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('.section-head h3')).toHaveText(['Produce', 'Dairy', 'Unsorted']);

  const sectionBlock = (name: string) =>
    page.locator('.section-block', { has: page.locator('h3', { hasText: name }) });
  const produceSection = sectionBlock('Produce');
  const dairySection = sectionBlock('Dairy');
  const unsortedSection = sectionBlock('Unsorted');
  await expect(produceSection.locator('.name b')).toHaveText(['Carrots']);
  await expect(dairySection.locator('.name b')).toHaveText(['Milk']);
  await expect(unsortedSection.locator('.name b')).toHaveText(['Napkins']);

  // Crossing off the only item in Produce marks that section Done
  await Promise.all([
    saved(page, 'crossOff'),
    produceSection.getByRole('button', { name: 'Carrots: bought' }).click()
  ]);
  await expect(produceSection.locator('.section-done')).toContainText('Done');

  // Search hides sections with no matching items
  const search = page.getByLabel('Search the shopping list');
  await search.fill('milk');
  await expect(page.locator('.section-head h3')).toHaveText(['Dairy']);
  await search.fill('');
  await expect(page.locator('.section-head h3')).toHaveText(['Produce', 'Dairy', 'Unsorted']);

  // Reload preserves sections, order, and row assignments
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await expect(page.locator('.section-head h3')).toHaveText(['Produce', 'Dairy', 'Unsorted']);
  await expect(dairySection.locator('.name b')).toHaveText(['Milk']);

  // Deleting Dairy moves Milk back to Unsorted
  await page.getByRole('button', { name: 'Edit Dairy', exact: true }).click();
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await Promise.all([
    saved(page, 'deleteShoppingSection'),
    dialog.getByRole('button', { name: /Remove section/ }).click()
  ]);
  await expect(page.locator('.section-head h3')).toHaveText(['Produce', 'Unsorted']);
  await expect(unsortedSection.locator('.name b')).toHaveText(['Milk', 'Napkins']);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await fits(page)).toBe(true);
});

test('locking food prevents adding or removing while still allowing moving and shopping', async ({
  page
}) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '710000099' });
  await createFixtureTrip(page, { people: true });
  await selectTripTab(page, 'Lists');

  await addList(page, 'Hot food');
  await addList(page, 'Sides');
  const soupDialog = await addFood(page, 'Hot food', 'Soup');
  await soupDialog.getByRole('button', { name: 'Add ingredient', exact: true }).click();
  await soupDialog.getByLabel('Ingredient', { exact: true }).fill('Broth');
  await soupDialog.getByLabel('Broth: amount').fill('300');
  await Promise.all([
    saved(page, 'shoppingItem'),
    soupDialog.getByLabel('Broth: amount').press('Tab')
  ]);
  await Promise.all([
    saved(page, 'foodPick'),
    soupDialog.getByRole('button', { name: 'You: one more', exact: true }).click()
  ]);
  await done(page);

  await addFood(page, 'Sides', 'Napkins', 'Fixed amount');
  await done(page);
  await Promise.all([
    saved(page, 'foodPick'),
    page.getByRole('button', { name: 'You: want Napkins' }).click()
  ]);

  // Lock food
  const lockBtn = page.getByRole('button', { name: 'Lock', exact: true });
  await Promise.all([saved(page, 'setFoodLock'), lockBtn.click()]);
  await expect(page.getByRole('button', { name: 'Locked', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );

  // Add/remove/portion/like controls disappear
  await expect(page.getByRole('button', { name: 'New list', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add to Hot food', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'You: one more Soup' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'You: one less Soup' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'You: want Napkins' })).toHaveCount(0);
  await expect(page.locator('.table .add')).toHaveCount(0);

  // Clicking an empty meal cell does not open the add sheet
  await meal(page, '2026-11-20', 'lunch').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // Dragging 2 portions of Soup from Anytime into a meal cell still works (with partial-move popover)
  const dragChip = async (
    source: ReturnType<Page['locator']>,
    dest: ReturnType<Page['locator']>
  ) => {
    await source.scrollIntoViewIfNeeded();
    const from = (await source.boundingBox())!;
    const target = (await dest.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, {
      steps: 10
    });
    await page.mouse.up();
  };
  await dragChip(page.locator('[data-at="anytime"] .chip'), meal(page, '2026-11-20', 'dinner'));
  const movePop = page.getByRole('dialog', { name: 'Move Soup' });
  await expect(movePop).toBeVisible();
  await Promise.all([
    saved(page, 'placeFood'),
    movePop.getByRole('button', { name: '1', exact: true }).click()
  ]);
  await expect(
    meal(page, '2026-11-20', 'dinner').getByRole('button', { name: 'Soup, 1' })
  ).toBeVisible();
  await expect(page.locator('[data-at="anytime"] .chip[data-name="Soup"] i')).toHaveText('1');

  // Tapping the chip opens a read-only popover without +/- controls
  await meal(page, '2026-11-20', 'dinner').getByRole('button', { name: 'Soup, 1' }).click();
  const pop = page.getByRole('dialog', { name: 'Soup' });
  await expect(pop).toBeVisible();
  await expect(pop.getByRole('button', { name: 'More portions' })).toHaveCount(0);
  await expect(pop.getByRole('button', { name: 'Fewer portions' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Opening a dish lets you move it between lists, while edits/ingredients/remove are locked
  await tile(page, 'Soup').click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog.getByLabel('Name', { exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Add ingredient', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'You: one more', exact: true })).toHaveCount(0);
  await Promise.all([
    saved(page, 'shoppingItem'),
    dialog.getByRole('combobox', { name: /^List/ }).selectOption('Sides')
  ]);
  await done(page);

  // List edit panel hides Remove while locked
  await page.getByRole('button', { name: 'Edit Sides', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

  // Shopping list checkoff still works while locked
  await page.getByRole('button', { name: /^Shopping list/ }).click();
  await Promise.all([
    saved(page, 'crossOff'),
    page.getByRole('button', { name: 'Broth: bought' }).click()
  ]);
  await expect(page.locator('.line.bought', { hasText: 'Broth' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Lists' }).click();

  // Lock state and moved items persist across reload and fit mobile cleanly
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Locked', exact: true })).toBeVisible();
  await expect(
    meal(page, '2026-11-20', 'dinner').getByRole('button', { name: 'Soup, 1' })
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await fits(page)).toBe(true);
  // Tapping a meal chip on mobile while locked opens read-only popover instead of add sheet
  await meal(page, '2026-11-20', 'dinner').getByRole('button', { name: 'Soup, 1' }).click();
  await expect(page.getByRole('dialog', { name: 'Soup' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Unlocking restores adding/editing
  await Promise.all([
    saved(page, 'setFoodLock'),
    page.getByRole('button', { name: 'Locked', exact: true }).click()
  ]);
  await expect(page.getByRole('button', { name: 'Lock', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New list', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'You: one more Soup' })).toBeVisible();
});
