import type { ConsumptionSlot, FoodKind, FoodPick, ShoppingItem, ShoppingList } from './types.ts';

export const FOOD_KINDS = ['meal', 'snack', 'drink', 'other'] as const satisfies FoodKind[];

/** Picking more than this many times what someone needs is too much. */
export const TOO_MUCH = 1.5;
/** Only stops typing mistakes: nobody should ever meet it. */
export const MAX_PORTIONS = 100_000;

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

const HOME_WORDS =
  /для дома|хоз|быт|убор|посуд|аптеч|уголь|игр|home|house|clean|supplies|pharm|game|charcoal/i;

/** A list someone is adding now may also be for things nobody eats. */
export const guessNewListKind = (name: string): FoodKind =>
  !DRINK_WORDS.test(name) && HOME_WORDS.test(name) ? 'other' : guessFoodKind(name);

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

/** Food that can go to a meal of a day. */
export const isPlaceable = (kind: FoodKind) =>
  isEaten(kind) && (DRINKS_IN_TABLE || kind !== 'drink');

// ---- Emojis ------------------------------------------------------------------------------------

const EMOJI_WORDS: [RegExp, string][] = [
  [/зубн|шампун|гель для|toothpaste|shampoo|shower gel/i, '🧴'],
  [/какао|cocoa|hot chocolate|горяч\S* шоколад/i, '☕'],
  [/персик|peach/i, '🍑'],
  [/ананас|pineapple/i, '🍍'],
  [/болгарск\S* перец|bell pepper/i, '🫑'],
  [/маршмел/i, '🍬'],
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
  [/тост|бутер|сэндвич|сендвич|sandwich|toast/i, '🥪'],
  [/бекон|bacon/i, '🥓'],
  [/йогурт|yogh?urt/i, '🥣'],
  [/творог|сметан|кефир|молоко|milk|kefir/i, '🥛'],
  [/сыр(\s|$|ы|н)|фет[аыу](\s|$)|cheese|feta/i, '🧀'],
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
  [/кол[аыу](\s|$)|газиров|лимонад|спрайт|фант[аыу]|cola|pepsi|soda|lemonade|sprite/i, '🥤'],
  [/сок(\s|$|и)|морс|juice/i, '🧃'],
  [/вод[аыу]([^а-яё]|$)|минерал|water/i, '💧'],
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

/**
 * Whether drinks have a column in the table. Without it everyone only picks how much they drink,
 * and what is already planned for a day stays in the database.
 */
export const DRINKS_IN_TABLE: boolean = false;

export type MealKey = 'breakfast' | 'lunch' | 'dinner' | 'snacks' | 'drinks';
const ALL_MEALS: { key: MealKey; title: string; needs: number }[] = [
  { key: 'breakfast', title: 'Breakfast', needs: 1 },
  { key: 'lunch', title: 'Lunch', needs: 1 },
  { key: 'dinner', title: 'Dinner', needs: 2 },
  { key: 'snacks', title: 'Snacks', needs: 0 },
  { key: 'drinks', title: 'Drinks', needs: 0 }
];
export const MEALS = ALL_MEALS.filter(({ key }) => DRINKS_IN_TABLE || key !== 'drinks');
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

/**
 * Meals used to have any name. This is the one in the table they are closest to, or null when it
 * isn't clear.
 */
export function mealFor(title: string): MealKey | null {
  const key = MEAL_WORDS.find(([, words]) => words.test(title))?.[0];
  return MEALS.some((meal) => meal.key === key) ? key! : null;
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
 * The meals of every day. A trip nobody has planned yet has all of them. Snacks and drinks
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

/** Someone on the trip who hasn't picked any food yet, while there is something to pick. */
export function waitsForPick(
  memberId: string | null | undefined,
  lists: ShoppingList[],
  picks: FoodPick[]
): boolean {
  const eaten = new Set(
    lists.flatMap((list) => (isEaten(list.kind) ? list.items.map((item) => item.id) : []))
  );
  return (
    Boolean(memberId) &&
    eaten.size > 0 &&
    !picks.some(
      (pick) => pick.member_id === memberId && pick.portions > 0 && eaten.has(pick.item_id)
    )
  );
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

/** A slot in every meal that is on, as the server saves it before the first change. */
function filledSlots(days: string[], slots: ConsumptionSlot[]): ConsumptionSlot[] {
  const missing = mealTable(days, slots)
    .flat()
    .filter((meal) => meal.on && !meal.slots.length);
  return [
    ...slots,
    ...missing.map(({ day, key }) => ({
      id: `new-${day}-${key}`,
      trip_id: '',
      day,
      title: MEALS.find((meal) => meal.key === key)!.title,
      time: '',
      needs: null,
      off: false,
      entries: []
    }))
  ];
}

export type MealSpot = { day: string; meal: MealKey };

/** The table after one portion moved, to show it before the server answers. */
export function moveOne(
  days: string[],
  before: ConsumptionSlot[],
  change: { itemId: string; memberId: string; from?: MealSpot; to?: MealSpot; amount?: number }
): ConsumptionSlot[] {
  const slots = filledSlots(days, before);
  const slotsAt = ({ day, meal }: MealSpot) =>
    slots.filter((slot) => slot.day === day && !slot.off && mealFor(slot.title) === meal);
  const add = (slotId: string, amount: number) => {
    const index = slots.findIndex((slot) => slot.id === slotId);
    const slot = slots[index];
    const entry = slot.entries.find(({ item_id }) => item_id === change.itemId) ?? {
      id: `new-${slotId}-${change.itemId}`,
      slot_id: slotId,
      item_id: change.itemId,
      note: '',
      portions: [],
      total_portions: 0
    };
    const own = entry.portions.find(({ member_id }) => member_id === change.memberId);
    const portions = [
      ...entry.portions.filter((portion) => portion !== own),
      { member_id: change.memberId, portions: roundPortions((own?.portions ?? 0) + amount) }
    ].filter((portion) => portion.portions > 0);
    const next = {
      ...entry,
      portions,
      total_portions: roundPortions(portions.reduce((sum, portion) => sum + portion.portions, 0))
    };
    slots[index] = {
      ...slot,
      entries: slot.entries.some(({ id }) => id === entry.id)
        ? slot.entries.map((old) => (old.id === entry.id ? next : old))
        : [...slot.entries, next]
    };
  };
  let amount = change.amount ?? 1;
  if (change.from) {
    for (const slot of slotsAt(change.from)) {
      const own = slot.entries
        .find(({ item_id }) => item_id === change.itemId)
        ?.portions.find(({ member_id }) => member_id === change.memberId);
      if (!own) continue;
      amount = Math.min(amount, own.portions);
      add(slot.id, -amount);
      break;
    }
  }
  const target = change.to && slotsAt(change.to)[0];
  if (target) add(target.id, amount);
  return slots;
}

/** The table after someone picked fewer portions of a food than they had in their meals. */
export function trimPlaced(
  days: string[],
  slots: ConsumptionSlot[],
  { itemId, memberId, picked }: { itemId: string; memberId: string; picked: number }
): ConsumptionSlot[] {
  const spots = mealTable(days, slots)
    .flat()
    .filter((meal) => meal.on)
    .flatMap(({ day, key, slots }) =>
      slots
        .filter((slot) => !slot.off)
        .flatMap((slot) => slot.entries)
        .filter((entry) => entry.item_id === itemId)
        .flatMap((entry) => entry.portions)
        .filter((portion) => portion.member_id === memberId && portion.portions > 0)
        .map(({ portions }) => ({ from: { day, meal: key }, portions }))
    );
  let extra = roundPortions(spots.reduce((sum, spot) => sum + spot.portions, 0) - picked);
  for (const { from, portions } of spots.reverse()) {
    if (extra <= 0) break;
    const amount = Math.min(extra, portions);
    slots = moveOne(days, slots, { itemId, memberId, from, amount });
    extra = roundPortions(extra - amount);
  }
  return slots;
}

/** The table after a meal was turned on or off, or needs another number of portions. */
export function changeMeal(
  days: string[],
  before: ConsumptionSlot[],
  { day, meal, on, needs }: MealSpot & { on?: boolean; needs?: number }
): ConsumptionSlot[] {
  const slots = filledSlots(days, before);
  if (on && !slots.some((slot) => slot.day === day && mealFor(slot.title) === meal))
    slots.push({
      id: `new-${day}-${meal}`,
      trip_id: '',
      day,
      title: MEALS.find(({ key }) => key === meal)!.title,
      time: '',
      needs: null,
      off: false,
      entries: []
    });
  const first = mealTable([day], slots)[0].find(({ key }) => key === meal)?.slots[0]?.id;
  return slots.map((slot) =>
    slot.day !== day || mealFor(slot.title) !== meal
      ? slot
      : {
          ...slot,
          off: on === undefined ? slot.off : !on,
          needs: needs !== undefined && slot.id === first ? needs : slot.needs
        }
  );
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
  { key: 'other', title: 'Other' }
];
const SHELF_WORDS: [ShelfKey, RegExp][] = [
  // Names that would otherwise match a word further down.
  ['sweets', /чипс|estrella|taffel|маршмел|crisps|chips|marshmallow/i],
  [
    'drinks',
    /(^|\s)(чай|вино|пиво)(\s|$)|какао|кофе|лимонад|глинтвейн|шампанск|pepsi|(^|[\s-])(tea|cocoa|coffee|lemonade|cola|wine|beer)(\s|$)/i
  ],
  ['produce', /сельдере|celery|айсберг|iceberg/i],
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
  ],
  [
    'pantry',
    /(^|\s)(мук[аи]|сахар|соль|перец|рис)(\s|$)|сгущ|специ|спагет|макарон|лапш|(^|\s)(flour|sugar|salt|pepper|rice)(\s|$)|spice|spaghetti|noodle/i
  ]
];

function shelfFor(name: string, kind: FoodKind): ShelfKey {
  if (kind === 'drink') return 'drinks';
  const found = SHELF_WORDS.find(([, words]) => words.test(name))?.[0];
  return found ?? (kind === 'other' ? 'other' : kind === 'snack' ? 'sweets' : 'pantry');
}

/** Spellings that mean the same. They only decide what adds up: the text people wrote stays. */
const UNIT_SPELLINGS: { unit: string; factor?: number; words: string[] }[] = [
  { unit: 'г', words: ['г', 'гр', 'грамм', 'грамма', 'граммов'] },
  { unit: 'г', factor: 1000, words: ['кг', 'кило', 'килограмм', 'килограмма', 'килограммов'] },
  { unit: 'мл', words: ['мл', 'миллилитр', 'миллилитра', 'миллилитров'] },
  { unit: 'мл', factor: 1000, words: ['л', 'литр', 'литра', 'литров'] },
  { unit: 'g', words: ['g', 'gr', 'gram', 'grams'] },
  { unit: 'g', factor: 1000, words: ['kg'] },
  { unit: 'ml', words: ['ml'] },
  { unit: 'ml', factor: 1000, words: ['l', 'liter', 'liters', 'litre', 'litres'] },
  { unit: 'шт', words: ['шт', 'штук', 'штука', 'штуки', 'штуку'] },
  { unit: 'пачка', words: ['пачка', 'пачки', 'пачек', 'пачку', 'пач'] },
  { unit: 'упаковка', words: ['упаковка', 'упаковки', 'упаковок', 'упаковку', 'уп', 'упак'] },
  { unit: 'бутылка', words: ['бутылка', 'бутылки', 'бутылок', 'бутылку', 'бут'] },
  { unit: 'банка', words: ['банка', 'банки', 'банок', 'банку'] },
  { unit: 'мешок', words: ['мешок', 'мешка', 'мешков', 'мешки'] },
  { unit: 'рулон', words: ['рулон', 'рулона', 'рулонов', 'рулоны'] },
  { unit: 'стакан', words: ['стакан', 'стакана', 'стаканов', 'стаканы'] },
  { unit: 'ст. л.', words: ['ст л', 'стл', 'столовая ложка', 'столовые ложки', 'столовых ложек'] },
  { unit: 'ч. л.', words: ['ч л', 'чл', 'чайная ложка', 'чайные ложки', 'чайных ложек'] },
  { unit: 'зубчик', words: ['зубчик', 'зубчика', 'зубчиков', 'зубчики', 'зуб'] },
  { unit: 'ломтик', words: ['ломтик', 'ломтика', 'ломтиков', 'ломтики'] },
  { unit: 'порция', words: ['порция', 'порции', 'порций', 'порцию', 'порц'] },
  { unit: 'pcs', words: ['pcs', 'pc', 'piece', 'pieces'] },
  { unit: 'pack', words: ['pack', 'packs', 'pkg'] },
  { unit: 'bottle', words: ['bottle', 'bottles'] },
  { unit: 'can', words: ['can', 'cans'] },
  { unit: 'bag', words: ['bag', 'bags'] },
  { unit: 'roll', words: ['roll', 'rolls'] },
  { unit: 'cup', words: ['cup', 'cups'] },
  { unit: 'portion', words: ['portion', 'portions', 'serving', 'servings'] }
];
const BIG_UNITS: Record<string, string> = { г: 'кг', мл: 'л', g: 'kg', ml: 'L' };

const plainUnit = (unit: string) =>
  unit
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[.\s]+/g, ' ')
    .trim();
const KNOWN_UNITS = new Map(
  UNIT_SPELLINGS.flatMap(({ unit, factor = 1, words }) =>
    words.map((word) => [word, { unit, factor }] as const)
  )
);

const UNIT_CHOICES = {
  ru: [
    ...['г', 'кг', 'мл', 'л', 'шт', 'пачка', 'бутылка', 'банка', 'мешок', 'рулон', 'стакан'],
    ...['ст. л.', 'ч. л.', 'порция', 'по вкусу']
  ],
  en: [
    ...['g', 'kg', 'ml', 'L', 'pcs', 'pack', 'bottle', 'can', 'bag', 'roll', 'cup'],
    ...['tbsp', 'tsp', 'portion', 'to taste']
  ]
};

/** What the unit menu offers besides the unit something already has, in the language of the names. */
export const unitChoices = (names: string) =>
  /[а-яё]/i.test(names) ? UNIT_CHOICES.ru : UNIT_CHOICES.en;

/** Whether amounts in this unit can be added to other spellings of it. */
export const isKnownUnit = (unit: string) => KNOWN_UNITS.has(plainUnit(unit));

/** "To taste" isn't an amount, however many people eat it. */
export const isVagueUnit = (unit: string) =>
  /^(по вкусу|на глаз|ч[уе]ть.?ч[уе]ть|чучуть|немного|щепотка|to taste|a (bit|pinch))$/.test(
    plainUnit(unit)
  );

const isPortionUnit = (unit: string) =>
  ['порция', 'portion'].includes(KNOWN_UNITS.get(plainUnit(unit))?.unit ?? '');

/** A dish counted in something else than portions, such as a batch, may feed several people. */
export const isBatchUnit = (unit: string) => plainUnit(unit) !== '' && !isPortionUnit(unit);

export function formatCount(value: number): string {
  return String(Math.round(value * 100) / 100);
}

type Amounts = Map<string, { unit: string; amount: number }>;

/** A recipe split into portions, such as 83.333 g for one, comes back a bit off its round number. */
function withoutDust(amount: number): number {
  const round = Math.round(amount);
  return Math.abs(amount - round) <= round * 0.002 ? round : amount;
}

/** Amounts per unit as one text, with grams and litres rounded to something you can buy. */
export function formatAmounts(amounts: Amounts): string {
  return [...amounts]
    .filter(([, { amount }]) => amount > 0)
    .map(([key, { unit, amount: exact }]) => {
      const amount = withoutDust(exact);
      if (isVagueUnit(unit)) return unit;
      const big = BIG_UNITS[key];
      if (big && amount >= 1000) return `${formatCount(Math.ceil(amount / 50 - 1e-9) / 20)} ${big}`;
      if (big) return `${formatCount(Math.ceil(amount - 1e-9))} ${key}`;
      return `${formatCount(Math.ceil(amount * 10 - 1e-9) / 10)}${unit ? ` ${unit}` : ''}`;
    })
    .join(' + ');
}

export function formatAmount(amount: number, unit: string): string {
  const amounts: Amounts = new Map();
  addAmount(amounts, amount, unit);
  return formatAmounts(amounts);
}

/** The first spelling someone used is the one that shows. */
function addAmount(amounts: Amounts, amount: number, unit: string) {
  const known = KNOWN_UNITS.get(plainUnit(unit));
  const key = known?.unit ?? plainUnit(unit);
  const before = amounts.get(key);
  amounts.set(key, {
    unit: before?.unit ?? unit.trim(),
    amount: roundPortions((before?.amount ?? 0) + amount * (known?.factor ?? 1))
  });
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

/** Names are the same thing to buy when only their capitals differ. */
const ingredientKey = (name: string) => name.trim().toLowerCase();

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
          each: formatAmount(one, part.unit),
          amount: formatAmount(one * portions, part.unit)
        });
    }
  }
  return [...groups].map(([key, parts]) => {
    const amounts: Amounts = new Map();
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
