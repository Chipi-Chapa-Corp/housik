import { test, expect, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { join } from 'node:path';
import { createFixtureTrip, loginWithTelegram, selectTripTab, telegramIdFor } from './fixtures';

async function login(page: Page, name: string, telegramId?: string) {
  await loginWithTelegram(page, name, { telegramId });
  await expect(page.getByRole('button', { name: 'New trip', exact: true })).toBeVisible();
}

function membershipByTelegram(trip: string, telegramId: string) {
  const db = new Database(join(process.env.HOUSIK_TEST_DIR!, 'housik.sqlite'), { readonly: true });
  try {
    return db
      .prepare(
        'SELECT m.id,m.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.trip_id=? AND u.telegram_id=?'
      )
      .all(trip, telegramId) as { id: string; name: string }[];
  } finally {
    db.close();
  }
}

test('shared links use Telegram sign-in, hide private trip data before joining, and sync Telegram names', async ({
  page,
  browser
}) => {
  await login(page, 'Invite owner');
  const fixture = await createFixtureTrip(page, { purchase: true });
  const tripId = fixture.path.split('/').at(-1)!;
  const visitorContext = await browser.newContext();
  const signedOutContext = await browser.newContext();
  try {
    const visitor = await visitorContext.newPage();
    const visitorTelegramId = telegramIdFor('Existing visitor');
    await login(visitor, 'Existing visitor', visitorTelegramId);
    const invitation = await visitor.goto(fixture.path);
    expect(invitation!.status()).toBe(200);
    await expect(visitor.locator('html[data-hydrated=true]')).toHaveCount(1);
    await expect(visitor.getByRole('heading', { name: fixture.name, exact: true })).toBeVisible();
    await expect(visitor.getByRole('button', { name: 'Join trip', exact: true })).toBeVisible();
    await expect(visitor.locator('.invite-user')).toHaveText('Existing visitor');
    await expect(visitor.locator('.expense-row')).toHaveCount(0);
    expect(await invitation!.text()).not.toContain('Shared purchase');
    expect((await visitor.request.get(`${fixture.path}/receipt/not-a-receipt`)).status()).toBe(403);
    expect(
      (
        await visitor.request.post(`${fixture.path}?/expense`, { form: { title: 'Forbidden' } })
      ).status()
    ).toBe(403);
    for (const width of [1440, 390]) {
      await visitor.setViewportSize({ width, height: 900 });
      expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true
      );
      await visitor.screenshot({ path: `.test-data/invite-join-${width}.png`, fullPage: true });
    }
    await visitor.getByRole('button', { name: 'Join trip', exact: true }).click();
    await selectTripTab(visitor, 'Expenses');
    await expect(visitor.getByRole('button', { name: 'Add expense', exact: true })).toBeVisible();
    await expect(
      visitor.locator('.expense-row').filter({ hasText: 'Shared purchase' })
    ).toBeVisible();
    for (let i = 0; i < 2; i++)
      expect(
        (
          await visitor.request.post(`${fixture.path}?/join`, { form: {}, maxRedirects: 0 })
        ).status()
      ).toBe(200);
    expect(membershipByTelegram(tripId, visitorTelegramId)).toHaveLength(1);
    await visitor.reload();
    await expect(visitor.getByRole('button', { name: 'Join trip', exact: true })).toHaveCount(0);
    await selectTripTab(visitor, 'Expenses');
    await expect(visitor.getByRole('button', { name: 'Add expense', exact: true })).toBeVisible();

    const signedOut = await signedOutContext.newPage();
    const signedOutResponse = await signedOut.goto(fixture.path);
    await expect(signedOut.locator('html[data-hydrated=true]')).toHaveCount(1);
    await expect(
      signedOut.getByRole('heading', { name: `Sign in · ${fixture.name}`, exact: true })
    ).toBeVisible();
    // Unauthenticated invite pages do not leak trip member names or expenses.
    expect(await signedOutResponse!.text()).not.toContain('Existing visitor');
    expect(await signedOutResponse!.text()).not.toContain('Shared purchase');
    for (const width of [1440, 390]) {
      await signedOut.setViewportSize({ width, height: 900 });
      expect(
        await signedOut.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
      ).toBe(true);
      await signedOut.screenshot({ path: `.test-data/invite-signin-${width}.png`, fullPage: true });
    }

    // Cancelling Telegram OAuth returns to the invite page with an error.
    await signedOut.getByRole('link', { name: 'Continue with Telegram', exact: true }).click();
    await signedOut.getByRole('link', { name: 'Cancel', exact: true }).click();
    await expect(signedOut).toHaveURL(new RegExp(`${fixture.path}\\?auth_error=cancelled`));
    await expect(signedOut.getByRole('alert')).toHaveText('Telegram sign-in was cancelled.');

    const travelerTelegramId = '777123456';
    await loginWithTelegram(signedOut, 'New traveler', {
      telegramId: travelerTelegramId,
      navigate: false
    });
    await expect(signedOut).toHaveURL(fixture.path);
    await signedOut.getByRole('button', { name: 'Join trip', exact: true }).click();
    await selectTripTab(signedOut, 'Expenses');
    await expect(signedOut.getByRole('button', { name: 'Add expense', exact: true })).toBeVisible();
    expect(membershipByTelegram(tripId, travelerTelegramId)).toHaveLength(1);

    // Signing back in with an updated Telegram display name updates the member across trips.
    await signedOut.getByRole('button', { name: 'Sign out', exact: true }).click();
    await signedOut.goto(fixture.path);
    await expect(signedOut.locator('html[data-hydrated=true]')).toHaveCount(1);
    await loginWithTelegram(signedOut, 'Updated Telegram Name', {
      telegramId: travelerTelegramId,
      navigate: false
    });
    await expect(signedOut).toHaveURL(fixture.path);
    await expect(signedOut.locator('.trip-meta-row')).toContainText('Updated Telegram Name');
    expect(membershipByTelegram(tripId, travelerTelegramId)).toEqual([
      expect.objectContaining({ name: 'Updated Telegram Name' })
    ]);

    const missing = await page.request.get('/trip/00000000-0000-4000-8000-000000000000');
    expect(missing.status()).toBe(404);
  } finally {
    await visitorContext.close();
    await signedOutContext.close();
  }
});
