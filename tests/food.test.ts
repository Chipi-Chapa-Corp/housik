import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { tripDays } from '../src/lib/dates.ts';
import {
  barScale,
  describeMeals,
  everyonesFood,
  exampleRow,
  EMOJI_CHOICES,
  emojisIn,
  countsAsMeal,
  foodLetters,
  isInTable,
  isPickable,
  mealFor,
  mealGrams,
  mealPortions,
  mealsWithoutSize,
  mealTable,
  parseEmoji,
  plateOf,
  tapPlate,
  placedFood,
  portionSizes,
  portionTotals,
  searchRows,
  shoppingRows,
  trimPlaced,
  waitsForPick
} from '../src/lib/food.ts';
import {
  crossOff,
  deleteShoppingItem,
  deleteShoppingList,
  deleteShoppingSection,
  migrateLists,
  reorderShoppingLists,
  reorderShoppingSections,
  saveShoppingItem,
  saveShoppingList,
  saveShoppingSection,
  saveShoppingSubItems,
  setShoppingItemImage,
  setShoppingRowSection,
  setShoppingRowSections,
  tripLists,
  updateShoppingItemSpec,
  updateShoppingSubItemQuantity
} from '../src/lib/server/lists.ts';
import {
  forgetConsumptionMember,
  isFoodLocked,
  placeFood,
  setAnytimePortions,
  setFoodLocked,
  setFoodPick,
  setMeal,
  setMealPortions,
  tripConsumption,
  tripPicks,
  updateConsumptionEntryNote,
  type MealRef
} from '../src/lib/server/consumption.ts';
import { prepareFoodImage } from '../src/lib/server/food-image-files.ts';
import sharp from 'sharp';
import type { FoodKind, PlateSize } from '../src/lib/types.ts';
import { oldEntry, oldMeal } from './old-meals.ts';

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

test('a meal can be turned off for everyone, and on again', () => {
  const db = createDb();
  const on = (day: number) => trip(db).table[day].map((meal) => meal.on);
  assert.deepEqual(on(0), [true, true, true, true]);
  for (const meal of ['breakfast', 'lunch', 'dinner', 'snacks'] as const)
    setMeal(db, 't1', { ...at(TUE, meal), on: false });
  setMeal(db, 't1', { ...at(SUN, 'dinner'), on: false });
  assert.deepEqual(
    [on(0), on(5)],
    [
      [false, false, false, false],
      [true, true, false, true]
    ]
  );
  setMeal(db, 't1', { ...at(TUE, 'dinner'), on: true });
  assert.deepEqual(on(0), [false, false, true, false]);
  assert.throws(
    () => setMeal(db, 't1', { ...at('2027-02-01', 'dinner'), on: true }),
    /day of the trip/
  );
});

test('the bar of chosen portions has round numbers below it', () => {
  assert.deepEqual(barScale(20), [0, 5, 10, 15, 20]);
  assert.deepEqual(barScale(23), [0, 5, 10, 15, 20, 25]);
  assert.deepEqual(barScale(80), [0, 20, 40, 60, 80]);
  for (const most of [1, 4.5, 26, 137, 1250, 100_000]) {
    const scale = barScale(most);
    assert.ok(scale.length <= 6 && scale.at(-1)! >= most, String(most));
  }
});

test('meals removed before this version stay removed, and snacks come with the rest', () => {
  const db = createDb();
  for (const day of DAYS.slice(0, -1))
    for (const title of day === TUE ? ['Lunch', 'Dinner'] : ['Breakfast', 'Lunch', 'Dinner'])
      oldMeal(db, 't1', { day, title });
  const { table } = trip(db);
  assert.deepEqual(
    [table[0], table[1], table[5]].map((day) => day.map((meal) => Number(meal.on)).join('')),
    ['0111', '1111', '0000']
  );
});

test('the table never holds more than someone picked', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Main' });
  const soup = saveShoppingItem(db, 't1', { list_id: list, kind: 'food', title: 'Soup', unit: '' });
  setFoodPick(db, 't1', { item_id: soup, member_id: 'm1', portions: 2 });
  assert.deepEqual(trip(db).where('m1'), { placed: [], unplaced: { [soup]: 2 } });

  const mine = { item_id: soup, member_id: 'm1' };
  placeFood(db, 't1', { ...mine, to: at(WED, 'dinner') });
  placeFood(db, 't1', { ...mine, to: at(THU, 'lunch') });
  assert.throws(() => placeFood(db, 't1', { ...mine, to: at(THU, 'dinner') }), /in a meal already/);
  placeFood(db, 't1', { ...mine, from: at(THU, 'lunch'), to: at(THU, 'snacks') });
  assert.deepEqual(trip(db).where('m1'), {
    placed: [`${WED} dinner ${soup} 1`, `${THU} snacks ${soup} 1`],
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
  assert.deepEqual(trip(db).where('m1'), { placed: [], unplaced: {} });
  assert.throws(
    () => setFoodPick(db, 't1', { ...mine, member_id: 'x1', portions: 1 }),
    /on this trip/
  );
});

test('food of a meal that is off waits for another one, and comes back with the meal', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Main' });
  const soup = saveShoppingItem(db, 't1', { list_id: list, kind: 'food', title: 'Soup', unit: '' });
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
    'Coca-Cola bar': null,
    Barbecue: null,
    Дорога: null
  };
  for (const [name, meal] of Object.entries(names)) assert.equal(mealFor(name), meal, name);

  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Main' });
  const soup = saveShoppingItem(db, 't1', { list_id: list, kind: 'food', title: 'Soup', unit: '' });
  setMeal(db, 't1', { ...at(TUE, 'lunch'), on: true });
  const party = oldMeal(db, 't1', { day: THU, title: 'Новогодний стол', time: '23:00' });
  const road = oldMeal(db, 't1', { day: SUN, title: 'Дорога' });
  for (const meal of [party, road])
    oldEntry(db, 't1', { meal, itemId: soup, note: 'Hot', portions: { m1: 1 } });
  db.prepare('INSERT INTO food_picks VALUES(?,?,?)').run(soup, 'm1', 2);
  const { where } = trip(db);
  assert.deepEqual(where('m1'), {
    placed: [`${THU} dinner ${soup} 1`],
    unplaced: { [soup]: 1 }
  });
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
  const list = saveShoppingList(db, 't1', { name: 'Main' });
  const soup = saveShoppingItem(db, 't1', { list_id: list, kind: 'food', title: 'Soup', unit: '' });
  for (const day of [WED, THU])
    oldEntry(db, 't1', {
      meal: oldMeal(db, 't1', { day, title: 'Dinner' }),
      itemId: soup,
      portions: { m1: 1.5 }
    });
  // As it was before people could pick without choosing a meal.
  db.exec('DROP TABLE food_picks');
  migrateLists(db);
  assert.deepEqual(tripPicks(db, 't1'), [{ item_id: soup, member_id: 'm1', portions: 3 }]);
  setFoodPick(db, 't1', { item_id: soup, member_id: 'm1', portions: 4 });
  migrateLists(db);
  assert.equal(tripPicks(db, 't1')[0].portions, 4);
});

