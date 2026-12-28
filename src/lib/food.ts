import type {
  ConsumptionSlot,
  FoodKind,
  FoodPick,
  PlateSize,
  SavedPlate,
  ShoppingItem,
  ShoppingList
} from './types.ts';

export const FOOD_KINDS = ['meal', 'snack', 'food', 'drink', 'other'] as const satisfies FoodKind[];
export const KIND_TITLES: Record<FoodKind, string> = {
  meal: 'Meal',
  snack: 'Snack',
  food: 'Food to buy',
  drink: 'Drink',
  other: 'Just buy'
};

/** Only stops typing mistakes: nobody should ever meet it. */
export const MAX_PORTIONS = 100_000;

export function roundPortions(value: number): number {
  return Math.round(value * 1000) / 1000;
}

// ---- Kinds -------------------------------------------------------------------------------------

/** Matches at the start of a word only, so "фета" isn't found in "конфета". */
const wordStart = ({ source }: RegExp) => new RegExp(`(?:^|[^\\p{L}])(?:${source})`, 'iu');

const DRINK_WORDS = wordStart(
  /напит|алко|безалко|вино(\s|$)|пиво|чай|кофе|сок[иа]?(\s|$)|drink|wine|beer|juice|coffee|alcohol/
);
const SNACK_WORDS = wordStart(
  /закус|снек|снэк|перекус|сладк|сладос|десерт|печень|snack|sweet|dessert|cand(y|ies)|crisps/
);

/**
 * What everything in a list was before items had a kind of their own. Older lists of food only
 * have a name to go by.
 */
export function listKind(stored: string, isFood: boolean, name: string): FoodKind {
  if ((FOOD_KINDS as readonly string[]).includes(stored)) return stored as FoodKind;
  if (!isFood) return 'other';
  if (DRINK_WORDS.test(name)) return 'drink';
  if (SNACK_WORDS.test(name)) return 'snack';
  return 'meal';
}

export function parseFoodKind(value: unknown): FoodKind {
  const kind = String(value ?? '').trim();
  if (!(FOOD_KINDS as readonly string[]).includes(kind)) throw new Error('Choose what it is.');
  return kind as FoodKind;
}

/** Food picked in portions. Everything else is bought in the amount on the item itself. */
export const isEaten = (kind: FoodKind) => kind === 'meal' || kind === 'snack' || kind === 'drink';

/** Food that can go to a meal of a day or Anytime. */
export const isPlaceable = (kind: FoodKind) =>
  kind === 'meal' || kind === 'snack' || kind === 'food' || (DRINKS_IN_TABLE && kind === 'drink');

/** Items picked with + / - portions (everything except Not Pickable "Just buy"). */
export const isPickable = (kind: FoodKind) => isPlaceable(kind) || isEaten(kind);

export const foodImageUrl = (tripId: string, imageId: string | null | undefined) =>
  imageId ? `/trip/${tripId}/food-image/${imageId}` : '';

// ---- Emojis ------------------------------------------------------------------------------------

const split = (row: string) => row.split(' ');
/** The same for all food: people choose, nothing is suggested. Any other emoji can be pasted. */
export const EMOJI_CHOICES = [
  ...split('🍎 🍏 🍐 🍊 🍋 🍋‍🟩 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝'),
  ...split('🍅 🍆 🥑 🥦 🥬 🥒 🌶️ 🫑 🌽 🥕 🫒 🧄 🧅 🥔 🍠 🫚 🫛 🍄 🥜 🌰 🫘'),
  ...split('🥐 🥯 🍞 🥖 🥨 🧀 🥚 🍳 🧈 🥞 🧇 🥓 🥩 🍗 🍖 🌭 🍔 🍟 🍕 🫓 🥪 🥙 🧆 🌮 🌯 🫔'),
  ...split('🥗 🥘 🫕 🥫 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🦪 🍤 🍙 🍚 🍘 🍥 🥠 🥮 🍢 🍡 🦀 🦞 🦐 🦑 🐟'),
  ...split('🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🍯 🥣 🥛 🧂'),
  ...split('☕ 🫖 🍵 🧃 🥤 🧋 💧 🍶 🍺 🍻 🥂 🍷 🥃 🍸 🍹 🧉 🍾 🧊'),
  ...split('🍽️ 🥄 🔪 🧻 🧼 🧽 🧴 🪥 🧹 🧺 🗑️ 🔋 💡 🕯️ 🔥 🪵 💊 🩹 🎁 🎆 🎇 🐱 🐶 🛒 📦')
];

