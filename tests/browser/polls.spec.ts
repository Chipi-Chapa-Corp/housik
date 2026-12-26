import { expect, test, type Browser, type Page } from '@playwright/test';
import { createFixtureTrip, loginWithTelegram, selectTripTab } from './fixtures';

const poll = (page: Page, question: string) => page.getByRole('article', { name: question });
const option = (page: Page, question: string, title: string) =>
  poll(page, question).getByRole('button', { name: title, exact: true });
const newOption = (page: Page, question: string) =>
  poll(page, question).getByRole('textbox', { name: 'New option' });
const addOption = (page: Page, question: string) =>
  poll(page, question).getByRole('button', { name: 'Add option' });
const viewVotes = (page: Page, question: string, count: number) =>
  poll(page, question).getByRole('button', { name: `View votes (${count})`, exact: true });
const voted = (page: Page, question: string) =>
  poll(page, question).getByRole('group', { name: 'Voted' }).locator('img');
const box = (page: Page, question: string, title: string) =>
  option(page, question, title).locator('.check');
const dialog = (page: Page) => page.locator('dialog[open]');
const badge = (page: Page) => page.getByLabel(/^\d+ to vote$/).filter({ visible: true });

async function ready(page: Page) {
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
}

async function joinTrip(browser: Browser, path: string, name: string, telegramId: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await loginWithTelegram(page, name, { telegramId });
  await page.goto(path);
  await ready(page);
  await page.getByRole('button', { name: 'Join trip' }).click();
  await selectTripTab(page, 'Polls');
  return page;
}

async function createPoll(
  page: Page,
  question: string,
  options: string[],
  { single = false } = {}
) {
  await page.getByRole('button', { name: 'New poll', exact: true }).click();
  await dialog(page).getByLabel('Question', { exact: true }).fill(question);
  for (const [index, title] of options.entries()) {
    const name = dialog(page).getByLabel(`Option ${index + 1}`, { exact: true });
    await name.fill(title);
    if (index < options.length - 1) await name.press('Enter');
  }
  if (single) await dialog(page).getByRole('button', { name: 'Single choice' }).click();
  await dialog(page).getByRole('button', { name: 'Create', exact: true }).click();
  await expect(poll(page, question)).toBeVisible();
}

