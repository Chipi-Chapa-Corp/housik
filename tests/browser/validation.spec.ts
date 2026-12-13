import { test, expect, type Page } from '@playwright/test';
import { loginWithTelegram, selectTripTab } from './fixtures';

async function login(page: Page) {
  await loginWithTelegram(page, `Validation ${Date.now()}`.slice(0, 20));
  await expect(page.locator('.trips-home')).toBeVisible();
}

test('dynamic dialogs keep URL, date and amount errors visible and reset clears them', async ({
  page
}) => {
  await login(page);
  await page.getByRole('button', { name: 'New trip', exact: true }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Create trip' }).click();
  await expect(dialog.locator('.field-error')).toHaveCount(1);
  await expect(dialog.locator('input[name=trip]')).toBeFocused();
  await dialog.locator('form').evaluate((form: HTMLFormElement) => form.reset());
  await expect(dialog.locator('.field-error')).toHaveCount(0);
  await expect(dialog.locator('[aria-invalid=true]')).toHaveCount(0);

  await dialog.getByLabel('Trip name', { exact: true }).fill(`Validation ${Date.now()}`);
  const posting = dialog.locator('input[name=posting_url]');
  await posting.fill('invalid-posting');
  const location = dialog.locator('input[name=location_url]');
  await location.fill('invalid-url');
  await dialog.getByLabel('Arrival', { exact: true }).fill('2026-11-20');
  const departure = dialog.locator('input[name=departure]');
  await departure.fill('2026-11-19');
  await dialog.getByRole('button', { name: 'Create trip' }).focus();
  await expect(posting).toHaveAttribute('aria-invalid', 'true');
  await expect(location).toHaveAttribute('aria-invalid', 'true');
  await expect(departure).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.locator('.field-error')).toHaveCount(3);
  await posting.fill('https://example.com/posting');
  await location.fill('https://example.com');
  await departure.fill('2026-11-23');
  await expect(dialog.locator('.field-error')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Create trip' }).click();
  await expect(page).toHaveURL(/\/trip\//);
  await selectTripTab(page, 'Expenses');
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  const amount = dialog.locator('input[name=amount]');
  await amount.fill('12.345');
  await dialog.getByLabel('Name', { exact: true }).focus();
  await expect(amount).toHaveAttribute('aria-invalid', 'true');
  await expect(amount).toHaveAccessibleName('Amount · CZK');
  await expect(dialog.locator('.field-error')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  await expect(dialog.locator('.field-error')).toHaveCount(0);
  await amount.fill('12.34');
  await dialog.getByLabel('Name', { exact: true }).fill('Validation expense');
  await dialog.getByRole('button', { name: 'Add expense', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.expense-row')).toContainText('Validation expense');
});