test('several portions can be placed at once, and picks leave with the person', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Main' });
  const soup = saveShoppingItem(db, 't1', { list_id: list, kind: 'food', title: 'Soup', unit: '' });
  const mine = { item_id: soup, member_id: 'm1' };
  const lunch = at(WED, 'lunch');
  const place = (move: Omit<Parameters<typeof placeFood>[2], 'item_id' | 'member_id'>) => () =>
    placeFood(db, 't1', { ...mine, ...move });
  assert.throws(place({ to: lunch }), /not picked yet/);
  setFoodPick(db, 't1', { ...mine, portions: 3.5 });
  place({ to: lunch, portions: 2 })();
  assert.throws(place({ to: lunch, portions: 2 }), /Only 1.5 portions have no meal/);
  assert.throws(place({ from: lunch, portions: 3 }), /Only 2 portions are in this meal/);
  assert.deepEqual(trip(db).where('m1'), {
    placed: [`${WED} lunch ${soup} 2`],
    unplaced: { [soup]: 1.5 }
  });
  place({ to: lunch, portions: 2, pick: true })();
  assert.equal(tripPicks(db, 't1')[0].portions, 4);
  assert.throws(place({ to: lunch }), /in a meal already/);
  place({ from: lunch, to: at(THU, 'dinner'), portions: 3 })();
  place({ from: lunch, portions: 1 })();
  assert.deepEqual(trip(db).where('m1'), {
    placed: [`${THU} dinner ${soup} 3`],
    unplaced: { [soup]: 1 }
  });
  assert.throws(
    () => placeFood(db, 't1', { ...mine, member_id: 'x1', to: lunch }),
    /Choose someone on this trip/
  );
  assert.throws(() => setFoodPick(db, 't1', { ...mine, portions: -1 }), /zero or a positive/);
  forgetConsumptionMember(db, 'm1');
  assert.deepEqual(tripPicks(db, 't1'), []);
});

test('picking for one person changes nobody else', () => {
  const db = createDb();
  // From the version that kept a 0 in a table of its own.
  db.exec(`CREATE TABLE food_refusals (
    item_id TEXT NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    PRIMARY KEY(item_id, member_id)
  )`);
  const main = saveShoppingList(db, 't1', { name: 'Main' });
  const home = saveShoppingList(db, 't1', { name: 'Home' });
  const add = (list_id: string, title: string, kind: FoodKind) =>
    saveShoppingItem(db, 't1', { list_id, title, unit: '', kind });
  const soup = add(main, 'Soup', 'food');
  const salad = add(main, 'Salad', 'food');
  const bags = add(home, 'Bags', 'other');
  db.prepare('INSERT INTO food_refusals VALUES(?,?)').run(soup, 'm2');
  migrateLists(db);
  const set = (member_id: string, item_id: string, portions: number) => {
    setFoodPick(db, 't1', { member_id, item_id, portions });
    return trip(db).food.map((one) => [one.portions.get(soup) ?? 0, one.portions.get(salad) ?? 0]);
  };
  const none = [0, 0];

  assert.deepEqual(set('m1', soup, 1), [[1, 0], none, none]);
  assert.deepEqual(set('m1', salad, 5), [[1, 5], none, none]);
  assert.deepEqual(set('m2', soup, 1), [[1, 5], [1, 0], none]);
  assert.deepEqual(set('m2', soup, 0), [[1, 5], none, none]);
  assert.deepEqual(set('m3', salad, 2), [[1, 5], none, [0, 2]]);
  assert.deepEqual(set('m1', soup, 0), [[0, 5], none, [0, 2]]);
  assert.deepEqual(set('m1', salad, 0), [none, none, [0, 2]]);
  assert.deepEqual(Object.fromEntries(portionTotals(trip(db).food)), { [salad]: 2 });

  // What is just bought is nobody's pick.
  setFoodPick(db, 't1', { member_id: 'm2', item_id: bags, portions: 3 });
  const { lists, food } = trip(db);
  assert.equal(food[1].portions.size, 0);
  const waits = ['m1', 'm2', 'm3'].map((id) => waitsForPick(id, lists, tripPicks(db, 't1')));
  assert.deepEqual(waits, [true, true, false]);
  db.prepare("DELETE FROM members WHERE id='m2'").run();
  assert.equal(db.prepare('SELECT COUNT(*) FROM food_refusals').pluck().get(), 0);
});

test('an item says what it counts as, whatever list it is in', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Напитки' });
  const other = saveShoppingList(db, 't1', { name: 'Разное' });
  assert.throws(
    () => saveShoppingItem(db, 't1', { list_id: list, title: 'Soup', unit: '' }),
    /Choose what it is/
  );
  const same = { title: 'Soup', unit: '' };
  const soup = saveShoppingItem(db, 't1', { ...same, list_id: list, kind: 'food' });
  const napkins = saveShoppingItem(db, 't1', {
    list_id: list,
    title: 'Napkins',
    unit: 'pack',
    kind: 'other',
    portions: 3
  });
  setFoodPick(db, 't1', { item_id: soup, member_id: 'm1', portions: 2 });
  const items = () =>
    new Map(
      tripLists(db, 't1')
        .shoppingLists.flatMap((entry) => entry.items)
        .map(({ id, list_id, kind, portions }) => [id, [list_id, kind, portions]])
    );
  assert.deepEqual(items().get(soup), [list, 'food', 2]);
  assert.deepEqual(items().get(napkins), [list, 'other', 3]);

  saveShoppingItem(db, 't1', { ...same, id: soup, list_id: other });
  assert.deepEqual(items().get(soup), [other, 'food', 2]);
  // What people picked comes back when it's food again.
  saveShoppingItem(db, 't1', { ...same, id: soup, list_id: other, kind: 'other' });
  assert.deepEqual(items().get(soup), [other, 'other', 1]);
  saveShoppingItem(db, 't1', { ...same, id: soup, list_id: other, kind: 'food' });
  assert.deepEqual(items().get(soup), [other, 'food', 2]);
  assert.throws(() => saveShoppingList(db, 't2', { id: list, name: 'Супы' }), /List not found/);
});