test('friends vote, see who voted and close a poll', async ({ page, browser }) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '740000001' });
  const trip = await createFixtureTrip(page, { people: false });
  await selectTripTab(page, 'Polls');
  await expect(page.getByRole('heading', { name: 'No polls' })).toBeVisible();
  const anna = await joinTrip(browser, trip.path, 'Anna', '740000002');

  // Options left empty are dropped.
  await page.getByRole('button', { name: 'New poll', exact: true }).click();
  await dialog(page).getByLabel('Question', { exact: true }).fill('First dinner?');
  await dialog(page).getByLabel('Option 1', { exact: true }).fill('Karelian pasties');
  await dialog(page).getByLabel('Option 1', { exact: true }).press('Enter');
  await page.keyboard.type('Salmon soup');
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByLabel('Option 3', { exact: true })).toBeFocused();
  await dialog(page).getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);

  // Votes show up with faces for everyone.
  await expect(badge(page)).toHaveText('1');
  await option(page, 'First dinner?', 'Salmon soup').click();
  await option(page, 'First dinner?', 'Karelian pasties').click();
  await expect(option(page, 'First dinner?', 'Karelian pasties')).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(badge(page)).toHaveCount(0);
  await expect(viewVotes(page, 'First dinner?', 1)).toBeVisible();
  await expect(voted(page, 'First dinner?')).toHaveCount(1);
  await expect(option(page, 'First dinner?', 'Karelian pasties')).toContainText('100%');
  await expect(poll(page, 'First dinner?').getByText('Waiting for')).toBeVisible();

  await anna.goto('/');
  await ready(anna);
  await expect(anna.getByRole('link', { name: trip.name }).getByLabel('1 to vote')).toBeVisible();
  await anna.goto(`${trip.path}?tab=polls`);
  await ready(anna);
  await expect(poll(anna, 'First dinner?')).toContainText('Your vote is missing');
  // Everyone sees who voted for what before voting.
  await expect(voted(anna, 'First dinner?')).toHaveCount(1);
  await expect(option(anna, 'First dinner?', 'Salmon soup').getByAltText('Mika')).toBeVisible();
  await expect(viewVotes(anna, 'First dinner?', 1)).toBeVisible();
  await option(anna, 'First dinner?', 'Salmon soup').click();
  await expect(voted(anna, 'First dinner?')).toHaveCount(2);
  await expect(option(anna, 'First dinner?', 'Karelian pasties')).toContainText('50%');
  await expect(badge(anna)).toHaveCount(0);

  // The other open page catches up when it is looked at again.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(option(page, 'First dinner?', 'Salmon soup').getByAltText('Anna')).toBeVisible();
  await viewVotes(page, 'First dinner?', 2).click();
  // Options keep the order of the card, whatever their votes.
  await expect(dialog(page).locator('dt')).toHaveText(['Karelian pasties1', 'Salmon soup2']);
  await expect(dialog(page).locator('dd').last()).toHaveText(/Mika\s*Anna/);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);

  // Anyone can add an option without disturbing the votes.
  await addOption(anna, 'First dinner?').click();
  await expect(newOption(anna, 'First dinner?')).toBeFocused();
  await anna.keyboard.type('Reindeer');
  await anna.keyboard.press('Enter');
  await expect(option(anna, 'First dinner?', 'Reindeer')).toBeVisible();
  await expect(
    option(anna, 'First dinner?', 'Karelian pasties').getByAltText('Mika')
  ).toBeVisible();

  // Closing keeps the result and stops voting, also on a page that has not noticed.
  await page.getByRole('button', { name: 'Edit poll: First dinner?' }).click();
  await dialog(page).getByRole('button', { name: 'Close voting' }).click();
  await expect(poll(page, 'First dinner?')).toContainText('Closed');
  await expect(option(page, 'First dinner?', 'Salmon soup')).toBeDisabled();
  await option(anna, 'First dinner?', 'Reindeer').click();
  await expect(anna.getByRole('alert')).toHaveText('Voting is closed.');
  await expect(option(anna, 'First dinner?', 'Reindeer')).toHaveAttribute('aria-pressed', 'false');

  await page.getByRole('button', { name: 'Edit poll: First dinner?' }).click();
  await dialog(page).getByRole('button', { name: 'Remove poll', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Remove poll and votes' }).click();
  await expect(page.getByRole('heading', { name: 'No polls' })).toBeVisible();
});

test('quick taps are saved in order and a failed vote is taken back', async ({ page }) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '740000011' });
  await createFixtureTrip(page, { people: false });
  await selectTripTab(page, 'Polls');
  await createPoll(page, 'Snacks?', ['Buns', 'Cheese', 'Nuts']);

  let running = 0;
  let overlapped = false;
  await page.route('**/*answerPoll', async (route) => {
    overlapped ||= ++running > 1;
    await new Promise((resolve) => setTimeout(resolve, 250));
    await route.continue();
    running--;
  });
  for (const title of ['Buns', 'Cheese', 'Nuts', 'Buns'])
    await option(page, 'Snacks?', title).click();
  const pressed = async () =>
    Promise.all(
      ['Buns', 'Cheese', 'Nuts'].map((title) =>
        option(page, 'Snacks?', title).getAttribute('aria-pressed')
      )
    );
  expect(await pressed()).toEqual(['false', 'true', 'true']);
  await page.waitForLoadState('networkidle');
  await expect.poll(() => running).toBe(0);
  await page.reload();
  await ready(page);
  expect(await pressed()).toEqual(['false', 'true', 'true']);
  expect(overlapped).toBe(false);

  await page.unrouteAll();
  await page.route('**/*answerPoll', (route) => route.abort());
  await option(page, 'Snacks?', 'Buns').click();
  await expect(page.getByRole('alert')).toHaveText('Connection failed. Try again.');
  expect(await pressed()).toEqual(['false', 'true', 'true']);
});

