import { test, expect } from '@playwright/test';
import { departureDate } from '../../src/lib/dates';
import { loginWithTelegram } from './fixtures';

test('trip weather distinguishes the forecast from typical weather, including departure', async ({
  page
}) => {
  const today = new Date().toISOString().slice(0, 10);
  const date = (offset: number) => departureDate(today, offset);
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
  await expect(days.first()).toContainText('0°C');
  await expect(days.first()).toContainText('0%');
  await expect(days.nth(1)).toContainText('70%');
  await expect(days.nth(1).getByRole('img', { name: 'Rain' })).toBeVisible();
  await expect(days.nth(2).getByLabel('10-year average')).toHaveCount(0);
  await expect(days.nth(3).getByLabel('10-year average')).toBeVisible();
  await expect(days.last()).toContainText('18°C');
  await expect(days.last().locator('time')).toHaveAttribute('datetime', date(6));
  await page.mouse.move(0, 0);
  await expect(page.getByText('Saved', { exact: true })).toBeHidden();
  await panel.screenshot({ path: 'test-results/weather-chart.png' });
  await page.screenshot({ path: 'test-results/weather-desktop.png' });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: 'test-results/weather-mobile.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await days.last().scrollIntoViewIfNeeded();
  await expect(days.last()).toBeInViewport({ ratio: 1 });
  await days.last().getByRole('button').click();
  await expect(panel.getByText(/12:00 local time/)).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Open-Meteo' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Trip settings' }).click();
  await dialog.getByLabel('Arrival').fill(date(184));
  await dialog.getByLabel('Departure').fill(date(187));
  await dialog.getByRole('button', { name: 'Save trip' }).click();
  await expect(days).toHaveCount(4);
  await expect(days.first()).toContainText('18°C');
  await expect(days.last()).toBeInViewport({ ratio: 1 });
  await expect(days.first().getByLabel('10-year average')).toBeVisible();
  await expect(days.last().locator('time')).toHaveAttribute('datetime', date(187));
  await page.reload();
  await expect(days.last()).toContainText('18°C');
  await page.screenshot({ path: 'test-results/weather-history.png' });
});