test('something to buy with ingredients is bought as they are written', () => {
  const db = createDb();
  const list_id = saveShoppingList(db, 't1', { name: 'Party' });
  const chips = { list_id, title: 'Chips', unit: 'packs' };
  const id = saveShoppingItem(db, 't1', { ...chips, kind: 'other', portions: 8 });
  const item = () => tripLists(db, 't1').shoppingLists[0].items[0];
  const rows = () => {
    const { lists, food } = trip(db);
    return shoppingRows(lists, portionTotals(food)).map(({ name, amount }) => [name, amount]);
  };
  assert.deepEqual(rows(), [['Chips', '8 packs']]);

  const [paprika] = saveShoppingSubItems(db, 't1', id, [
    { title: 'Paprika', amount: 2, unit: 'packs' }
  ]);
  assert.deepEqual(rows(), [['Paprika', '2 packs']]);
  assert.throws(() => updateShoppingItemSpec(db, 't1', id, { portions: 3 }), /ingredients/);
  saveShoppingItem(db, 't1', { ...chips, id, portions: 5 });
  assert.deepEqual(rows(), [['Paprika', '2 packs']]);
  saveShoppingSubItems(db, 't1', id, [
    { ...paprika, amount: 3 },
    { title: 'Salt', amount: 4, unit: 'packs' }
  ]);
  assert.deepEqual(rows(), [
    ['Paprika', '3 packs'],
    ['Salt', '4 packs']
  ]);
  // Without them it is what it was.
  saveShoppingSubItems(db, 't1', id, []);
  assert.deepEqual(rows(), [['Chips', '8 packs']]);

  // A recipe for four stays one when a dish is only bought for a while.
  const recipe = [{ title: 'Potatoes', amount: 2, unit: 'kg' }];
  saveShoppingItem(db, 't1', { ...chips, id, kind: 'food', serves: 4 });
  saveShoppingSubItems(db, 't1', id, recipe);
  setFoodPick(db, 't1', { item_id: id, member_id: 'm1', portions: 6 });
  assert.deepEqual(rows(), [['Potatoes', '3 kg']]);
  saveShoppingItem(db, 't1', { ...chips, id, kind: 'other' });
  assert.deepEqual(rows(), [['Potatoes', '2 kg']]);
  saveShoppingItem(db, 't1', { ...chips, id, kind: 'food' });
  assert.deepEqual([rows(), item().serves], [[['Potatoes', '3 kg']], 4]);

  // From when they were multiplied: the same is bought.
  db.exec("UPDATE shopping_items SET kind='other',portions=9,serves=NULL");
  migrateLists(db);
  migrateLists(db);
  assert.deepEqual(rows(), [['Potatoes', '18 kg']]);
  assert.equal(item().sub_items[0].amount, 18);
});

test('the shopping list is searched by name, and by dish when nothing is called that', () => {
  const db = createDb();
  const list_id = saveShoppingList(db, 't1', { name: 'Party' });
  const add = (title: string, ingredients: string[] = []) => {
    const id = saveShoppingItem(db, 't1', { list_id, title, unit: '', kind: 'other', portions: 1 });
    const parts = ingredients.map((name) => ({ title: name, amount: 1, unit: '' }));
    if (parts.length) saveShoppingSubItems(db, 't1', id, parts);
  };
  add('Тёмный хлеб');
  add('Хлебцы');
  add('Чипсы', ['С паприкой', 'С солью']);
  add('Солёная рыба', ['Рыба']);
  const { lists, food } = trip(db);
  const rows = shoppingRows(lists, portionTotals(food));
  const found = (text: string) => searchRows(rows, text).map((row) => row.name);

  assert.equal(found('  ').length, rows.length);
  assert.deepEqual(found('ХЛЕБ'), ['Тёмный хлеб', 'Хлебцы']);
  assert.deepEqual(found(' хлеб темн '), ['Тёмный хлеб']);
  assert.deepEqual(found('чипсы'), ['С паприкой', 'С солью']);
  assert.deepEqual(found('рыба'), ['Рыба']);
  assert.deepEqual(found('соленая'), ['Рыба']);
  assert.deepEqual(found('кофе'), []);
});

test('items get the kind their list had, and legacy kinds collapse to food', () => {
  const db = createDb();
  const kinds: [name: string, isFood: number, kind: string, expected: string][] = [
    ['Салаты', 1, 'meal', 'food'],
    ['Сладкое', 1, 'drink', 'food'],
    ['Для дома', 0, 'other', 'other'],
    // Nobody had said what is in these.
    ['Горячее', 1, '', 'food'],
    ['Закуски', 1, '', 'food'],
    ['Алкоголь', 1, '', 'food'],
    ['Напитки', 0, '', 'other']
  ];
  const items = kinds.map(([name]) =>
    saveShoppingItem(db, 't1', {
      list_id: saveShoppingList(db, 't1', { name }),
      kind: 'other',
      title: name,
      unit: ''
    })
  );
  db.exec('ALTER TABLE shopping_items DROP COLUMN kind');
  for (const [name, isFood, kind] of kinds)
    db.prepare('UPDATE shopping_lists SET is_food=?,kind=? WHERE name=?').run(isFood, kind, name);
  migrateLists(db);
  const saved = () =>
    tripLists(db, 't1').shoppingLists.flatMap((list) => list.items.map((item) => item.kind));
  const expected = kinds.map(([, , , kind]) => kind);
  assert.deepEqual(saved(), expected);

  // Only once: what someone chooses later stays.
  const [name] = kinds[0];
  const list_id = tripLists(db, 't1').shoppingLists[0].id;
  saveShoppingItem(db, 't1', { id: items[0], list_id, title: name, unit: '', kind: 'other' });
  migrateLists(db);
  assert.deepEqual(saved(), ['other', ...expected.slice(1)]);
});