test('the red number counts unanswered polls, and a poll link opens that poll', async ({
  page,
  browser
}) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '740000021' });
  const trip = await createFixtureTrip(page, { people: false });
  const anna = await joinTrip(browser, trip.path, 'Anna', '740000022');
  await selectTripTab(page, 'Polls');
  await createPoll(page, 'Breakfast?', ['Porridge', 'Pancake']);
  await createPoll(page, 'Dinner?', ['Soup', 'Pasta']);

  // The number appears on an open page without a reload, and voting lowers it.
  await anna.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(badge(anna)).toHaveText('2');
  await option(anna, 'Dinner?', 'Soup').click();
  await expect(badge(anna)).toHaveText('1');

  await anna.goto('/');
  await ready(anna);
  await expect(anna.getByRole('link', { name: trip.name }).getByLabel('1 to vote')).toBeVisible();
  const id = await poll(page, 'Breakfast?').getAttribute('data-poll-id');
  await anna.goto(`${trip.path}?tab=polls&poll=${id}`);
  await ready(anna);
  await expect(poll(anna, 'Breakfast?')).toBeInViewport();
  await expect(poll(anna, 'Breakfast?')).toHaveClass(/highlighted/);
  await option(anna, 'Breakfast?', 'Pancake').click();
  await expect(badge(anna)).toHaveCount(0);
});

test('short polls leave no gap on a wide screen, and cards stay in their column', async ({
  page
}) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await loginWithTelegram(page, 'Mika', { telegramId: '740000041' });
  await createFixtureTrip(page, { people: false });
  await selectTripTab(page, 'Polls');
  const many = ['A', 'B', 'C', 'D', 'E', 'F'];
  // The newest poll comes first: a short one on the right must not wait for the tall one on the left.
  await createPoll(page, 'Fourth', ['A']);
  await createPoll(page, 'Third', many);
  await createPoll(page, 'Second', ['A']);
  await createPoll(page, 'First', many);

  const layout = async () => {
    const [first, second, third, fourth] = await page
      .getByRole('article')
      .evaluateAll((cards) =>
        cards.map((card) => card.getBoundingClientRect().toJSON() as DOMRect)
      );
    return {
      columns: [first.x === third.x, second.x === fourth.x, first.x < second.x],
      gaps: [third.top - first.bottom, fourth.top - second.bottom].map(Math.round)
    };
  };
  const packed = { columns: [true, true, true], gaps: [18, 18] };
  await expect.poll(layout).toEqual(packed);
  await expect(page.getByRole('article').getByRole('heading')).toHaveText([
    'First',
    'Second',
    'Third',
    'Fourth'
  ]);
  await option(page, 'Second', 'A').click();
  await addOption(page, 'Second').click();
  await page.keyboard.type('B');
  await page.keyboard.press('Enter');
  await expect(option(page, 'Second', 'B')).toBeVisible();
  await expect.poll(layout).toEqual(packed);
});