/** The emojis in a text. Flags, skin tones and joined ones are one each. */
export function emojisIn(text: string): string[] {
  return [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)]
    .map(({ segment }) => segment)
    .filter((part) =>
      /^(?![©®™])(\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[0-9#*]\ufe0f?\u20e3)/u.test(
        part
      )
    );
}

/** One emoji, or nothing when there's no text. */
export function parseEmoji(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const [emoji] = emojisIn(text);
  if (emoji !== text) throw new Error('Use one emoji, without other text.');
  return emoji;
}

/** A name and the one emoji that someone wrote before or after it, or null when there is none. */
export function splitEmoji(title: string): { emoji: string; title: string } | null {
  const text = title.trim();
  const [emoji, ...others] = emojisIn(text);
  if (!emoji || others.length) return null;
  const name = text.startsWith(emoji)
    ? text.slice(emoji.length)
    : text.endsWith(emoji)
      ? text.slice(0, -emoji.length)
      : '';
  return name.trim() ? { emoji, title: name.trim() } : null;
}

/** Stands for food without an emoji: the first letters of two words, or two of the only one. */
export function foodLetters(title: string): string {
  const words = title.match(/[\p{L}\p{N}]+/gu) ?? [];
  const second = words.slice(1).find((word) => word.length > 2);
  const [first = '?'] = words;
  return second
    ? ([...first][0] + [...second][0]).toUpperCase()
    : [...first][0].toUpperCase() + ([...first][1] ?? '').toLowerCase();
}

// ---- Meals of the trip -------------------------------------------------------------------------

/**
 * Whether drinks have a column in the table. Without it everyone only picks how much they drink,
 * and what is already planned for a day stays in the database.
 */
export const DRINKS_IN_TABLE: boolean = false;

export const KIND_NOTES: Record<FoodKind, string> = {
  meal: 'Counts as portions',
  snack: 'In the table, picked in portions',
  food: 'In the table, bought in one amount',
  drink: DRINKS_IN_TABLE ? 'In the table, but not counted' : 'Only picked, not in the table',
  other: 'Only on the shopping list'
};

