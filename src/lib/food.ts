import type { ConsumptionSlot, FoodKind, FoodPick, ShoppingItem, ShoppingList } from './types.ts';

export const FOOD_KINDS = ['meal', 'snack', 'drink', 'other'] as const satisfies FoodKind[];

/** Picking more than this many times what someone needs is too much. */
export const TOO_MUCH = 1.5;

export function roundPortions(value: number): number {
  return Math.round(value * 1000) / 1000;
}

// ---- Kinds -------------------------------------------------------------------------------------

const DRINK_WORDS =
  /напит|алко|вино\b|пиво|чай|кофе|сок[иа]?(\s|$)|drink|wine|beer|juice|coffee|alcohol/i;
const SNACK_WORDS =
  /закус|снек|снэк|перекус|сладк|сладос|десерт|печень|snack|sweet|dessert|cand(y|ies)|crisps/i;

/** What a list of food holds when nobody has said so, judged by its name. */
export function guessFoodKind(name: string): FoodKind {
  if (DRINK_WORDS.test(name)) return 'drink';
  if (SNACK_WORDS.test(name)) return 'snack';
  return 'meal';
}

export function listKind(stored: string, isFood: boolean, name: string): FoodKind {
  if ((FOOD_KINDS as readonly string[]).includes(stored)) return stored as FoodKind;
  return isFood ? guessFoodKind(name) : 'other';
}

export function parseFoodKind(value: unknown): FoodKind {
  const kind = String(value ?? '').trim();
  if (!(FOOD_KINDS as readonly string[]).includes(kind)) throw new Error('Choose what it is.');
  return kind as FoodKind;
}

/** Food is picked in portions. Everything else is bought in the amount on the item itself. */
export const isEaten = (kind: FoodKind) => kind !== 'other';

// ---- Emojis ------------------------------------------------------------------------------------