test('the shopping list has one row per ingredient', () => {
  const db = createDb();
  const main = saveShoppingList(db, 't1', { name: 'Main' });
  const home = saveShoppingList(db, 't1', { name: 'Home' });
  const pancakes = saveShoppingItem(db, 't1', {
    list_id: main,
    kind: 'food',
    title: 'Блины',
    unit: '',
    serves: 4
  });
  const [milk] = saveShoppingSubItems(db, 't1', pancakes, [
    { title: 'Молоко', amount: 500, unit: 'мл' },
    { title: 'Яйца', amount: 2, unit: 'шт' }
  ]);
  const porridge = saveShoppingItem(db, 't1', {
    list_id: main,
    kind: 'food',
    title: 'Каша',
    unit: ''
  });
  const [milk2] = saveShoppingSubItems(db, 't1', porridge, [
    { title: 'молоко ', amount: 0.2, unit: 'л' }
  ]);
  const bread = saveShoppingItem(db, 't1', {
    list_id: main,
    kind: 'food',
    title: 'Хлеб',
    unit: 'г',
    portion_size: 100
  });
  saveShoppingItem(db, 't1', { list_id: main, kind: 'food', title: 'Nobody wants it', unit: '' });
  saveShoppingItem(db, 't1', {
    list_id: home,
    kind: 'other',
    title: 'Bags',
    unit: 'rolls',
    portions: 2
  });
  setFoodPick(db, 't1', { item_id: pancakes, member_id: 'm1', portions: 6 });
  setFoodPick(db, 't1', { item_id: porridge, member_id: 'm1', portions: 2 });
  setFoodPick(db, 't1', { item_id: bread, member_id: 'm1', portions: 3 });

  const rows = () => {
    const { lists, food } = trip(db);
    return shoppingRows(lists, portionTotals(food));
  };
  assert.deepEqual(
    rows().map((row) => [row.name, row.amount, row.state, row.uses.length]),
    [
      ['Молоко', '1.15 л', 'open', 2],
      ['Хлеб', '300 г', 'open', 1],
      ['Яйца', '3 шт', 'open', 1],
      ['Bags', '2 rolls', 'open', 1]
    ]
  );
  assert.deepEqual(
    rows()[0].uses.map((use) => [use.title, use.portions, use.each, use.amount]),
    [
      ['Блины', 6, '125 мл', '750 мл'],
      ['Каша', 2, '200 мл', '400 мл']
    ]
  );

  const row = (name: string) => rows().find((entry) => entry.name.trim().toLowerCase() === name)!;
  const cross = (sub_ids: string[], state: 'open' | 'bought' | 'skipped') =>
    crossOff(db, 't1', { item_ids: [], sub_ids, state, member_id: 'm2' });
  cross([milk.id, milk2.id], 'bought');
  assert.deepEqual([row('молоко').state, row('молоко').by], ['bought', ['m2']]);
  assert.equal(trip(db).lists[0].items.find((item) => item.id === porridge)?.bought, true);
  // Editing the recipe keeps what was crossed off.
  saveShoppingSubItems(db, 't1', porridge, [
    { id: milk2.id, title: 'Молоко', amount: 0.3, unit: 'л' }
  ]);
  assert.equal(row('молоко').state, 'bought');
  cross([milk.id, milk2.id], 'skipped');
  assert.equal(row('молоко').state, 'skipped');
  cross([milk.id, milk2.id], 'open');
  assert.deepEqual([row('молоко').state, row('молоко').by], ['open', []]);
  crossOff(db, 't1', { item_ids: [bread], sub_ids: [], state: 'bought', member_id: 'm1' });
  assert.equal(row('хлеб').state, 'bought');
});

test('a row shows the exact sum it is rounded up from', () => {
  const db = createDb();
  const main = saveShoppingList(db, 't1', { name: 'Main' });
  const dish = (
    title: string,
    serves: number,
    portions: number,
    subs: [string, number, string][]
  ) => {
    const id = saveShoppingItem(db, 't1', { list_id: main, kind: 'food', title, unit: '', serves });
    const rows = subs.map(([title, amount, unit]) => ({ title, amount, unit }));
    saveShoppingSubItems(db, 't1', id, rows);
    setFoodPick(db, 't1', { item_id: id, member_id: 'm1', portions });
  };
  dish('Salad', 1, 8, [
    ['Potatoes', 60, 'g'],
    ['Eggs', 0.125, 'pcs'],
    ['Dill', 1, 'to taste']
  ]);
  dish('Pancakes', 3, 10, [
    ['potatoes', 0.6, 'kg'],
    ['Eggs', 1, 'pcs'],
    ['dill', 1, 'to taste']
  ]);
  const { lists, food } = trip(db);
  const rows = shoppingRows(lists, portionTotals(food));
  const potatoes = rows.find((row) => row.name === 'Potatoes')!;
  assert.deepEqual([potatoes.sum, potatoes.amount], ['2.48 kg', '2.5 kg']);
  assert.deepEqual(
    potatoes.uses.map(({ portions, each, amount }) => [portions, each, amount]),
    [
      [8, '60 g', '480 g'],
      [10, '200 g', '2 kg']
    ]
  );
  const eggs = rows.find((row) => row.name === 'Eggs')!;
  assert.deepEqual([eggs.sum, eggs.amount], ['4.33 pcs', '4.4 pcs']);
  assert.deepEqual(
    eggs.uses.map(({ each, amount }) => [each, amount]),
    [
      ['0.125 pcs', '1 pcs'],
      ['0.333 pcs', '3.33 pcs']
    ]
  );

  // The example needs dishes that people picked, and amounts.
  assert.equal(exampleRow(rows, () => true)?.uses.length, 2);
  assert.equal(
    exampleRow([rows.find((row) => row.name === 'Dill')!], () => true),
    null
  );
  assert.equal(
    exampleRow(rows, () => false),
    null
  );
});

test('spellings of one unit add up and the text people wrote stays', () => {
  const db = createDb();
  const main = saveShoppingList(db, 't1', { name: 'Main' });
  const dish = (title: string, unit: string, subs: [string, number, string][], serves?: number) => {
    const id = saveShoppingItem(db, 't1', { list_id: main, kind: 'food', title, unit, serves });
    saveShoppingSubItems(
      db,
      't1',
      id,
      subs.map(([title, amount, unit]) => ({ title, amount, unit }))
    );
    setFoodPick(db, 't1', { item_id: id, member_id: 'm1', portions: 10 });
    return id;
  };
  const batch = dish('Блины', 'замес', [
    ['Яйца', 3, 'шт.'],
    ['Укроп', 1, 'по вкусу'],
    ['Масло', 1, 'Ст. л.']
  ]);
  dish('Салат', 'порций', [
    ['Яйца', 0.5, 'штук'],
    ['укроп', 1, 'По вкусу'],
    ['Чеснок', 0.5, 'зубчика'],
    ['Икра', 1, 'крошечка']
  ]);
  const amounts = () => {
    const { lists, food } = trip(db);
    const rows = shoppingRows(lists, portionTotals(food));
    return Object.fromEntries(rows.map((row) => [row.name, row.amount]));
  };
  assert.deepEqual(amounts(), {
    Яйца: '35 шт.',
    Укроп: 'по вкусу',
    Масло: '10 Ст. л.',
    Чеснок: '5 зубчика',
    Икра: '10 крошечка'
  });

  // A dish measured in batches asks how many portions one makes.
  const item = (id: string) => trip(db).lists[0].items.find((entry) => entry.id === id)!;
  assert.deepEqual(
    trip(db).lists[0].items.map((entry) => entry.batch),
    [true, false]
  );
  saveShoppingItem(db, 't1', {
    id: batch,
    list_id: main,
    title: 'Блины',
    unit: 'замес',
    serves: 5
  });
  assert.deepEqual([item(batch).batch, item(batch).serves, item(batch).unit], [false, 5, 'замес']);
  assert.equal(amounts()['Яйца'], '11 шт.');
});