test('options are added in the poll itself', async ({ page }) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '740000051' });
  await createFixtureTrip(page, { people: false });
  await selectTripTab(page, 'Polls');
  await createPoll(page, 'Snacks?', ['Nuts']);
  const field = newOption(page, 'Snacks?');
  await addOption(page, 'Snacks?').click();
  for (const title of ['Cheese', 'Chips', 'Dates']) {
    await page.keyboard.type(title);
    await page.keyboard.press('Enter');
  }
  await expect(option(page, 'Snacks?', 'Dates')).toBeVisible();
  await expect(poll(page, 'Snacks?').locator('.title')).toHaveText([
    'Nuts',
    'Cheese',
    'Chips',
    'Dates'
  ]);

  // The field stays ready for the next option.
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
  await field.fill('Buns');
  await poll(page, 'Snacks?').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(option(page, 'Snacks?', 'Buns')).toBeVisible();
  await expect(field).toBeFocused();

  // Neither a failed save nor a refresh loses what was typed.
  await field.fill('Olives');
  await page.route('**/*addPollOption*', (route) => route.abort());
  await field.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Connection failed. Try again.');
  await expect(field).toHaveValue('Olives');
  await page.unroute('**/*addPollOption*');
  const refreshed = page.waitForResponse((response) => response.url().includes('__data.json'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await refreshed;
  await expect(field).toHaveValue('Olives');
  await expect(field).toBeFocused();

  await field.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(addOption(page, 'Snacks?')).toBeFocused();
  await addOption(page, 'Snacks?').click();
  await expect(field).toHaveValue('');
  await page.getByRole('heading', { name: 'Snacks?' }).click();
  await expect(field).toHaveCount(0);
  await expect(option(page, 'Snacks?', 'Olives')).toHaveCount(0);
});

test('polls fit and work on a phone', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 360, height: 780 },
    hasTouch: true,
    isMobile: true
  });
  const page = await context.newPage();
  await loginWithTelegram(page, 'Mika', { telegramId: '740000031' });
  await createFixtureTrip(page, { people: false });
  await selectTripTab(page, 'Polls');
  await createPoll(page, 'Pick any?', [
    'Soup',
    'Pasta with a name long enough to wrap onto a second line',
    'Sausages'
  ]);
  await createPoll(page, 'Pick one?', ['Friday', 'Saturday'], { single: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await option(page, 'Pick any?', 'Soup').tap();
  await option(page, 'Pick any?', 'Sausages').tap();
  await expect(option(page, 'Pick any?', 'Soup')).toHaveAttribute('aria-pressed', 'true');
  await expect(option(page, 'Pick any?', 'Sausages')).toHaveAttribute('aria-pressed', 'true');
  await expect(viewVotes(page, 'Pick any?', 1)).toBeVisible();
  const hidden = 'rgba(0, 0, 0, 0)';
  await expect(
    box(page, 'Pick any?', 'Pasta with a name long enough to wrap onto a second line')
  ).not.toHaveCSS('border-top-color', hidden);

  await option(page, 'Pick one?', 'Friday').tap();
  await expect(option(page, 'Pick one?', 'Friday')).toHaveAttribute('aria-pressed', 'true');
  await option(page, 'Pick one?', 'Saturday').tap();
  await expect(option(page, 'Pick one?', 'Friday')).toHaveAttribute('aria-pressed', 'false');
  await expect(box(page, 'Pick one?', 'Friday')).not.toHaveCSS('border-top-color', hidden);
  await option(page, 'Pick one?', 'Saturday').tap();
  await expect(poll(page, 'Pick one?')).toContainText('No votes');

  // The bottom bar must not cover the new option field.
  await addOption(page, 'Pick any?').tap();
  await newOption(page, 'Pick any?').fill('Pie');
  await poll(page, 'Pick any?').getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(option(page, 'Pick any?', 'Pie')).toBeVisible();
  await expect(newOption(page, 'Pick any?')).toBeFocused();
  const covered = async () => {
    const field = await newOption(page, 'Pick any?').boundingBox();
    const bar = await page.locator('.mobile-tabs').boundingBox();
    return field!.y + field!.height > bar!.y;
  };
  await expect.poll(covered).toBe(false);

  // Switching to single choice asks whoever chose several to vote again.
  await page.getByRole('button', { name: 'Edit poll: Pick any?' }).click();
  const warning = dialog(page).getByText(
    'People who chose several options will have to vote again.'
  );
  await expect(warning).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Single choice' }).tap();
  await expect(warning).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(poll(page, 'Pick any?')).toContainText('Your vote is missing');

  await page.getByRole('button', { name: 'Edit poll: Pick one?' }).click();
  await dialog(page).getByRole('button', { name: 'Close voting' }).click();
  await expect(box(page, 'Pick one?', 'Friday')).toHaveCSS('border-top-color', hidden);
  await context.close();
});
