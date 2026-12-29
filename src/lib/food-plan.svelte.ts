import { refreshAll } from '$app/navigation';
import { tripDays } from '#lib/dates.ts';
import {
  changeMeal,
  everyonesFood,
  isInTable,
  isPickable,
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
  ShoppingRowSection,
  ShoppingSection,
  ShoppingSubItem
} from '#lib/types.ts';

export type FoodSource = {
  tripStart: string;
  tripNights: number;
  foodLocked: boolean;
  members: Member[];
  currentMemberId: string | null;
  shoppingLists: ShoppingList[];
  shoppingSections?: ShoppingSection[];
  shoppingRowSections?: ShoppingRowSection[];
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
    | 'in_table'
    | 'count_as_meal'
    | 'emoji'
    | 'plate'
    | 'serves'
  >
> & { sub_items?: Pick<ShoppingSubItem, 'id' | 'title' | 'amount' | 'unit'>[] };

const EMPTY_MEMBERS = new Set<string>();

/** Everything on the Food page. Changes show at once and are saved one by one, in order. */
export class FoodPlan {
  lists = $state.raw<ShoppingList[]>([]);
  sections = $state.raw<ShoppingSection[]>([]);
  rowSections = $state.raw<ShoppingRowSection[]>([]);
  slots = $state.raw<ConsumptionSlot[]>([]);
  picks = $state.raw<FoodPick[]>([]);
  locked = $state(false);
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
  placed = $derived(
    new Map(
      this.food.map((person) => {
        const portions = new Map(
          [...person.portions].filter(([id]) => {
            const item = this.items.get(id);
            return Boolean(item && isInTable(item));
          })
        );
        return [person.memberId, placedFood({ ...person, portions }, this.table)];
      })
    )
  );
  totals = $derived(portionTotals(this.food));
  rows = $derived<ShoppingRow[]>(shoppingRows(this.lists, this.totals));
  openRows = $derived(this.rows.filter((row) => row.state === 'open').length);
  /** The names of everything, to tell which language the units are in. */
  names = $derived(
    this.lists.flatMap((list) => [list.name, ...list.items.map((item) => item.title)]).join(' ')
  );

  memberById = $derived(new Map(this.members.map((member) => [member.id, member])));
  personById = $derived(new Map(this.food.map((person) => [person.memberId, person])));
  sectionIds = $derived(new Set(this.sections.map((section) => section.id)));
  rowSectionByKey = $derived(
    new Map(this.rowSections.map((entry) => [entry.row_key, entry.section_id]))
  );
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
    const {
      foodLocked,
      shoppingLists,
      shoppingSections,
      shoppingRowSections,
      consumptionSlots,
      foodPicks
    } = this.#source();
    if (this.#unsaved > 0 || this.#refresh !== undefined) return;
    this.locked = foodLocked;
    this.lists = shoppingLists;
    this.sections = shoppingSections ?? [];
    this.rowSections = shoppingRowSections ?? [];
    this.slots = consumptionSlots;
    this.picks = foodPicks;
  }

  setLocked(locked: boolean) {
    this.locked = locked;
    void this.#save('setFoodLock', { locked: String(locked) });
  }

  sectionOf(rowKey: string): string | null {
    const sectionId = this.rowSectionByKey.get(rowKey);
    return sectionId && this.sectionIds.has(sectionId) ? sectionId : null;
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
    return this.person(memberId)?.portions.get(itemId) ?? 0;
  }

  totalPickedOf(itemId: string): number {
    return this.totals.get(itemId) ?? 0;
  }

  /** Adds or removes 1 portion on a tile (+ adds to Anytime when in table, - removes from Anytime first). */
  stepTile(memberId: string, itemId: string, delta: number) {
    if (this.locked) return;
    const item = this.items.get(itemId);
    if (!item || !isPickable(item.kind)) return;
    if (isInTable(item)) {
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
    return !this.locked && waitsForPick(memberId, this.lists, this.picks);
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
    if (this.locked) return;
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
    if (this.locked) return;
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
    const allowPick = pick && !this.locked;
    const amount = portions ?? (!from && free > 0 ? Math.min(1, free) : 1);
    if (!from && amount > free) {
      if (!allowPick) return;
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
      pick: String(allowPick)
    });
  }

  setMeal(spot: MealSpot, on: boolean) {
    this.slots = changeMeal(this.days, this.slots, { ...spot, on });
    void this.#save('setMeal', { ...spot, on: String(on) });
  }

  saveNote(entryId: string, note: string) {
    if (this.locked) return;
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
    input: {
      title: string;
      list_id: string;
      kind: FoodKind;
      in_table?: boolean;
      count_as_meal?: boolean;
      emoji: string;
    },
    forMember: string | null,
    to?: MealSpot | 'anytime'
  ): Promise<string | null> {
    if (this.locked) return null;
    const list = this.lists.find((entry) => entry.id === input.list_id);
    if (!list) return null;
    const inTable = to ? true : (input.in_table ?? true);
    const countAsMeal = input.count_as_meal ?? true;
    const result = await this.#save('shoppingItem', {
      title: input.title,
      list_id: input.list_id,
      kind: input.kind,
      in_table: inTable ? '1' : '0',
      count_as_meal: countAsMeal ? '1' : '0',
      emoji: input.emoji,
      unit: ''
    });
    const id = result.ok ? result.data?.id : undefined;
    if (typeof id !== 'string') return null;
    const pickable = isPickable(input.kind);
    const item: ShoppingItem = {
      id,
      list_id: list.id,
      title: input.title,
      amount: pickable ? 0 : 1,
      unit: '',
      portions: pickable ? 0 : 1,
      portion_size: 1,
      owner_id: null,
      kind: input.kind,
      in_table: inTable,
      count_as_meal: countAsMeal,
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
    if (forMember && pickable) {
      if (to === 'anytime' && inTable) this.setCellPortion(forMember, id, null, 1);
      else if (to && to !== 'anytime' && inTable) this.setCellPortion(forMember, id, to, 1);
      else this.setPick(forMember, id, 1);
    }
    return id;
  }

  setItemImage(itemId: string, image: string) {
    clearTimeout(this.#refresh);
    this.#setItem(itemId, (item) => ({ ...item, image }));
    if (this.#unsaved === 0)
      this.#refresh = setTimeout(() => {
        this.#refresh = undefined;
        void refreshAll();
      }, 500);
  }

  saveItem(itemId: string, patch: ItemPatch) {
    if (this.locked && Object.keys(patch).some((key) => key !== 'list_id')) return;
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
    if (!isPickable(item.kind) && item.sub_items.length) {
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
    for (const [key, value] of Object.entries(rest))
      fields[key] = typeof value === 'boolean' ? (value ? '1' : '0') : String(value ?? '');
    if (ingredients) fields.sub_items = JSON.stringify(ingredients);
    void this.#save('shoppingItem', fields);
  }

  removeItem(itemId: string) {
    if (this.locked) return;
    this.lists = this.lists.map((list) => ({
      ...list,
      items: list.items.filter((item) => item.id !== itemId)
    }));
    void this.#save('deleteShoppingItem', { id: itemId });
  }

  async addList(name: string): Promise<string | null> {
    if (this.locked) return null;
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
    if (this.locked) return;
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

  async addSection(name: string): Promise<string | null> {
    const result = await this.#save('shoppingSection', { name });
    const id = result.ok ? result.data?.id : undefined;
    if (typeof id !== 'string') return null;
    this.sections = [...this.sections, { id, trip_id: '', name, position: this.sections.length }];
    return id;
  }

  renameSection(sectionId: string, name: string) {
    this.sections = this.sections.map((section) =>
      section.id === sectionId ? { ...section, name } : section
    );
    return this.#save('shoppingSection', { id: sectionId, name });
  }

  removeSection(sectionId: string) {
    this.sections = this.sections.filter((section) => section.id !== sectionId);
    this.rowSections = this.rowSections.filter((entry) => entry.section_id !== sectionId);
    void this.#save('deleteShoppingSection', { id: sectionId });
  }

  moveSection(sectionId: string, to: number) {
    const from = this.sections.findIndex((section) => section.id === sectionId);
    if (from < 0 || to < 0 || to >= this.sections.length || to === from) return;
    const sections = [...this.sections];
    sections.splice(to, 0, ...sections.splice(from, 1));
    this.sections = sections.map((section, position) => ({ ...section, position }));
    void this.#save('reorderShoppingSections', {
      ids: JSON.stringify(sections.map((section) => section.id))
    });
  }

  setRowSection(rowKey: string, sectionId: string | null) {
    const rest = this.rowSections.filter((entry) => entry.row_key !== rowKey);
    this.rowSections = sectionId ? [...rest, { row_key: rowKey, section_id: sectionId }] : rest;
    void this.#save('shoppingRowSection', {
      row_key: rowKey,
      section_id: sectionId ?? ''
    });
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
