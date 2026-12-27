<script lang="ts">
  import { refreshAll } from '$app/navigation';
  import { onMount, tick, untrack } from 'svelte';
  import {
    CalendarDays,
    Car,
    Check,
    ChevronDown,
    ChevronRight,
    Clock,
    Cookie,
    Flame,
    GripVertical,
    Minus,
    Moon,
    Pencil,
    Plus,
    Search,
    Sun,
    Sunrise,
    Trash2,
    Utensils,
    Wine,
    X
  } from '@lucide/svelte';
  import MemberAvatar from '#lib/MemberAvatar.svelte';
  import Modal from '#lib/Modal.svelte';
  import NameBubble from '#lib/NameBubble.svelte';
  import { tripDays } from '#lib/dates.ts';
  import { postAction as sendAction } from '#lib/post-action.ts';
  import { slidePill } from '#lib/slide-pill.ts';
  import type {
    ConsumptionEntry,
    ConsumptionSlot,
    Member,
    ShoppingItem,
    ShoppingList
  } from '#lib/types.ts';

  const DEFAULT_SLOT_TITLES = ['Breakfast', 'Lunch', 'Dinner'] as const;
  const MAX_FACES = 3;
  const REFRESH_MS = 20_000;

  type DisplaySlot = ConsumptionSlot & { virtual?: boolean };
  type SlotIconKind =
    'sunrise' | 'sun' | 'moon' | 'snack' | 'grill' | 'road' | 'drinks' | 'clock' | 'meal';

  type ActiveDrag =
    | {
        kind: 'unscheduled';
        itemId: string;
        label: string;
        pointerId: number;
        startX: number;
        startY: number;
        x: number;
        y: number;
        started: boolean;
        hoverSlotKey: string;
      }
    | {
        kind: 'entry';
        entryId: string;
        itemId: string;
        sourceSlotKey: string;
        label: string;
        pointerId: number;
        startX: number;
        startY: number;
        x: number;
        y: number;
        started: boolean;
        hoverSlotKey: string;
      };

  let {
    tripId,
    tripStart,
    tripNights,
    members,
    currentMemberId,
    shoppingLists,
    consumptionSlots,
    onToggleListFood,
    onNotice
  }: {
    tripId: string;
    tripStart: string;
    tripNights: number;
    members: Member[];
    currentMemberId: string | null;
    shoppingLists: ShoppingList[];
    consumptionSlots: ConsumptionSlot[];
    onToggleListFood: (listId: string, isFood: boolean) => Promise<void>;
    onNotice: (text: string) => void;
  } = $props();

  let localSlots = $state<ConsumptionSlot[]>(untrack(() => cloneSlots(consumptionSlots)));
  let inFlight = 0;
  let error = $state('');
  let unscheduledCollapsed = $state(false);
  let unscheduledTab = $state('all');

  $effect(() => {
    const incoming = consumptionSlots;
    if (inFlight === 0) {
      localSlots = cloneSlots(incoming);
    }
  });

  onMount(() => {
    const refresh = () => {
      if (
        !document.hidden &&
        inFlight === 0 &&
        !activeDrag &&
        !slotModal &&
        !openPickerSlotKey &&
        !openEntryId &&
        !openAssignItemId
      ) {
        void refreshAll();
      }
    };
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  });

  function cloneSlots(slots: ConsumptionSlot[]): ConsumptionSlot[] {
    return slots.map((slot) => ({
      ...slot,
      entries: slot.entries.map((entry) => ({
        ...entry,
        portions: entry.portions.map((portion) => ({ ...portion }))
      }))
    }));
  }

  function roundAmount(value: number): number {
    return Math.round(value * 1000) / 1000;
  }

  function formatAmount(value: number): string {
    return String(roundAmount(value));
  }

  function slotIconKind(title: string, day: string): SlotIconKind {
    const lower = title.trim().toLowerCase();
    if (!day && (lower === 'anytime' || lower === 'любое время')) return 'clock';
    if (/breakfast|brunch|morning|завтрак|бранч|утр/.test(lower)) return 'sunrise';
    if (/lunch|midday|обед|полдн/.test(lower)) return 'sun';
    if (/dinner|supper|evening|night|nye|ужин|вечер|стол|нг/.test(lower)) return 'moon';
    if (/snack|tea|coffee|dessert|перекус|снэк|снек|чай|кофе|сладк|торт/.test(lower))
      return 'snack';
    if (/grill|bbq|shashlik|гриль|шашлык|мангал|кост/.test(lower)) return 'grill';
    if (/road|travel|flight|drive|car|arrival|depart|дорог|прил[её]т|выезд|машин/.test(lower))
      return 'road';
    if (/drink|bar|wine|beer|напит|бар|алко/.test(lower)) return 'drinks';
    return 'meal';
  }

  const dayFormatter = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC'
  });

  function formatDay(day: string): string {
    if (!day) return 'Anytime';
    return dayFormatter.format(Date.parse(`${day}T12:00:00Z`));
  }

  const allItems = $derived(
    shoppingLists.flatMap((list) =>
      list.items.map((item) => ({
        item,
        listId: list.id,
        listName: list.name,
        isFood: list.is_food
      }))
    )
  );
  const foodLists = $derived(shoppingLists.filter((list) => list.is_food));
  const foodItems = $derived(allItems.filter((entry) => entry.isFood));
  const itemById = $derived(new Map(allItems.map((entry) => [entry.item.id, entry])));
  const memberById = $derived(new Map(members.map((member) => [member.id, member])));
  const orderedMembers = $derived([
    ...members.filter((member) => member.id === currentMemberId),
    ...members.filter((member) => member.id !== currentMemberId)
  ]);

  const isVirtualGrid = $derived(localSlots.length === 0);

  const orderedDays = $derived.by(() => {
    const base = tripDays(tripStart, tripNights);
    const extras = [
      ...new Set(localSlots.map((slot) => slot.day).filter((day) => day && !base.includes(day)))
    ];
    return [...new Set([...base, ...extras])].sort();
  });

  function virtualSlotId(day: string, title: string): string {
    return `virtual:${day}:${title}`;
  }

  const displaySlotsByDay = $derived.by(() => {
    const map = new Map<string, DisplaySlot[]>();
    if (isVirtualGrid) {
      for (const day of orderedDays) {
        map.set(
          day,
          DEFAULT_SLOT_TITLES.map((title) => ({
            id: virtualSlotId(day, title),
            trip_id: tripId,
            day,
            title,
            time: '',
            entries: [],
            virtual: true
          }))
        );
      }
      map.set('', [
        {
          id: virtualSlotId('', 'Anytime'),
          trip_id: tripId,
          day: '',
          title: 'Anytime',
          time: '',
          entries: [],
          virtual: true
        }
      ]);
      return map;
    }

    for (const day of orderedDays) map.set(day, []);
    map.set('', []);
    for (const slot of localSlots) {
      const group = map.get(slot.day);
      if (group) group.push(slot);
      else map.set(slot.day, [slot]);
    }
    if ((map.get('') ?? []).length === 0) {
      map.set('', [
        {
          id: virtualSlotId('', 'Anytime'),
          trip_id: tripId,
          day: '',
          title: 'Anytime',
          time: '',
          entries: [],
          virtual: true
        }
      ]);
    }
    return map;
  });

  const allDisplaySlots = $derived(
    [...orderedDays, ''].flatMap((day) => displaySlotsByDay.get(day) ?? [])
  );
  const displaySlotById = $derived(new Map(allDisplaySlots.map((slot) => [slot.id, slot])));

  const scheduledItemIds = $derived(
    new Set(localSlots.flatMap((slot) => slot.entries.map((entry) => entry.item_id)))
  );
  const unscheduledItems = $derived(
    foodItems.filter((entry) => !scheduledItemIds.has(entry.item.id))
  );
  const unscheduledListTabs = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const entry of unscheduledItems) {
      counts.set(entry.listId, (counts.get(entry.listId) ?? 0) + 1);
    }
    return foodLists
      .filter((list) => (counts.get(list.id) ?? 0) > 0)
      .map((list) => ({ id: list.id, name: list.name, count: counts.get(list.id) ?? 0 }));
  });
  const activeUnscheduledTab = $derived(
    unscheduledTab === 'all' || unscheduledListTabs.some((tab) => tab.id === unscheduledTab)
      ? unscheduledTab
      : 'all'
  );
  const visibleUnscheduledItems = $derived(
    activeUnscheduledTab === 'all'
      ? unscheduledItems
      : unscheduledItems.filter((entry) => entry.listId === activeUnscheduledTab)
  );

  const totalPortionsByItem = $derived.by(() => {
    const totals = new Map<string, number>();
    for (const slot of localSlots) {
      for (const entry of slot.entries) {
        totals.set(
          entry.item_id,
          roundAmount((totals.get(entry.item_id) ?? 0) + entry.total_portions)
        );
      }
    }
    return totals;
  });

  function entryMemberPortions(entry: ConsumptionEntry, memberId: string | null): number {
    if (!memberId) return 0;
    return entry.portions.find((portion) => portion.member_id === memberId)?.portions ?? 0;
  }

  function entryVoters(entry: ConsumptionEntry): Member[] {
    return entry.portions
      .map((portion) => memberById.get(portion.member_id))
      .filter((member): member is Member => Boolean(member));
  }

  function entryBreakdownTooltip(entry: ConsumptionEntry): string {
    if (!entry.portions.length) return 'No portions yet';
    return entry.portions
      .map(
        (portion) =>
          `${memberById.get(portion.member_id)?.name ?? 'Member'} ${formatAmount(portion.portions)}`
      )
      .join(', ');
  }

  function findEntry(entryId: string): { slot: ConsumptionSlot; entry: ConsumptionEntry } | null {
    if (!entryId) return null;
    for (const slot of localSlots) {
      const found = slot.entries.find((entry) => entry.id === entryId);
      if (found) return { slot, entry: found };
    }
    return null;
  }

  async function postAction(action: string, fields: Record<string, string>) {
    inFlight++;
    try {
      return await sendAction(action, fields);
    } finally {
      inFlight--;
    }
  }

  let openPickerSlotKey = $state('');
  let pickerEl = $state<HTMLDivElement | null>(null);
  let pickerAnchor: HTMLElement | null = null;
  let pickerQuery = $state('');
  let pickerSearchInput = $state<HTMLInputElement | null>(null);

  let openEntryId = $state('');
  let entryEl = $state<HTMLDivElement | null>(null);
  let entryAnchor: HTMLElement | null = null;

  let openAssignItemId = $state('');
  let assignEl = $state<HTMLDivElement | null>(null);
  let assignAnchor: HTMLElement | null = null;

  let slotModal = $state<{
    mode: 'create' | 'edit';
    slotId?: string;
    day: string;
    title: string;
    time: string;
    replaceDefaultTitle?: string;
  } | null>(null);

  let activeDrag = $state<ActiveDrag | null>(null);

  const openPickerSlot = $derived(displaySlotById.get(openPickerSlotKey) ?? null);
  const openEntryState = $derived(findEntry(openEntryId));
  const openAssignItem = $derived(
    openAssignItemId ? (itemById.get(openAssignItemId) ?? null) : null
  );

  const pickerItems = $derived.by(() => {
    const slot = openPickerSlot;
    const needle = pickerQuery.trim().toLowerCase();
    const inThisSlot = new Set(slot?.entries.map((entry) => entry.item_id) ?? []);
    const pool = foodItems.length > 0 ? foodItems : allItems;
    const matched = pool.filter(({ item, listName }) => {
      if (!needle) return true;
      return item.title.toLowerCase().includes(needle) || listName.toLowerCase().includes(needle);
    });
    return [...matched].sort((a, b) => {
      const aUnscheduled = scheduledItemIds.has(a.item.id) ? 1 : 0;
      const bUnscheduled = scheduledItemIds.has(b.item.id) ? 1 : 0;
      if (aUnscheduled !== bUnscheduled) return aUnscheduled - bUnscheduled;
      const aIn = inThisSlot.has(a.item.id) ? 1 : 0;
      const bIn = inThisSlot.has(b.item.id) ? 1 : 0;
      return aIn - bIn;
    });
  });

  const canCreateFromPicker = $derived.by(() => {
    const trimmed = pickerQuery.trim();
    if (!trimmed) return false;
    return !foodItems.some(({ item }) => item.title.trim().toLowerCase() === trimmed.toLowerCase());
  });

  function positionPopover(el: HTMLElement, anchor: HTMLElement, align: 'left' | 'right' = 'left') {
    const bounds = anchor.getBoundingClientRect();
    const popup = el.getBoundingClientRect();
    const desiredLeft = align === 'right' ? bounds.right - popup.width : bounds.left;
    const left = Math.max(12, Math.min(desiredLeft, innerWidth - popup.width - 12));
    const spaceBelow = innerHeight - bounds.bottom - 12;
    const spaceAbove = bounds.top - 12;
    const top =
      popup.height + 6 <= spaceBelow || spaceBelow >= spaceAbove
        ? Math.min(bounds.bottom + 6, Math.max(12, innerHeight - popup.height - 12))
        : Math.max(12, bounds.top - popup.height - 6);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }

  function closePicker() {
    openPickerSlotKey = '';
    pickerAnchor = null;
    pickerQuery = '';
    if (pickerEl?.matches(':popover-open')) pickerEl.hidePopover();
  }

  function closeEntryPopover() {
    openEntryId = '';
    entryAnchor = null;
    if (entryEl?.matches(':popover-open')) entryEl.hidePopover();
  }

  function closeAssignPopover() {
    openAssignItemId = '';
    assignAnchor = null;
    if (assignEl?.matches(':popover-open')) assignEl.hidePopover();
  }

  function closeAllPopovers() {
    closePicker();
    closeEntryPopover();
    closeAssignPopover();
  }

  async function togglePicker(slot: DisplaySlot, trigger: HTMLElement) {
    closeEntryPopover();
    closeAssignPopover();
    if (openPickerSlotKey === slot.id) {
      closePicker();
      return;
    }
    openPickerSlotKey = slot.id;
    pickerAnchor = trigger;
    pickerQuery = '';
    await tick();
    if (!pickerEl || !pickerAnchor) return;
    if (!pickerEl.matches(':popover-open')) pickerEl.showPopover();
    positionPopover(pickerEl, pickerAnchor, 'left');
    pickerSearchInput?.focus();
  }

  async function toggleEntryPopover(entry: ConsumptionEntry, trigger: HTMLElement) {
    closePicker();
    closeAssignPopover();
    if (openEntryId === entry.id) {
      closeEntryPopover();
      return;
    }
    openEntryId = entry.id;
    entryAnchor = trigger;
    await tick();
    if (!entryEl || !entryAnchor) return;
    if (!entryEl.matches(':popover-open')) entryEl.showPopover();
    positionPopover(entryEl, entryAnchor, 'right');
  }

  async function toggleAssignPopover(item: ShoppingItem, trigger: HTMLElement) {
    closePicker();
    closeEntryPopover();
    if (openAssignItemId === item.id) {
      closeAssignPopover();
      return;
    }
    openAssignItemId = item.id;
    assignAnchor = trigger;
    await tick();
    if (!assignEl || !assignAnchor) return;
    if (!assignEl.matches(':popover-open')) assignEl.showPopover();
    positionPopover(assignEl, assignAnchor, 'left');
  }

  function openCreateSlotModal(day: string, presetTitle = '') {
    closeAllPopovers();
    error = '';
    slotModal = {
      mode: 'create',
      day,
      title: presetTitle,
      time: ''
    };
  }

  function openEditSlotModal(slot: DisplaySlot) {
    closeAllPopovers();
    error = '';
    slotModal = {
      mode: 'edit',
      slotId: slot.virtual ? undefined : slot.id,
      day: slot.day,
      title: slot.title,
      time: slot.time,
      replaceDefaultTitle: slot.virtual ? slot.title : undefined
    };
  }

  async function quickAddSlot(day: string, title: string) {
    error = '';
    const result = await postAction('consumptionSlot', {
      day,
      title,
      time: '',
      seed_defaults: 'false'
    });
    if (!result.ok) error = result.error;
    await refreshAll();
  }

  async function saveSlotModal(event: SubmitEvent) {
    event.preventDefault();
    if (!slotModal) return;
    const title = slotModal.title.trim();
    if (!title) return;
    const payload: Record<string, string> = {
      day: slotModal.day,
      title,
      time: slotModal.time.trim(),
      seed_defaults: String(isVirtualGrid)
    };
    if (slotModal.slotId) payload.id = slotModal.slotId;
    if (slotModal.replaceDefaultTitle) {
      payload.replace_default_title = slotModal.replaceDefaultTitle;
    }
    slotModal = null;
    error = '';
    const result = await postAction('consumptionSlot', payload);
    if (!result.ok) error = result.error;
    await refreshAll();
  }

  async function deleteActiveSlot() {
    if (!slotModal || slotModal.mode !== 'edit') return;
    const target = slotModal;
    slotModal = null;
    error = '';
    const payload: Record<string, string> = {};
    if (target.slotId) {
      payload.id = target.slotId;
      localSlots = localSlots.filter((slot) => slot.id !== target.slotId);
    } else if (target.replaceDefaultTitle) {
      payload.day = target.day;
      payload.default_title = target.replaceDefaultTitle;
    }
    const result = await postAction('deleteConsumptionSlot', payload);
    if (!result.ok) error = result.error;
    await refreshAll();
  }

  async function addItemToSlot(slot: DisplaySlot, itemId: string) {
    error = '';
    const existing = slot.entries.find((entry) => entry.item_id === itemId);
    if (existing) {
      await removeEntry(existing.id);
      return;
    }
    const wasVirtualGrid = isVirtualGrid;
    const fields: Record<string, string> = { item_id: itemId };
    if (slot.virtual) {
      fields.day = slot.day;
      fields.slot_title = slot.title;
      fields.seed_defaults = String(wasVirtualGrid);
    } else {
      fields.slot_id = slot.id;
    }
    const result = await postAction('consumptionEntry', fields);
    if (!result.ok) {
      error = result.error;
      await refreshAll();
      return;
    }
    await refreshAll();
    if (typeof result.data?.slot_id === 'string' && openPickerSlotKey === slot.id) {
      openPickerSlotKey = result.data.slot_id;
    }
  }

  async function createAndAddItemToSlot(slot: DisplaySlot, title: string) {
    const clean = title.trim();
    if (!clean) return;
    error = '';
    const fields: Record<string, string> = { title: clean };
    if (slot.virtual) {
      fields.day = slot.day;
      fields.slot_title = slot.title;
      fields.seed_defaults = String(isVirtualGrid);
    } else {
      fields.slot_id = slot.id;
    }
    pickerQuery = '';
    const result = await postAction('consumptionEntry', fields);
    if (!result.ok) {
      error = result.error;
      await refreshAll();
      return;
    }
    await refreshAll();
    if (typeof result.data?.slot_id === 'string' && openPickerSlotKey === slot.id) {
      openPickerSlotKey = result.data.slot_id;
    }
    onNotice(`Added ${clean}`);
  }

  async function removeEntry(entryId: string) {
    error = '';
    if (openEntryId === entryId) closeEntryPopover();
    localSlots = localSlots.map((slot) => ({
      ...slot,
      entries: slot.entries.filter((entry) => entry.id !== entryId)
    }));
    const result = await postAction('deleteConsumptionEntry', { id: entryId });
    if (!result.ok) error = result.error;
    await refreshAll();
  }

  const portionSaving = new Set<string>();
  const pendingPortions = new Map<string, number>();

  function applyPortionLocal(entryId: string, memberId: string, nextValue: number) {
    localSlots = localSlots.map((slot) => ({
      ...slot,
      entries: slot.entries.map((entry) => {
        if (entry.id !== entryId) return entry;
        const others = entry.portions.filter((portion) => portion.member_id !== memberId);
        const nextList =
          nextValue > 0 ? [...others, { member_id: memberId, portions: nextValue }] : others;
        const total = roundAmount(nextList.reduce((sum, portion) => sum + portion.portions, 0));
        return { ...entry, portions: nextList, total_portions: total };
      })
    }));
  }

  async function setMemberPortion(entry: ConsumptionEntry, memberId: string, nextRaw: number) {
    const nextValue = Math.max(0, roundAmount(nextRaw));
    const key = `${entry.id}:${memberId}`;
    error = '';
    applyPortionLocal(entry.id, memberId, nextValue);
    pendingPortions.set(key, nextValue);
    if (portionSaving.has(key)) return;
    portionSaving.add(key);
    let sent: number;
    let result;
    do {
      sent = pendingPortions.get(key) ?? nextValue;
      result = await postAction('consumptionPortion', {
        entry_id: entry.id,
        member_id: memberId,
        portions: String(sent)
      });
    } while (result.ok && pendingPortions.get(key) !== sent);
    portionSaving.delete(key);
    pendingPortions.delete(key);
    if (!result.ok) {
      error = result.error;
    }
    if (inFlight === 0) await refreshAll();
  }

  function stepMemberPortion(entry: ConsumptionEntry, memberId: string, delta: -1 | 1) {
    const current = entryMemberPortions(entry, memberId);
    const next = delta > 0 ? roundAmount(current + 1) : Math.max(0, roundAmount(current - 1));
    if (next === current) return;
    void setMemberPortion(entry, memberId, next);
  }

  function startChipDrag(event: PointerEvent, item: ShoppingItem) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    activeDrag = {
      kind: 'unscheduled',
      itemId: item.id,
      label: item.title,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      started: false,
      hoverSlotKey: ''
    };
  }

  function startEntryDrag(
    event: PointerEvent,
    slot: DisplaySlot,
    entry: ConsumptionEntry,
    label: string
  ) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    closeAllPopovers();
    activeDrag = {
      kind: 'entry',
      entryId: entry.id,
      itemId: entry.item_id,
      sourceSlotKey: slot.id,
      label,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      started: false,
      hoverSlotKey: slot.id
    };
  }

  function slotKeyAtPoint(x: number, y: number): string {
    const slots = document.querySelectorAll<HTMLElement>('[data-consumption-slot-key]');
    for (const el of slots) {
      const rect = el.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        return el.dataset.consumptionSlotKey ?? '';
      }
    }
    return '';
  }

  function handleDragMove(event: PointerEvent) {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return;
    if (!activeDrag.started) {
      if (Math.hypot(event.clientX - activeDrag.startX, event.clientY - activeDrag.startY) < 6)
        return;
      closeAllPopovers();
      activeDrag.started = true;
    }
    event.preventDefault();
    activeDrag.x = event.clientX;
    activeDrag.y = event.clientY;
    activeDrag.hoverSlotKey = slotKeyAtPoint(event.clientX, event.clientY);
    if (event.clientY < 68) window.scrollBy(0, -14);
    else if (event.clientY > innerHeight - 68) window.scrollBy(0, 14);
  }

  async function finishDrag(event: PointerEvent) {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return;
    const drag = activeDrag;
    activeDrag = null;
    if (!drag.started) return;
    const targetSlot = displaySlotById.get(drag.hoverSlotKey);
    if (!targetSlot) return;

    if (drag.kind === 'unscheduled') {
      await addItemToSlot(targetSlot, drag.itemId);
      return;
    }

    if (drag.sourceSlotKey === targetSlot.id) return;
    if (targetSlot.entries.some((entry) => entry.item_id === drag.itemId)) {
      error = 'Item is already in that slot.';
      return;
    }
    error = '';
    const fields: Record<string, string> = { entry_id: drag.entryId };
    if (targetSlot.virtual) {
      fields.target_day = targetSlot.day;
      fields.target_slot_title = targetSlot.title;
      fields.seed_defaults = String(isVirtualGrid);
    } else {
      fields.target_slot_id = targetSlot.id;
    }
    const result = await postAction('moveConsumptionEntry', fields);
    if (!result.ok) error = result.error;
    await refreshAll();
  }

  function cancelDrag() {
    activeDrag = null;
  }