const EMOJI_WORDS: [RegExp, string][] = [
  [/блин|оладь|сырник|панкейк|pancake|blini/i, '🥞'],
  [/лазань|спагет|болонь|карбонар|lasagn|spaghetti|bologn/i, '🍝'],
  [/паст[аыу]|макарон|лапш|рамен|pasta|noodle|ramen/i, '🍜'],
  [/драник|картоф|картош|пюре|potato/i, '🥔'],
  [/пельмен|вареник|манты|хинкал|dumpling|gyoza/i, '🥟'],
  [/пицц|pizza/i, '🍕'],
  [/шашлык|мясо|стейк|гриль|ребр|свинин|говядин|баранин|steak|grill|bbq|pork|beef|ribs/i, '🍖'],
  [/кур[иы]ц|курин|крыл|chicken|wings/i, '🍗'],
  [/колбас|сосис|хот.?дог|sausage|hot ?dog/i, '🌭'],
  [/бургер|burger/i, '🍔'],
  [/краб|crab/i, '🦀'],
  [/кревет|shrimp|prawn/i, '🦐'],
  [/икр[аыу]|суши|ролл|селед|селёд|шуб[аоы]|sushi|herring|caviar/i, '🍣'],
  [/лосос|рыб|форел|скумбр|fish|salmon|trout/i, '🐟'],
  [/цезар|caesar/i, '🥬'],
  [/греческ|олив[кц]|маслин|greek|olives/i, '🫒'],
  [/оливье|винегрет|салат|salad/i, '🥗'],
  [/суп|борщ|солянк|щи(\s|$)|уха(\s|$)|soup|stew|borsch/i, '🍲'],
  [/плов|рис(\s|$)|curry|карри|rice/i, '🍛'],
  [/каша|овсян|гранол|мюсли|хлопь|porridge|oat|granola|cereal/i, '🥣'],
  [/яйц|яичниц|омлет|глазунь|egg|omelet/i, '🍳'],
  [/тост|бутерброд|сэндвич|сендвич|sandwich|toast/i, '🥪'],
  [/бекон|bacon/i, '🥓'],
  [/йогурт|yogh?urt/i, '🥣'],
  [/творог|сметан|кефир|молоко|milk|kefir/i, '🥛'],
  [/сыр(\s|$|ы|н)|cheese/i, '🧀'],
  [/хлеб|батон|лаваш|bread/i, '🍞'],
  [/круассан|croissant/i, '🥐'],
  [/авокадо|avocado/i, '🥑'],
  [/помидор|томат|tomato/i, '🍅'],
  [/огур|cucumber|pickle/i, '🥒'],
  [/морков|carrot/i, '🥕'],
  [/кукуруз|corn/i, '🌽'],
  [/гриб|шампин|mushroom/i, '🍄'],
  [/овощ|капуст|брокк|vegetable|cabbage|broccoli/i, '🥦'],
  [/мандарин|апельсин|mandarin|orange|tangerine/i, '🍊'],
  [/яблок|apple/i, '🍎'],
  [/банан|banana/i, '🍌'],
  [/виноград|grape/i, '🍇'],
  [/фрукт|fruit/i, '🍎'],
  [/ягод|клубник|strawberr|berr/i, '🍓'],
  [/лимон|lemon/i, '🍋'],
  [/торт|наполеон|медовик|cake/i, '🎂'],
  [/пирог|pie(\s|$)/i, '🥧'],
  [/морожен|ice ?cream/i, '🍨'],
  [/печень|cookie|biscuit/i, '🍪'],
  [/шокол|chocolate/i, '🍫'],
  [/конфет|мармелад|зефир|cand(y|ies)|sweets|marshmallow/i, '🍬'],
  [/чипс|фри(\s|$)|chips|crisps|fries/i, '🍟'],
  [/попкорн|popcorn/i, '🍿'],
  [/орех|фисташ|арахис|миндал|nuts|peanut|almond/i, '🥜'],
  [/глинтвейн|вино|wine/i, '🍷'],
  [/шампанск|просекко|игрист|champagne|prosecco/i, '🍾'],
  [/пиво|сидр|beer|cider/i, '🍺'],
  [/виски|ром(\s|$)|коньяк|бренди|whisky|whiskey|rum(\s|$)|brandy/i, '🥃'],
  [/водк|джин|ликер|ликёр|коктейл|vodka|gin(\s|$)|cocktail|liqueur/i, '🍸'],
  [/кофе|капучин|coffee/i, '☕'],
  [/чай|tea(\s|$)/i, '🫖'],
  [/кол[аыу](\s|$)|газиров|лимонад|спрайт|фант[аыу]|cola|soda|lemonade|sprite/i, '🥤'],
  [/сок(\s|$|и)|морс|juice/i, '🧃'],
  [/вод[аыу](\s|$)|минерал|water/i, '💧'],
  [/салфет|туалетн|полотенц|napkin|tissue|paper/i, '🧻'],
  [/мусор|пакет|trash|garbage|bags/i, '🗑️'],
  [/уголь|розжиг|спичк|charcoal|firewood|lighter/i, '🔥'],
  [/средств|мыло|губк|soap|sponge|detergent/i, '🧽'],
  [/посуд|тарелк|стакан|plate|cups/i, '🍽️']
];
const KIND_EMOJI: Record<FoodKind, string> = { meal: '🍲', snack: '🥨', drink: '🥤', other: '🧺' };

export const EMOJI_CHOICES = [
  ...[
    '🥞',
    '🍝',
    '🍜',
    '🥔',
    '🥟',
    '🍕',
    '🍖',
    '🍗',
    '🌭',
    '🍔',
    '🦀',
    '🦐',
    '🍣',
    '🐟',
    '🥗',
    '🥬'
  ],
  ...[
    '🫒',
    '🍲',
    '🍛',
    '🥣',
    '🍳',
    '🥪',
    '🥓',
    '🥛',
    '🧀',
    '🍞',
    '🥐',
    '🥑',
    '🍅',
    '🥕',
    '🍄',
    '🍊'
  ],
  ...[
    '🍎',
    '🍓',
    '🎂',
    '🥧',
    '🍨',
    '🍪',
    '🍫',
    '🍬',
    '🍟',
    '🍿',
    '🥜',
    '🥨',
    '🍷',
    '🍾',
    '🍺',
    '🥃'
  ],
  ...['🍸', '☕', '🫖', '🥤', '🧃', '💧', '🧻', '🗑️', '🔥', '🧺']
];

export function foodEmoji(title: string, kind: FoodKind, chosen = ''): string {
  return chosen || EMOJI_WORDS.find(([words]) => words.test(title))?.[1] || KIND_EMOJI[kind];
}

