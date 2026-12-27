import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { tripDays } from '../src/lib/dates.ts';
import {
  everyonesFood,
  foodEmoji,
  guessFoodKind,
  judge,
  mealFor,
  mealPortions,
  mealTable,
  parseEmoji,
  placedFood,
  portionTotals,
  shoppingRows,
  tripNeeds
} from '../src/lib/food.ts';
import {
  crossOff,
  migrateLists,
  saveShoppingItem,
  saveShoppingList,
  saveShoppingSubItems,
  setShoppingListFood,
  setShoppingListKind,
  tripLists
} from '../src/lib/server/lists.ts';
import {
  addConsumptionEntry,
  deleteConsumptionEntry,
  deleteConsumptionSlot,
  forgetConsumptionMember,
  placeFood,
  saveConsumptionSlot,
  setConsumptionPortion,
  setFoodPick,
  setMeal,
  tripConsumption,
  tripPicks,
  type MealRef
} from '../src/lib/server/consumption.ts';

const DAYS = tripDays('2026-12-29', 5);
const [TUE, WED, THU, , , SUN] = DAYS;

function createDb(migrate = true) {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
CREATE TABLE trips (id TEXT PRIMARY KEY, start TEXT NOT NULL, nights INTEGER NOT NULL);
CREATE TABLE members (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL);
INSERT INTO trips VALUES ('t1','2026-12-29',5),('t2','2026-12-01',1);
INSERT INTO members VALUES ('m1','t1','Mika'),('m2','t1','Anna'),('m3','t1','Tim'),('x1','t2','Other');
`);
  if (migrate) migrateLists(db);
  return db;
}

function trip(db: Database.Database) {
  const lists = tripLists(db, 't1').shoppingLists;
  const kinds = new Map(lists.flatMap((list) => list.items.map((item) => [item.id, item.kind])));
  const table = mealTable(DAYS, tripConsumption(db, 't1'));
  const food = everyonesFood(['m1', 'm2', 'm3'], tripPicks(db, 't1'), kinds);
  const where = (memberId: string) => {
    const { placed, unplaced } = placedFood(
      food.find((one) => one.memberId === memberId)!,
      table
    );
    return {
      placed: placed.map((entry) => `${entry.day} ${entry.meal} ${entry.itemId} ${entry.portions}`),
      unplaced: Object.fromEntries(unplaced)
    };
  };
  return { lists, kinds, table, food, where };
}

const at = (day: string, meal: MealRef['meal']): MealRef => ({ day, meal });

test('a trip needs the meals that are in its table', () => {
  const db = createDb();
  assert.equal(tripNeeds(trip(db).table), 24);
  for (const meal of ['breakfast', 'lunch', 'dinner', 'snacks', 'drinks'] as const)
    setMeal(db, 't1', { ...at(TUE, meal), on: false });
  setMeal(db, 't1', { ...at(SUN, 'lunch'), on: false });
  setMeal(db, 't1', { ...at(SUN, 'dinner'), on: false });
  assert.equal(tripNeeds(trip(db).table), 17);
  assert.deepEqual(
    trip(db).table[0].map((meal) => meal.on),
    [false, false, false, false, false]
  );
  setMeal(db, 't1', { ...at(TUE, 'dinner'), on: true });
  assert.equal(tripNeeds(trip(db).table), 19);
  setMeal(db, 't1', { ...at(TUE, 'dinner'), needs: 1 });
  assert.equal(tripNeeds(trip(db).table), 18);
  assert.throws(() => setMeal(db, 't1', at('2027-02-01', 'dinner')), /day of the trip/);
  assert.deepEqual(
    [0, 16, 17, 25, 26].map((picked) => judge(picked, 17).state),
    ['none', 'low', 'ok', 'ok', 'high']
  );
});

test('meals removed before this version stay removed, and snacks and drinks come with the rest', () => {
  const db = createDb();
  deleteConsumptionSlot(db, 't1', { day: TUE, default_title: 'Breakfast' });
  for (const slot of tripConsumption(db, 't1'))
    if (slot.day === SUN) deleteConsumptionSlot(db, 't1', { id: slot.id });
  const { table } = trip(db);
  assert.deepEqual(
    [table[0], table[1], table[5]].map((day) => day.map((meal) => Number(meal.on)).join('')),
    ['01111', '11111', '00000']
  );
});

test('the table never holds more than someone picked', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Main', kind: 'meal' });
  const soup = saveShoppingItem(db, 't1', { list_id: list, title: 'Soup', unit: '' });
  setFoodPick(db, 't1', { item_id: soup, member_id: 'm1', portions: 2 });
  assert.deepEqual(trip(db).where('m1'), { placed: [], unplaced: { [soup]: 2 } });

  const mine = { item_id: soup, member_id: 'm1' };
  placeFood(db, 't1', { ...mine, to: at(WED, 'dinner') });
  placeFood(db, 't1', { ...mine, to: at(THU, 'lunch') });
  assert.throws(() => placeFood(db, 't1', { ...mine, to: at(THU, 'dinner') }), /in a meal already/);
  placeFood(db, 't1', { ...mine, from: at(THU, 'lunch'), to: at(THU, 'drinks') });
  assert.deepEqual(trip(db).where('m1'), {
    placed: [`${WED} dinner ${soup} 1`, `${THU} drinks ${soup} 1`],
    unplaced: {}
  });
  assert.throws(
    () => placeFood(db, 't1', { ...mine, from: at(THU, 'lunch'), to: at(THU, 'dinner') }),
    /moved already/
  );

  placeFood(db, 't1', { ...mine, to: at(THU, 'dinner'), pick: true });
  assert.equal(tripPicks(db, 't1')[0].portions, 3);
  placeFood(db, 't1', { ...mine, from: at(WED, 'dinner') });
  assert.deepEqual(trip(db).where('m1').unplaced, { [soup]: 1 });
  setFoodPick(db, 't1', { ...mine, portions: 1 });
  assert.equal(trip(db).where('m1').placed.length, 1);
  setFoodPick(db, 't1', { ...mine, portions: 0 });
  assert.deepEqual(tripPicks(db, 't1'), []);
  assert.throws(
    () => setFoodPick(db, 't1', { ...mine, member_id: 'x1', portions: 1 }),
    /on this trip/
  );
});

test('food of a meal that is off waits for another one, and comes back with the meal', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Main', kind: 'meal' });
  const soup = saveShoppingItem(db, 't1', { list_id: list, title: 'Soup', unit: '' });
  const mine = { item_id: soup, member_id: 'm1' };
  placeFood(db, 't1', { ...mine, to: at(WED, 'dinner'), pick: true });
  setMeal(db, 't1', { ...at(WED, 'dinner'), on: false });
  assert.deepEqual(trip(db).where('m1'), { placed: [], unplaced: { [soup]: 1 } });
  assert.throws(() => placeFood(db, 't1', { ...mine, to: at(WED, 'dinner') }), /turned off/);
  setMeal(db, 't1', { ...at(WED, 'dinner'), on: true });
  assert.deepEqual(trip(db).where('m1').placed, [`${WED} dinner ${soup} 1`]);

  setMeal(db, 't1', { ...at(WED, 'dinner'), on: false });
  placeFood(db, 't1', { ...mine, to: at(THU, 'dinner') });
  setMeal(db, 't1', { ...at(WED, 'dinner'), on: true });
  assert.deepEqual(trip(db).where('m1'), {
    placed: [`${THU} dinner ${soup} 1`],
    unplaced: {}
  });
});

test('meals with their own names show in the closest meal without being changed', () => {
  const names = {
    'Поздний завтрак': 'breakfast',
    'Late night snacks': 'snacks',
    'Новогодний стол': 'dinner',
    'Steak evening': 'dinner',
    'Coca-Cola bar': 'drinks',
    Barbecue: null,
    Дорога: null
  };
  for (const [name, meal] of Object.entries(names)) assert.equal(mealFor(name), meal, name);

  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Main', kind: 'meal' });
  const soup = saveShoppingItem(db, 't1', { list_id: list, title: 'Soup', unit: '' });
  const party = saveConsumptionSlot(db, 't1', {
    day: THU,
    title: 'Новогодний стол',
    time: '23:00',
    seed_defaults: true
  });
  const road = saveConsumptionSlot(db, 't1', { day: SUN, title: 'Дорога' });
  for (const slot_id of [party, road]) {
    const entry = addConsumptionEntry(db, 't1', { slot_id, item_id: soup, note: 'Hot' });
    setConsumptionPortion(db, 't1', entry.id, 'm1', 1);
  }
  const { where, table } = trip(db);
  assert.deepEqual(where('m1'), {
    placed: [`${THU} dinner ${soup} 1`],
    unplaced: { [soup]: 1 }
  });
  // A second dinner that evening doesn't mean eating twice.
  assert.equal(tripNeeds(table), 24);
  assert.equal(
    tripConsumption(db, 't1').filter((slot) => slot.entries.some((entry) => entry.note === 'Hot'))
      .length,
    2
  );
  placeFood(db, 't1', {
    item_id: soup,
    member_id: 'm1',
    from: at(THU, 'dinner'),
    to: at(WED, 'lunch')
  });
  placeFood(db, 't1', { item_id: soup, member_id: 'm1', to: at(WED, 'lunch') });
  assert.deepEqual(trip(db).where('m1'), { placed: [`${WED} lunch ${soup} 2`], unplaced: {} });
  assert.deepEqual(
    tripConsumption(db, 't1')
      .filter((slot) => slot.id === party || slot.id === road)
      .map((slot) => [slot.title, slot.time, slot.entries[0].note]),
    [
      ['Новогодний стол', '23:00', 'Hot'],
      ['Дорога', '', 'Hot']
    ]
  );
});

test('portions set in meals before become picks once', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Main', is_food: true });
  const soup = saveShoppingItem(db, 't1', { list_id: list, title: 'Soup', unit: '' });
  for (const day of [WED, THU]) {
    const entry = addConsumptionEntry(db, 't1', {
      day,
      slot_title: 'Dinner',
      seed_defaults: true,
      item_id: soup
    });
    setConsumptionPortion(db, 't1', entry.id, 'm1', 1.5);
  }
  // As it was before people could pick without choosing a meal.
  db.exec('DROP TABLE food_picks');
  migrateLists(db);
  assert.deepEqual(tripPicks(db, 't1'), [{ item_id: soup, member_id: 'm1', portions: 3 }]);
  setFoodPick(db, 't1', { item_id: soup, member_id: 'm1', portions: 4 });
  migrateLists(db);
  assert.equal(tripPicks(db, 't1')[0].portions, 4);
});

test('setting portions inside a meal keeps the ones that have no meal', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Main', is_food: true });
  const soup = saveShoppingItem(db, 't1', { list_id: list, title: 'Soup', unit: '' });
  setFoodPick(db, 't1', { item_id: soup, member_id: 'm1', portions: 2 });
  const entry = addConsumptionEntry(db, 't1', {
    day: WED,
    slot_title: 'Dinner',
    seed_defaults: true,
    item_id: soup
  });
  assert.equal(setConsumptionPortion(db, 't1', entry.id, 'm1', 1).item_portions, 3);
  assert.equal(setConsumptionPortion(db, 't1', entry.id, 'm1', 0).item_portions, 2);
  setConsumptionPortion(db, 't1', entry.id, 'm1', 2);
  deleteConsumptionEntry(db, 't1', entry.id);
  assert.equal(tripPicks(db, 't1')[0].portions, 2);
  forgetConsumptionMember(db, 'm1');
  assert.deepEqual(tripPicks(db, 't1'), []);
});

test('people who have not picked count as the average of those who have', () => {
  const kinds = new Map([
    ['a', 'meal'],
    ['b', 'meal'],
    ['c', 'snack'],
    ['d', 'other']
  ] as const);
  const pick = (member_id: string, item_id: string, portions: number) => ({
    member_id,
    item_id,
    portions
  });
  const nobody = everyonesFood(['m1', 'm2'], [pick('m1', 'd', 3)], kinds);
  assert.deepEqual(
    nobody.map((one) => [one.guess, one.portions.size]),
    [
      [false, 0],
      [false, 0]
    ]
  );
  const food = everyonesFood(
    ['m1', 'm2', 'm3'],
    [pick('m1', 'a', 5), pick('m1', 'c', 1), pick('m2', 'a', 1), pick('m2', 'b', 5)],
    kinds
  );
  assert.deepEqual(
    food.map((one) => one.guess),
    [false, false, true]
  );
  assert.equal(mealPortions(food[2], kinds), 6);
  assert.deepEqual(Object.fromEntries(portionTotals(food)), { a: 9, b: 8, c: 2 });
});

test('a list says what its food counts as', () => {
  assert.deepEqual(
    ['Горячее', 'Салаты', 'Закуски', 'Сладкое', 'Напитки', 'Алкоголь', 'Завтрак'].map(
      guessFoodKind
    ),
    ['meal', 'meal', 'snack', 'snack', 'drink', 'drink', 'meal']
  );
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Напитки', is_food: true });
  const kind = () => tripLists(db, 't1').shoppingLists[0];
  assert.equal(kind().kind, 'drink');
  setShoppingListKind(db, 't1', list, 'other');
  assert.deepEqual([kind().kind, kind().is_food], ['other', false]);
  setShoppingListFood(db, 't1', list, true);
  assert.deepEqual([kind().kind, kind().is_food], ['drink', true]);
  setShoppingListKind(db, 't1', list, 'meal');
  saveShoppingList(db, 't1', { id: list, name: 'Супы' });
  assert.equal(kind().kind, 'meal');
  setShoppingListFood(db, 't1', list, false);
  assert.equal(kind().kind, 'other');
});

test('the shopping list has one row per ingredient', () => {
  const db = createDb();
  const main = saveShoppingList(db, 't1', { name: 'Main', kind: 'meal' });
  const home = saveShoppingList(db, 't1', { name: 'Home', kind: 'other' });
  const pancakes = saveShoppingItem(db, 't1', {
    list_id: main,
    title: 'Блины',
    unit: '',
    serves: 4
  });
  const [milk] = saveShoppingSubItems(db, 't1', pancakes, [
    { title: 'Молоко', amount: 500, unit: 'мл' },
    { title: 'Яйца', amount: 2, unit: 'шт' }
  ]);
  const porridge = saveShoppingItem(db, 't1', { list_id: main, title: 'Каша', unit: '' });
  const [milk2] = saveShoppingSubItems(db, 't1', porridge, [
    { title: 'молоко ', amount: 0.2, unit: 'л' }
  ]);
  const bread = saveShoppingItem(db, 't1', {
    list_id: main,
    title: 'Хлеб',
    unit: 'г',
    portion_size: 100
  });
  saveShoppingItem(db, 't1', { list_id: main, title: 'Nobody wants it', unit: '' });
  saveShoppingItem(db, 't1', { list_id: home, title: 'Bags', unit: 'rolls', portions: 2 });
  setFoodPick(db, 't1', { item_id: pancakes, member_id: 'm1', portions: 6 });
  setFoodPick(db, 't1', { item_id: porridge, member_id: 'm1', portions: 2 });
  setFoodPick(db, 't1', { item_id: bread, member_id: 'm1', portions: 3 });

  const rows = () => {
    const { lists, food } = trip(db);
    return shoppingRows(lists, portionTotals(food.filter((one) => !one.guess)));
  };
  assert.deepEqual(
    rows().map((row) => [row.name, row.amount, row.shelf, row.state, row.uses.length]),
    [
      ['Молоко', '1.15 л', 'dairy', 'open', 2],
      ['Яйца', '3 шт', 'dairy', 'open', 1],
      ['Хлеб', '300 г', 'bakery', 'open', 1],
      ['Bags', '2 rolls', 'other', 'open', 1]
    ]
  );
  assert.deepEqual(
    rows()[0].uses.map((use) => [use.title, use.portions, use.each, use.amount]),
    [
      ['Блины', 6, '125 мл', '750 мл'],
      ['Каша', 2, '200 мл', '400 мл']
    ]
  );

  const cross = (sub_ids: string[], state: 'open' | 'bought' | 'skipped') =>
    crossOff(db, 't1', { item_ids: [], sub_ids, state, member_id: 'm2' });
  cross([milk.id, milk2.id], 'bought');
  assert.deepEqual([rows()[0].state, rows()[0].by], ['bought', ['m2']]);
  assert.equal(trip(db).lists[0].items.find((item) => item.id === porridge)?.bought, true);
  // Editing the recipe keeps what was crossed off.
  saveShoppingSubItems(db, 't1', porridge, [
    { id: milk2.id, title: 'Молоко', amount: 0.3, unit: 'л' }
  ]);
  assert.equal(rows()[0].state, 'bought');
  cross([milk.id, milk2.id], 'skipped');
  assert.equal(rows()[0].state, 'skipped');
  cross([milk.id, milk2.id], 'open');
  assert.deepEqual([rows()[0].state, rows()[0].by], ['open', []]);
  crossOff(db, 't1', { item_ids: [bread], sub_ids: [], state: 'bought', member_id: 'm1' });
  assert.equal(rows()[2].state, 'bought');
});

test('food gets an emoji from its name until someone chooses one', () => {
  assert.deepEqual(
    [foodEmoji('Блины', 'meal'), foodEmoji('Стейк', 'meal'), foodEmoji('Чай', 'drink')],
    ['🥞', '🍖', '🫖']
  );
  assert.deepEqual([foodEmoji('Хычины', 'meal'), foodEmoji('Блины', 'meal', '🍕')], ['🍲', '🍕']);
  assert.equal(parseEmoji(' 👨‍🍳 soup'), '👨‍🍳');
  assert.equal(parseEmoji('🇨🇿🍕'), '🇨🇿');
  assert.throws(() => parseEmoji('soup'), /emoji/);
});
