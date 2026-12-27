import { refreshAll } from '$app/navigation';
import { tripDays } from '#lib/dates.ts';
import {
  changeMeal,
  everyonesFood,
  isEaten,
  isPlaceable,
  MAX_PORTIONS,
  mealTable,
  moveOne,
  placedFood,
  portionTotals,
  roundPortions,
  shoppingRows,
  tripNeeds,
  trimPlaced,
  waitsForPick,
  type MealSpot,
  type PersonFood,
  type ShoppingRow
} from '#lib/food.ts';
import { postAction, type ActionOutcome } from '#lib/post-action.ts';
import type {
  ConsumptionSlot,
  FoodKind,
  FoodPick,
  Member,
  ShoppingItem,
  ShoppingList,
  ShoppingSubItem
} from '#lib/types.ts';

export type FoodSource = {
  tripStart: string;
  tripNights: number;
  members: Member[];
  currentMemberId: string | null;
  shoppingLists: ShoppingList[];
  consumptionSlots: ConsumptionSlot[];
  foodPicks: FoodPick[];
};

export type ItemPatch = Partial<
  Pick<
    ShoppingItem,
    'title' | 'list_id' | 'owner_id' | 'unit' | 'portions' | 'portion_size' | 'emoji' | 'serves'
  >
> & { sub_items?: Pick<ShoppingSubItem, 'id' | 'title' | 'amount' | 'unit'>[] };

/** Everything on the Food page. Changes show at once and are saved one by one, in order. */
export class FoodPlan {
  lists = $state.raw<ShoppingList[]>([]);
  slots = $state.raw<ConsumptionSlot[]>([]);
  picks = $state.raw<FoodPick[]>([]);
  error = $state('');

  #source: () => FoodSource;
  #queue: Promise<unknown> = Promise.resolve();
  #unsaved = 0;
  #refresh: ReturnType<typeof setTimeout> | undefined;

  constructor(source: () => FoodSource) {
    this.#source = source;
    this.sync();
  }

  members = $derived.by(() => {
    const { members, currentMemberId } = this.#source();
    return [
      ...members.filter((member) => member.id === currentMemberId),
      ...members.filter((member) => member.id !== currentMemberId)
    ];
  });
  me = $derived.by(() => this.#source().currentMemberId);
  days = $derived.by(() => {
    const { tripStart, tripNights } = this.#source();
    return tripDays(tripStart, tripNights);
  });
  items = $derived(
    new Map(this.lists.flatMap((list) => list.items.map((item) => [item.id, item] as const)))
  );
  kinds = $derived(new Map<string, FoodKind>([...this.items].map(([id, item]) => [id, item.kind])));
  table = $derived(mealTable(this.days, this.slots));
  /** Portions one person needs for the whole trip. */
  need = $derived(tripNeeds(this.table));
  food = $derived(
    everyonesFood(
      this.members.map((member) => member.id),
      this.picks,
      this.kinds
    )
  );
  placed = $derived(
    new Map(
      this.food.map((person) => {
        const portions = new Map(
          [...person.portions].filter(([id]) => isPlaceable(this.kinds.get(id) ?? 'other'))
        );
        return [person.memberId, placedFood({ ...person, portions }, this.table)];
      })
    )
  );
  totals = $derived(portionTotals(this.food));
  rows = $derived<ShoppingRow[]>(shoppingRows(this.lists, this.totals));
  openRows = $derived(this.rows.filter((row) => row.state === 'open').length);
  waitsForMe = $derived(waitsForPick(this.me, this.lists, this.picks));
  /** The names of everything, to tell which language the units are in. */
  names = $derived(
    this.lists.flatMap((list) => [list.name, ...list.items.map((item) => item.title)]).join(' ')
  );

  /** Shows what the server has, unless something here is still being saved. */
  sync() {
    const { shoppingLists, consumptionSlots, foodPicks } = this.#source();
    if (this.#unsaved > 0 || this.#refresh !== undefined) return;
    this.lists = shoppingLists;
    this.slots = consumptionSlots;
    this.picks = foodPicks;
  }

  nameOf(memberId: string): string {
    if (memberId === this.me) return 'You';
    return this.member(memberId)?.name ?? '';
  }

  member(memberId: string | null): Member | undefined {
    return this.members.find((member) => member.id === memberId);
  }

  person(memberId: string): PersonFood | undefined {
    return this.food.find((person) => person.memberId === memberId);
  }

  /** What to show for someone. Your own list starts empty, so a guess can't look like your pick. */
  portionsOf(memberId: string, itemId: string): number {
    if (memberId === this.me && this.waitsForMe) return 0;
    return this.person(memberId)?.portions.get(itemId) ?? 0;
  }

  /** What someone picked, without the guess for people who haven't. */
  pickOf(memberId: string, itemId: string): number {
    return (
      this.picks.find((pick) => pick.member_id === memberId && pick.item_id === itemId)?.portions ??
      0
    );
  }

  /** Whether someone's portions of this food are only an average of what others picked. */
  isGuess(memberId: string, itemId: string): boolean {
    return (
      memberId !== this.me &&
      Boolean(this.person(memberId)?.guess) &&
      !this.picks.some((pick) => pick.member_id === memberId && pick.item_id === itemId)
    );
  }

  /** Portions without a meal. A guess has none, because nobody picked it. */
  freeOf(memberId: string, itemId: string): number {
    if (this.person(memberId)?.guess) return 0;
    return this.placed.get(memberId)?.unplaced.get(itemId) ?? 0;
  }

  #save(action: string, fields: Record<string, string>): Promise<ActionOutcome> {
    clearTimeout(this.#refresh);
    this.#refresh = undefined;
    this.#unsaved += 1;
    this.error = '';
    const saved = this.#queue.then(() => postAction(action, fields));
    this.#queue = saved;
    return saved.then((result) => {
      this.#unsaved -= 1;
      if (!result.ok) this.error = result.error;
      if (this.#unsaved === 0)
        this.#refresh = setTimeout(
          () => {
            this.#refresh = undefined;
            void refreshAll();
          },
          result.ok ? 500 : 0
        );
      return result;
    });
  }

  // ---- Picks and meals ---

  setPick(memberId: string, itemId: string, portions: number) {
    const picked = Math.max(0, Math.min(MAX_PORTIONS, roundPortions(portions)));
    this.#writePick(memberId, itemId, picked);
    this.slots = trimPlaced(this.days, this.slots, { itemId, memberId, picked });
    void this.#save('foodPick', {
      item_id: itemId,
      member_id: memberId,
      portions: String(picked)
    });
  }

