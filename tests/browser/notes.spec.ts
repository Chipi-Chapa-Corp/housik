import { expect, test, type Page } from '@playwright/test';
import { createFixtureTrip, loginWithTelegram, selectTripTab } from './fixtures';

const board = (page: Page) => page.getByRole('region', { name: 'Notes' });
const cards = (page: Page) => board(page).locator('[data-note-id]');
const card = (page: Page, text: string) => cards(page).filter({ hasText: text });
const noteOrder = (page: Page) =>
  board(page)
    .getByRole('button', { name: /^Edit note: / })
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute('aria-label')!.replace('Edit note: ', ''))
    );

async function reload(page: Page) {
  await page.reload();
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
}

const openEditor = (page: Page) =>
  board(page).getByRole('button', { name: 'Add note', exact: true }).click();

async function addNote(page: Page, text: string) {
  const count = await cards(page).count();
  await openEditor(page);
  await board(page).getByPlaceholder('Write a note').fill(text);
  await board(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(cards(page)).toHaveCount(count + 1);
  await expect(board(page).getByPlaceholder('Write a note')).toHaveCount(0);
}

async function addCard(page: Page, type: string, values: Record<string, string>) {
  const count = await cards(page).count();
  await openEditor(page);
  await board(page).getByRole('button', { name: type, exact: true }).click();
  for (const [name, value] of Object.entries(values))
    await board(page).getByRole('textbox', { name, exact: true }).fill(value);
  await board(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(cards(page)).toHaveCount(count + 1);
}

async function cardsOverlap(page: Page) {
  return cards(page).evaluateAll((elements) => {
    const boxes = elements.map((element) => element.getBoundingClientRect());
    return boxes.some((a, index) =>
      boxes
        .slice(index + 1)
        .some(
          (b) =>
            a.left < b.right - 1 &&
            b.left < a.right - 1 &&
            a.top < b.bottom - 1 &&
            b.top < a.bottom - 1
        )
    );
  });
}

test('notes become cards, are shared with other members and can be edited, linked, ordered and removed', async ({
  page,
  browser
}) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  await loginWithTelegram(page, 'Mika', { telegramId: '730000001' });
  const trip = await createFixtureTrip(page);
  await selectTripTab(page, 'Home');

  await addCard(page, 'Contact', { Phone: '+420 601 000 123', Name: 'Petra, host' });
  await addCard(page, 'Link', { Link: 'https://example.com/passes', Title: 'Ski passes' });
  await addCard(page, 'Code', { Code: '7703', Title: 'Gate code' });
  await addCard(page, 'Time', { Time: '15:00', Day: 'Fri', Title: 'Check-in' });
  await addNote(page, 'Bring slippers, the floor is freezing');
  await addCard(page, 'Wi-Fi', { Network: 'Medvedi chata', Password: 'snih-2026' });
  expect(await cardsOverlap(page)).toBe(false);

  await expect(
    card(page, 'Medvedi chata').getByRole('img', { name: 'Wi-Fi QR code' })
  ).toBeVisible();
  await card(page, 'Medvedi chata').getByRole('button', { name: 'Copy snih-2026' }).click();
  expect(await copied()).toBe('snih-2026');
  await card(page, 'Gate code').getByRole('button', { name: 'Copy 7703' }).click();
  expect(await copied()).toBe('7703');
  await expect(card(page, 'Petra').getByRole('link', { name: 'Call' })).toHaveAttribute(
    'href',
    'tel:+420601000123'
  );
  await expect(card(page, 'Ski passes').getByRole('link')).toHaveAttribute(
    'href',
    'https://example.com/passes'
  );

  // Note text can be selected, and only the pencil opens the editor.
  await card(page, 'Bring slippers').getByText('Bring slippers').click({ clickCount: 3 });
  expect(await page.evaluate(() => getSelection()!.toString().trim())).toContain(
    'Bring slippers, the floor is freezing'
  );
  await expect(board(page).getByRole('textbox')).toHaveCount(0);

  // Text that looks like a card stays text until a type is chosen.
  await openEditor(page);
  await board(page).getByPlaceholder('Write a note').fill('Locker pin 1234');
  await page.keyboard.press('Control+Enter');
  await expect(card(page, 'Locker pin 1234')).toBeVisible();
  await expect(card(page, 'Locker pin').getByRole('button', { name: /^Copy/ })).toHaveCount(0);

  // Another member sees the board, signs new notes and keeps the original author when editing.
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await loginWithTelegram(other, 'Anna', { telegramId: '730000002' });
  await other.goto(trip.path);
  await expect(other.locator('html[data-hydrated=true]')).toHaveCount(1);
  await other.getByRole('button', { name: 'Join trip' }).click();
  await expect(cards(other)).toHaveCount(7);
  await addNote(other, 'Who has the speaker?');
  await expect(card(other, 'Who has the speaker?')).toContainText('Anna');
  await other.getByRole('button', { name: 'Edit note: Bring slippers' }).click();
  await other
    .getByRole('textbox', { name: 'Note', exact: true })
    .last()
    .fill('Sauna is on the left');
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card(other, 'Sauna is on the left')).toContainText('Mika');
  await otherContext.close();

  // The copied link opens the same note after a reload.
  await reload(page);
  await expect(cards(page)).toHaveCount(8);
  await page.getByRole('button', { name: 'Edit note: Sauna is on the left' }).click();
  await board(page).getByRole('button', { name: 'Copy note link' }).click();
  const link = await copied();
  expect(link).toMatch(new RegExp(`${trip.path}\\?note=[^&]+$`));
  await page.goto(link);
  await expect(card(page, 'Sauna is on the left')).toBeInViewport();

  // Order changes with the mouse and the keyboard and survives a reload.
  await expect(page.locator('html[data-hydrated=true]')).toHaveCount(1);
  const before = await noteOrder(page);
  const from = (await card(page, 'Petra').boundingBox())!;
  const to = (await card(page, 'Who has the speaker?').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + 4);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, to.y + 40, { steps: 10 });
  await page.mouse.up();
  const moved = 'Petra, host';
  const expected = [moved, ...before.filter((label) => label !== moved)];
  await expect.poll(() => noteOrder(page)).toEqual(expected);
  const moveButton = page.getByRole('button', { name: `Move note: ${moved}` });
  await moveButton.focus();
  await moveButton.press('ArrowDown');
  await expect(moveButton).toBeFocused();
  [expected[0], expected[1]] = [expected[1], expected[0]];
  await expect.poll(() => noteOrder(page)).toEqual(expected);
  await page.waitForLoadState('networkidle');
  await reload(page);
  expect(await noteOrder(page)).toEqual(expected);

  // Removing asks once more.
  await page.getByRole('button', { name: 'Edit note: Locker pin 1234' }).click();
  await board(page).getByRole('button', { name: 'Remove note' }).click();
  await board(page).getByRole('button', { name: 'Keep', exact: true }).click();
  await board(page).getByRole('button', { name: 'Remove note' }).click();
  await board(page).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(card(page, 'Locker pin')).toHaveCount(0);
  await reload(page);
  await expect(cards(page)).toHaveCount(7);
});