/** One emoji, or nothing when the text isn't one. */
export function parseEmoji(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const [first] = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)];
  if (!first || !/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(first.segment))
    throw new Error('Choose an emoji.');
  return first.segment;
}

// ---- Meals of the trip -------------------------------------------------------------------------

export type MealKey = 'breakfast' | 'lunch' | 'dinner' | 'snacks' | 'drinks';
export const MEALS: { key: MealKey; title: string; needs: number }[] = [
  { key: 'breakfast', title: 'Breakfast', needs: 1 },
  { key: 'lunch', title: 'Lunch', needs: 1 },
  { key: 'dinner', title: 'Dinner', needs: 2 },
  { key: 'snacks', title: 'Snacks', needs: 0 },
  { key: 'drinks', title: 'Drinks', needs: 0 }
];
export const MAX_NEEDS = 9;
const EXTRAS: readonly MealKey[] = ['snacks', 'drinks'];

export function parseMeal(value: unknown): MealKey {
  const meal = MEALS.find(({ key }) => key === value);
  if (!meal) throw new Error('Choose a meal.');
  return meal.key;
}

const MEAL_WORDS: [MealKey, RegExp][] = [
  ['snacks', /snack|\btea\b|coffee|dessert|перекус|снэк|снек|(^|\s)чай|кофе|сладк|торт/i],
  ['drinks', /drink|\bbar\b|wine|beer|напит|(^|\s)бар(\s|$)|алко/i],
  ['breakfast', /breakfast|brunch|morning|завтрак|бранч|утр/i],
  ['lunch', /lunch|midday|обед|полдн/i],
  ['dinner', /dinner|supper|evening|night|\bnye\b|ужин|вечер|стол|(^|\s)нг(\s|$)/i]
];

/** Meals used to have any name. This is the one they are closest to, or null when it isn't clear. */
export function mealFor(title: string): MealKey | null {
  return MEAL_WORDS.find(([, words]) => words.test(title))?.[0] ?? null;
}

type SlotLike = { day: string; title: string; needs: number | null; off: boolean };
export type Meal<Slot extends SlotLike = ConsumptionSlot> = {
  day: string;
  key: MealKey;
  /** Turned off for everyone. */
  on: boolean;
  /** Portions each person eats in this meal. */
  needs: number;
  slots: Slot[];
};

/**
 * The five meals of every day. A trip nobody has planned yet has all of them. Snacks and drinks
 * come with any day that has a meal, until someone turns them off.
 */
export function mealTable<Slot extends SlotLike>(days: string[], slots: Slot[]): Meal<Slot>[][] {
  return days.map((day) => {
    const onDay = slots.filter((slot) => slot.day === day);
    const row = MEALS.map(({ key, title, needs }) => {
      const own = onDay
        .filter((slot) => mealFor(slot.title) === key)
        .sort((a, b) => Number(b.title === title) - Number(a.title === title));
      return {
        day,
        key,
        on: slots.length === 0 || own.some((slot) => !slot.off),
        needs: own[0]?.needs ?? needs,
        slots: own
      };
    });
    const eats = row.some((meal) => meal.on && !EXTRAS.includes(meal.key));
    for (const meal of row)
      if (eats && !meal.slots.length && EXTRAS.includes(meal.key)) meal.on = true;
    return row;
  });
}

/** Portions one person needs for the whole trip: the sum of the meals that are in the table. */
export function tripNeeds(table: { on: boolean; needs: number }[][]): number {
  return roundPortions(table.flat().reduce((sum, meal) => sum + (meal.on ? meal.needs : 0), 0));
}

export type Verdict = {
  state: 'none' | 'low' | 'ok' | 'high';
  picked: number;
  need: number;
  max: number;
};

export function judge(picked: number, need: number, max = Math.floor(need * TOO_MUCH)): Verdict {
  const state = picked <= 0 ? 'none' : picked < need ? 'low' : picked > max ? 'high' : 'ok';
  return { state, picked: roundPortions(picked), need, max };
}

// ---- Who eats what -----------------------------------------------------------------------------

export type PersonFood = {
  memberId: string;
  /** Nobody has picked for this person yet, so their food is an average of the others. */
  guess: boolean;
  portions: Map<string, number>;
};