</script>

{#snippet slotIcon(kind: SlotIconKind)}
  <span class="slot-ico" data-kind={kind} aria-hidden="true">
    {#if kind === 'sunrise'}
      <Sunrise size={14} strokeWidth={1.8} />
    {:else if kind === 'sun'}
      <Sun size={14} strokeWidth={1.8} />
    {:else if kind === 'moon'}
      <Moon size={14} strokeWidth={1.8} />
    {:else if kind === 'snack'}
      <Cookie size={14} strokeWidth={1.8} />
    {:else if kind === 'grill'}
      <Flame size={14} strokeWidth={1.8} />
    {:else if kind === 'road'}
      <Car size={14} strokeWidth={1.8} />
    {:else if kind === 'drinks'}
      <Wine size={14} strokeWidth={1.8} />
    {:else if kind === 'clock'}
      <Clock size={14} strokeWidth={1.8} />
    {:else}
      <Utensils size={14} strokeWidth={1.8} />
    {/if}
  </span>
{/snippet}

<svelte:window
  onpointermove={handleDragMove}
  onpointerup={finishDrag}
  onpointercancel={cancelDrag}
  onresize={closeAllPopovers}
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      if (activeDrag) {
        event.preventDefault();
        cancelDrag();
      } else {
        closeAllPopovers();
      }
    }
  }}
  onclick={(event) => {
    const path = event.composedPath();
    if (
      openPickerSlotKey &&
      pickerEl &&
      !path.includes(pickerEl) &&
      (!pickerAnchor || !path.includes(pickerAnchor))
    ) {
      closePicker();
    }
    if (
      openEntryId &&
      entryEl &&
      !path.includes(entryEl) &&
      (!entryAnchor || !path.includes(entryAnchor))
    ) {
      closeEntryPopover();
    }
    if (
      openAssignItemId &&
      assignEl &&
      !path.includes(assignEl) &&
      (!assignAnchor || !path.includes(assignAnchor))
    ) {
      closeAssignPopover();
    }
  }}
