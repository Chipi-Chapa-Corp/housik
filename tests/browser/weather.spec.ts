import { test, expect } from '@playwright/test';
import { departureDate } from '../../src/lib/dates';
import { loginWithTelegram } from './fixtures';

test.use({ hasTouch: true });

test('trip weather distinguishes the forecast from typical weather, including departure', async ({
  page
}) => {
  const today = new Date().toISOString().slice(0, 10);
  const date = (offset: number) => departureDate(today, offset);
  await page.clock.install();
  await loginWithTelegram(page, 'Mika');
  await page.getByRole('button', { name: 'New trip' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Trip name').fill('Lakeside retreat');
  await dialog.getByLabel('House / place').fill('Pine Lodge');
  await dialog.getByLabel('Arrival').fill(date(1));
  await dialog.getByLabel('Departure').fill(date(6));
  await dialog.getByRole('button', { name: 'Create trip' }).click();
  await page.getByRole('button', { name: 'Add a map pin for weather' }).click();
  await dialog.getByLabel('Location link').fill('https://mapy.com/zakladni?x=14.44&y=50.08');
  await dialog.getByRole('button', { name: 'Save trip' }).click();

  const panel = page.getByRole('region', { name: 'Trip weather' });
  const days = panel.getByRole('listitem');
  await expect(days).toHaveCount(6);
  const day = panel.getByRole('group', { name: /^Day ·/ });
  const night = panel.getByRole('group', { name: /^Night ·/ });
  const departureLabel = days.last().getByText('Departure');
  await expect(day).toHaveCount(6);
  await expect(night).toHaveCount(5);
  await expect(day.first()).toContainText('0°C');
  await expect(day.first()).toContainText('0%');
  await expect(day.first().getByRole('img', { name: 'Snow', exact: true })).toBeVisible();
  await expect(day.first().getByLabel('Chance of precipitation (snow)')).toBeVisible();
  await expect(day.nth(1)).toContainText('70%');
  await expect(day.nth(1).getByRole('img', { name: 'Rain' })).toBeVisible();
  await expect(day.nth(1).getByLabel('Chance of precipitation')).toBeVisible();
  await expect(day.nth(2)).toHaveAccessibleName('Day · Forecast');
  await expect(day.nth(3)).toHaveAccessibleName('Day · 10-year average');
  await expect(day.last()).toContainText('18°C');
  await expect(days.last().locator('time')).toHaveAttribute('datetime', date(6));
  await expect(days.last().getByRole('group')).toHaveCount(1);
  await expect(departureLabel).toBeVisible();
  await expect(days.first().locator('time')).toHaveAttribute('datetime', date(1));
  await expect(night.first()).toContainText('-8°C');
  await expect(night.first()).toContainText('65%');
  await expect(night.nth(1)).toContainText('-4°C');
  await expect(night.nth(1)).toContainText('25%');
  await expect(night.nth(1)).toHaveAccessibleName(
    'Night · Forecast with historical precipitation chance'
  );
  await expect(night.last()).toContainText('-9°C');
  await expect(night.last().getByRole('img', { name: 'Snow', exact: true })).toBeVisible();

  const info = panel.getByRole('button', { name: 'Weather details', exact: true });
  const sources = panel.getByRole('region', { name: 'Weather sources' });
  await expect(panel.getByRole('button')).toHaveCount(1);
  await page.mouse.move(0, 0);
  await expect(page.getByText('Saved', { exact: true })).toBeHidden();
  const bounds = async (item: typeof day) => (await item.boundingBox())!;
  async function checkChart() {
    const history = 'Includes 10-year averages';
    await expect(days.first().getByLabel(history)).toHaveCount(0);
    await expect(days.nth(1).getByLabel(history)).toBeInViewport();
    await expect(days.getByLabel(history)).toHaveCount(5);
    await expect(day.nth(2).getByText('-9°C')).toBeVisible();
    await expect(night.nth(2).getByText('-9°C')).toBeHidden();
    await expect(night.nth(2).getByRole('img', { name: 'Snow', exact: true })).toBeVisible();
    await expect(night.nth(2).getByText(/\d+%/)).toBeVisible();
    await expect(night.nth(3).getByText('-9°C')).toBeVisible();
    const noon = await bounds(day.first());
    const overnight = await bounds(night.first());
    expect(noon.x + noon.width / 2).toBeCloseTo(overnight.x + overnight.width / 2, 0);
    expect(noon.y + noon.height).toBeLessThan(overnight.y);
    const date = await bounds(days.first().locator('time'));
    for (const label of [
      info,
      panel.getByText('12:00', { exact: true }).filter({ visible: true }),
      panel.getByText('03:00', { exact: true }).filter({ visible: true })
    ]) {
      await expect(label).toBeInViewport();
      const box = await bounds(label);
      expect(box.y + box.height).toBeLessThanOrEqual(date.y);
    }
    await expect(panel.locator('svg path[stroke="var(--day)"]')).toBeVisible();
    await expect(panel.locator('svg path[stroke="var(--night)"]')).toBeVisible();
  }
  await checkChart();
  const desktop = await bounds(panel);
  await panel.screenshot({ path: 'test-results/weather-chart.png' });
  await page.screenshot({ path: 'test-results/weather-desktop.png' });
  await page.setViewportSize({ width: 375, height: 812 });
  await checkChart();
  expect((await bounds(panel)).height).toBeLessThan(desktop.height);
  await expect(days.first()).toBeInViewport({ ratio: 1 });
  await expect(days.last()).not.toBeInViewport();
  await page.screenshot({ path: 'test-results/weather-mobile.png' });
  const fixedInfo = await bounds(info);
  const client = await page.context().newCDPSession(page);
  const y = (await bounds(day.first())).y + 25;
  for (const x of [330, 260, 190, 120, 50]) {
    await client.send('Input.dispatchTouchEvent', {
      type: x === 330 ? 'touchStart' : 'touchMove',
      touchPoints: [{ x, y }]
    });
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await client.detach();
  await expect(departureLabel).toBeInViewport({ ratio: 1 });
  expect(await bounds(info)).toEqual(fixedInfo);
  await page.screenshot({ path: 'test-results/weather-swiped.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await info.click();
  await expect(
    sources.getByText(/12:00 local time and at 03:00 the following morning/)
  ).toBeVisible();
  const daySources = sources.locator('dl[aria-label="Day"]');
  const nightSources = sources.locator('dl[aria-label="Night"]');
  await expect(nightSources.locator('dd')).toHaveText([
    'Forecast',
    'Forecast with historical precipitation chance',
    '10-year average'
  ]);
  await expect(daySources.locator('dd')).toHaveText(['Forecast', '10-year average']);
  for (const [index, start] of [1, 4].entries()) {
    const first = new Date(date(start)).getUTCDate();
    const last = new Date(date(start + 2)).getUTCDate();
    await expect(daySources.locator('dt').nth(index)).toHaveText(
      new RegExp(`^${first}\\b.*–.*\\b${last}\\b`)
    );
  }
  await expect(sources.getByRole('link', { name: 'Open-Meteo' })).toBeVisible();
  await page.screenshot({ path: 'test-results/weather-info-mobile.png' });
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Trip settings' }).click();
  const newYearTrip = `${date(7).slice(0, 4)}-12-29`;
  const departure = departureDate(newYearTrip, 5);
  await dialog.getByLabel('Arrival').fill(newYearTrip);
  await dialog.getByLabel('Departure').fill(departure);
  await dialog.getByRole('button', { name: 'Save trip' }).click();
  await expect(days).toHaveCount(6);
  await expect(days.first().locator('time')).toHaveAttribute('datetime', newYearTrip);
  await expect(days.first()).toContainText('18°C');
  await expect(day.first()).toHaveAccessibleName('Day · 10-year average');
  await expect(days.last().locator('time')).toHaveAttribute('datetime', departure);
  await page.reload();
  await expect(days.last()).toContainText('18°C');
  await page.screenshot({ path: 'test-results/weather-history.png' });
  await info.click();
  await expect(sources.locator('dd')).toHaveText(['10-year average', '10-year average']);
  await expect(daySources.locator('dt')).toHaveText('29 Dec – 3 Jan');
  await expect(nightSources.locator('dt')).toHaveText('29 Dec – 2 Jan');
  await sources.screenshot({ path: 'test-results/weather-new-year.png' });
  await page.keyboard.press('Escape');
  await expect(night).toHaveCount(5);
  await expect(night.last()).toContainText('-9°C');
  const updated = page.waitForResponse(
    (response) => response.url().includes('/__data.json') && response.ok()
  );
  await page.clock.fastForward(31 * 60_000);
  await updated;
  await expect(night.last()).toContainText('-9°C');
  await expect(departureLabel).toBeVisible();
  await page.setViewportSize({ width: 320, height: 812 });
  await departureLabel.scrollIntoViewIfNeeded();
  await expect(departureLabel).toBeInViewport({ ratio: 1 });
  await page.mouse.move(0, 0);
  await info.blur();
  await panel.screenshot({ path: 'test-results/weather-narrow.png' });
  await page.setViewportSize({ width: 1100, height: 812 });
  await expect(departureLabel).toBeInViewport({ ratio: 1 });
  await panel.screenshot({ path: 'test-results/weather-new-year-chart.png' });
  await page.getByRole('button', { name: 'Trip settings' }).click();
  await dialog.getByLabel('Departure').fill(departureDate(newYearTrip, 16));
  await dialog.getByRole('button', { name: 'Save trip' }).click();
  await expect(days).toHaveCount(17);
  await expect(page.getByText('Saved', { exact: true })).toBeHidden();
  for (const width of [320, 1024]) {
    await page.setViewportSize({ width, height: 812 });
    await departureLabel.scrollIntoViewIfNeeded();
    await expect(departureLabel).toBeInViewport({ ratio: 1 });
    await expect(info).toBeInViewport();
    await panel.screenshot({ path: `test-results/weather-long-${width}.png` });
  }
});