test('a portion is as big as someone said, or as its recipe adds up to', () => {
  const db = createDb();
  const main = saveShoppingList(db, 't1', { name: 'Main' });
  const title = 'Soup';
  const item = saveShoppingItem(db, 't1', {
    list_id: main,
    kind: 'food',
    title,
    unit: '',
    serves: 2
  });
  const size = () =>
    plateOf(
      trip(db)
        .lists.flatMap((list) => list.items)
        .find((entry) => entry.id === item)!
    );
  const recipe = (...parts: [number, string][]) => {
    const rows = parts.map(([amount, unit], index) => ({ title: `Part ${index}`, amount, unit }));
    saveShoppingSubItems(db, 't1', item, rows);
    return size();
  };
  const save = (patch: { plate?: string; kind?: FoodKind; unit?: string }) =>
    saveShoppingItem(db, 't1', { id: item, list_id: main, title, unit: '', ...patch });

  assert.equal(size(), '');
  assert.equal(recipe([150, 'г']), 'bite');
  assert.equal(recipe([200, 'g'], [50, 'мл'], [1, 'по вкусу']), 'small');
  assert.equal(recipe([0.4, 'кг']), 'normal');
  assert.equal(recipe([0.6, 'л']), 'big');
  // Nobody knows what a piece weighs, but it can't make a big portion smaller.
  assert.equal(recipe([400, 'г'], [1, 'шт']), '');
  assert.equal(recipe([600, 'г'], [1, 'шт']), 'big');
  assert.equal(recipe([1, 'по вкусу']), '');

  save({ plate: 'small' });
  assert.equal(recipe([600, 'г']), 'small');
  save({});
  assert.equal(size(), 'small');
  assert.throws(() => save({ plate: 'huge' }), /how big/);
  save({ plate: 'none' });
  assert.equal(size(), 'none');
  save({ kind: 'other' });
  assert.equal(size(), '');
  save({ kind: 'food', plate: '' });
  assert.equal(size(), 'big');
  // A tap on the chosen size takes it away, also when only the recipe chose it.
  const tap = (plate: PlateSize) => {
    const dish = trip(db)
      .lists.flatMap((list) => list.items)
      .find((entry) => entry.id === item)!;
    save({ plate: tapPlate(dish, plate) });
    return size();
  };
  assert.equal(tap('big'), '');
  assert.equal(recipe([700, 'г']), '');
  assert.equal(tap('none'), 'none');
  assert.equal(tap('none'), '');
  assert.equal(tap('small'), 'small');
  // Choosing what the recipe says follows the recipe again.
  assert.equal(tap('big'), 'big');
  assert.equal(recipe([300, 'г']), 'small');
  assert.equal(recipe([600, 'г']), 'big');
  // The unit of the dish itself only counts when it has no ingredients.
  save({ unit: 'замес' });
  assert.equal(size(), 'big');
  recipe();
  assert.equal(size(), '');
});

test('picked meals have a weight and a rough range of calories', () => {
  const db = createDb();
  const list_id = saveShoppingList(db, 't1', { name: 'Main' });
  const dish = (
    title: string,
    portions: number,
    more: object = {},
    recipe?: [number, string][]
  ) => {
    const item = saveShoppingItem(db, 't1', { list_id, title, unit: '', kind: 'food', ...more });
    const rows = (recipe ?? []).map(([amount, unit], i) => ({ title: `Part ${i}`, amount, unit }));
    if (recipe) saveShoppingSubItems(db, 't1', item, rows);
    setFoodPick(db, 't1', { item_id: item, member_id: 'm1', portions });
    return item;
  };
  const weight = () => {
    const { lists, food } = trip(db);
    const items = lists.flatMap((list) => list.items).map((item) => [item.id, item] as const);
    return mealGrams(portionTotals(food), new Map(items));
  };
  assert.deepEqual(weight(), { grams: 0, more: false });

  // The recipe is for two people, and salt weighs nothing.
  dish('Soup', 2, { serves: 2 }, [
    [0.5, 'кг'],
    [60, 'мл'],
    [1, 'по вкусу']
  ]);
  assert.deepEqual(weight(), { grams: 560, more: false });
  // A size stands for its usual weight, also when it isn't the one of the recipe.
  dish('Salad', 1.5, { plate: 'small' });
  dish('Stew', 1, { plate: 'normal' }, [[600, 'г']]);
  assert.deepEqual(weight(), { grams: 910, more: false });
  // Just buy does not count, and some foods have no size on purpose.
  dish('Napkins', 3, { kind: 'other', plate: 'bite' });
  dish('Bread', 2, { plate: 'none' });
  assert.deepEqual(weight(), { grams: 910, more: false });
  assert.deepEqual(mealsWithoutSize(trip(db).lists, portionTotals(trip(db).food)), []);
  // Nobody knows what an egg weighs.
  dish('Omelette', 1, {}, [
    [3, 'шт'],
    [50, 'мл']
  ]);
  assert.deepEqual(weight(), { grams: 910, more: true });
  const { lists, food } = trip(db);
  assert.deepEqual(
    mealsWithoutSize(lists, portionTotals(food)).map(({ title }) => title),
    ['Omelette']
  );

  assert.equal(describeMeals({ grams: 0, more: true }), '');
  assert.equal(describeMeals({ grams: 912, more: false }), '≈ 910 g · 910–2,300 kcal');
  assert.equal(describeMeals({ grams: 2380, more: false }), '≈ 2.4 kg · 2,400–6,000 kcal');
  assert.equal(describeMeals({ grams: 18_000, more: true }), '≈ 18 kg+ · 18,000–45,000+ kcal');
});

test('an emoji in the name of an item becomes its picture', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Home' });
  const add = (title: string, emoji = '') =>
    saveShoppingItem(db, 't1', { list_id: list, title, unit: '', kind: 'food', emoji });
  for (const title of ['🍬 Конфеты S-Märke', 'Coffee ☕️', 'Tea', '🍕', '🍎 or 🍐', 'Big 🧀 wheel'])
    add(title);
  add('🍞 Bread', '🥖');
  migrateLists(db);
  migrateLists(db);
  assert.deepEqual(
    trip(db).lists[0].items.map(({ emoji, title }) => [emoji, title]),
    [
      ['🍬', 'Конфеты S-Märke'],
      ['☕️', 'Coffee'],
      ['', 'Tea'],
      ['', '🍕'],
      ['', '🍎 or 🍐'],
      ['', 'Big 🧀 wheel'],
      ['🥖', '🍞 Bread']
    ]
  );
});

test('a portion is explained with the meals of the trip', () => {
  const db = createDb();
  const list_id = saveShoppingList(db, 't1', { name: 'Main' });
  const dish = (kind: FoodKind, title: string, plate: string, portions: number) => {
    const item = saveShoppingItem(db, 't1', { list_id, title, unit: '', kind, plate });
    if (portions) setFoodPick(db, 't1', { item_id: item, member_id: 'm1', portions });
  };
  dish('other', 'Napkins', 'bite', 9);
  dish('food', 'Salad', 'normal', 1);
  dish('food', 'Olivier', 'normal', 3);
  dish('food', 'Lasagne', 'big', 0);
  dish('food', 'Soup', 'none', 5);
  dish('food', 'Pie', '', 5);
  const { lists, food } = trip(db);
  assert.deepEqual(
    portionSizes(lists, portionTotals(food)).map(({ size, dishes }) => [
      size,
      dishes.map(({ title }) => title)
    ]),
    [
      ['bite', []],
      ['small', []],
      ['normal', ['Olivier', 'Salad']],
      ['big', ['Lasagne']]
    ]
  );
});