/>

<div class="consumption" class:is-dragging={Boolean(activeDrag?.started)}>
  {#if error && !slotModal}
    <p class="form-error" role="alert">{error}</p>
  {/if}

  {#if unscheduledItems.length > 0}
    <section class="unscheduled-tray" aria-label="Unscheduled items">
      <div class="tray-head">
        <button
          type="button"
          class="tray-toggle"
          aria-expanded={!unscheduledCollapsed}
          onclick={() => (unscheduledCollapsed = !unscheduledCollapsed)}
        >
          <span class="tray-title">
            {#if unscheduledCollapsed}<ChevronRight size={15} />{:else}<ChevronDown
                size={15}
              />{/if}
            Unscheduled
            <span class="tray-count">{unscheduledItems.length}</span>
          </span>
        </button>

        {#if !unscheduledCollapsed && unscheduledListTabs.length > 1}
          <div
            class="filters tray-filters"
            role="tablist"
            aria-label="Unscheduled lists"
            use:slidePill={`${activeUnscheduledTab}:${unscheduledListTabs.map((tab) => `${tab.id}:${tab.count}`).join(',')}`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeUnscheduledTab === 'all'}
              class:active={activeUnscheduledTab === 'all'}
              onclick={() => (unscheduledTab = 'all')}>All</button
            >
            {#each unscheduledListTabs as listTab (listTab.id)}
              <button
                type="button"
                role="tab"
                aria-selected={activeUnscheduledTab === listTab.id}
                class:active={activeUnscheduledTab === listTab.id}
                onclick={() => (unscheduledTab = listTab.id)}
              >
                {listTab.name}<span class="pill-count">{listTab.count}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>

      {#if !unscheduledCollapsed}
        <div class="tray-chips">
          {#each visibleUnscheduledItems as { item, listName } (item.id)}
            <button
              type="button"
              class="unscheduled-chip"
              class:dragging={activeDrag?.started &&
                activeDrag.kind === 'unscheduled' &&
                activeDrag.itemId === item.id}
              data-unscheduled-item-id={item.id}
              title={foodLists.length > 1 ? listName : undefined}
              onpointerdown={(event) => startChipDrag(event, item)}
              onclick={(event) => {
                if (activeDrag?.started) return;
                void toggleAssignPopover(item, event.currentTarget);
              }}
            >
              <span>{item.title}</span>
              <Plus size={13} />
            </button>
          {/each}
        </div>
      {/if}
    </section>
  {:else if foodLists.length === 0 && shoppingLists.length > 0}
    <section class="unscheduled-tray food-prompt" aria-label="Food lists">
      <span class="tray-title">
        <Utensils size={14} strokeWidth={1.8} />
        Mark food lists
      </span>
      <div class="tray-chips">
        {#each shoppingLists as list (list.id)}
          <button
            type="button"
            class="unscheduled-chip food-pick-chip"
            onclick={() => onToggleListFood(list.id, true)}
          >
            <span>{list.name}</span>
            <Plus size={13} />
          </button>
        {/each}
      </div>
    </section>
  {/if}

  <section class="consumption-board" aria-label="Consumption schedule">
    {#each [...orderedDays, ''] as day (day || '__anytime__')}
      {@const daySlots = displaySlotsByDay.get(day) ?? []}
      {@const isAnytime = day === ''}
      <div class="day-row" class:anytime-row={isAnytime} data-consumption-day={day || 'anytime'}>
        <div class="day-rail">
          <div class="day-label">
            <span class="day-ico" data-kind={isAnytime ? 'anytime' : 'day'} aria-hidden="true">
              {#if isAnytime}
                <Clock size={14} strokeWidth={1.8} />
              {:else}
                <CalendarDays size={14} strokeWidth={1.8} />
              {/if}
            </span>
            <span>{formatDay(day)}</span>
          </div>
          <button
            type="button"
            class="icon-btn sm day-add-btn"
            aria-label={`Add slot for ${formatDay(day)}`}
            title="Add slot"
            onclick={() => openCreateSlotModal(day)}
          >
            <Plus size={15} />
          </button>
        </div>

        {#if daySlots.length > 0}
          <div class="day-slots" style:--slot-cols={Math.min(daySlots.length, 4)}>
            {#each daySlots as slot (slot.id)}
              {@const isDropTarget =
                Boolean(activeDrag?.started) && activeDrag?.hoverSlotKey === slot.id}
              <div
                class="slot-cell"
                class:drop-target={isDropTarget}
                data-consumption-slot-key={slot.id}
                data-slot-title={slot.title}
                aria-label={`${formatDay(day)} · ${slot.title}`}
              >
                {#if !(isAnytime && daySlots.length === 1 && slot.title.toLowerCase() === 'anytime' && !slot.time)}
                  <div class="slot-head">
                    <div class="slot-head-label">
                      {@render slotIcon(slotIconKind(slot.title, day))}
                      <span class="slot-title">{slot.title}</span>
                      {#if slot.time}
                        <span class="slot-time">{slot.time}</span>
                      {/if}
                    </div>
                    <button
                      type="button"
                      class="icon-btn sm slot-edit-btn"
                      aria-label={`Edit ${slot.title} on ${formatDay(day)}`}
                      onclick={() => openEditSlotModal(slot)}
                    >
                      <Pencil size={13} />
                    </button>
                  </div>
                {/if}

                {#if slot.entries.length > 0}
                  <div class="slot-entries">
                    {#each slot.entries as entry (entry.id)}
                      {@const itemMeta = itemById.get(entry.item_id)}
                      {@const title = itemMeta?.item.title ?? 'Item'}
                      {@const mine = entryMemberPortions(entry, currentMemberId)}
                      {@const voters = entryVoters(entry)}
                      <div
                        class="entry-row"
                        class:mine-active={mine > 0}
                        class:drag-placeholder={activeDrag?.started &&
                          activeDrag.kind === 'entry' &&
                          activeDrag.entryId === entry.id}
                        data-consumption-entry-id={entry.id}
                        data-item-id={entry.item_id}
                      >
                        <button
                          type="button"
                          class="entry-grip"
                          aria-label={`Move ${title}`}
                          title="Drag to another slot"
                          onpointerdown={(event) => startEntryDrag(event, slot, entry, title)}
                        >
                          <GripVertical size={13} />
                        </button>

                        <button
                          type="button"
                          class="entry-main"
                          aria-label={`Portions breakdown for ${title}`}
                          onclick={(event) => toggleEntryPopover(entry, event.currentTarget)}
                        >
                          <span class="entry-title">{title}</span>
                          {#if entry.note}
                            <span class="entry-note">{entry.note}</span>
                          {/if}
                        </button>

                        <div class="entry-controls">
                          <button
                            type="button"
                            class="entry-who"
                            title={entryBreakdownTooltip(entry)}
                            aria-label={`Total portions for ${title}: ${formatAmount(entry.total_portions)}`}
                            onclick={(event) => toggleEntryPopover(entry, event.currentTarget)}
                          >
                            {#if voters.length > 0}
                              <span class="entry-faces" aria-hidden="true">
                                {#each voters.slice(-MAX_FACES) as member (member.id)}
                                  <MemberAvatar {member} />
                                {/each}
                              </span>
                            {/if}
                            <span class="entry-total" class:zero={entry.total_portions === 0}>
                              {formatAmount(entry.total_portions)}
                            </span>
                          </button>

                          {#if currentMemberId}
                            {#if mine === 0}
                              <button
                                type="button"
                                class="me-add-btn"
                                aria-label={`Take 1 portion of ${title}`}
                                onclick={() => setMemberPortion(entry, currentMemberId, 1)}
                              >
                                <Plus size={13} />
                              </button>
                            {:else}
                              <div class="me-stepper" aria-label={`Your portions for ${title}`}>
                                <button
                                  type="button"
                                  class="me-step-btn"
                                  aria-label={`Decrease your portions for ${title}`}
                                  onclick={() => stepMemberPortion(entry, currentMemberId, -1)}
                                >
                                  <Minus size={12} />
                                </button>
                                <span class="me-count">{formatAmount(mine)}</span>
                                <button
                                  type="button"
                                  class="me-step-btn"
                                  aria-label={`Increase your portions for ${title}`}
                                  onclick={() => stepMemberPortion(entry, currentMemberId, 1)}
                                >
                                  <Plus size={12} />
                                </button>
                              </div>
                            {/if}
                          {/if}
                        </div>
                      </div>
                    {/each}
                  </div>
                {/if}

                <button
                  type="button"
                  class="slot-add-btn"
                  aria-label={`Add item to ${formatDay(day)} ${slot.title}`}
                  onclick={(event) => togglePicker(slot, event.currentTarget)}
                >
                  <Plus size={14} />Add
                </button>
              </div>
            {/each}
          </div>
        {:else}
          <div class="day-empty-slots">
            {#each DEFAULT_SLOT_TITLES as preset}
              <button
                type="button"
                class="quick-slot-btn"
                onclick={() => quickAddSlot(day, preset)}
              >
                <Plus size={13} />{preset}
              </button>
            {/each}
            <button type="button" class="quick-slot-btn" onclick={() => openCreateSlotModal(day)}>
              <Plus size={13} />Custom
            </button>
          </div>
        {/if}
      </div>
    {/each}
  </section>
</div>

{#if activeDrag?.started}
  <div
    class="drag-floating consumption-drag-ghost"
    style:left={`${activeDrag.x + 12}px`}
    style:top={`${activeDrag.y - 18}px`}
    aria-hidden="true"
  >
    <GripVertical size={14} />
    <span class="drag-floating-label">{activeDrag.label}</span>
  </div>
{/if}

<div
  bind:this={pickerEl}
  popover="manual"
  role="dialog"
  class="consumption-popover picker-popover"
  aria-label={openPickerSlot ? `Add to ${openPickerSlot.title}` : 'Add item'}
>
  {#if openPickerSlot}
    {@const slot = openPickerSlot}
    {@const existingIds = new Set(slot.entries.map((entry) => entry.item_id))}
    <div class="pop-search">
      <Search size={14} />
      <input
        bind:this={pickerSearchInput}
        bind:value={pickerQuery}
        placeholder="Find or add item…"
        aria-label="Search items"
        maxlength="100"
        onkeydown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (pickerItems.length === 1 && !existingIds.has(pickerItems[0].item.id)) {
              void addItemToSlot(slot, pickerItems[0].item.id);
              pickerQuery = '';
            } else if (canCreateFromPicker) {
              void createAndAddItemToSlot(slot, pickerQuery);
            }
          }
        }}
      />
      <button type="button" class="icon-btn sm" aria-label="Close" onclick={closePicker}>
        <X size={14} />
      </button>
    </div>

    <div class="pop-list native-scroll">
      {#each pickerItems as { item, listName } (item.id)}
        {@const inSlot = existingIds.has(item.id)}
        <button
          type="button"
          class="pop-item"
          class:selected={inSlot}
          onclick={() => addItemToSlot(slot, item.id)}
        >
          <span class="pop-item-text">
            <span class="pop-item-title">{item.title}</span>
            {#if foodLists.length > 1 || (foodLists.length === 0 && shoppingLists.length > 1)}
              <span class="pop-item-meta">{listName}</span>
            {/if}
          </span>
          {#if inSlot}
            <Check size={15} />
          {:else}
            <Plus size={14} class="muted" />
          {/if}
        </button>
      {:else}
        {#if !canCreateFromPicker}
          <p class="pop-empty">No food items yet</p>
        {/if}
      {/each}
      {#if canCreateFromPicker}
        <button
          type="button"
          class="pop-item create-item"
          onclick={() => createAndAddItemToSlot(slot, pickerQuery)}
        >
          <span class="pop-item-title">Create “{pickerQuery.trim()}”</span>
          <Plus size={15} />
        </button>
      {/if}
    </div>
  {/if}
</div>

<div
  bind:this={entryEl}
  popover="manual"
  role="dialog"
  class="consumption-popover entry-popover"
  aria-label={openEntryState
    ? `Portions for ${itemById.get(openEntryState.entry.item_id)?.item.title ?? 'item'}`
    : 'Portions'}
>
  {#if openEntryState}
    {@const { entry } = openEntryState}
    {@const itemMeta = itemById.get(entry.item_id)}
    {@const tripTotal = totalPortionsByItem.get(entry.item_id) ?? entry.total_portions}
    <div class="pop-head">
      <div class="pop-head-title">
        <strong>{itemMeta?.item.title ?? 'Item'}</strong>
        <span class="pop-head-meta">
          {formatAmount(entry.total_portions)}{tripTotal !== entry.total_portions
            ? ` · ${formatAmount(tripTotal)} total`
            : ''}
        </span>
      </div>
      <button type="button" class="icon-btn sm" aria-label="Close" onclick={closeEntryPopover}>
        <X size={14} />
      </button>
    </div>

    <div class="pop-members native-scroll">
      {#each orderedMembers as member (member.id)}
        {@const count = entryMemberPortions(entry, member.id)}
        <div class="pop-member-row">
          <NameBubble name={member.name} color={member.color} avatar={member.avatar} />
          <div class="pop-stepper">
            <button
              type="button"
              class="pop-step-btn"
              aria-label={`Decrease portions for ${member.name}`}
              disabled={count <= 0}
              onclick={() => stepMemberPortion(entry, member.id, -1)}
            >
              <Minus size={12} />
            </button>
            <span class="pop-step-val" class:zero={count === 0}>{formatAmount(count)}</span>
            <button
              type="button"
              class="pop-step-btn"
              aria-label={`Increase portions for ${member.name}`}
              onclick={() => stepMemberPortion(entry, member.id, 1)}
            >
              <Plus size={12} />
            </button>
          </div>
        </div>
      {/each}
    </div>

    <div class="pop-foot">
      <button type="button" class="text-btn danger" onclick={() => removeEntry(entry.id)}>
        <Trash2 size={14} />Remove from slot
      </button>
    </div>
  {/if}
</div>

<div
  bind:this={assignEl}
  popover="manual"
  role="dialog"
  class="consumption-popover assign-popover"
  aria-label={openAssignItem ? `Place ${openAssignItem.item.title}` : 'Place item'}
>
  {#if openAssignItem}
    {@const targetItem = openAssignItem.item}
    <div class="pop-head">
      <div class="pop-head-title">
        <strong>{targetItem.title}</strong>
      </div>
      <button type="button" class="icon-btn sm" aria-label="Close" onclick={closeAssignPopover}>
        <X size={14} />
      </button>
    </div>
    <div class="assign-days native-scroll">
      {#each [...orderedDays, ''] as day (day || '__anytime__')}
        {@const daySlots = displaySlotsByDay.get(day) ?? []}
        {#if daySlots.length > 0}
          <div class="assign-day-group">
            <span class="assign-day-lbl">{formatDay(day)}</span>
            <div class="assign-slot-btns">
              {#each daySlots as slot (slot.id)}
                <button
                  type="button"
                  class="assign-slot-btn"
                  onclick={async () => {
                    const targetItemId = targetItem.id;
                    closeAssignPopover();
                    await addItemToSlot(slot, targetItemId);
                  }}
                >
                  {slot.title}
                </button>
              {/each}
            </div>
          </div>
        {/if}
      {/each}
    </div>
  {/if}
</div>

<Modal
  open={Boolean(slotModal)}
  onClose={() => {
    slotModal = null;
    error = '';
  }}
  title={slotModal?.mode === 'edit' ? 'Edit slot' : 'Add slot'}
>
  {#if slotModal}
    <form onsubmit={saveSlotModal} class="stack">
      <div class="form-grid">
        <label>
          Name
          <input
            name="title"
            bind:value={slotModal.title}
            placeholder="Breakfast, Dinner, Snack…"
            required
            maxlength="40"
          />
        </label>
        <label>
          Time
          <input name="time" bind:value={slotModal.time} placeholder="11:00" maxlength="20" />
        </label>
      </div>
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="modal-actions">
        <button
          type="button"
          class="btn secondary"
          onclick={() => {
            slotModal = null;
            error = '';
          }}>Cancel</button
        >
        <button class="btn primary">Save</button>
      </div>
    </form>
    {#if slotModal.mode === 'edit'}
      <div class="detail-actions">
        <button type="button" class="text-btn danger" onclick={deleteActiveSlot}>
          <Trash2 size={14} />Remove slot
        </button>
      </div>
    {/if}
  {/if}
</Modal>

<style>
  .consumption {
    display: flex;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
  }

  .consumption.is-dragging {
    user-select: none;
    cursor: grabbing;
  }

  .unscheduled-tray {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 18px;
    box-shadow: var(--shadow-sm);
    padding: 10px 16px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }

  .tray-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    min-width: 0;
  }

  .tray-toggle {
    display: inline-flex;
    align-items: center;
    text-align: left;
  }

  .tray-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.875rem;
    font-weight: 650;
    color: var(--ink-2);
  }

  .tray-count {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
  }

  .tray-filters {
    max-width: 100%;
    overflow-x: auto;
    scrollbar-width: none;
    flex-wrap: nowrap;
  }

  .tray-filters::-webkit-scrollbar {
    display: none;
  }

  .tray-filters button {
    white-space: nowrap;
    flex-shrink: 0;
    padding: 5px 11px;
    font-size: 0.8125rem;
  }

  .tray-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
  }

  .unscheduled-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    padding: 5px 11px;
    border-radius: 14px;
    background: var(--surface-quiet);
    border: 1px solid var(--line);
    font-size: 0.875rem;
    font-weight: 550;
    color: var(--ink);
    text-align: left;
    cursor: grab;
    touch-action: none;
    transition:
      background-color 0.14s var(--ease),
      border-color 0.14s var(--ease);
  }

  .food-pick-chip {
    cursor: pointer;
    touch-action: manipulation;
  }

  .unscheduled-chip:hover {
    background: var(--surface-sub);
    border-color: var(--line-strong);
  }

  .unscheduled-chip :global(svg) {
    color: var(--ink-3);
  }

  .unscheduled-chip.dragging {
    opacity: 0.35;
  }

  .consumption-board {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 22px;
    box-shadow: var(--shadow-sm);
    overflow: hidden;
  }

  .day-row {
    display: grid;
    grid-template-columns: 158px minmax(0, 1fr);
    border-bottom: 1px solid var(--line);
  }

  .day-row:last-child {
    border-bottom: 0;
  }

  .day-row.anytime-row {
    background: var(--surface-quiet);
  }

  .day-rail {
    padding: 15px 10px 15px 16px;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 6px;
  }

  .day-label {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 0.9375rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--ink);
    line-height: 1.35;
    white-space: nowrap;
  }

  .day-ico,
  .slot-ico {
    display: inline-flex;
    align-items: center;
    color: var(--ink-3);
    flex-shrink: 0;
  }

  .day-ico[data-kind='day'] {
    color: var(--ico-day);
  }

  .day-ico[data-kind='anytime'],
  .slot-ico[data-kind='clock'] {
    color: var(--ico-anytime);
  }

  .slot-ico[data-kind='sunrise'] {
    color: var(--ico-sunrise);
  }

  .slot-ico[data-kind='sun'] {
    color: var(--ico-sun);
  }

  .slot-ico[data-kind='moon'] {
    color: var(--ico-moon);
  }

  .slot-ico[data-kind='snack'] {
    color: var(--ico-snack);
  }

  .slot-ico[data-kind='grill'] {
    color: var(--ico-grill);
  }

  .slot-ico[data-kind='road'] {
    color: var(--ico-road);
  }

  .slot-ico[data-kind='drinks'] {
    color: var(--ico-drinks);
  }

  .slot-ico[data-kind='meal'],
  .food-prompt .tray-title :global(svg) {
    color: var(--ico-meal);
  }

  .anytime-row .day-label {
    color: var(--ink-2);
  }

  .day-add-btn {
    opacity: 0.35;
    margin: -3px -4px 0 0;
    transition: opacity 0.14s var(--ease);
  }

  .day-row:hover .day-add-btn,
  .day-row:focus-within .day-add-btn,
  .day-add-btn:hover {
    opacity: 1;
  }

  .day-slots {
    display: grid;
    grid-template-columns: repeat(var(--slot-cols, 3), minmax(0, 1fr));
    min-width: 0;
  }

  .slot-cell {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 14px 16px 12px;
    border-left: 1px solid var(--line);
    min-width: 0;
    transition: background-color 0.14s var(--ease);
  }

  .slot-cell.drop-target {
    background: color-mix(in srgb, var(--link) 6%, var(--surface));
    box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--link) 35%, transparent);
  }

  .slot-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-height: 24px;
  }

  .slot-head-label {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex-wrap: wrap;
  }

  .slot-title {
    font-size: 0.875rem;
    font-weight: 650;
    color: var(--ink-2);
    letter-spacing: -0.01em;
  }

  .slot-time {
    font-size: 0.8125rem;
    font-weight: 500;
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
  }

  .slot-edit-btn {
    opacity: 0;
    width: 26px;
    height: 26px;
    margin-right: -6px;
    transition: opacity 0.14s var(--ease);
  }

  .slot-cell:hover .slot-edit-btn,
  .slot-cell:focus-within .slot-edit-btn {
    opacity: 1;
  }

  .slot-entries {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .entry-row {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    padding: 5px 6px;
    margin: 0 -6px;
    border-radius: 11px;
    transition: background-color 0.14s var(--ease);
  }

  .entry-row:hover {
    background: var(--surface-quiet);
  }

  .anytime-row .entry-row:hover {
    background: var(--surface);
  }

  .entry-grip {
    position: absolute;
    left: -13px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 22px;
    color: var(--ink-3);
    opacity: 0;
    cursor: grab;
    touch-action: none;
    transition: opacity 0.14s var(--ease);
  }

  .entry-row:hover .entry-grip,
  .entry-row:focus-within .entry-grip {
    opacity: 0.72;
  }

  .entry-grip:hover {
    opacity: 1;
    color: var(--ink);
  }

  .entry-main {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    text-align: left;
    min-width: 0;
    gap: 1px;
  }

  .entry-title {
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--ink);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .entry-main:hover .entry-title {
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .entry-note {
    font-size: 0.8125rem;
    color: var(--ink-3);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .entry-controls {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .entry-who {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 5px;
    border-radius: 999px;
    transition: background-color 0.14s var(--ease);
  }

  .entry-who:hover {
    background: var(--surface-sub);
  }

  .entry-faces {
    --avatar-size: 18px;
    display: inline-flex;
    align-items: center;
  }

  .entry-faces > :global(* + *) {
    margin-left: -6px;
  }

  .entry-total {
    min-width: 14px;
    font-size: 0.875rem;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    color: var(--ink-2);
    text-align: center;
  }

  .entry-total.zero {
    color: var(--ink-3);
    font-weight: 500;
  }

  .entry-who:hover .entry-total {
    color: var(--ink);
  }

  .me-add-btn {
    width: 26px;
    height: 26px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--surface-sub);
    color: var(--ink-2);
    transition:
      background-color 0.14s var(--ease),
      color 0.14s var(--ease);
  }

  .me-add-btn:hover {
    background: var(--cta-bg);
    color: var(--cta-fg);
  }

  .me-stepper {
    display: inline-flex;
    align-items: center;
    gap: 1px;
    padding: 2px;
    border-radius: 999px;
    background: var(--cta-bg);
    color: var(--cta-fg);
    font-variant-numeric: tabular-nums;
  }

  .me-step-btn {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--cta-fg);
    transition: background-color 0.14s var(--ease);
  }

  .me-step-btn:hover {
    background: color-mix(in srgb, var(--cta-fg) 16%, transparent);
  }

  .me-count {
    min-width: 18px;
    padding: 0 3px;
    text-align: center;
    font-size: 0.8125rem;
    font-weight: 700;
  }

  .slot-add-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    align-self: flex-start;
    margin-top: auto;
    margin-left: -6px;
    padding: 4px 8px;
    border-radius: 8px;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink-3);
    transition:
      color 0.14s var(--ease),
      background-color 0.14s var(--ease);
  }

  .slot-add-btn:hover {
    color: var(--ink);
    background: var(--surface-sub);
  }

  .day-empty-slots {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding: 14px 16px;
    border-left: 1px solid var(--line);
  }

  .quick-slot-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 5px 10px;
    border-radius: 999px;
    background: var(--surface-quiet);
    border: 1px solid var(--line);
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink-2);
    transition:
      background-color 0.14s var(--ease),
      color 0.14s var(--ease);
  }

  .quick-slot-btn:hover {
    background: var(--surface-sub);
    color: var(--ink);
  }

  .consumption-drag-ghost {
    width: auto;
    max-width: 240px;
  }

  .consumption-popover {
    position: fixed;
    inset: auto;
    margin: 0;
    width: min(304px, calc(100vw - 24px));
    padding: 10px;
    border: 1px solid var(--line);
    border-radius: 18px;
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .consumption-popover:not(:popover-open) {
    display: none;
  }

  .consumption-popover:popover-open {
    animation: menu-pop 0.15s var(--ease) both;
  }

  .pop-search {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 4px 4px 10px;
    border-radius: 12px;
    background: var(--surface-quiet);
    border: 1px solid var(--line);
  }

  .pop-search input {
    flex: 1;
    min-width: 0;
    min-height: 30px;
    padding: 2px 0;
    border: 0;
    background: transparent;
    box-shadow: none;
    font-size: 0.9375rem;
  }

  .pop-search input:focus {
    outline: none;
  }

  .pop-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: min(290px, 50dvh);
    overflow-y: auto;
  }

  .pop-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 8px 10px;
    border-radius: 11px;
    text-align: left;
    transition: background-color 0.14s var(--ease);
  }

  .pop-item:hover {
    background: var(--surface-quiet);
  }

  .pop-item.selected {
    background: var(--surface-sub);
  }

  .pop-item-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .pop-item-title {
    font-size: 0.9375rem;
    font-weight: 550;
    color: var(--ink);
    overflow-wrap: anywhere;
  }

  .pop-item-meta {
    font-size: 0.8125rem;
    color: var(--ink-3);
  }

  .pop-item.create-item {
    color: var(--link);
    border-top: 1px dashed var(--line-strong);
    border-radius: 0 0 11px 11px;
    margin-top: 4px;
    padding-top: 10px;
  }

  .pop-item.create-item .pop-item-title {
    color: var(--link);
    font-weight: 650;
  }

  .pop-empty {
    padding: 12px 10px;
    font-size: 0.875rem;
    color: var(--ink-3);
  }

  .pop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 2px 2px 8px 4px;
    border-bottom: 1px dashed var(--line-strong);
  }

  .pop-head-title {
    display: flex;
    align-items: baseline;
    gap: 7px;
    min-width: 0;
    flex-wrap: wrap;
  }

  .pop-head-title strong {
    font-size: 0.9375rem;
    font-weight: 700;
    color: var(--ink);
    overflow-wrap: anywhere;
  }

  .pop-head-meta {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
  }

  .pop-members {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: min(260px, 48dvh);
    overflow-y: auto;
    padding: 2px;
  }

  .pop-member-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .pop-stepper {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 999px;
    background: var(--surface-sub);
    font-variant-numeric: tabular-nums;
  }

  .pop-step-btn {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--ink-2);
    transition: background-color 0.14s var(--ease);
  }

  .pop-step-btn:hover:not(:disabled) {
    background: var(--surface);
    color: var(--ink);
  }

  .pop-step-val {
    min-width: 22px;
    text-align: center;
    font-size: 0.875rem;
    font-weight: 700;
    color: var(--ink);
  }

  .pop-step-val.zero {
    color: var(--ink-3);
    font-weight: 500;
  }

  .pop-foot {
    padding-top: 6px;
    border-top: 1px dashed var(--line-strong);
    display: flex;
    justify-content: flex-end;
  }

  .assign-days {
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-height: min(320px, 55dvh);
    overflow-y: auto;
    padding: 2px 4px;
  }

  .assign-day-group {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .assign-day-lbl {
    font-size: 0.8125rem;
    font-weight: 650;
    color: var(--ink-3);
  }

  .assign-slot-btns {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .assign-slot-btn {
    padding: 5px 10px;
    border-radius: 999px;
    background: var(--surface-quiet);
    border: 1px solid var(--line);
    font-size: 0.875rem;
    font-weight: 550;
    color: var(--ink);
    transition: background-color 0.14s var(--ease);
  }

  .assign-slot-btn:hover {
    background: var(--cta-bg);
    border-color: var(--cta-bg);
    color: var(--cta-fg);
  }

  @media (max-width: 760px) {
    .day-row {
      grid-template-columns: 1fr;
    }

    .day-rail {
      padding: 10px 14px;
      background: var(--surface-quiet);
      border-bottom: 1px solid var(--line);
      align-items: center;
    }

    .day-add-btn {
      opacity: 0.85;
      margin: 0;
    }

    .day-slots {
      grid-template-columns: 1fr;
    }

    .slot-cell {
      border-left: 0;
      border-top: 1px dashed var(--line-strong);
      padding: 12px 14px;
    }

    .slot-cell:first-child {
      border-top: 0;
    }

    .slot-edit-btn {
      opacity: 0.72;
    }

    .entry-row {
      grid-template-columns: minmax(0, 1fr) auto;
      padding: 6px 4px;
      margin: 0 -4px;
    }

    .entry-grip {
      display: none;
    }

    .day-empty-slots {
      border-left: 0;
      padding: 12px 14px;
    }
  }
</style>