  #writePick(memberId: string, itemId: string, portions: number) {
    this.picks = [
      ...this.picks.filter((pick) => pick.member_id !== memberId || pick.item_id !== itemId),
      { item_id: itemId, member_id: memberId, portions }
    ];
  }

  /**
   * One portion goes from a meal, or from the food without one, to another meal or out of the
   * table. With `pick`, someone who has no portion left picks one more.
   */
  move(
    memberId: string,
    itemId: string,
    { from, to, pick = false }: { from?: MealSpot; to?: MealSpot; pick?: boolean }
  ) {
    const free = this.freeOf(memberId, itemId);
    if (!from && free <= 0) {
      if (!pick) return;
      this.#writePick(memberId, itemId, this.pickOf(memberId, itemId) + 1);
    }
    this.slots = moveOne(this.days, this.slots, {
      itemId,
      memberId,
      from,
      to,
      amount: !from && free > 0 ? Math.min(1, free) : 1
    });
    void this.#save('placeFood', {
      item_id: itemId,
      member_id: memberId,
      ...(from ? { from_day: from.day, from_meal: from.meal } : {}),
      ...(to ? { to_day: to.day, to_meal: to.meal } : {}),
      pick: String(pick)
    });
  }

  setMeal(spot: MealSpot, change: { on?: boolean; needs?: number }) {
    this.slots = changeMeal(this.days, this.slots, { ...spot, ...change });
    void this.#save('setMeal', {
      ...spot,
      ...(change.on !== undefined ? { on: String(change.on) } : {}),
      ...(change.needs !== undefined ? { needs: String(change.needs) } : {})
    });
  }

  saveNote(entryId: string, note: string) {
    this.slots = this.slots.map((slot) => ({
      ...slot,
      entries: slot.entries.map((entry) => (entry.id === entryId ? { ...entry, note } : entry))
    }));
    void this.#save('consumptionEntryNote', { id: entryId, note });
  }

  // ---- Food and lists ---

  #setItem(itemId: string, change: (item: ShoppingItem) => ShoppingItem) {
    this.lists = this.lists.map((list) =>
      list.items.some((item) => item.id === itemId)
        ? { ...list, items: list.items.map((item) => (item.id === itemId ? change(item) : item)) }
        : list
    );
  }

  /** Adds food and, unless nobody eats it, a portion for the person who added it. */
  async addItem(
    input: { title: string; list_id: string; emoji: string },
    forMember: string | null,
    to?: MealSpot
  ): Promise<string | null> {
    const list = this.lists.find((entry) => entry.id === input.list_id);
    if (!list) return null;
    const result = await this.#save('shoppingItem', { ...input, unit: '' });
    const id = result.ok ? result.data?.id : undefined;
    if (typeof id !== 'string') return null;
    const eaten = isEaten(list.kind);
    const item: ShoppingItem = {
      id,
      list_id: list.id,
      title: input.title,
      amount: eaten ? 0 : 1,
      unit: '',
      portions: eaten ? 0 : 1,
      portion_size: 1,
      owner_id: null,
      kind: list.kind,
      emoji: input.emoji,
      serves: 1,
      batch: false,
      bought: false,
      skipped: false,
      bought_by: null,
      sub_items: []
    };
    this.lists = this.lists.map((entry) =>
      entry.id === list.id ? { ...entry, items: [...entry.items, item] } : entry
    );
    if (eaten && forMember) {
      if (to) this.move(forMember, id, { to, pick: true });
      else this.setPick(forMember, id, 1);
    }
    return id;
  }

  saveItem(itemId: string, patch: ItemPatch) {
    const before = this.items.get(itemId);
    if (!before) return;
    const { sub_items: ingredients, ...rest } = patch;
    const old = new Map(before.sub_items.map((sub) => [sub.id, sub]));
    const item: ShoppingItem = {
      ...before,
      ...rest,
      batch: before.batch && rest.serves === undefined,
      sub_items:
        ingredients?.map((sub) => ({
          item_id: itemId,
          bought: false,
          skipped: false,
          bought_by: null,
          ...old.get(sub.id),
          ...sub
        })) ?? before.sub_items
    };
    item.amount = roundPortions(item.portions * item.portion_size);
    if (item.list_id === before.list_id) this.#setItem(itemId, () => item);
    else {
      const kind = this.lists.find((list) => list.id === item.list_id)?.kind ?? item.kind;
      this.lists = this.lists.map((list) => ({
        ...list,
        items: [
          ...list.items.filter((entry) => entry.id !== itemId),
          ...(list.id === item.list_id ? [{ ...item, kind }] : [])
        ]
      }));
    }
    const fields: Record<string, string> = {
      id: itemId,
      list_id: item.list_id,
      title: item.title,
      unit: item.unit
    };
    for (const [key, value] of Object.entries(rest)) fields[key] = String(value ?? '');
    if (ingredients) fields.sub_items = JSON.stringify(ingredients);
    void this.#save('shoppingItem', fields);
  }

  removeItem(itemId: string) {
    this.lists = this.lists.map((list) => ({
      ...list,
      items: list.items.filter((item) => item.id !== itemId)
    }));
    void this.#save('deleteShoppingItem', { id: itemId });
  }

  async addList(name: string, kind: FoodKind): Promise<string | null> {
    const result = await this.#save('shoppingList', { name, kind });
    const id = result.ok ? result.data?.id : undefined;
    if (typeof id !== 'string') return null;
    this.lists = [
      ...this.lists,
      { id, trip_id: '', name, kind, kind_set: true, is_food: isEaten(kind), items: [] }
    ];
    return id;
  }

  saveList(listId: string, { name, kind }: { name: string; kind: FoodKind }) {
    this.lists = this.lists.map((list) =>
      list.id === listId
        ? {
            ...list,
            name,
            kind,
            kind_set: true,
            is_food: isEaten(kind),
            items: list.items.map((item) => ({ ...item, kind }))
          }
        : list
    );
    return this.#save('shoppingList', { id: listId, name, kind });
  }

  removeList(listId: string) {
    this.lists = this.lists.filter((list) => list.id !== listId);
    void this.#save('deleteShoppingList', { id: listId });
  }

  crossOff(row: ShoppingRow, state: ShoppingRow['state']) {
    const whole = new Set(row.uses.filter((use) => !use.subId).map((use) => use.itemId));
    const parts = new Set(row.uses.flatMap((use) => (use.subId ? [use.subId] : [])));
    const crossed = {
      bought: state === 'bought',
      skipped: state === 'skipped',
      bought_by: state === 'open' ? null : this.me
    };
    this.lists = this.lists.map((list) => ({
      ...list,
      items: list.items.map((item) => ({
        ...item,
        ...(whole.has(item.id) ? crossed : {}),
        sub_items: item.sub_items.map((sub) => (parts.has(sub.id) ? { ...sub, ...crossed } : sub))
      }))
    }));
    void this.#save('crossOff', {
      item_ids: JSON.stringify([...whole]),
      sub_ids: JSON.stringify([...parts]),
      state
    });
  }
}