test('drawings are saved, reopened and corrected stroke by stroke', async ({ page }) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '730000003' });
  await createFixtureTrip(page, { people: false });
  await openEditor(page);
  await board(page).getByRole('button', { name: 'Draw', exact: true }).click();
  const area = (await page.getByRole('img', { name: 'Drawing area' }).boundingBox())!;
  for (const offset of [30, 70]) {
    await page.mouse.move(area.x + 20, area.y + offset);
    await page.mouse.down();
    await page.mouse.move(area.x + 150, area.y + offset + 20, { steps: 12 });
    await page.mouse.up();
  }
  await board(page).getByRole('button', { name: 'Add', exact: true }).click();
  const drawing = page.getByRole('img', { name: 'Drawing', exact: true });
  await expect(drawing.locator('path')).toHaveCount(2);

  await page.getByRole('button', { name: 'Edit note: drawing' }).click();
  await board(page).getByRole('button', { name: 'Undo stroke' }).click();
  await board(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(drawing.locator('path')).toHaveCount(1);
  await page.reload();
  await expect(drawing.locator('path')).toHaveCount(1);
});

test('on a phone notes scroll with a swipe and move by the tape', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true
  });
  const page = await context.newPage();
  await loginWithTelegram(page, 'Mika', { telegramId: '730000004' });
  await createFixtureTrip(page, { people: false });
  for (const text of ['Third', 'Second', 'First']) await addNote(page, text);
  await addCard(page, 'Code', { Code: '12345678#', Title: 'Gate code' });
  expect(await noteOrder(page)).toEqual(['Gate code', 'First', 'Second', 'Third']);
  expect(await cardsOverlap(page)).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );

  const touch = await context.newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    touch.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }]
    });
  const pointOn = async (text: string, offsetY: number) => {
    const box = (await card(page, text).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + offsetY };
  };
  async function drag(from: string, to: string, grabY: number) {
    const start = await pointOn(from, grabY);
    const end = await pointOn(to, 50);
    await send('touchStart', start.x, start.y);
    for (let step = 1; step <= 8; step++)
      await send(
        'touchMove',
        start.x + ((end.x - start.x) * step) / 8,
        start.y + ((end.y - start.y) * step) / 8
      );
    await send('touchEnd');
  }

  await drag('Third', 'First', 50);
  await page.waitForTimeout(300);
  expect((await noteOrder(page))[3]).toBe('Third');
  await expect(board(page).getByRole('button', { name: 'Save' })).toHaveCount(0);

  await card(page, 'Third').scrollIntoViewIfNeeded();
  await drag('Third', 'First', 4);
  await expect.poll(() => noteOrder(page)).toEqual(['Gate code', 'Third', 'First', 'Second']);
  await context.close();
});

