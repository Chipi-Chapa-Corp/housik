import { refreshAll } from '$app/navigation';
import { tripDays } from '#lib/dates.ts';
import {
  changeMeal,
  everyonesFood,
  isEaten,
  isPickable,
  isPlaceable,
  MAX_PORTIONS,
  mealTable,
  moveOne,
  placedFood,
  portionTotals,
  roundPortions,
  setCellPortion as applyCellPortion,
  shoppingRows,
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
    | 'title'
    | 'list_id'
    | 'owner_id'
    | 'unit'
    | 'portions'
    | 'portion_size'
    | 'kind'
    | 'emoji'
    | 'plate'
    | 'serves'
  >
> & { sub_items?: Pick<ShoppingSubItem, 'id' | 'title' | 'amount' | 'unit'>[] };

const EMPTY_MEMBERS = new Set<string>();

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
  food = $derived(
    everyonesFood(
      this.members.map((member) => member.id),
      this.picks,
      this.kinds
    )
  );
  placed = $derived.by(() => {
    const byMember = new Map(this.members.map((member) => [member.id, new Map<string, number>()]));
    for (const pick of this.picks)
      if (pick.portions > 0 && isPlaceable(this.kinds.get(pick.item_id) ?? 'other'))
        byMember.get(pick.member_id)?.set(pick.item_id, pick.portions);
    return new Map(
      [...byMember].map(([memberId, portions]) => [
        memberId,
        placedFood({ memberId, portions }, this.table)
      ])
    );
  });
  totals = $derived(portionTotals(this.food));
  rows = $derived<ShoppingRow[]>(shoppingRows(this.lists, this.totals));
  openRows = $derived(this.rows.filter((row) => row.state === 'open').length);
  /** The names of everything, to tell which language the units are in. */
  names = $derived(
    this.lists.flatMap((list) => [list.name, ...list.items.map((item) => item.title)]).join(' ')
  );

  memberById = $derived(new Map(this.members.map((member) => [member.id, member])));
  personById = $derived(new Map(this.food.map((person) => [person.memberId, person])));
  picksByMember = $derived.by(() => {
    const map = new Map<string, Map<string, number>>();
    for (const pick of this.picks) {
      if (pick.portions <= 0) continue;
      let own = map.get(pick.member_id);
      if (!own) {
        own = new Map();
        map.set(pick.member_id, own);
      }
      own.set(pick.item_id, pick.portions);
    }
    return map;
  });
  pickTotalsAll = $derived.by(() => {
    const map = new Map<string, number>();
    for (const pick of this.picks) {
      if (pick.portions <= 0) continue;
      map.set(pick.item_id, roundPortions((map.get(pick.item_id) ?? 0) + pick.portions));
    }
    return map;
  });
  wantedByItem = $derived.by(() => {
    const map = new Map<string, Set<string>>();
    for (const pick of this.picks) {
      if (pick.portions <= 0) continue;
      let set = map.get(pick.item_id);
      if (!set) {
        set = new Set();
        map.set(pick.item_id, set);
      }
      set.add(pick.member_id);
    }
    return map;
  });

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
    return memberId ? this.memberById.get(memberId) : undefined;
  }

  person(memberId: string): PersonFood | undefined {
    return this.personById.get(memberId);
  }

  portionsOf(memberId: string, itemId: string): number {
    return this.picksByMember.get(memberId)?.get(itemId) ?? 0;
  }

  totalPickedOf(itemId: string): number {
    return this.pickTotalsAll.get(itemId) ?? 0;
  }

  /** Adds or removes 1 portion on a tile (+ adds to Anytime, - removes from Anytime first). */
  stepTile(memberId: string, itemId: string, delta: number) {
    const kind = this.kinds.get(itemId) ?? 'other';
    if (!isPickable(kind)) return;
    if (isPlaceable(kind)) {
      const free = this.freeOf(memberId, itemId);
      if (delta > 0 || free > 0) {
        this.setCellPortion(memberId, itemId, null, Math.max(0, roundPortions(free + delta)));
        return;
      }
    }
    const current = this.portionsOf(memberId, itemId);
    this.setPick(memberId, itemId, Math.max(0, roundPortions(current + delta)));
  }

  /** Who said they want something, also when it is just bought and has no portions. */
  wantedBy(itemId: string): Set<string> {
    return this.wantedByItem.get(itemId) ?? EMPTY_MEMBERS;
  }

  /** Someone who still has to pick. Nothing is bought for them until then. */
  waits(memberId: string): boolean {
    return waitsForPick(memberId, this.lists, this.picks);
  }

  /** Portions in Anytime (not tied to a specific meal). */
  freeOf(memberId: string, itemId: string): number {
    return this.placed.get(memberId)?.unplaced.get(itemId) ?? 0;
  }

  /** One person's portions in a specific meal cell, or in Anytime when `spot` is null. */
  cellPortions(memberId: string, itemId: string, spot: MealSpot | null): number {
    if (!spot) return this.freeOf(memberId, itemId);
    const placed = this.placed.get(memberId)?.placed ?? [];
    return (
      placed.find(
        (entry) => entry.day === spot.day && entry.meal === spot.meal && entry.itemId === itemId
      )?.portions ?? 0
    );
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
      ...(portions > 0 ? [{ item_id: itemId, member_id: memberId, portions }] : [])
    ];
  }

  /**
   * Sets one person's portions in a specific meal (or Anytime when `spot` is null), keeping their
   * total pick synced with the list below so removing from a cell removes it completely.
   */
  setCellPortion(memberId: string, itemId: string, spot: MealSpot | null, portions: number) {
    const next = Math.max(0, Math.min(MAX_PORTIONS, roundPortions(portions)));
    if (!spot) {
      const placedTotal = roundPortions(
        (this.placed.get(memberId)?.placed ?? [])
          .filter((entry) => entry.itemId === itemId)
          .reduce((sum, entry) => sum + entry.portions, 0)
      );
      this.#writePick(memberId, itemId, roundPortions(placedTotal + next));
      void this.#save('setAnytimePortions', {
        item_id: itemId,
        member_id: memberId,
        portions: String(next)
      });
      return;
    }
    const { slots, delta } = applyCellPortion(this.days, this.slots, {
      itemId,
      memberId,
      spot,
      portions: next
    });
    if (delta === 0) return;
    this.slots = slots;
    const before =
      this.picks.find((pick) => pick.member_id === memberId && pick.item_id === itemId)?.portions ??
      0;
    this.#writePick(memberId, itemId, Math.max(0, roundPortions(before + delta)));
    void this.#save('setMealPortions', {
      item_id: itemId,
      member_id: memberId,
      day: spot.day,
      meal: spot.meal,
      portions: String(next)
    });
  }

  /**
   * One portion goes from a meal, or from the food without one, to another meal or out of the
   * table. With `pick`, someone who has no portion left picks one more.
   */
  move(
    memberId: string,
    itemId: string,
    {
      from,
      to,
      portions,
      pick = false
    }: { from?: MealSpot; to?: MealSpot; portions?: number; pick?: boolean }
  ) {
    const free = this.freeOf(memberId, itemId);
    const amount = portions ?? (!from && free > 0 ? Math.min(1, free) : 1);
    if (!from && amount > free) {
      if (!pick) return;
      const more = roundPortions(amount - free);
      const before =
        this.picks.find((entry) => entry.member_id === memberId && entry.item_id === itemId)
          ?.portions ?? 0;
      this.#writePick(memberId, itemId, roundPortions(before + more));
    }
    this.slots = moveOne(this.days, this.slots, {
      itemId,
      memberId,
      from,
      to,
      amount
    });
    void this.#save('placeFood', {
      item_id: itemId,
      member_id: memberId,
      ...(from ? { from_day: from.day, from_meal: from.meal } : {}),
      ...(to ? { to_day: to.day, to_meal: to.meal } : {}),
      ...(portions !== undefined ? { portions: String(portions) } : {}),
      pick: String(pick)
    });
  }

  setMeal(spot: MealSpot, on: boolean) {
    this.slots = changeMeal(this.days, this.slots, { ...spot, on });
    void this.#save('setMeal', { ...spot, on: String(on) });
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
    input: { title: string; list_id: string; kind: FoodKind; emoji: string },
    forMember: string | null,
    to?: MealSpot | 'anytime'
  ): Promise<string | null> {
    const list = this.lists.find((entry) => entry.id === input.list_id);
    if (!list) return null;
    const result = await this.#save('shoppingItem', { ...input, unit: '' });
    const id = result.ok ? result.data?.id : undefined;
    if (typeof id !== 'string') return null;
    const eaten = isEaten(input.kind);
    const item: ShoppingItem = {
      id,
      list_id: list.id,
      title: input.title,
      amount: eaten ? 0 : 1,
      unit: '',
      portions: eaten ? 0 : 1,
      portion_size: 1,
      owner_id: null,
      kind: input.kind,
      emoji: input.emoji,
      image: '',
      plate: '',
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
    if (forMember) {
      if (to === 'anytime' && isPlaceable(input.kind)) this.setCellPortion(forMember, id, null, 1);
      else if (to && to !== 'anytime' && isPlaceable(input.kind))
        this.setCellPortion(forMember, id, to, 1);
      else if (eaten) this.setPick(forMember, id, 1);
    }
    return id;
  }

  setItemImage(itemId: string, image: string) {
    this.#setItem(itemId, (item) => ({ ...item, image }));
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
    // What is just bought has the ingredients as they are written, like on the server.
    if (!isEaten(item.kind) && item.sub_items.length) {
      if (before.sub_items.length) item.portions = item.serves;
      else item.serves = item.portions;
    }
    item.amount = roundPortions(item.portions * item.portion_size);
    if (item.list_id === before.list_id) this.#setItem(itemId, () => item);
    else {
      this.lists = this.lists.map((list) => ({
        ...list,
        items: [
          ...list.items.filter((entry) => entry.id !== itemId),
          ...(list.id === item.list_id ? [item] : [])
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

  async addList(name: string): Promise<string | null> {
    const result = await this.#save('shoppingList', { name });
    const id = result.ok ? result.data?.id : undefined;
    if (typeof id !== 'string') return null;
    this.lists = [...this.lists, { id, trip_id: '', name, items: [] }];
    return id;
  }

  renameList(listId: string, name: string) {
    this.lists = this.lists.map((list) => (list.id === listId ? { ...list, name } : list));
    return this.#save('shoppingList', { id: listId, name });
  }

  removeList(listId: string) {
    this.lists = this.lists.filter((list) => list.id !== listId);
    void this.#save('deleteShoppingList', { id: listId });
  }

  /** Puts a list at another place among the lists. */
  moveList(listId: string, to: number) {
    const from = this.lists.findIndex((list) => list.id === listId);
    if (from < 0 || to < 0 || to >= this.lists.length || to === from) return;
    const lists = [...this.lists];
    lists.splice(to, 0, ...lists.splice(from, 1));
    this.lists = lists;
    void this.#save('reorderShoppingLists', { ids: JSON.stringify(lists.map((list) => list.id)) });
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