test('food shows the emoji someone chose, or letters of its name', () => {
  for (const emoji of ['🍕', '🇫🇮', '👩🏽‍🍳', '👨‍👩‍👧', '☕️', '1️⃣', '🏴󠁧󠁢󠁳󠁣󠁴󠁿'])
    assert.equal(parseEmoji(` ${emoji} `), emoji);
  assert.equal(parseEmoji(''), '');
  for (const text of ['soup', '🍕🍔', 'a🍕', '7', '™', '🇫'])
    assert.throws(() => parseEmoji(text), /one emoji/);
  assert.deepEqual(emojisIn('🍕 и 👍🏽'), ['🍕', '👍🏽']);
  assert.equal(new Set(EMOJI_CHOICES).size, EMOJI_CHOICES.length);
  assert.deepEqual(emojisIn(EMOJI_CHOICES.join('')), EMOJI_CHOICES);
  assert.deepEqual(
    ['Конфеты', 'Блины с начинкой', 'Паста с лососем?', '7 Up', '«Чай»', '???', 'Я'].map(
      foodLetters
    ),
    ['Ко', 'БН', 'ПЛ', '7', 'Ча', '?', 'Я']
  );

  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Сладкое 🍬' });
  const candy = saveShoppingItem(db, 't1', {
    list_id: list,
    kind: 'food',
    title: 'Конфеты',
    unit: ''
  });
  const shown = () => tripLists(db, 't1').shoppingLists[0].items[0].emoji;
  assert.equal(shown(), '');
  saveShoppingItem(db, 't1', { id: candy, list_id: list, title: 'Конфеты', unit: '', emoji: '🍭' });
  assert.equal(shown(), '🍭');
});

test('the shopping list goes from A to Z, with what was crossed off below', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'To buy' });
  const ids = ['хлеб', 'Milk', 'Ёлка', 'Арбуз', 'eggs', 'жир'].map((title) =>
    saveShoppingItem(db, 't1', { list_id: list, kind: 'other', title, unit: '' })
  );
  const names = () =>
    shoppingRows(tripLists(db, 't1').shoppingLists, new Map()).map((row) => row.name);
  const sorted = ['Арбуз', 'Ёлка', 'жир', 'хлеб', 'eggs', 'Milk'];
  assert.deepEqual(names(), sorted);
  const cross = (index: number, state: 'open' | 'bought' | 'skipped') =>
    crossOff(db, 't1', { item_ids: [ids[index]], sub_ids: [], state, member_id: 'm1' });
  cross(0, 'skipped');
  cross(3, 'bought');
  assert.deepEqual(names(), ['Ёлка', 'жир', 'eggs', 'Milk', 'Арбуз', 'хлеб']);
  cross(0, 'open');
  cross(3, 'open');
  assert.deepEqual(names(), sorted);
});

test('nobody is stopped from picking many portions', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Main' });
  const soup = saveShoppingItem(db, 't1', { list_id: list, kind: 'food', title: 'Soup', unit: '' });
  const mine = { item_id: soup, member_id: 'm1' };
  assert.equal(setFoodPick(db, 't1', { ...mine, portions: 1250 }).portions, 1250);
  placeFood(db, 't1', { ...mine, to: at(THU, 'dinner'), pick: true });
  assert.deepEqual(trip(db).where('m1').unplaced, { [soup]: 1249 });
  assert.throws(() => setFoodPick(db, 't1', { ...mine, portions: 1_000_000 }), /portions/);
  assert.equal(trip(db).lists[0].items[0].portions, 1250);
});

test('only capitals are ignored when names are compared', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Home' });
  const names = [
    ...['Coca-Cola Zero', 'coca-cola zero', 'Coca Cola Zero', 'Кока-кола зеро', 'Zero Coca-Cola'],
    ...['Coca-Cola', 'Яйца', 'Яйцо', 'Мёд', 'Мед']
  ];
  for (const title of names)
    saveShoppingItem(db, 't1', { list_id: list, kind: 'other', title, unit: '' });
  const rows = shoppingRows(tripLists(db, 't1').shoppingLists, new Map());
  assert.deepEqual(rows.map((row) => row.uses.length).sort(), [1, 1, 1, 1, 1, 1, 1, 1, 2]);
  assert.deepEqual(
    rows.find((row) => row.uses.length === 2)!.uses.map((use) => use.title),
    ['Coca-Cola Zero', 'coca-cola zero']
  );
});

test('picked food waits to be placed, and fewer portions take the unplaced and latest ones', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Main' });
  const soup = saveShoppingItem(db, 't1', { list_id: list, kind: 'food', title: 'Soup', unit: '' });
  const mine = { item_id: soup, member_id: 'm1' };
  // A breakfast that was made last is still the first meal of its day.
  setMeal(db, 't1', { ...at(THU, 'lunch'), on: true });
  db.prepare("DELETE FROM consumption_slots WHERE day=? AND title='Breakfast'").run(THU);
  setMeal(db, 't1', { ...at(THU, 'breakfast'), on: true });
  setFoodPick(db, 't1', { ...mine, portions: 3 });
  placeFood(db, 't1', { ...mine, to: at(WED, 'dinner') });
  placeFood(db, 't1', { ...mine, to: at(THU, 'breakfast') });
  placeFood(db, 't1', { ...mine, to: at(THU, 'dinner') });
  const all = [WED, THU, THU].map(
    (day, index) => `${day} ${index === 1 ? 'breakfast' : 'dinner'} ${soup} 1`
  );
  setFoodPick(db, 't1', { ...mine, portions: 5 });
  assert.deepEqual(trip(db).where('m1'), { placed: all, unplaced: { [soup]: 2 } });
  setFoodPick(db, 't1', { ...mine, portions: 3 });
  assert.deepEqual(trip(db).where('m1'), { placed: all, unplaced: {} });
  const shown = trimPlaced(DAYS, tripConsumption(db, 't1'), {
    itemId: soup,
    memberId: 'm1',
    picked: 2
  });
  setFoodPick(db, 't1', { ...mine, portions: 2 });
  assert.deepEqual(trip(db).where('m1').placed, all.slice(0, 2));
  // The page shows the same before the server answers.
  const [person] = everyonesFood(['m1'], tripPicks(db, 't1'), trip(db).kinds);
  assert.deepEqual(
    placedFood(person, mealTable(DAYS, shown)).placed.map(({ day, meal }) => `${day} ${meal}`),
    all.slice(0, 2).map((spot) => spot.split(' ').slice(0, 2).join(' '))
  );
});