test('long Markdown notes stay on the ruled lines, take two columns and unfold', async ({
  page
}) => {
  await loginWithTelegram(page, 'Mika', { telegramId: '730000005' });
  await createFixtureTrip(page, { people: false });
  await addNote(page, 'Bring slippers');
  await addNote(
    page,
    [
      '# House rules',
      'Quiet after **22:00**, the _sauna_ is ~~free~~ shared.',
      '',
      '- [x] Pay the deposit',
      '- [ ] Order firewood',
      '',
      '| Day | Cook |',
      '| --- | --- |',
      '| Friday | Anna |',
      '| Saturday | Mika |',
      '',
      '> Leave the keys in the box',
      '',
      '```',
      'ssh cabin',
      '```',
      '',
      '---',
      '',
      '[Map](https://example.com/map) [Trap](javascript:alert(1)) <img src=x onerror=alert(1)>',
      '',
      '1. Lock the ski room',
      '2. Take out the rubbish',
      '',
      ...Array.from({ length: 12 }, (_, index) => `Paragraph ${index + 1}\n`)
    ].join('\n')
  );
  const long = card(page, 'House rules');
  const short = card(page, 'Bring slippers');

  await expect(long.getByRole('heading', { name: 'House rules' })).toBeVisible();
  await expect(long.getByRole('cell', { name: 'Anna' })).toBeVisible();
  await expect(long.getByRole('img', { name: 'Done', exact: true })).toHaveCount(1);
  await expect(long.getByRole('img', { name: 'Not done' })).toHaveCount(1);
  await expect(long.getByRole('link')).toHaveCount(1);
  await expect(long).toContainText('<img src=x onerror=alert(1)>');

  const rowOffsets = () =>
    long.locator('h3, p, li, tr, blockquote, pre, hr').evaluateAll((elements) => {
      const top = elements[0].getBoundingClientRect().top;
      return elements.map((element) => {
        const offset = (element.getBoundingClientRect().top - top) % 26;
        return Math.min(offset, 26 - offset);
      });
    });
  const width = async (locator: typeof long) => (await locator.boundingBox())!.width;

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 800 }
  ]) {
    await page.setViewportSize(viewport);
    await expect.poll(async () => Math.max(...(await rowOffsets()))).toBeLessThan(0.5);
    expect(await width(long)).toBeGreaterThan((await width(short)) * 2);
    expect(await cardsOverlap(page)).toBe(false);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
  }

  const folded = (await long.boundingBox())!.height;
  await long.getByRole('button', { name: 'Show more' }).click();
  await expect.poll(async () => (await long.boundingBox())!.height).toBeGreaterThan(folded);
  await expect.poll(() => cardsOverlap(page)).toBe(false);
  await long.getByRole('button', { name: 'Show less' }).click();
  await expect.poll(async () => (await long.boundingBox())!.height).toBe(folded);
});

test('a card type is picked by hand and keeps instructions on the same card', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await loginWithTelegram(page, 'Mika', { telegramId: '730000006' });
  await createFixtureTrip(page, { people: false });
  const pad = board(page);
  await expect(pad.getByRole('textbox')).toHaveCount(0);
  await openEditor(page);
  await expect(pad.getByPlaceholder('Write a note')).toBeFocused();
  await pad.getByRole('button', { name: 'Code', exact: true }).click();
  await expect(pad.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
  await expect(pad.getByRole('textbox', { name: 'Code', exact: true })).toBeFocused();
  await page.keyboard.type('2607');
  await pad.getByRole('textbox', { name: 'Title', exact: true }).fill('Key box');
  await pad.getByPlaceholder('Details').fill('1. Press the lever\n2. Reset to `0000`');
  await pad.getByRole('button', { name: 'Add', exact: true }).click();

  const note = cards(page).first();
  await expect(note).toContainText('Key box');
  await expect(note.getByRole('img', { name: '2607' })).toBeVisible();
  await expect(note.getByRole('listitem')).toHaveText(['Press the lever', 'Reset to 0000']);
  await note.getByRole('button', { name: 'Copy 2607' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('2607');
  await expect(pad.getByRole('textbox')).toHaveCount(0);

  // Another type keeps the title and details, and a failed save keeps the form.
  await page.getByRole('button', { name: 'Edit note: Key box' }).click();
  await note.getByRole('button', { name: 'Link', exact: true }).click();
  await note.getByRole('textbox', { name: 'Link', exact: true }).fill('javascript:alert(1)');
  await note.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(note.getByRole('alert')).toHaveText('Check the link.');
  await note.getByRole('textbox', { name: 'Link', exact: true }).fill('example.com/box');
  await note.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(note.getByRole('link')).toHaveAttribute('href', 'https://example.com/box');
  await expect(note).toContainText('Press the lever');

  // Written text survives switching between types.
  await openEditor(page);
  await pad.getByPlaceholder('Write a note').fill('Fri 15:00 Check-in');
  await pad.getByRole('button', { name: 'Time', exact: true }).click();
  await expect(pad.getByRole('textbox', { name: 'Time', exact: true })).toHaveValue('');
  await expect(pad.getByPlaceholder('Details')).toHaveValue('Fri 15:00 Check-in');
  await pad.getByRole('button', { name: 'Text', exact: true }).click();
  await expect(pad.getByPlaceholder('Write a note')).toHaveValue('Fri 15:00 Check-in');
  await pad.getByRole('button', { name: 'Close new note' }).click();
  await expect(pad.getByRole('textbox')).toHaveCount(0);
});