/** Splits a whole number of portions by weight, so the parts always add up to it. */
function share<Key>(total: number, weights: [Key, number][]): [Key, number][] {
  const sum = weights.reduce((acc, [, weight]) => acc + weight, 0);
  if (sum <= 0 || total <= 0) return [];
  const parts = weights.map(([id, weight], index) => {
    const exact = (total * weight) / sum;
    return { id, index, whole: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let left = total - parts.reduce((acc, part) => acc + part.whole, 0);
  for (const part of [...parts].sort((a, b) => b.rest - a.rest || a.index - b.index)) {
    if (left <= 0) break;
    part.whole += 1;
    left -= 1;
  }
  return parts.filter((part) => part.whole > 0).map((part) => [part.id, part.whole]);
}

/**
 * Everyone's portions of each food. People who haven't picked count as the average of those who
 * have, so the shopping list isn't short while they are deciding.
 */
export function everyonesFood(
  memberIds: string[],
  picks: FoodPick[],
  kinds: Map<string, FoodKind>
): PersonFood[] {
  const known = new Set(memberIds);
  const own = new Map<string, Map<string, number>>();
  for (const pick of picks) {
    if (
      pick.portions <= 0 ||
      !known.has(pick.member_id) ||
      !isEaten(kinds.get(pick.item_id) ?? 'other')
    )
      continue;
    const portions = own.get(pick.member_id) ?? new Map<string, number>();
    portions.set(pick.item_id, pick.portions);
    own.set(pick.member_id, portions);
  }
  const guess = new Map<string, number>();
  if (own.size > 0 && own.size < memberIds.length) {
    for (const kind of ['meal', 'snack', 'drink'] as const) {
      const totals = new Map<string, number>();
      for (const portions of own.values())
        for (const [itemId, count] of portions)
          if (kinds.get(itemId) === kind) totals.set(itemId, (totals.get(itemId) ?? 0) + count);
      const average = [...totals.values()].reduce((sum, count) => sum + count, 0) / own.size;
      for (const [itemId, count] of share(Math.round(average), [...totals]))
        guess.set(itemId, count);
    }
  }
  return memberIds.map((memberId) => {
    const portions = own.get(memberId);
    return { memberId, guess: !portions && own.size > 0, portions: portions ?? new Map(guess) };
  });
}

export function mealPortions(food: PersonFood, kinds: Map<string, FoodKind>): number {
  let sum = 0;
  for (const [itemId, count] of food.portions) if (kinds.get(itemId) === 'meal') sum += count;
  return roundPortions(sum);
}

export function portionTotals(food: PersonFood[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const person of food)
    for (const [itemId, count] of person.portions)
      totals.set(itemId, roundPortions((totals.get(itemId) ?? 0) + count));
  return totals;
}

export type Placed = { day: string; meal: MealKey; itemId: string; portions: number };

/**
 * Where one person's portions are. Anything that isn't in a meal of the table is `unplaced`.
 * Someone we only guess for eats a food when the others do.
 */
export function placedFood(
  food: PersonFood,
  table: Meal[][]
): { placed: Placed[]; unplaced: Map<string, number> } {
  const placed: Placed[] = [];
  const left = new Map(food.portions);
  const take = (meal: Meal, itemId: string, wanted: number) => {
    const rest = left.get(itemId) ?? 0;
    const portions = roundPortions(Math.min(wanted, rest));
    if (portions <= 0) return;
    left.set(itemId, roundPortions(rest - portions));
    const same = placed.find(
      (entry) => entry.day === meal.day && entry.meal === meal.key && entry.itemId === itemId
    );
    if (same) same.portions = roundPortions(same.portions + portions);
    else placed.push({ day: meal.day, meal: meal.key, itemId, portions });
  };
  const usual = new Map<string, [Meal, number][]>();
  for (const meal of table.flat()) {
    if (!meal.on) continue;
    for (const entry of meal.slots.flatMap((slot) => slot.entries)) {
      if (food.guess)
        usual.set(entry.item_id, [
          ...(usual.get(entry.item_id) ?? []),
          [meal, entry.total_portions]
        ]);
      else
        take(
          meal,
          entry.item_id,
          entry.portions.find((portion) => portion.member_id === food.memberId)?.portions ?? 0
        );
    }
  }
  for (const [itemId, meals] of usual)
    for (const [meal, portions] of share(Math.floor(left.get(itemId) ?? 0), meals))
      take(meal, itemId, portions);
  return { placed, unplaced: new Map([...left].filter(([, count]) => count > 0)) };
}

// ---- Shopping list -----------------------------------------------------------------------------

export type ShelfKey =
  'produce' | 'meat' | 'dairy' | 'bakery' | 'pantry' | 'sweets' | 'drinks' | 'other';
export const SHELVES: { key: ShelfKey; title: string }[] = [
  { key: 'produce', title: 'Vegetables and fruit' },
  { key: 'meat', title: 'Meat and fish' },
  { key: 'dairy', title: 'Dairy and eggs' },
  { key: 'bakery', title: 'Bread' },
  { key: 'pantry', title: 'Everything else to eat' },
  { key: 'sweets', title: 'Snacks and sweets' },
  { key: 'drinks', title: 'Drinks' },
  { key: 'other', title: 'Not food' }
];
const SHELF_WORDS: [ShelfKey, RegExp][] = [
  // Names that would otherwise match a word further down.
  [
    'pantry',
    /томатн\S* паст|горош|кукуруз|консерв|масло (олив|подсолн|растит)|(оливков|подсолн|растит)\S* масло|olive oil|sunflower oil|ketchup|кетчуп|майонез|mayo|соус|sauce|бульон|broth|stock/i
  ],
  [
    'meat',
    /мяс|фарш|кури|свинин|говядин|баранин|индей|колбас|сосис|ветчин|бекон|рыб|лосос|форел|сельд|селед|селёд|краб|кревет|икр[аыу]|шашлык|meat|mince|chicken|pork|beef|lamb|turkey|sausage|ham(\s|$)|bacon|fish|salmon|trout|herring|crab|shrimp|prawn/i
  ],
  [
    'dairy',
    /молок|сливк|слив\S* масло|масло слив|сметан|кефир|творог|йогурт|сыр(\s|$|ы)|моцарел|пармез|фет[аыу]|брынз|маскарпон|яйц|яйк|milk|cream|butter|yogh?urt|kefir|cheese|mozzarella|parmesan|feta|eggs?(\s|$)/i
  ],
  [
    'bakery',
    /хлеб|батон|булк|булоч|лаваш|багет|круассан|тесто|bread|bun|baguette|toast|dough|tortilla/i
  ],
  [
    'produce',
    /картоф|картош|лук|морков|свекл|свёкл|чеснок|капуст|огур|помидор|томат|перец болг|перец слад|салат|руккол|шпинат|зелен|укроп|петруш|базилик|кинз|гриб|шампин|авокадо|кабач|баклаж|яблок|банан|мандарин|апельсин|лимон|лайм|виноград|ягод|клубник|фрукт|овощ|potato|onion|carrot|beet|garlic|cabbage|cucumber|tomato|bell pepper|lettuce|salad|spinach|dill|parsley|basil|cilantro|mushroom|avocado|zucchini|eggplant|apple|banana|mandarin|orange|lemon|lime|grape|berr|fruit|vegetable|olives|оливк|маслин/i
  ]
];

function shelfFor(name: string, kind: FoodKind): ShelfKey {
  if (kind === 'other') return 'other';
  if (kind === 'drink') return 'drinks';
  const found = SHELF_WORDS.find(([, words]) => words.test(name))?.[0];
  return found ?? (kind === 'snack' ? 'sweets' : 'pantry');
}

const UNITS: Record<string, { base: string; factor: number }> = {
  г: { base: 'г', factor: 1 },
  гр: { base: 'г', factor: 1 },
  кг: { base: 'г', factor: 1000 },
  мл: { base: 'мл', factor: 1 },
  л: { base: 'мл', factor: 1000 },
  g: { base: 'g', factor: 1 },
  kg: { base: 'g', factor: 1000 },
  ml: { base: 'ml', factor: 1 },
  l: { base: 'ml', factor: 1000 }
};
const BIG_UNITS: Record<string, string> = { г: 'кг', мл: 'л', g: 'kg', ml: 'l' };

const plainUnit = (unit: string) => unit.trim().toLowerCase().replace(/\.$/, '');

export function formatCount(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** Amounts per unit as one text, with grams and litres rounded to something you can buy. */
export function formatAmounts(amounts: Map<string, number>): string {
  return [...amounts]
    .filter(([, amount]) => amount > 0)
    .map(([unit, amount]) => {
      const big = BIG_UNITS[unit];
      if (big && amount >= 1000) return `${formatCount(Math.ceil(amount / 50 - 1e-9) / 20)} ${big}`;
      if (big) return `${formatCount(Math.ceil(amount - 1e-9))} ${unit}`;
      return `${formatCount(Math.ceil(amount * 10 - 1e-9) / 10)}${unit ? ` ${unit}` : ''}`;
    })
    .join(' + ');
}

function addAmount(amounts: Map<string, number>, amount: number, unit: string) {
  const known = UNITS[plainUnit(unit)];
  const key = known?.base ?? unit.trim();
  const same = known ? key : [...amounts.keys()].find((name) => plainUnit(name) === plainUnit(key));
  const name = same ?? key;
  amounts.set(name, roundPortions((amounts.get(name) ?? 0) + amount * (known?.factor ?? 1)));
}

export type ShoppingUse = {
  itemId: string;
  subId: string | null;
  title: string;
  portions: number;
  /** How much one portion takes. */
  each: string;
  amount: string;
};
export type ShoppingRow = {
  key: string;
  name: string;
  shelf: ShelfKey;
  amount: string;
  state: 'open' | 'bought' | 'skipped';
  /** Who crossed it off. */
  by: string[];
  uses: ShoppingUse[];
};

const ingredientKey = (name: string) =>
  name.trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ');

export function perPortion(item: ShoppingItem, amount: number): number {
  return amount / (item.serves > 0 ? item.serves : 1);
}

/** One row per ingredient, however many foods use it. Food without ingredients is bought as it is. */
export function shoppingRows(lists: ShoppingList[], totals: Map<string, number>): ShoppingRow[] {
  type Part = ShoppingUse & {
    name: string;
    kind: FoodKind;
    raw: number;
    unit: string;
    bought: boolean;
    skipped: boolean;
    by: string | null;
  };
  const groups = new Map<string, Part[]>();
  const add = (part: Part) => {
    const key = ingredientKey(part.name);
    groups.set(key, [...(groups.get(key) ?? []), part]);
  };
  const text = (amount: number, unit: string) => {
    const amounts = new Map<string, number>();
    addAmount(amounts, amount, unit);
    return formatAmounts(amounts);
  };
  for (const list of lists) {
    for (const item of list.items) {
      const portions = isEaten(item.kind) ? (totals.get(item.id) ?? 0) : item.portions;
      if (portions <= 0) continue;
      const parts = item.sub_items.length
        ? item.sub_items.map((sub) => ({
            subId: sub.id,
            name: sub.title,
            one: perPortion(item, sub.amount),
            unit: sub.unit,
            bought: sub.bought,
            skipped: sub.skipped,
            by: sub.bought_by
          }))
        : [
            {
              subId: null,
              name: item.title,
              one: item.portion_size,
              unit: item.unit,
              bought: item.bought,
              skipped: item.skipped,
              by: item.bought_by
            }
          ];
      for (const { one, ...part } of parts)
        add({
          ...part,
          itemId: item.id,
          title: item.title,
          kind: item.kind,
          portions,
          raw: one * portions,
          each: text(one, part.unit),
          amount: text(one * portions, part.unit)
        });
    }
  }
  return [...groups].map(([key, parts]) => {
    const amounts = new Map<string, number>();
    for (const part of parts) addAmount(amounts, part.raw, part.unit);
    const crossed = parts.every((part) => part.bought || part.skipped);
    const kind =
      (['meal', 'snack', 'drink'] as const).find((option) =>
        parts.some((part) => part.kind === option)
      ) ?? 'other';
    return {
      key,
      name: parts[0].name,
      shelf: shelfFor(parts[0].name, kind),
      amount: formatAmounts(amounts),
      state: !crossed ? 'open' : parts.some((part) => part.bought) ? 'bought' : 'skipped',
      by: crossed ? [...new Set(parts.flatMap((part) => (part.by ? [part.by] : [])))] : [],
      uses: parts.map(({ itemId, subId, title, portions, each, amount }) => ({
        itemId,
        subId,
        title,
        portions,
        each,
        amount
      }))
    } satisfies ShoppingRow;
  });
}