export type MealKey = 'breakfast' | 'lunch' | 'dinner' | 'snacks' | 'drinks';
const ALL_MEALS: { key: MealKey; title: string }[] = [
  { key: 'breakfast', title: 'Breakfast' },
  { key: 'lunch', title: 'Lunch' },
  { key: 'dinner', title: 'Dinner' },
  { key: 'snacks', title: 'Snacks' },
  { key: 'drinks', title: 'Drinks' }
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

type SlotLike = { day: string; title: string; off: boolean };
export type Meal<Slot extends SlotLike = ConsumptionSlot> = {
  day: string;
  key: MealKey;
  /** Turned off for everyone. */
  on: boolean;
  slots: Slot[];
};

/**
 * The meals of every day. A trip nobody has planned yet has all of them. Snacks and drinks
 * come with any day that has a meal, until someone turns them off.
 */
export function mealTable<Slot extends SlotLike>(days: string[], slots: Slot[]): Meal<Slot>[][] {
  return days.map((day) => {
    const onDay = slots.filter((slot) => slot.day === day);
    const row = MEALS.map(({ key, title }) => {
      const own = onDay
        .filter((slot) => mealFor(slot.title) === key)
        .sort((a, b) => Number(b.title === title) - Number(a.title === title));
      return {
        day,
        key,
        on: slots.length === 0 || own.some((slot) => !slot.off),
        slots: own
      };
    });
    const eats = row.some((meal) => meal.on && !EXTRAS.includes(meal.key));
    for (const meal of row)
      if (eats && !meal.slots.length && EXTRAS.includes(meal.key)) meal.on = true;
    return row;
  });
}

/** The numbers below a bar that has room for `most` portions: five steps or less. */
export function barScale(most: number): number[] {
  let step = 1;
  for (let next = 0; most / step > 5; next += 1) step *= next % 3 === 1 ? 2.5 : 2;
  return Array.from({ length: Math.ceil(most / step) + 1 }, (_, index) => index * step);
}

// ---- Who eats what -----------------------------------------------------------------------------

export type PersonFood = {
  memberId: string;
  portions: Map<string, number>;
};

/** Everyone's portions of each food. Someone who hasn't picked has none. */
export function everyonesFood(
  memberIds: string[],
  picks: FoodPick[],
  kinds: Map<string, FoodKind>
): PersonFood[] {
  const food = new Map(memberIds.map((id) => [id, new Map<string, number>()]));
  for (const pick of picks)
    if (pick.portions > 0 && isEaten(kinds.get(pick.item_id) ?? 'other'))
      food.get(pick.member_id)?.set(pick.item_id, pick.portions);
  return [...food].map(([memberId, portions]) => ({ memberId, portions }));
}

/** Someone on the trip who hasn't picked any food yet, while there is something to pick. */
export function waitsForPick(
  memberId: string | null | undefined,
  lists: ShoppingList[],
  picks: FoodPick[]
): boolean {
  const eaten = new Set(
    lists.flatMap((list) => list.items.filter((item) => isEaten(item.kind)).map(({ id }) => id))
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

/** Where one person's portions are. Anything that isn't in a meal of the table is `unplaced`. */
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
  for (const meal of table.flat()) {
    if (!meal.on) continue;
    for (const entry of meal.slots.flatMap((slot) => slot.entries))
      take(
        meal,
        entry.item_id,
        entry.portions.find((portion) => portion.member_id === food.memberId)?.portions ?? 0
      );
  }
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

/** The table after one person's portions in one meal were set to `portions` (0 removes it). */
export function setCellPortion(
  days: string[],
  before: ConsumptionSlot[],
  change: { itemId: string; memberId: string; spot: MealSpot; portions: number }
): { slots: ConsumptionSlot[]; delta: number } {
  const slots = filledSlots(days, before);
  const matching = slots.filter(
    (slot) => slot.day === change.spot.day && !slot.off && mealFor(slot.title) === change.spot.meal
  );
  if (!matching.length) return { slots: before, delta: 0 };
  const current = roundPortions(
    matching.reduce(
      (sum, slot) =>
        sum +
        (slot.entries
          .find(({ item_id }) => item_id === change.itemId)
          ?.portions.find(({ member_id }) => member_id === change.memberId)?.portions ?? 0),
      0
    )
  );
  const target = Math.max(0, Math.min(MAX_PORTIONS, roundPortions(change.portions)));
  const delta = roundPortions(target - current);
  if (delta === 0) return { slots: before, delta: 0 };
  const next =
    delta > 0
      ? moveOne(days, slots, {
          itemId: change.itemId,
          memberId: change.memberId,
          to: change.spot,
          amount: delta
        })
      : moveOne(days, slots, {
          itemId: change.itemId,
          memberId: change.memberId,
          from: change.spot,
          amount: -delta
        });
  return { slots: next, delta };
}

/** The table after a meal was turned on or off. */
export function changeMeal(
  days: string[],
  before: ConsumptionSlot[],
  { day, meal, on }: MealSpot & { on: boolean }
): ConsumptionSlot[] {
  const slots = filledSlots(days, before);
  if (on && !slots.some((slot) => slot.day === day && mealFor(slot.title) === meal))
    slots.push({
      id: `new-${day}-${meal}`,
      trip_id: '',
      day,
      title: MEALS.find(({ key }) => key === meal)!.title,
      time: '',
      off: false,
      entries: []
    });
  return slots.map((slot) =>
    slot.day !== day || mealFor(slot.title) !== meal ? slot : { ...slot, off: !on }
  );
}

// ---- Shopping list -----------------------------------------------------------------------------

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

/** Grams, in the language of the names. */
export const gramUnit = (names: string) => unitChoices(names)[0];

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

/** An amount to check a sum with, where a third of an egg must not look like a whole one. */
const formatExact = (amount: number) =>
  amount < 1 ? String(roundPortions(amount)) : formatCount(amount);

/**
 * Amounts per unit as one text, with grams and litres rounded up to something you can buy unless
 * they have to be exact.
 */
export function formatAmounts(amounts: Amounts, exactly = false): string {
  return [...amounts]
    .filter(([, { amount }]) => amount > 0)
    .map(([key, { unit, amount: exact }]) => {
      const amount = withoutDust(exact);
      if (isVagueUnit(unit)) return unit;
      const big = BIG_UNITS[key];
      if (exactly) {
        if (big && amount >= 1000) return `${formatExact(amount / 1000)} ${big}`;
        return [formatExact(amount), big ? key : unit].join(' ').trim();
      }
      if (big && amount >= 1000) return `${formatCount(Math.ceil(amount / 50 - 1e-9) / 20)} ${big}`;
      if (big) return `${formatCount(Math.ceil(amount - 1e-9))} ${key}`;
      return `${formatCount(Math.ceil(amount * 10 - 1e-9) / 10)}${unit ? ` ${unit}` : ''}`;
    })
    .join(' + ');
}

export function formatAmount(amount: number, unit: string, exactly = false): string {
  const amounts: Amounts = new Map();
  addAmount(amounts, amount, unit);
  return formatAmounts(amounts, exactly);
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
  /** How much one portion takes. Like the amount, it isn't rounded up. */
  each: string;
  amount: string;
};
export type ShoppingRow = {
  key: string;
  name: string;
  /** Rounded up to something you can buy. */
  amount: string;
  /** What the uses add up to before that. */
  sum: string;
  state: 'open' | 'bought' | 'skipped';
  /** Who crossed it off. */
  by: string[];
  uses: ShoppingUse[];
};

/** Names are the same thing to buy when only their capitals differ. */
const ingredientKey = (name: string) => name.trim().toLowerCase();

const searchWords = (text: string) =>
  text.toLowerCase().replaceAll('ё', 'е').split(/\s+/).filter(Boolean);

/** Rows with all the words in their name. When there are none, what is bought for such food. */
export function searchRows(rows: ShoppingRow[], text: string): ShoppingRow[] {
  const words = searchWords(text);
  const fits = (name: string) => {
    const inName = searchWords(name).join(' ');
    return words.every((word) => inName.includes(word));
  };
  const named = rows.filter((row) => fits(row.name));
  return named.length ? named : rows.filter((row) => row.uses.some((use) => fits(use.title)));
}

export function perPortion(item: ShoppingItem, amount: number): number {
  return amount / (item.serves > 0 ? item.serves : 1);
}

// ---- How big a portion is ----------------------------------------------------------------------

/**
 * `upTo` is the most grams one portion of this size has, and `about` what it usually has. A recipe
 * never gets `none`.
 */
export const PLATES: {
  size: PlateSize;
  title: string;
  weight: string;
  upTo: number;
  about: number;
}[] = [
  { size: 'bite', title: 'Bite', weight: 'up to 75', upTo: 75, about: 50 },
  { size: 'small', title: 'Small', weight: '≈ 100', upTo: 150, about: 100 },
  { size: 'normal', title: 'Normal', weight: '≈ 200', upTo: 299, about: 200 },
  { size: 'big', title: 'Big', weight: '300+', upTo: Infinity, about: 300 },
  { size: 'none', title: 'No size', weight: '', upTo: Infinity, about: 0 }
];

export function parsePlate(value: unknown): SavedPlate {
  const text = String(value ?? '').trim();
  if (text === '' || text === 'unset') return text;
  const plate = PLATES.find(({ size }) => size === text);
  if (!plate) throw new Error('Choose how big a portion is.');
  return plate.size;
}

/** Only portioned meals and snacks are served on a plate. */
export const hasPlate = (kind: FoodKind) => kind === 'meal' || kind === 'snack';

/**
 * What the recipe of one portion weighs. A piece or a pack can weigh anything, so with one of
 * those it is only the least it can be, and not `sure`.
 */
function weigh(item: ShoppingItem): { grams: number; sure: boolean } {
  const parts = item.sub_items.length
    ? item.sub_items.map(({ amount, unit }) => ({ amount: perPortion(item, amount), unit }))
    : [{ amount: item.portion_size, unit: item.unit }];
  let grams = 0;
  let sure = true;
  for (const { amount, unit } of parts) {
    if (isVagueUnit(unit)) continue;
    const known = KNOWN_UNITS.get(plainUnit(unit));
    if (known && known.unit in BIG_UNITS) grams += amount * known.factor;
    else sure = false;
  }
  return { grams, sure };
}

/** The size of a recipe. One that isn't sure only has a size when it is already big. */
function recipePlate(item: ShoppingItem): PlateSize | '' {
  const { grams, sure } = weigh(item);
  if (item.batch || grams <= 0) return '';
  const { size } = PLATES.find(({ upTo }) => Math.round(grams) <= upTo)!;
  return sure || size === 'big' ? size : '';
}

/** The size someone chose, or the one the recipe adds up to unless someone took it away. */
export function plateOf(item: ShoppingItem): PlateSize | '' {
  if (!hasPlate(item.kind) || item.plate === 'unset') return '';
  return item.plate || recipePlate(item);
}

/** What to save after a tap on a size. A tap on the chosen one takes it away. */
export function tapPlate(item: ShoppingItem, size: PlateSize): SavedPlate {
  const recipe = recipePlate(item);
  if (plateOf(item) === size) return recipe ? 'unset' : '';
  return size === recipe ? '' : size;
}

/**
 * About how many grams one portion has, or null when nobody has said how big it is. The recipe
 * knows better than the size, unless someone chose another size for it.
 */
export function portionGrams(item: ShoppingItem): number | null {
  const plate = plateOf(item);
  if (!plate) return null;
  if (plate === recipePlate(item)) return weigh(item).grams;
  return PLATES.find(({ size }) => size === plate)!.about;
}

/** Grams of the meals someone picked. `more` when some of them have no size to count. */
export function mealGrams(
  portions: Map<string, number>,
  items: Map<string, ShoppingItem>
): { grams: number; more: boolean } {
  let grams = 0;
  let more = false;
  for (const [itemId, count] of portions) {
    const item = items.get(itemId);
    if (item?.kind !== 'meal' || count <= 0) continue;
    const each = portionGrams(item);
    if (each === null) more = true;
    else grams += each * count;
  }
  return { grams, more };
}

/**
 * Calories of 100 g. Soup has fewer and pelmeni have more, but several meals together are nearly
 * always in between.
 */
export const MEAL_KCAL = { low: 100, high: 250 };

/** Two digits are enough for something this rough. */
const roughly = (value: number) => {
  const step = 10 ** Math.max(1, Math.floor(Math.log10(value)) - 1);
  return (Math.round(value / step) * step).toLocaleString('en');
};

/** Such as "≈ 2.4 kg · 2,400–6,000 kcal", or nothing when no meal has a size. */
export function describeMeals({ grams, more }: { grams: number; more: boolean }): string {
  if (grams <= 0) return '';
  const tens = Math.max(10, Math.round(grams / 10) * 10);
  const plus = more ? '+' : '';
  const weight = tens < 1000 ? `${tens} g` : `${Math.round(grams / 100) / 10} kg`;
  const low = roughly((grams / 100) * MEAL_KCAL.low);
  const high = roughly((grams / 100) * MEAL_KCAL.high);
  return `≈ ${weight}${plus} · ${low}–${high}${plus} kcal`;
}

/** The sizes with the meals that have them, those people want most first. */
export function portionSizes(lists: ShoppingList[], totals: Map<string, number>) {
  const meals = lists
    .flatMap((list) => list.items)
    .filter((item) => item.kind === 'meal')
    .sort((a, b) => (totals.get(b.id) ?? 0) - (totals.get(a.id) ?? 0));
  return PLATES.filter(({ size }) => size !== 'none').map((plate) => ({
    ...plate,
    dishes: meals.filter((item) => plateOf(item) === plate.size)
  }));
}

/** Meals people picked while nobody has said how big a portion is. */
export function mealsWithoutSize(
  lists: ShoppingList[],
  totals: Map<string, number>
): ShoppingItem[] {
  return lists
    .flatMap((list) => list.items)
    .filter((item) => item.kind === 'meal' && !plateOf(item) && (totals.get(item.id) ?? 0) > 0);
}

// ---- Rows of the shopping list -----------------------------------------------------------------

const byName = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });

/**
 * One row per ingredient, from A to Z, however many foods use it. Food without ingredients is
 * bought as it is.
 */
export function shoppingRows(lists: ShoppingList[], totals: Map<string, number>): ShoppingRow[] {
  type Part = ShoppingUse & {
    name: string;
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
          portions,
          raw: one * portions,
          each: formatAmount(one, part.unit, true),
          amount: formatAmount(one * portions, part.unit, true)
        });
    }
  }
  const rows = [...groups].map(([key, parts]) => {
    const amounts: Amounts = new Map();
    for (const part of parts) addAmount(amounts, part.raw, part.unit);
    const crossed = parts.every((part) => part.bought || part.skipped);
    return {
      key,
      name: parts[0].name,
      amount: formatAmounts(amounts),
      sum: formatAmounts(amounts, true),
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
  // What is crossed off goes below what is still to buy.
  return rows.sort(
    (a, b) =>
      Number(a.state !== 'open') - Number(b.state !== 'open') || byName.compare(a.key, b.key)
  );
}

/** The row that shows best how the list is made: something that several dishes need. */
export function exampleRow(
  rows: ShoppingRow[],
  isPicked: (itemId: string) => boolean
): ShoppingRow | null {
  const score = ({ uses, amount }: ShoppingRow) =>
    (uses.length > 1 ? 4 : 0) + (amount.includes(' + ') ? 0 : 2) + (uses.length === 2 ? 1 : 0);
  return (
    rows
      .filter(
        ({ uses }) =>
          uses.some(({ itemId }) => isPicked(itemId)) &&
          // "To taste" adds up to nothing.
          uses.every(({ amount }) => /^\d/.test(amount))
      )
      .sort((a, b) => score(b) - score(a))[0] ?? null
  );
}