test('setMealPortions removes completely instead of leaving items in Anytime, and setAnytimePortions stays independent', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Snacks' });
  const mushrooms = saveShoppingItem(db, 't1', {
    list_id: list,
    kind: 'food',
    title: 'Mushrooms',
    unit: ''
  });
  const mine = { item_id: mushrooms, member_id: 'm1' };

  setMealPortions(db, 't1', { ...mine, ...at(TUE, 'snacks'), portions: 2 });
  assert.deepEqual(trip(db).where('m1'), {
    placed: [`${TUE} snacks ${mushrooms} 2`],
    unplaced: {}
  });
  assert.equal(tripPicks(db, 't1')[0].portions, 2);

  setMealPortions(db, 't1', { ...mine, ...at(TUE, 'snacks'), portions: 0 });
  assert.deepEqual(trip(db).where('m1'), { placed: [], unplaced: {} });
  assert.deepEqual(tripPicks(db, 't1'), []);

  setAnytimePortions(db, 't1', { ...mine, portions: 1 });
  setMealPortions(db, 't1', { ...mine, ...at(THU, 'dinner'), portions: 2 });
  assert.deepEqual(trip(db).where('m1'), {
    placed: [`${THU} dinner ${mushrooms} 2`],
    unplaced: { [mushrooms]: 1 }
  });

  setMealPortions(db, 't1', { ...mine, ...at(THU, 'dinner'), portions: 1 });
  assert.deepEqual(trip(db).where('m1'), {
    placed: [`${THU} dinner ${mushrooms} 1`],
    unplaced: { [mushrooms]: 1 }
  });

  setAnytimePortions(db, 't1', { ...mine, portions: 0 });
  assert.deepEqual(trip(db).where('m1'), {
    placed: [`${THU} dinner ${mushrooms} 1`],
    unplaced: {}
  });
});

test('Food is pickable and scales shopping rows while Just buy keeps a fixed amount', () => {
  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Snacks' });
  const chips = saveShoppingItem(db, 't1', {
    list_id: list,
    kind: 'food',
    title: 'Chips',
    portion_size: 1,
    unit: 'pack'
  });
  const paper = saveShoppingItem(db, 't1', {
    list_id: list,
    kind: 'other',
    title: 'Toilet paper',
    portions: 4,
    unit: 'roll'
  });
  const cola = saveShoppingItem(db, 't1', {
    list_id: list,
    kind: 'food',
    in_table: false,
    count_as_meal: false,
    title: 'Cola',
    portion_size: 0.5,
    unit: 'L'
  });
  const crisps = saveShoppingItem(db, 't1', {
    list_id: list,
    kind: 'food',
    in_table: true,
    count_as_meal: false,
    title: 'Crisps',
    portion_size: 1,
    unit: 'pack'
  });
  assert.equal(isPickable('food'), true);
  assert.equal(isPickable('other'), false);

  setMealPortions(db, 't1', { item_id: chips, member_id: 'm1', ...at(THU, 'snacks'), portions: 1 });
  setMealPortions(db, 't1', { item_id: chips, member_id: 'm2', ...at(THU, 'snacks'), portions: 1 });
  setFoodPick(db, 't1', { item_id: cola, member_id: 'm1', portions: 4 });
  setFoodPick(db, 't1', { item_id: crisps, member_id: 'm1', portions: 3 });
  assert.equal(tripPicks(db, 't1').filter((p) => p.item_id === chips).length, 2);

  const state = trip(db);
  const items = new Map(state.lists.flatMap((l) => l.items.map((it) => [it.id, it])));
  assert.equal(isInTable(items.get(cola)!), false);
  assert.equal(countsAsMeal(items.get(cola)!), false);
  assert.equal(isInTable(items.get(crisps)!), true);
  assert.equal(countsAsMeal(items.get(crisps)!), false);
  assert.equal(mealPortions(state.food[0], items), 1);

  const rows = shoppingRows(state.lists, portionTotals(state.food));
  assert.equal(rows.find((row) => row.name === 'Chips')?.amount, '2 pack');
  assert.equal(rows.find((row) => row.name === 'Cola')?.amount, '2 L');
  assert.equal(rows.find((row) => row.name === 'Crisps')?.amount, '3 pack');
  assert.equal(rows.find((row) => row.name === 'Toilet paper')?.amount, '4 roll');
  assert.ok(paper);
});

test('food images normalize to transparent WebP, persist on items, and report cleanup IDs on delete', async () => {
  const png = await sharp({
    create: {
      width: 320,
      height: 320,
      channels: 4,
      background: { r: 220, g: 80, b: 40, alpha: 0.5 }
    }
  })
    .png()
    .toBuffer();
  const webp = await prepareFoodImage(png);
  const meta = await sharp(webp).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 256);
  assert.equal(meta.hasAlpha, true);
  await assert.rejects(() => prepareFoodImage(Buffer.from('not an image')), /valid/);

  const db = createDb();
  const list = saveShoppingList(db, 't1', { name: 'Salads' });
  const salad = saveShoppingItem(db, 't1', {
    list_id: list,
    kind: 'food',
    title: 'Crab salad',
    unit: ''
  });
  assert.equal(setShoppingItemImage(db, 't1', salad, 'img-1'), '');
  assert.equal(tripLists(db, 't1').shoppingLists[0].items[0].image, '/trip/t1/food-image/img-1');
  assert.equal(setShoppingItemImage(db, 't1', salad, 'img-2'), 'img-1');
  assert.equal(deleteShoppingItem(db, 't1', salad), 'img-2');

  const second = saveShoppingItem(db, 't1', {
    list_id: list,
    kind: 'food',
    title: 'Shuba',
    unit: ''
  });
  setShoppingItemImage(db, 't1', second, 'img-3');
  assert.deepEqual(deleteShoppingList(db, 't1', list), ['img-3']);
});

test('shopping sections can be created, renamed, reordered, assigned, and deleted', () => {
  const db = createDb();
  const produce = saveShoppingSection(db, 't1', { name: 'Produce' });
  const dairy = saveShoppingSection(db, 't1', { name: 'Dairy' });
  assert.throws(() => saveShoppingSection(db, 't1', { name: 'produce' }), /already used/);

  saveShoppingSection(db, 't1', { id: dairy, name: 'Dairy & Cheese' });
  reorderShoppingSections(db, 't1', [dairy, produce]);
  assert.deepEqual(
    tripLists(db, 't1').shoppingSections.map((section) => [section.id, section.name]),
    [
      [dairy, 'Dairy & Cheese'],
      [produce, 'Produce']
    ]
  );

  setShoppingRowSections(db, 't1', [
    { name: 'Молоко ', section_id: dairy },
    { name: 'Картофель', section_id: produce }
  ]);
  assert.deepEqual(
    tripLists(db, 't1').shoppingRowSections.sort((a, b) => a.row_key.localeCompare(b.row_key)),
    [
      { row_key: 'картофель', section_id: produce },
      { row_key: 'молоко', section_id: dairy }
    ]
  );

  setShoppingRowSection(db, 't1', 'МОЛОКО', null);
  assert.deepEqual(tripLists(db, 't1').shoppingRowSections, [
    { row_key: 'картофель', section_id: produce }
  ]);

  deleteShoppingSection(db, 't1', produce);
  assert.deepEqual(tripLists(db, 't1').shoppingRowSections, []);
  assert.deepEqual(
    tripLists(db, 't1').shoppingSections.map((section) => section.id),
    [dairy]
  );
});

test('locking food blocks adding, removing, and editing while keeping moves and shopping working', () => {
  const db = createDb();
  assert.equal(isFoodLocked(db, 't1'), false);
  const mains = saveShoppingList(db, 't1', { name: 'Mains' });
  const sides = saveShoppingList(db, 't1', { name: 'Sides' });
  const soup = saveShoppingItem(db, 't1', {
    list_id: mains,
    kind: 'food',
    title: 'Soup',
    unit: ''
  });
  const [broth] = saveShoppingSubItems(db, 't1', soup, [
    { title: 'Broth', amount: 250, unit: 'ml' }
  ]);
  const napkins = saveShoppingItem(db, 't1', {
    list_id: sides,
    kind: 'other',
    title: 'Napkins',
    unit: 'pack',
    portions: 2
  });
  setFoodPick(db, 't1', { item_id: soup, member_id: 'm1', portions: 3 });
  placeFood(db, 't1', { item_id: soup, member_id: 'm1', to: at(WED, 'lunch'), portions: 1 });
  const entryId = tripConsumption(db, 't1').flatMap((slot) => slot.entries)[0].id;

  assert.equal(setFoodLocked(db, 't1', true), true);
  assert.equal(isFoodLocked(db, 't1'), true);
  assert.equal(isFoodLocked(db, 't2'), false);

  // Adding, removing, and editing food/picks/ingredients/lists are blocked.
  assert.throws(() => saveShoppingList(db, 't1', { name: 'Drinks' }), /Food is locked/);
  assert.throws(() => deleteShoppingList(db, 't1', sides), /Food is locked/);
  assert.throws(
    () => saveShoppingItem(db, 't1', { list_id: mains, kind: 'food', title: 'Salad', unit: '' }),
    /Food is locked/
  );
  assert.throws(() => deleteShoppingItem(db, 't1', soup), /Food is locked/);
  assert.throws(
    () => saveShoppingItem(db, 't1', { id: soup, list_id: mains, title: 'Borscht', unit: '' }),
    /Food is locked/
  );
  assert.throws(
    () =>
      saveShoppingItem(db, 't1', {
        id: napkins,
        list_id: sides,
        title: 'Napkins',
        unit: 'pack',
        portions: 5
      }),
    /Food is locked/
  );
  assert.throws(
    () =>
      saveShoppingItem(db, 't1', {
        id: soup,
        list_id: mains,
        title: 'Soup',
        unit: '',
        kind: 'other'
      }),
    /Food is locked/
  );
  assert.throws(() => updateShoppingItemSpec(db, 't1', napkins, { portions: 4 }), /Food is locked/);
  assert.throws(
    () => saveShoppingSubItems(db, 't1', soup, [{ title: 'Water', amount: 1, unit: 'L' }]),
    /Food is locked/
  );
  assert.throws(
    () => updateShoppingSubItemQuantity(db, 't1', broth.id, 500, 'ml'),
    /Food is locked/
  );
  assert.throws(() => setShoppingItemImage(db, 't1', soup, 'img-1'), /Food is locked/);
  assert.throws(
    () => setFoodPick(db, 't1', { item_id: soup, member_id: 'm1', portions: 4 }),
    /Food is locked/
  );
  assert.throws(
    () =>
      setMealPortions(db, 't1', {
        item_id: soup,
        member_id: 'm1',
        day: WED,
        meal: 'lunch',
        portions: 2
      }),
    /Food is locked/
  );
  assert.throws(
    () => setAnytimePortions(db, 't1', { item_id: soup, member_id: 'm1', portions: 0 }),
    /Food is locked/
  );
  assert.throws(() => updateConsumptionEntryNote(db, 't1', entryId, 'Extra hot'), /Food is locked/);
  assert.throws(
    () =>
      placeFood(db, 't1', {
        item_id: soup,
        member_id: 'm1',
        to: at(THU, 'dinner'),
        portions: 5,
        pick: true
      }),
    /Food is locked/
  );

  // Moving portions between meals/Anytime, moving items between lists, reordering lists, toggling meals, and shopping still work.
  placeFood(db, 't1', {
    item_id: soup,
    member_id: 'm1',
    from: at(WED, 'lunch'),
    to: at(THU, 'dinner'),
    portions: 1
  });
  placeFood(db, 't1', { item_id: soup, member_id: 'm1', to: at(WED, 'dinner'), portions: 2 });
  placeFood(db, 't1', { item_id: soup, member_id: 'm1', from: at(WED, 'dinner'), portions: 1 });
  assert.deepEqual(trip(db).where('m1'), {
    placed: [`${WED} dinner ${soup} 1`, `${THU} dinner ${soup} 1`],
    unplaced: { [soup]: 1 }
  });
  assert.equal(tripPicks(db, 't1')[0].portions, 3);

  setMeal(db, 't1', { ...at(THU, 'dinner'), on: false });
  assert.deepEqual(trip(db).where('m1'), {
    placed: [`${WED} dinner ${soup} 1`],
    unplaced: { [soup]: 2 }
  });

  saveShoppingItem(db, 't1', { id: soup, list_id: sides, title: 'Soup', unit: '' });
  assert.equal(
    tripLists(db, 't1')
      .shoppingLists.find((entry) => entry.id === sides)
      ?.items.some((item) => item.id === soup),
    true
  );

  reorderShoppingLists(db, 't1', [sides, mains]);
  assert.deepEqual(
    tripLists(db, 't1').shoppingLists.map((entry) => entry.id),
    [sides, mains]
  );

  crossOff(db, 't1', { item_ids: [napkins], sub_ids: [], state: 'bought', member_id: 'm1' });
  const dairy = saveShoppingSection(db, 't1', { name: 'Aisle 1' });
  setShoppingRowSection(db, 't1', 'Broth', dairy);
  assert.equal(tripLists(db, 't1').shoppingRowSections.length, 1);

  // Unlocking restores normal editing.
  assert.equal(setFoodLocked(db, 't1', false), false);
  setFoodPick(db, 't1', { item_id: soup, member_id: 'm1', portions: 4 });
  assert.equal(tripPicks(db, 't1')[0].portions, 4);
});
