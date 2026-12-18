<script lang="ts">
  import { deserialize } from '$app/forms';
  import { refreshAll } from '$app/navigation';
  import { tick, untrack } from 'svelte';
  import { flip } from 'svelte/animate';
  import { cubicOut } from 'svelte/easing';
  import { slide } from 'svelte/transition';
  import {
    Check,
    ChevronRight,
    ChevronsDownUp,
    ChevronsUpDown,
    EllipsisVertical,
    GripVertical,
    Layers,
    Link2,
    Minus,
    Pencil,
    Plus,
    ShoppingBasket,
    Trash2,
    Users,
    X
  } from '@lucide/svelte';
  import CopyLinkButton from '#lib/CopyLinkButton.svelte';
  import Modal from '#lib/Modal.svelte';
  import NameBubble from '#lib/NameBubble.svelte';
  import { slidePill } from '#lib/slide-pill.ts';
  import {
    buildTripUrl,
    type BringFilter,
    type ListMode,
    type TripRouteState
  } from '#lib/trip-url.ts';
  import type {
    BringItem,
    Member,
    ShoppingItem,
    ShoppingList,
    ShoppingPortion,
    ShoppingSubItem
  } from '#lib/types.ts';

  type DraftSubItem = {
    key: string;
    id?: string;
    title: string;
    amount: string;
    unit: string;
    bought: boolean;
  };

  type DragKind = 'list' | 'shopping' | 'sub' | 'draft-sub' | 'bring';

  type ActiveDrag = {
    kind: DragKind;
    id: string;
    pointerId: number;
    parentId: string;
    originParentId: string;
    done: boolean;
    label: string;
    meta: string;
    startX: number;
    startY: number;
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
    width: number;
    started: boolean;
    changed: boolean;
    snapshotLists?: ShoppingList[];
    snapshotBring?: BringItem[];
    snapshotDraftSubs?: DraftSubItem[];
  };

  let {
    tripId,
    members,
    currentMemberId,
    shoppingLists,
    bringItems,
    route,
    onRouteChange,
    onCopyUrl,
    onNotice
  }: {
    tripId: string;
    members: Member[];
    currentMemberId: string | null;
    shoppingLists: ShoppingList[];
    bringItems: BringItem[];
    route: TripRouteState;
    onRouteChange: (patch: Partial<TripRouteState>, options?: { replace?: boolean }) => void;
    onCopyUrl: (href: string, toastText?: string) => Promise<boolean>;
    onNotice: (text: string) => void;
  } = $props();

  let localLists = $state<ShoppingList[]>([]);
  let localBring = $state<BringItem[]>([]);
  let inFlight = 0;

  $effect(() => {
    const incomingLists = shoppingLists;
    const incomingBring = bringItems;
    if (inFlight === 0) {
      localLists = incomingLists.map((list) => ({
        ...list,
        items: list.items.map((item) => ({
          ...item,
          portions: item.portions.map((portion) => ({ ...portion })),
          sub_items: item.sub_items.map((sub) => ({ ...sub }))
        }))
      }));
      localBring = incomingBring.map((item) => ({ ...item }));
    }
  });

  const mode = $derived<ListMode>(route.mode);
  let modeDir = $state<'next' | 'prev' | 'none'>('none');
  let prevMode: ListMode = untrack(() => route.mode);
  const buyFilter = $derived(route.list);
  const hideBought = $derived(route.hideBought);
  const bringFilter = $derived<BringFilter>(route.bringFilter);

  $effect(() => {
    const next = route.mode;
    if (next !== prevMode) {
      modeDir = next === 'bring' ? 'next' : 'prev';
      prevMode = next;
      error = '';
      closeMenu();
      hidePortionsPopover();
    }
  });

  function setMode(next: ListMode) {
    if (next === mode) return;
    modeDir = next === 'bring' ? 'next' : 'prev';
    prevMode = next;
    error = '';
    closeMenu();
    hidePortionsPopover();
    onRouteChange({
      tab: 'lists',
      mode: next,
      list: 'all',
      hideBought: false,
      item: '',
      itemView: '',
      bringFilter: 'all',
      person: '',
      bring: '',
      bringEdit: false
    });
  }

  function setBuyFilter(nextList: string) {
    closeMenu();
    hidePortionsPopover();
    onRouteChange({
      tab: 'lists',
      mode: 'buy',
      list: nextList,
      hideBought,
      item: '',
      itemView: ''
    });
  }

  function setHideBought(nextHide: boolean) {
    onRouteChange(
      {
        tab: 'lists',
        mode: 'buy',
        list: buyFilter,
        hideBought: nextHide,
        item: route.item,
        itemView: route.itemView
      },
      { replace: true }
    );
  }

  function setBringFilter(nextFilter: BringFilter) {
    onRouteChange({
      tab: 'lists',
      mode: 'bring',
      bringFilter: nextFilter,
      person: '',
      bring: '',
      bringEdit: false
    });
  }

  function flipDuration(): number {
    if (typeof window !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
      return 0;
    return activeDrag?.started ? 140 : 220;
  }

  let activeDrag = $state<ActiveDrag | null>(null);
  let listDragPaddingTop = $state(0);
  let listDragMinHeight = $state(0);
  const isDraggingLists = $derived(Boolean(activeDrag?.started && activeDrag.kind === 'list'));
  let showNewList = $state(false);
  let unassignedEverybody = $state(false);
  let unassignedCount = $state('');
  let error = $state('');

  let editingList = $state<ShoppingList | null>(null);
  let deletingList = $state<ShoppingList | null>(null);
  let editingShoppingItem = $state<ShoppingItem | null>(null);
  let editingBringItem = $state<BringItem | null>(null);

  let inlinePortionKey = $state('');
  let inlinePortionAmount = $state('');
  let inlinePortionInput = $state<HTMLInputElement | null>(null);

  let inlineSubQtyId = $state('');
  let inlineSubAmount = $state('');
  let inlineSubUnit = $state('');
  let inlineSubAmountInput = $state<HTMLInputElement | null>(null);

  let collapsedIds = $state<Record<string, boolean>>({});
  let bumpedItemId = $state('');
  let bumpTimer: ReturnType<typeof setTimeout> | undefined;
  let highlightedKey = $state('');
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  let lastHandledTarget = '';

  function highlightTarget(key: string, selector: string) {
    highlightedKey = key;
    clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => {
      if (highlightedKey === key) highlightedKey = '';
    }, 2400);
    void tick().then(() => {
      const target = document.querySelector<HTMLElement>(selector);
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  let draftEditAmount = $state('1');
  let draftEditPortionSize = $state('1');
  let draftSubs = $state<DraftSubItem[]>([]);
  let draftNewSubTitle = $state('');
  let draftNewSubAmount = $state('');
  let draftNewSubUnit = $state('');
  let draftNewSubInput = $state<HTMLInputElement | null>(null);

  let openMenuItem = $state<ShoppingItem | null>(null);
  let menuEl = $state<HTMLDivElement | null>(null);
  let menuAnchor: HTMLElement | null = null;

  let openPortionsItemId = $state('');
  let portionsEl = $state<HTMLDivElement | null>(null);
  let portionsAnchor: HTMLElement | null = null;
  let draftPortionStep = $state('');
  let draftPortionUnit = $state('');

  const memberById = $derived(new Map(members.map((member) => [member.id, member])));
  const currentMember = $derived(
    currentMemberId ? (memberById.get(currentMemberId) ?? null) : null
  );
  const orderedMembers = $derived([
    ...members.filter((member) => member.id === currentMemberId),
    ...members.filter((member) => member.id !== currentMemberId)
  ]);
  function findShoppingItem(itemId: string): ShoppingItem | null {
    if (!itemId) return null;
    for (const list of localLists) {
      const found = list.items.find((entry) => entry.id === itemId);
      if (found) return found;
    }
    return null;
  }

  const openPortionsItem = $derived(findShoppingItem(openPortionsItemId));

  $effect(() => {
    if (route.tab !== 'lists') return;
    if (route.mode === 'buy') {
      const targetId = route.item;
      const targetView = route.itemView;
      const item = findShoppingItem(targetId);

      if (targetView === 'edit') {
        hidePortionsPopover();
        if (item && editingShoppingItem?.id !== item.id) {
          populateShoppingItemDraft(item);
        } else if (!item && editingShoppingItem) {
          editingShoppingItem = null;
        }
      } else if (editingShoppingItem) {
        editingShoppingItem = null;
      }

      if (targetView === 'portions' && item) {
        if (openPortionsItemId !== item.id || !portionsEl?.matches(':popover-open')) {
          openPortionsItemId = item.id;
          draftPortionStep = formatAmount(item.portion_size);
          draftPortionUnit = item.unit;
          void tick().then(() => {
            const trigger =
              portionsAnchor && portionsAnchor.isConnected
                ? portionsAnchor
                : document.querySelector<HTMLElement>(`[data-portions-trigger="${item.id}"]`);
            if (!portionsEl || !trigger) return;
            portionsAnchor = trigger;
            if (!portionsEl.matches(':popover-open')) portionsEl.showPopover();
            positionPopover(portionsEl, trigger);
          });
        }
      } else if (openPortionsItemId) {
        hidePortionsPopover();
      }

      if (targetId && item) {
        if (item.sub_items.length > 0 && collapsedIds[item.id]) {
          collapsedIds = { ...collapsedIds, [item.id]: false };
        }
        const sig = `buy:${route.list}:${targetId}:${targetView}`;
        if (!targetView && sig !== lastHandledTarget) {
          lastHandledTarget = sig;
          highlightTarget(`item:${item.id}`, `[data-shopping-item-id="${item.id}"]`);
        }
      } else if (!targetId) {
        lastHandledTarget = '';
      }
      if (editingBringItem) editingBringItem = null;
    } else {
      hidePortionsPopover();
      if (editingShoppingItem) editingShoppingItem = null;
      const bringId = route.bring;
      const bringItem = bringId ? (localBring.find((entry) => entry.id === bringId) ?? null) : null;
      if (route.bringEdit && bringItem) {
        if (editingBringItem?.id !== bringItem.id) {
          editingBringItem = bringItem;
          error = '';
        }
      } else if (editingBringItem) {
        editingBringItem = null;
      }

      if (bringId && bringItem && !route.bringEdit) {
        const sig = `bring:${bringId}`;
        if (sig !== lastHandledTarget) {
          lastHandledTarget = sig;
          highlightTarget(`bring:${bringItem.id}`, `[data-bring-item-id="${bringItem.id}"]`);
        }
      } else if (route.person && !bringId) {
        const sig = `bring-person:${route.person}`;
        if (sig !== lastHandledTarget) {
          lastHandledTarget = sig;
          highlightTarget(`person:${route.person}`, `[data-bring-person-id="${route.person}"]`);
        }
      } else if (!bringId && !route.person) {
        lastHandledTarget = '';
      }
    }
  });

  const activeBuyFilter = $derived(
    buyFilter === 'all' || localLists.some((list) => list.id === buyFilter) ? buyFilter : 'all'
  );
  const visibleLists = $derived(
    activeBuyFilter === 'all'
      ? localLists
      : localLists.filter((list) => list.id === activeBuyFilter)
  );
  function isItemBought(item: ShoppingItem): boolean {
    return item.sub_items.length > 0 ? item.sub_items.every((sub) => sub.bought) : item.bought;
  }

  function isExpanded(item: ShoppingItem): boolean {
    return !collapsedIds[item.id];
  }

  function toggleExpanded(itemId: string) {
    inlineSubQtyId = '';
    collapsedIds = { ...collapsedIds, [itemId]: !collapsedIds[itemId] };
  }

  function listCompoundItems(list: ShoppingList): ShoppingItem[] {
    return sortedShoppingItems(list).filter((item) => item.sub_items.length > 0);
  }

  function anyListExpanded(list: ShoppingList): boolean {
    return listCompoundItems(list).some((item) => isExpanded(item));
  }

  function toggleCollapseAll(list: ShoppingList) {
    const compound = listCompoundItems(list);
    if (!compound.length) return;
    const collapse = compound.some((item) => isExpanded(item));
    const next = { ...collapsedIds };
    for (const item of compound) next[item.id] = collapse;
    collapsedIds = next;
    inlineSubQtyId = '';
  }

  function slideDuration(): number {
    if (typeof window !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
      return 0;
    return 180;
  }

  function triggerBump(itemId: string) {
    bumpedItemId = itemId;
    clearTimeout(bumpTimer);
    bumpTimer = setTimeout(() => {
      if (bumpedItemId === itemId) bumpedItemId = '';
    }, 260);
  }

  const buyOpenCount = $derived(
    localLists.reduce(
      (sum, list) =>
        sum +
        list.items.reduce(
          (itemSum, item) =>
            itemSum +
            (item.sub_items.length > 0
              ? item.sub_items.filter((sub) => !sub.bought).length
              : item.bought
                ? 0
                : 1),
          0
        ),
      0
    )
  );
  const totalBought = $derived(
    localLists.reduce(
      (sum, list) =>
        sum +
        list.items.reduce(
          (itemSum, item) =>
            itemSum +
            (item.sub_items.length > 0
              ? item.sub_items.filter((sub) => sub.bought).length
              : item.bought
                ? 1
                : 0),
          0
        ),
      0
    )
  );
  const bringOpenCount = $derived(localBring.filter((item) => !item.done).length);
  const unassignedBring = $derived(localBring.filter((item) => item.member_id === null));
  const shownBringMembers = $derived(
    bringFilter === 'mine'
      ? orderedMembers.filter((member) => member.id === currentMemberId)
      : bringFilter === 'unassigned'
        ? []
        : orderedMembers
  );

  function roundAmount(value: number): number {
    return Math.round(value * 1000) / 1000;
  }

  function formatAmount(value: number): string {
    const rounded = roundAmount(value);
    return Number.isInteger(rounded) ? String(rounded) : String(rounded);
  }

  function nextPortionCount(count: number, delta: -1 | 1): number {
    if (count <= 0) return delta > 0 ? 1 : 0;
    return Math.max(0, roundAmount(count + delta));
  }

  function sumPortions(portions: ShoppingPortion[]): number {
    return roundAmount(portions.reduce((sum, entry) => sum + entry.amount, 0));
  }

  function memberPortion(item: ShoppingItem, memberId: string): number {
    return item.portions.find((entry) => entry.member_id === memberId)?.amount ?? 0;
  }

  function portionCount(item: ShoppingItem): number {
    return item.portions.filter((entry) => entry.amount > 0 && memberById.has(entry.member_id))
      .length;
  }

  function splitPortionMembers(item: ShoppingItem): { active: Member[]; waiting: Member[] } {
    const active: Member[] = [];
    const waiting: Member[] = [];
    for (const member of orderedMembers) {
      if (memberPortion(item, member.id) > 0) active.push(member);
      else waiting.push(member);
    }
    return { active, waiting };
  }

  function sortedShoppingItems(list: ShoppingList): ShoppingItem[] {
    const unbought = list.items.filter((item) => !isItemBought(item));
    if (hideBought) {
      const targetedBought =
        route.item && list.items.find((item) => item.id === route.item && isItemBought(item));
      return targetedBought ? [...unbought, targetedBought] : unbought;
    }
    return [...unbought, ...list.items.filter((item) => isItemBought(item))];
  }

  function sortedSubItems(item: ShoppingItem): ShoppingSubItem[] {
    const unbought = item.sub_items.filter((sub) => !sub.bought);
    if (hideBought) return unbought;
    return [...unbought, ...item.sub_items.filter((sub) => sub.bought)];
  }

  function sortedBringItems(memberId: string): BringItem[] {
    const items = localBring.filter((item) => item.member_id === memberId);
    return [...items.filter((item) => !item.done), ...items.filter((item) => item.done)];
  }

  function cloneLists(lists: ShoppingList[]): ShoppingList[] {
    return lists.map((list) => ({
      ...list,
      items: list.items.map((item) => ({
        ...item,
        portions: item.portions.map((portion) => ({ ...portion })),
        sub_items: item.sub_items.map((sub) => ({ ...sub }))
      }))
    }));
  }

  function cloneBring(items: BringItem[]): BringItem[] {
    return items.map((item) => ({ ...item }));
  }

  function reorderArray<T>(items: T[], fromIndex: number, toIndex: number): T[] {
    const next = [...items];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    return next;
  }

  function computeSlotIndex(siblings: HTMLElement[], pointerY: number): number {
    let index = 0;
    for (const el of siblings) {
      const rect = el.getBoundingClientRect();
      const transform = getComputedStyle(el).transform;
      const offsetY = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m42 : 0;
      const layoutTop = rect.top - offsetY;
      const height = el.offsetHeight || rect.height;
      if (pointerY > layoutTop + height / 2) index++;
    }
    return index;
  }

  function startDrag(
    event: PointerEvent,
    config: {
      kind: DragKind;
      id: string;
      parentId: string;
      done: boolean;
      label: string;
      meta?: string;
    }
  ) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (config.id.startsWith('temp-')) return;
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    hidePortionsPopover();
    inlinePortionKey = '';
    inlineSubQtyId = '';
    const rowSelector: Record<DragKind, string> = {
      list: '[data-shopping-list-id]',
      shopping: '[data-shopping-item-id]',
      sub: '[data-sub-item-id]',
      'draft-sub': '[data-draft-sub-key]',
      bring: '[data-bring-item-id]'
    };
    const row = (event.currentTarget as HTMLElement).closest<HTMLElement>(rowSelector[config.kind]);
    const rect = row?.getBoundingClientRect();
    activeDrag = {
      kind: config.kind,
      id: config.id,
      pointerId: event.pointerId,
      parentId: config.parentId,
      originParentId: config.parentId,
      done: config.done,
      label: config.label,
      meta: config.meta ?? '',
      startX: event.clientX,
      startY: event.clientY,
      x: rect ? rect.left : event.clientX - 24,
      y: rect ? rect.top : event.clientY - 20,
      offsetX: rect ? event.clientX - rect.left : 24,
      offsetY: rect ? event.clientY - rect.top : 20,
      width: rect ? rect.width : 280,
      started: false,
      changed: false,
      snapshotLists:
        config.kind === 'list' || config.kind === 'shopping' || config.kind === 'sub'
          ? cloneLists(localLists)
          : undefined,
      snapshotBring: config.kind === 'bring' ? cloneBring(localBring) : undefined,
      snapshotDraftSubs:
        config.kind === 'draft-sub' ? draftSubs.map((sub) => ({ ...sub })) : undefined
    };
  }

  function moveShoppingListLocal(listId: string, targetSlot: number): boolean {
    const currentIndex = localLists.findIndex((entry) => entry.id === listId);
    if (currentIndex < 0) return false;
    const clamped = Math.max(0, Math.min(targetSlot, localLists.length - 1));
    if (currentIndex === clamped) return false;
    localLists = reorderArray(localLists, currentIndex, clamped);
    return true;
  }

  function moveShoppingItemLocal(
    itemId: string,
    targetListId: string,
    targetSlotInGroup: number,
    boughtGroup: boolean
  ): boolean {
    let sourceListId = '';
    let dragged: ShoppingItem | null = null;
    for (const list of localLists) {
      const found = list.items.find((entry) => entry.id === itemId);
      if (found) {
        sourceListId = list.id;
        dragged = found;
        break;
      }
    }
    if (!dragged) return false;

    const targetList = localLists.find((list) => list.id === targetListId);
    if (!targetList) return false;

    const targetSorted = sortedShoppingItems(targetList);
    const groupItems = targetSorted.filter((entry) => isItemBought(entry) === boughtGroup);
    const currentIndex =
      sourceListId === targetListId ? groupItems.findIndex((entry) => entry.id === itemId) : -1;
    const withoutDragged = groupItems.filter((entry) => entry.id !== itemId);
    const clampedSlot = Math.max(0, Math.min(targetSlotInGroup, withoutDragged.length));
    if (sourceListId === targetListId && currentIndex === clampedSlot) return false;

    const updatedItem: ShoppingItem =
      sourceListId === targetListId ? dragged : { ...dragged, list_id: targetListId };
    const nextGroup = [...withoutDragged];
    nextGroup.splice(clampedSlot, 0, updatedItem);
    const otherGroup = targetList.items.filter(
      (entry) => entry.id !== itemId && isItemBought(entry) !== boughtGroup
    );
    const nextTargetItems = boughtGroup
      ? [...otherGroup, ...nextGroup]
      : [...nextGroup, ...otherGroup];

    localLists = localLists.map((list) => {
      if (list.id === targetListId) return { ...list, items: nextTargetItems };
      if (list.id === sourceListId)
        return { ...list, items: list.items.filter((entry) => entry.id !== itemId) };
      return list;
    });
    return true;
  }

  function moveSubItemLocal(
    parentItemId: string,
    subId: string,
    targetSlotInGroup: number,
    boughtGroup: boolean
  ): boolean {
    const parent = findShoppingItem(parentItemId);
    if (!parent) return false;
    const dragged = parent.sub_items.find((sub) => sub.id === subId);
    if (!dragged) return false;
    const group = parent.sub_items.filter((sub) => sub.bought === boughtGroup);
    const currentIndex = group.findIndex((sub) => sub.id === subId);
    const without = group.filter((sub) => sub.id !== subId);
    const clamped = Math.max(0, Math.min(targetSlotInGroup, without.length));
    if (currentIndex === clamped) return false;

    const nextGroup = [...without];
    nextGroup.splice(clamped, 0, dragged);
    const otherGroup = parent.sub_items.filter((sub) => sub.bought !== boughtGroup);
    const nextSubs = boughtGroup ? [...otherGroup, ...nextGroup] : [...nextGroup, ...otherGroup];

    localLists = localLists.map((list) =>
      list.id === parent.list_id
        ? {
            ...list,
            items: list.items.map((entry) =>
              entry.id === parent.id ? { ...entry, sub_items: nextSubs } : entry
            )
          }
        : list
    );
    return true;
  }

  function moveBringItemLocal(
    itemId: string,
    targetMemberId: string | null,
    targetSlotInGroup: number,
    doneGroup: boolean
  ): boolean {
    const dragged = localBring.find((entry) => entry.id === itemId);
    if (!dragged) return false;
    if (targetMemberId === null && dragged.done) return false;

    const targetItems = localBring.filter((entry) => entry.member_id === targetMemberId);
    const group = targetItems.filter((entry) => entry.done === doneGroup);
    const currentIndex =
      dragged.member_id === targetMemberId ? group.findIndex((entry) => entry.id === itemId) : -1;
    const without = group.filter((entry) => entry.id !== itemId);
    const clamped = Math.max(0, Math.min(targetSlotInGroup, without.length));
    if (dragged.member_id === targetMemberId && currentIndex === clamped) return false;

    const updated: BringItem =
      dragged.member_id === targetMemberId ? dragged : { ...dragged, member_id: targetMemberId };
    const nextGroup = [...without];
    nextGroup.splice(clamped, 0, updated);
    const otherGroup = targetItems.filter(
      (entry) => entry.id !== itemId && entry.done !== doneGroup
    );
    const nextCardItems = doneGroup ? [...otherGroup, ...nextGroup] : [...nextGroup, ...otherGroup];
    const outsideTarget = localBring.filter(
      (entry) => entry.id !== itemId && entry.member_id !== targetMemberId
    );
    localBring = [...outsideTarget, ...nextCardItems];
    return true;
  }

  function handleDragMove(event: PointerEvent) {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return;
    if (!activeDrag.started) {
      if (Math.hypot(event.clientX - activeDrag.startX, event.clientY - activeDrag.startY) < 4)
        return;
      if (activeDrag.kind === 'list') {
        const stackEl = document.querySelector<HTMLElement>('.list-stack');
        const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-shopping-list-id]'));
        const draggedIndex = cards.findIndex((el) => el.dataset.shoppingListId === activeDrag?.id);
        if (stackEl && draggedIndex >= 0) {
          const stackRect = stackEl.getBoundingClientRect();
          const draggedRect = cards[draggedIndex].getBoundingClientRect();
          const offsetBefore = draggedRect.top - stackRect.top;
          let collapsedBefore = 0;
          for (let i = 0; i < draggedIndex; i++) {
            const head = cards[i].querySelector<HTMLElement>('.list-card-head');
            collapsedBefore += (head ? head.getBoundingClientRect().height : 56) + 2 + 10;
          }
          listDragPaddingTop = Math.max(0, Math.round(offsetBefore - collapsedBefore));
          listDragMinHeight = Math.ceil(stackRect.height);
        }
        activeDrag.started = true;
        activeDrag.x = event.clientX - activeDrag.offsetX;
        activeDrag.y = event.clientY - activeDrag.offsetY;
        event.preventDefault();
        return;
      }
      activeDrag.started = true;
    }
    event.preventDefault();
    activeDrag.x = event.clientX - activeDrag.offsetX;
    activeDrag.y = event.clientY - activeDrag.offsetY;

    if (activeDrag.kind !== 'draft-sub') {
      if (event.clientY < 68) window.scrollBy(0, -14);
      else if (event.clientY > innerHeight - 68) window.scrollBy(0, 14);
    }

    if (activeDrag.kind === 'list') {
      const siblings = Array.from(
        document.querySelectorAll<HTMLElement>('[data-shopping-list-id]')
      ).filter((el) => el.dataset.shoppingListId !== activeDrag?.id);
      const slot = computeSlotIndex(siblings, event.clientY);
      if (moveShoppingListLocal(activeDrag.id, slot)) {
        activeDrag.changed = true;
      }
    } else if (activeDrag.kind === 'shopping') {
      const lists = Array.from(document.querySelectorAll<HTMLElement>('[data-shopping-list-id]'));
      let targetListEl = lists.find((el) => {
        const rect = el.getBoundingClientRect();
        return (
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom
        );
      });
      if (!targetListEl) {
        targetListEl = lists.find((el) => el.dataset.shoppingListId === activeDrag?.parentId);
      }
      const targetListId = targetListEl?.dataset.shoppingListId;
      if (!targetListEl || !targetListId) return;
      const boughtAttr = activeDrag.done ? '1' : '0';
      const siblings = Array.from(
        targetListEl.querySelectorAll<HTMLElement>(
          `[data-shopping-item-id][data-shopping-bought="${boughtAttr}"]`
        )
      ).filter((el) => el.dataset.shoppingItemId !== activeDrag?.id);
      const slot = computeSlotIndex(siblings, event.clientY);
      if (moveShoppingItemLocal(activeDrag.id, targetListId, slot, activeDrag.done)) {
        activeDrag.parentId = targetListId;
        activeDrag.changed = true;
      }
    } else if (activeDrag.kind === 'sub') {
      const listEl = document.querySelector<HTMLElement>(
        `[data-sub-list-item-id="${activeDrag.parentId}"]`
      );
      if (!listEl) return;
      const boughtAttr = activeDrag.done ? '1' : '0';
      const siblings = Array.from(
        listEl.querySelectorAll<HTMLElement>(`[data-sub-item-id][data-sub-bought="${boughtAttr}"]`)
      ).filter((el) => el.dataset.subItemId !== activeDrag?.id);
      const slot = computeSlotIndex(siblings, event.clientY);
      if (moveSubItemLocal(activeDrag.parentId, activeDrag.id, slot, activeDrag.done)) {
        activeDrag.changed = true;
      }
    } else if (activeDrag.kind === 'draft-sub') {
      const listEl = document.querySelector<HTMLElement>('.ing-editor-list');
      if (!listEl) return;
      const siblings = Array.from(
        listEl.querySelectorAll<HTMLElement>('[data-draft-sub-key]')
      ).filter((el) => el.dataset.draftSubKey !== activeDrag?.id);
      const slot = computeSlotIndex(siblings, event.clientY);
      const currentIndex = draftSubs.findIndex((sub) => sub.key === activeDrag?.id);
      if (currentIndex >= 0 && currentIndex !== slot) {
        draftSubs = reorderArray(draftSubs, currentIndex, slot);
        activeDrag.changed = true;
      }
    } else if (activeDrag.kind === 'bring') {
      const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-bring-card-member]'));
      let targetCard = cards.find((el) => {
        const rect = el.getBoundingClientRect();
        return (
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom
        );
      });
      if (!targetCard) {
        targetCard = cards.find(
          (el) => (el.dataset.bringCardMember ?? '') === activeDrag?.parentId
        );
      }
      if (!targetCard) return;
      const targetMemberKey = targetCard.dataset.bringCardMember ?? '';
      const targetMemberId = targetMemberKey || null;
      if (targetMemberId === null && activeDrag.done) return;
      const doneAttr = activeDrag.done ? '1' : '0';
      const siblings = Array.from(
        targetCard.querySelectorAll<HTMLElement>(
          `[data-bring-item-id][data-bring-done="${doneAttr}"]`
        )
      ).filter((el) => el.dataset.bringItemId !== activeDrag?.id);
      const slot = computeSlotIndex(siblings, event.clientY);
      if (moveBringItemLocal(activeDrag.id, targetMemberId, slot, activeDrag.done)) {
        activeDrag.parentId = targetMemberKey;
        activeDrag.changed = true;
      }
    }
  }

  function cancelDrag() {
    if (!activeDrag) return;
    const drag = activeDrag;
    listDragPaddingTop = 0;
    listDragMinHeight = 0;
    activeDrag = null;
    if (!drag.changed) return;
    if (drag.snapshotLists) localLists = drag.snapshotLists;
    if (drag.snapshotBring) localBring = drag.snapshotBring;
    if (drag.snapshotDraftSubs) draftSubs = drag.snapshotDraftSubs;
  }

  async function persistShoppingListOrder() {
    const ids = localLists.map((entry) => entry.id).filter((id) => !id.startsWith('temp-'));
    const result = await postAction('reorderShoppingLists', {
      ids: JSON.stringify(ids)
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function persistShoppingOrder(listId: string) {
    const list = localLists.find((entry) => entry.id === listId);
    if (!list) return;
    const ids = list.items.map((entry) => entry.id).filter((id) => !id.startsWith('temp-'));
    const result = await postAction('reorderShoppingItems', {
      list_id: listId,
      ids: JSON.stringify(ids)
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function persistSubOrder(itemId: string) {
    const item = findShoppingItem(itemId);
    if (!item) return;
    const ids = item.sub_items.map((sub) => sub.id).filter((id) => !id.startsWith('temp-'));
    const result = await postAction('reorderShoppingSubItems', {
      item_id: itemId,
      ids: JSON.stringify(ids)
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function persistBringOrder(memberKey: string) {
    const memberId = memberKey || null;
    const ids = localBring
      .filter((entry) => entry.member_id === memberId)
      .map((entry) => entry.id)
      .filter((id) => !id.startsWith('temp-'));
    const result = await postAction('reorderBringItems', {
      member_id: memberKey,
      ids: JSON.stringify(ids)
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function finishDrag(event: PointerEvent) {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return;
    const drag = activeDrag;
    const dropTop =
      drag.kind === 'list' && drag.started
        ? (document
            .querySelector<HTMLElement>(`[data-shopping-list-id="${drag.id}"]`)
            ?.getBoundingClientRect().top ?? null)
        : null;
    const hadListPadding = drag.kind === 'list' && listDragPaddingTop > 0;
    listDragPaddingTop = 0;
    listDragMinHeight = 0;
    activeDrag = null;
    if (dropTop !== null) {
      await tick();
      const el = document.querySelector<HTMLElement>(`[data-shopping-list-id="${drag.id}"]`);
      if (el) {
        const afterTop = el.getBoundingClientRect().top;
        if (hadListPadding || afterTop < 64 || afterTop > innerHeight - 120) {
          const targetTop = Math.max(72, Math.min(dropTop, innerHeight - 140));
          window.scrollBy(0, afterTop - targetTop);
        }
      }
    }
    if (!drag.started || !drag.changed) return;
    error = '';
    if (drag.kind === 'list') {
      await persistShoppingListOrder();
    } else if (drag.kind === 'shopping') {
      await persistShoppingOrder(drag.parentId);
    } else if (drag.kind === 'sub') {
      await persistSubOrder(drag.parentId);
    } else if (drag.kind === 'bring') {
      await persistBringOrder(drag.parentId);
    }
  }

  async function nudgeShoppingList(list: ShoppingList, delta: -1 | 1) {
    const idx = localLists.findIndex((entry) => entry.id === list.id);
    const next = idx + delta;
    if (idx < 0 || next < 0 || next >= localLists.length) return;
    if (moveShoppingListLocal(list.id, next)) {
      await persistShoppingListOrder();
    }
  }

  async function nudgeShoppingItem(item: ShoppingItem, delta: -1 | 1) {
    const list = localLists.find((entry) => entry.id === item.list_id);
    if (!list) return;
    const bought = isItemBought(item);
    const group = sortedShoppingItems(list).filter((entry) => isItemBought(entry) === bought);
    const idx = group.findIndex((entry) => entry.id === item.id);
    const next = idx + delta;
    if (idx < 0 || next < 0 || next >= group.length) return;
    if (moveShoppingItemLocal(item.id, item.list_id, next, bought)) {
      await persistShoppingOrder(item.list_id);
    }
  }

  async function nudgeSubItem(item: ShoppingItem, sub: ShoppingSubItem, delta: -1 | 1) {
    const group = sortedSubItems(item).filter((entry) => entry.bought === sub.bought);
    const idx = group.findIndex((entry) => entry.id === sub.id);
    const next = idx + delta;
    if (idx < 0 || next < 0 || next >= group.length) return;
    if (moveSubItemLocal(item.id, sub.id, next, sub.bought)) {
      await persistSubOrder(item.id);
    }
  }

  function nudgeDraftSub(key: string, delta: -1 | 1) {
    const idx = draftSubs.findIndex((sub) => sub.key === key);
    const next = idx + delta;
    if (idx < 0 || next < 0 || next >= draftSubs.length) return;
    draftSubs = reorderArray(draftSubs, idx, next);
  }

  async function nudgeBringItem(item: BringItem, delta: -1 | 1) {
    const items = item.member_id === null ? unassignedBring : sortedBringItems(item.member_id);
    const group = items.filter((entry) => entry.done === item.done);
    const idx = group.findIndex((entry) => entry.id === item.id);
    const next = idx + delta;
    if (idx < 0 || next < 0 || next >= group.length) return;
    if (moveBringItemLocal(item.id, item.member_id, next, item.done)) {
      await persistBringOrder(item.member_id ?? '');
    }
  }

  async function postAction(
    action: string,
    fields: Record<string, string>
  ): Promise<{ ok: true; data?: Record<string, unknown> } | { ok: false; error: string }> {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.set(key, value);
    inFlight++;
    try {
      const response = await fetch(`?/${action}`, {
        method: 'POST',
        body,
        headers: { accept: 'application/json' }
      });
      const result = deserialize(await response.text());
      if (result.type === 'success') {
        return { ok: true, data: result.data as Record<string, unknown> | undefined };
      }
      if (result.type === 'failure') {
        return { ok: false, error: String(result.data?.error || 'Could not save.') };
      }
      return { ok: false, error: 'Could not save.' };
    } catch {
      return { ok: false, error: 'Connection failed. Try again.' };
    } finally {
      inFlight--;
    }
  }

  function closeMenu() {
    openMenuItem = null;
    menuAnchor = null;
    if (menuEl?.matches(':popover-open')) menuEl.hidePopover();
  }

  function hidePortionsPopover() {
    openPortionsItemId = '';
    portionsAnchor = null;
    inlinePortionKey = '';
    if (portionsEl?.matches(':popover-open')) portionsEl.hidePopover();
  }

  function closePortions() {
    const hadOpen = Boolean(openPortionsItemId || route.itemView === 'portions');
    hidePortionsPopover();
    if (hadOpen && route.mode === 'buy' && route.itemView === 'portions') {
      onRouteChange({
        tab: 'lists',
        mode: 'buy',
        list: buyFilter,
        hideBought,
        item: '',
        itemView: ''
      });
    }
  }

  function positionPopover(el: HTMLElement, anchor: HTMLElement) {
    const bounds = anchor.getBoundingClientRect();
    const popup = el.getBoundingClientRect();
    const left = Math.max(12, Math.min(bounds.right - popup.width, innerWidth - popup.width - 12));
    const spaceBelow = innerHeight - bounds.bottom - 12;
    const spaceAbove = bounds.top - 12;
    const top =
      popup.height + 6 <= spaceBelow || spaceBelow >= spaceAbove
        ? Math.min(bounds.bottom + 6, Math.max(12, innerHeight - popup.height - 12))
        : Math.max(12, bounds.top - popup.height - 6);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }

  async function toggleMenu(item: ShoppingItem, trigger: HTMLElement) {
    closePortions();
    if (openMenuItem?.id === item.id) {
      closeMenu();
      return;
    }
    openMenuItem = item;
    menuAnchor = trigger;
    await tick();
    if (!menuEl || !menuAnchor) return;
    if (!menuEl.matches(':popover-open')) menuEl.showPopover();
    positionPopover(menuEl, menuAnchor);
  }

  async function togglePortions(item: ShoppingItem, trigger: HTMLElement) {
    closeMenu();
    inlinePortionKey = '';
    if (openPortionsItemId === item.id) {
      closePortions();
      return;
    }
    openPortionsItemId = item.id;
    portionsAnchor = trigger;
    draftPortionStep = formatAmount(item.portion_size);
    draftPortionUnit = item.unit;
    onRouteChange({
      tab: 'lists',
      mode: 'buy',
      list: buyFilter,
      hideBought,
      item: item.id,
      itemView: 'portions'
    });
    await tick();
    if (!portionsEl || !portionsAnchor) return;
    if (!portionsEl.matches(':popover-open')) portionsEl.showPopover();
    positionPopover(portionsEl, portionsAnchor);
  }

  async function savePortionConfig(event: SubmitEvent, item: ShoppingItem) {
    event.preventDefault();
    const rawStep = draftPortionStep.trim().replace(',', '.');
    const parsed = Number(rawStep);
    if (!rawStep || !Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000) {
      error = 'Enter a quantity greater than zero.';
      return;
    }
    const nextSize = roundAmount(parsed);
    const nextUnit = draftPortionUnit.trim().slice(0, 20);
    draftPortionStep = formatAmount(nextSize);
    draftPortionUnit = nextUnit;
    if (item.portion_size === nextSize && item.unit === nextUnit) return;
    const nextAmount =
      item.portions.length > 0 ? roundAmount(sumPortions(item.portions) * nextSize) : item.amount;
    if (item.sub_items.length > 0 && nextAmount !== item.amount) triggerBump(item.id);
    error = '';
    localLists = localLists.map((list) =>
      list.id === item.list_id
        ? {
            ...list,
            items: list.items.map((entry) =>
              entry.id === item.id
                ? { ...entry, portion_size: nextSize, unit: nextUnit, amount: nextAmount }
                : entry
            )
          }
        : list
    );
    const result = await postAction('shoppingItemPortionConfig', {
      id: item.id,
      portion_size: String(nextSize),
      unit: nextUnit
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function createList(event: SubmitEvent) {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const name = String(new FormData(form).get('name') || '').trim();
    if (!name) return;
    error = '';
    const tempId = `temp-list-${crypto.randomUUID()}`;
    localLists = [...localLists, { id: tempId, trip_id: tripId, name, items: [] }];
    showNewList = false;
    form.reset();
    const result = await postAction('shoppingList', { name });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
      return;
    }
    const realId = typeof result.data?.id === 'string' ? result.data.id : tempId;
    localLists = localLists.map((list) => (list.id === tempId ? { ...list, id: realId } : list));
    if (buyFilter !== 'all') setBuyFilter(realId);
  }

  async function renameList(event: SubmitEvent) {
    event.preventDefault();
    if (!editingList) return;
    const name = String(
      new FormData(event.currentTarget as HTMLFormElement).get('name') || ''
    ).trim();
    if (!name) return;
    const listId = editingList.id;
    error = '';
    localLists = localLists.map((list) => (list.id === listId ? { ...list, name } : list));
    editingList = null;
    const result = await postAction('shoppingList', { id: listId, name });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function confirmDeleteList(event: SubmitEvent) {
    event.preventDefault();
    if (!deletingList) return;
    const listId = deletingList.id;
    error = '';
    localLists = localLists.filter((list) => list.id !== listId);
    deletingList = null;
    const result = await postAction('deleteShoppingList', { id: listId });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    } else onNotice('Removed');
  }

  async function addShoppingItem(event: SubmitEvent, listId: string) {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const fd = new FormData(form);
    const title = String(fd.get('title') || '').trim();
    if (!title) return;
    const rawAmount = String(fd.get('amount') || '')
      .trim()
      .replace(',', '.');
    const parsed = rawAmount ? Number(rawAmount) : 1;
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000) {
      error = 'Enter a quantity greater than zero.';
      return;
    }
    const amount = Math.round(parsed * 1000) / 1000;
    const unit = String(fd.get('unit') || '')
      .trim()
      .slice(0, 20);
    error = '';
    const tempId = `temp-item-${crypto.randomUUID()}`;
    const nextItem: ShoppingItem = {
      id: tempId,
      list_id: listId,
      title,
      amount,
      unit,
      portion_size: currentMemberId ? amount : 1,
      bought: false,
      portions: currentMemberId ? [{ member_id: currentMemberId, amount: 1 }] : [],
      sub_items: []
    };
    localLists = localLists.map((list) =>
      list.id === listId ? { ...list, items: [...list.items, nextItem] } : list
    );
    form.reset();
    const result = await postAction('shoppingItem', {
      list_id: listId,
      title,
      amount: String(amount),
      unit
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
      return;
    }
    if (typeof result.data?.id === 'string') {
      const realId = result.data.id;
      localLists = localLists.map((list) =>
        list.id === listId
          ? {
              ...list,
              items: list.items.map((item) => (item.id === tempId ? { ...item, id: realId } : item))
            }
          : list
      );
      if (openPortionsItemId === tempId) {
        openPortionsItemId = realId;
        onRouteChange(
          {
            tab: 'lists',
            mode: 'buy',
            list: buyFilter,
            hideBought,
            item: realId,
            itemView: 'portions'
          },
          { replace: true }
        );
      }
    }
  }

  async function toggleBought(item: ShoppingItem) {
    const nextBought = !isItemBought(item);
    error = '';
    localLists = localLists.map((list) =>
      list.id === item.list_id
        ? {
            ...list,
            items: list.items.map((entry) =>
              entry.id === item.id
                ? {
                    ...entry,
                    bought: nextBought,
                    sub_items: entry.sub_items.map((sub) => ({ ...sub, bought: nextBought }))
                  }
                : entry
            )
          }
        : list
    );
    const result = await postAction('toggleShoppingItem', {
      id: item.id,
      bought: String(nextBought)
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function toggleSubBought(item: ShoppingItem, sub: ShoppingSubItem) {
    const nextBought = !sub.bought;
    error = '';
    localLists = localLists.map((list) =>
      list.id === item.list_id
        ? {
            ...list,
            items: list.items.map((entry) => {
              if (entry.id !== item.id) return entry;
              const nextSubs = entry.sub_items.map((row) =>
                row.id === sub.id ? { ...row, bought: nextBought } : row
              );
              return {
                ...entry,
                sub_items: nextSubs,
                bought: nextSubs.every((row) => row.bought)
              };
            })
          }
        : list
    );
    const result = await postAction('toggleShoppingSubItem', {
      id: sub.id,
      bought: String(nextBought)
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function setPortion(item: ShoppingItem, memberId: string, amount: number) {
    error = '';
    const rounded = Math.max(0, roundAmount(amount));
    const nextPortions: ShoppingPortion[] =
      rounded === 0
        ? item.portions.filter((entry) => entry.member_id !== memberId)
        : item.portions.some((entry) => entry.member_id === memberId)
          ? item.portions.map((entry) =>
              entry.member_id === memberId ? { ...entry, amount: rounded } : entry
            )
          : [...item.portions, { member_id: memberId, amount: rounded }];
    const nextTotal = roundAmount(sumPortions(nextPortions) * item.portion_size);
    if (item.sub_items.length > 0 && nextTotal !== item.amount) triggerBump(item.id);
    localLists = localLists.map((list) =>
      list.id === item.list_id
        ? {
            ...list,
            items: list.items.map((entry) =>
              entry.id === item.id
                ? {
                    ...entry,
                    amount: nextTotal,
                    portions: nextPortions
                  }
                : entry
            )
          }
        : list
    );
    if (openPortionsItemId === item.id && portionsEl && portionsAnchor) {
      await tick();
      positionPopover(portionsEl, portionsAnchor);
    }
    const result = await postAction('shoppingItemPortion', {
      item_id: item.id,
      member_id: memberId,
      amount: String(rounded)
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function startInlinePortion(scope: 'row' | 'pop', item: ShoppingItem, memberId: string) {
    inlineSubQtyId = '';
    inlinePortionKey = `${scope}:${item.id}:${memberId}`;
    const current = memberPortion(item, memberId);
    inlinePortionAmount = current > 0 ? formatAmount(current) : '';
    await tick();
    inlinePortionInput?.focus();
    inlinePortionInput?.select();
  }

  async function saveInlinePortion(event: SubmitEvent, item: ShoppingItem, memberId: string) {
    event.preventDefault();
    const raw = inlinePortionAmount.trim().replace(',', '.');
    const parsed = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100_000) {
      error = 'Enter a quantity of zero or more.';
      return;
    }
    inlinePortionKey = '';
    await setPortion(item, memberId, parsed);
  }

  async function startInlineSubQty(sub: ShoppingSubItem) {
    inlinePortionKey = '';
    inlineSubQtyId = sub.id;
    inlineSubAmount = formatAmount(sub.amount);
    inlineSubUnit = sub.unit;
    await tick();
    inlineSubAmountInput?.focus();
    inlineSubAmountInput?.select();
  }

  async function saveInlineSubQty(event: SubmitEvent, item: ShoppingItem, sub: ShoppingSubItem) {
    event.preventDefault();
    const parsed = Number(inlineSubAmount.trim().replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000) {
      error = 'Enter a quantity greater than zero.';
      return;
    }
    const rounded = Math.round(parsed * 1000) / 1000;
    const cleanUnit = inlineSubUnit.trim().slice(0, 20);
    inlineSubQtyId = '';
    error = '';
    localLists = localLists.map((list) =>
      list.id === item.list_id
        ? {
            ...list,
            items: list.items.map((entry) =>
              entry.id === item.id
                ? {
                    ...entry,
                    sub_items: entry.sub_items.map((row) =>
                      row.id === sub.id ? { ...row, amount: rounded, unit: cleanUnit } : row
                    )
                  }
                : entry
            )
          }
        : list
    );
    const result = await postAction('shoppingSubItemQuantity', {
      id: sub.id,
      amount: String(rounded),
      unit: cleanUnit
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  function populateShoppingItemDraft(item: ShoppingItem) {
    error = '';
    editingShoppingItem = item;
    draftEditAmount = formatAmount(item.amount);
    draftEditPortionSize = formatAmount(item.portion_size);
    draftSubs = item.sub_items.map((sub) => ({
      key: sub.id,
      id: sub.id,
      title: sub.title,
      amount: formatAmount(sub.amount),
      unit: sub.unit,
      bought: sub.bought
    }));
    draftNewSubTitle = '';
    draftNewSubAmount = '';
    draftNewSubUnit = '';
  }

  function closeEditShoppingItem() {
    editingShoppingItem = null;
    error = '';
    if (route.mode === 'buy' && route.itemView === 'edit') {
      onRouteChange({
        tab: 'lists',
        mode: 'buy',
        list: buyFilter,
        hideBought,
        item: '',
        itemView: ''
      });
    }
  }

  function openEditBringItem(item: BringItem) {
    editingBringItem = item;
    error = '';
    onRouteChange({
      tab: 'lists',
      mode: 'bring',
      bringFilter,
      person: route.person,
      bring: item.id,
      bringEdit: true
    });
  }

  function closeEditBringItem() {
    editingBringItem = null;
    error = '';
    if (route.mode === 'bring' && route.bringEdit) {
      onRouteChange({
        tab: 'lists',
        mode: 'bring',
        bringFilter,
        person: route.person,
        bring: '',
        bringEdit: false
      });
    }
  }

  async function openEditShoppingItem(item: ShoppingItem, focusNewIngredient = false) {
    closeMenu();
    hidePortionsPopover();
    populateShoppingItemDraft(item);
    onRouteChange({
      tab: 'lists',
      mode: 'buy',
      list: buyFilter,
      hideBought,
      item: item.id,
      itemView: 'edit'
    });
    if (focusNewIngredient) {
      await tick();
      draftNewSubInput?.focus();
    }
  }

  function appendDraftSub(): boolean {
    const title = draftNewSubTitle.trim().slice(0, 100);
    if (!title) return false;
    const rawAmt = draftNewSubAmount.trim().replace(',', '.');
    const parsed = rawAmt ? Number(rawAmt) : 1;
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000) {
      error = 'Enter a quantity greater than zero.';
      return false;
    }
    error = '';
    draftSubs = [
      ...draftSubs,
      {
        key: `draft-${crypto.randomUUID()}`,
        title,
        amount: formatAmount(Math.round(parsed * 1000) / 1000),
        unit: draftNewSubUnit.trim().slice(0, 20),
        bought: false
      }
    ];
    draftNewSubTitle = '';
    draftNewSubAmount = '';
    draftNewSubUnit = '';
    draftNewSubInput?.focus();
    return true;
  }

  function removeDraftSub(key: string) {
    draftSubs = draftSubs.filter((entry) => entry.key !== key);
  }

  async function saveEditedShoppingItem(event: SubmitEvent) {
    event.preventDefault();
    if (!editingShoppingItem) return;
    if (draftNewSubTitle.trim() && !appendDraftSub()) return;

    const fd = new FormData(event.currentTarget as HTMLFormElement);
    const title = String(fd.get('title') || '').trim();
    const listId = String(fd.get('list_id') || '');
    const current = editingShoppingItem;
    const hasPortions = current.portions.length > 0;
    const rawAmount = String(fd.get('amount') || '')
      .trim()
      .replace(',', '.');
    const rawPortionSize = String(fd.get('portion_size') || '')
      .trim()
      .replace(',', '.');
    const parsedSize = hasPortions ? Number(rawPortionSize || '1') : current.portion_size;
    const parsedAmount = hasPortions
      ? roundAmount(sumPortions(current.portions) * parsedSize)
      : Number(rawAmount || '1');
    if (
      !title ||
      (hasPortions && (!Number.isFinite(parsedSize) || parsedSize <= 0 || parsedSize > 100_000)) ||
      (!hasPortions &&
        (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 100_000))
    ) {
      error = 'Enter a valid item and quantity.';
      return;
    }
    const portionSize = roundAmount(parsedSize);
    const amount = hasPortions
      ? roundAmount(sumPortions(current.portions) * portionSize)
      : roundAmount(parsedAmount);
    const unit = String(fd.get('unit') || '')
      .trim()
      .slice(0, 20);

    const parsedSubs: ShoppingSubItem[] = [];
    for (const draft of draftSubs) {
      const subTitle = draft.title.trim().slice(0, 100);
      if (!subTitle) {
        error = 'Ingredient name is required.';
        return;
      }
      const subParsed = Number((draft.amount.trim() || '1').replace(',', '.'));
      if (!Number.isFinite(subParsed) || subParsed <= 0 || subParsed > 100_000) {
        error = 'Enter a quantity greater than zero.';
        return;
      }
      parsedSubs.push({
        id: draft.id ?? `temp-sub-${crypto.randomUUID()}`,
        item_id: current.id,
        title: subTitle,
        amount: Math.round(subParsed * 1000) / 1000,
        unit: draft.unit.trim().slice(0, 20),
        bought: draft.bought
      });
    }

    const updated: ShoppingItem = {
      ...current,
      list_id: listId,
      title,
      amount,
      unit,
      portion_size: portionSize,
      sub_items: parsedSubs,
      bought: parsedSubs.length > 0 ? parsedSubs.every((sub) => sub.bought) : current.bought
    };
    error = '';
    if (parsedSubs.length > 0 && current.sub_items.length === 0) {
      collapsedIds = { ...collapsedIds, [current.id]: false };
    }
    localLists = localLists.map((list) => {
      const without = list.items.filter((entry) => entry.id !== current.id);
      if (list.id === listId) {
        if (current.list_id === listId) {
          return {
            ...list,
            items: list.items.map((entry) => (entry.id === current.id ? updated : entry))
          };
        }
        return { ...list, items: [...without, updated] };
      }
      return { ...list, items: without };
    });
    closeEditShoppingItem();
    const result = await postAction('shoppingItem', {
      id: current.id,
      list_id: listId,
      title,
      amount: String(amount > 0 ? amount : 1),
      unit,
      ...(hasPortions ? { portion_size: String(portionSize) } : {}),
      sub_items: JSON.stringify(
        parsedSubs.map((sub) => ({
          id: sub.id.startsWith('temp-sub-') ? undefined : sub.id,
          title: sub.title,
          amount: sub.amount,
          unit: sub.unit,
          bought: sub.bought
        }))
      )
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
      return;
    }
    if (Array.isArray(result.data?.sub_items)) {
      const savedSubs = result.data.sub_items as ShoppingSubItem[];
      localLists = localLists.map((list) =>
        list.id === listId
          ? {
              ...list,
              items: list.items.map((entry) =>
                entry.id === current.id
                  ? {
                      ...entry,
                      sub_items: savedSubs,
                      bought:
                        savedSubs.length > 0 ? savedSubs.every((sub) => sub.bought) : entry.bought
                    }
                  : entry
              )
            }
          : list
      );
    }
  }

  async function removeShoppingItem(item: ShoppingItem) {
    closeMenu();
    hidePortionsPopover();
    editingShoppingItem = null;
    if (route.item === item.id) {
      onRouteChange(
        { tab: 'lists', mode: 'buy', list: buyFilter, hideBought, item: '', itemView: '' },
        { replace: true }
      );
    }
    error = '';
    localLists = localLists.map((list) =>
      list.id === item.list_id
        ? { ...list, items: list.items.filter((entry) => entry.id !== item.id) }
        : list
    );
    const result = await postAction('deleteShoppingItem', { id: item.id });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function addBringItem(
    event: SubmitEvent,
    memberId: string | null,
    options?: { everybody?: boolean; rawCount?: string }
  ) {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const title = String(new FormData(form).get('title') || '').trim();
    if (!title) return;
    const everybody = Boolean(options?.everybody);
    let count = 1;
    if (!everybody && options?.rawCount !== undefined) {
      const trimmed = options.rawCount.trim();
      if (trimmed) {
        if (!/^\d+$/.test(trimmed)) {
          error = 'Amount must be a whole number between 1 and 50.';
          return;
        }
        const parsed = Number(trimmed);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
          error = 'Amount must be a whole number between 1 and 50.';
          return;
        }
        count = parsed;
      }
    }
    if (everybody && !members.length) {
      error = 'Add people to this trip first.';
      return;
    }
    error = '';
    const tripId = localBring[0]?.trip_id ?? '';
    const optimistic: BringItem[] = everybody
      ? members.map((member) => ({
          id: `temp-bring-${crypto.randomUUID()}`,
          trip_id: tripId,
          member_id: member.id,
          title,
          quantity: '',
          done: false
        }))
      : Array.from({ length: count }, () => ({
          id: `temp-bring-${crypto.randomUUID()}`,
          trip_id: tripId,
          member_id: memberId,
          title,
          quantity: '',
          done: false
        }));
    localBring = [...localBring, ...optimistic];
    form.reset();
    if (memberId === null) unassignedCount = '';
    if (everybody && bringFilter === 'unassigned') onNotice("Added to everyone's list");
    const fields: Record<string, string> = {
      member_id: everybody ? '' : (memberId ?? ''),
      title,
      quantity: ''
    };
    if (everybody) fields.everybody = 'true';
    else if (count > 1) fields.count = String(count);
    const result = await postAction('bringItem', fields);
    if (!result.ok) {
      error = result.error;
      await refreshAll();
      return;
    }
    const created = Array.isArray(result.data?.items)
      ? (result.data.items as { id: string; member_id: string | null }[])
      : typeof result.data?.id === 'string'
        ? [{ id: result.data.id, member_id: memberId }]
        : [];
    if (created.length === optimistic.length) {
      const idByTemp = new Map<string, string>();
      if (everybody) {
        const byMember = new Map(created.map((item) => [item.member_id, item.id]));
        for (const temp of optimistic) {
          const realId = byMember.get(temp.member_id);
          if (realId) idByTemp.set(temp.id, realId);
        }
      } else {
        optimistic.forEach((temp, index) => idByTemp.set(temp.id, created[index].id));
      }
      localBring = localBring.map((item) => {
        const realId = idByTemp.get(item.id);
        return realId ? { ...item, id: realId } : item;
      });
    }
  }

  async function toggleBring(item: BringItem) {
    const nextDone = !item.done;
    error = '';
    localBring = localBring.map((entry) =>
      entry.id === item.id ? { ...entry, done: nextDone } : entry
    );
    const result = await postAction('toggleBringItem', { id: item.id, done: String(nextDone) });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function claimBring(item: BringItem) {
    if (!currentMemberId) return;
    error = '';
    localBring = localBring.map((entry) =>
      entry.id === item.id ? { ...entry, member_id: currentMemberId } : entry
    );
    const result = await postAction('claimBringItem', { id: item.id });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function saveEditedBringItem(event: SubmitEvent) {
    event.preventDefault();
    if (!editingBringItem) return;
    const fd = new FormData(event.currentTarget as HTMLFormElement);
    const title = String(fd.get('title') || '').trim();
    const quantity = String(fd.get('quantity') || '')
      .trim()
      .slice(0, 40);
    const memberId = String(fd.get('member_id') || '').trim() || null;
    if (!title) return;
    const current = editingBringItem;
    error = '';
    localBring = localBring.map((entry) =>
      entry.id === current.id ? { ...entry, title, quantity, member_id: memberId } : entry
    );
    closeEditBringItem();
    const result = await postAction('bringItem', {
      id: current.id,
      title,
      quantity,
      member_id: memberId ?? ''
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function removeBringItem(item: BringItem) {
    editingBringItem = null;
    if (route.bring === item.id) {
      onRouteChange(
        {
          tab: 'lists',
          mode: 'bring',
          bringFilter,
          person: route.person,
          bring: '',
          bringEdit: false
        },
        { replace: true }
      );
    }
    error = '';
    localBring = localBring.filter((entry) => entry.id !== item.id);
    const result = await postAction('deleteBringItem', { id: item.id });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }
</script>

<svelte:window
  onpointermove={handleDragMove}
  onpointerup={finishDrag}
  onpointercancel={cancelDrag}
  onresize={() => {
    closeMenu();
    if (openPortionsItemId && portionsEl && portionsAnchor) {
      positionPopover(portionsEl, portionsAnchor);
    }
  }}
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      if (activeDrag) {
        event.preventDefault();
        cancelDrag();
      } else if (inlinePortionKey) {
        inlinePortionKey = '';
      } else {
        closeMenu();
        closePortions();
        inlineSubQtyId = '';
      }
    }
  }}
  onclick={(event) => {
    const path = event.composedPath();
    if (
      openMenuItem &&
      menuEl &&
      !path.includes(menuEl) &&
      (!menuAnchor || !path.includes(menuAnchor))
    ) {
      closeMenu();
    }
    if (
      openPortionsItemId &&
      portionsEl &&
      !path.includes(portionsEl) &&
      (!portionsAnchor || !path.includes(portionsAnchor))
    ) {
      closePortions();
    }
  }}
/>

<section class="lists-section" class:is-dragging-list={Boolean(activeDrag?.started)}>
  <div class="section-heading lists-heading">
    <div class="lists-heading-left">
      <div class="section-title">
        <h2>Lists</h2>
        <CopyLinkButton
          url={() => window.location.href}
          label="Copy section link"
          onCopy={onCopyUrl}
        />
      </div>
      <div
        class="filters"
        role="tablist"
        aria-label="List type"
        use:slidePill={`${mode}:${buyOpenCount}:${bringOpenCount}`}
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'buy'}
          class:active={mode === 'buy'}
          onclick={() => setMode('buy')}
        >
          To buy{#if buyOpenCount > 0}<span class="pill-count">{buyOpenCount}</span>{/if}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'bring'}
          class:active={mode === 'bring'}
          onclick={() => setMode('bring')}
        >
          To bring{#if bringOpenCount > 0}<span class="pill-count">{bringOpenCount}</span>{/if}
        </button>
      </div>
    </div>
    {#if mode === 'buy'}
      <button
        type="button"
        class="btn primary"
        onclick={() => {
          showNewList = !showNewList;
          error = '';
        }}
      >
        <Plus size={16} />New list
      </button>
    {/if}
  </div>

  {#if error && !editingList && !deletingList && !editingShoppingItem && !editingBringItem}
    <p class="form-error" role="alert">{error}</p>
  {/if}

  {#key mode}
    <div class="tab-panel" data-dir={modeDir}>
      {#if mode === 'buy'}
        {#if localLists.length > 1 || totalBought > 0}
          <div class="lists-toolbar">
            {#if localLists.length > 1}
              <div
                class="filters"
                aria-label="Shopping lists"
                use:slidePill={`${activeBuyFilter}:${localLists.map((list) => `${list.id}:${list.name}`).join(',')}`}
              >
                <button
                  type="button"
                  class:active={activeBuyFilter === 'all'}
                  onclick={() => setBuyFilter('all')}>All</button
                >
                {#each localLists as list (list.id)}
                  <button
                    type="button"
                    class:active={activeBuyFilter === list.id}
                    onclick={() => setBuyFilter(list.id)}>{list.name}</button
                  >
                {/each}
              </div>
            {:else}
              <div></div>
            {/if}
            {#if totalBought > 0}
              <button
                type="button"
                class="text-btn lists-toggle"
                class:active={hideBought}
                onclick={() => setHideBought(!hideBought)}
              >
                {hideBought ? `Show bought (${totalBought})` : 'Hide bought'}
              </button>
            {/if}
          </div>
        {/if}

        {#if showNewList}
          <form onsubmit={createList} class="new-list-card">
            <input
              name="name"
              placeholder="List name"
              aria-label="List name"
              required
              maxlength="40"
            />
            <button class="btn primary compact">Create</button>
            <button
              type="button"
              class="text-btn"
              onclick={() => {
                showNewList = false;
                error = '';
              }}>Cancel</button
            >
          </form>
        {/if}

        {#if visibleLists.length}
          <div
            class="list-stack"
            class:dragging-lists={isDraggingLists}
            style:min-height={isDraggingLists && listDragMinHeight
              ? `${listDragMinHeight}px`
              : undefined}
            style:padding-top={isDraggingLists && listDragPaddingTop
              ? `${listDragPaddingTop}px`
              : undefined}
          >
            {#each visibleLists as list (list.id)}
              {@const items = sortedShoppingItems(list)}
              {@const compoundItems = listCompoundItems(list)}
              {@const expandedAll = anyListExpanded(list)}
              <section
                class="list-card"
                class:drag-placeholder={activeDrag?.started &&
                  activeDrag.kind === 'list' &&
                  activeDrag.id === list.id}
                class:drag-drop-target={activeDrag?.started &&
                  activeDrag.kind === 'shopping' &&
                  activeDrag.parentId === list.id &&
                  activeDrag.originParentId !== list.id}
                data-shopping-list-id={list.id}
                aria-label={list.name}
                animate:flip={{ duration: flipDuration, easing: cubicOut }}
              >
                <div class="list-card-head" class:reorderable={visibleLists.length > 1}>
                  <div class="list-card-title">
                    {#if visibleLists.length > 1}
                      <button
                        type="button"
                        class="drag-handle"
                        aria-label={`Reorder ${list.name}`}
                        title="Drag to reorder"
                        onpointerdown={(event) =>
                          startDrag(event, {
                            kind: 'list',
                            id: list.id,
                            parentId: 'lists',
                            done: false,
                            label: list.name,
                            meta: `${list.items.length} ${list.items.length === 1 ? 'item' : 'items'}`
                          })}
                        onkeydown={(event) => {
                          if (event.key === 'ArrowUp') {
                            event.preventDefault();
                            void nudgeShoppingList(list, -1);
                          } else if (event.key === 'ArrowDown') {
                            event.preventDefault();
                            void nudgeShoppingList(list, 1);
                          }
                        }}
                      >
                        <GripVertical size={15} />
                      </button>
                    {/if}
                    <h3>{list.name}</h3>
                    <div class="list-head-actions">
                      <CopyLinkButton
                        url={buildTripUrl(tripId, { tab: 'lists', mode: 'buy', list: list.id })}
                        label={`Copy link to ${list.name}`}
                        onCopy={onCopyUrl}
                      />
                      <button
                        type="button"
                        class="icon-btn sm"
                        aria-label={`Rename ${list.name}`}
                        onclick={() => {
                          editingList = list;
                          error = '';
                        }}><Pencil size={14} /></button
                      >
                      <button
                        type="button"
                        class="icon-btn sm danger"
                        aria-label={`Delete ${list.name}`}
                        onclick={() => {
                          deletingList = list;
                          error = '';
                        }}><Trash2 size={14} /></button
                      >
                    </div>
                  </div>
                  {#if isDraggingLists}
                    <span class="list-drag-count">
                      {list.items.length}
                      {list.items.length === 1 ? 'item' : 'items'}
                    </span>
                  {:else if compoundItems.length > 0}
                    <button
                      type="button"
                      class="text-btn list-collapse-btn"
                      onclick={() => toggleCollapseAll(list)}
                    >
                      {#if expandedAll}
                        <ChevronsDownUp size={14} />Collapse all
                      {:else}
                        <ChevronsUpDown size={14} />Expand all
                      {/if}
                    </button>
                  {/if}
                </div>

                {#if items.length}
                  {#each items as item (item.id)}
                    {@const isCompound = item.sub_items.length > 0}
                    {@const bought = isItemBought(item)}
                    {@const boughtSubs = isCompound
                      ? item.sub_items.filter((sub) => sub.bought).length
                      : 0}
                    {@const partial = isCompound && boughtSubs > 0 && !bought}
                    {@const expanded = isCompound && isExpanded(item)}
                    {@const visibleSubs = expanded ? sortedSubItems(item) : []}
                    {@const myQty = currentMember ? memberPortion(item, currentMember.id) : 0}
                    {@const voters = portionCount(item)}
                    {@const rowEditKey = currentMember ? `row:${item.id}:${currentMember.id}` : ''}
                    <div
                      class="buy-item"
                      class:compound-open={expanded}
                      class:link-target={highlightedKey === `item:${item.id}`}
                      class:drag-placeholder={activeDrag?.started &&
                        activeDrag.kind === 'shopping' &&
                        activeDrag.id === item.id}
                      data-shopping-item-id={item.id}
                      data-shopping-bought={bought ? '1' : '0'}
                      animate:flip={{ duration: flipDuration, easing: cubicOut }}
                    >
                      <div class="buy-row" class:bought>
                        <button
                          type="button"
                          class="drag-handle"
                          aria-label={`Reorder ${item.title}`}
                          title="Drag to reorder"
                          onpointerdown={(event) =>
                            startDrag(event, {
                              kind: 'shopping',
                              id: item.id,
                              parentId: list.id,
                              done: bought,
                              label: item.title,
                              meta: `${formatAmount(item.amount)}${item.unit ? ` ${item.unit}` : ''}`
                            })}
                          onkeydown={(event) => {
                            if (event.key === 'ArrowUp') {
                              event.preventDefault();
                              void nudgeShoppingItem(item, -1);
                            } else if (event.key === 'ArrowDown') {
                              event.preventDefault();
                              void nudgeShoppingItem(item, 1);
                            }
                          }}
                        >
                          <GripVertical size={14} />
                        </button>
                        <button
                          type="button"
                          class="check-circle"
                          class:checked={bought}
                          class:partial
                          aria-label={bought
                            ? `Mark ${item.title} not bought`
                            : `Mark ${item.title} bought`}
                          aria-pressed={bought}
                          onclick={() => toggleBought(item)}
                        >
                          {#if bought}
                            <Check size={13} strokeWidth={3} />
                          {:else if partial}
                            <Minus size={12} strokeWidth={2.6} />
                          {/if}
                        </button>

                        <div class="item-info">
                          <button
                            type="button"
                            class="item-headline"
                            aria-expanded={isCompound ? expanded : undefined}
                            onclick={() => {
                              if (isCompound) toggleExpanded(item.id);
                              else openEditShoppingItem(item);
                            }}
                          >
                            <span class="item-title">{item.title}</span>
                            {#if isCompound}
                              <span class="sub-cue" class:done={bought}>
                                {boughtSubs
                                  ? `${boughtSubs}/${item.sub_items.length}`
                                  : item.sub_items.length}
                                <ChevronRight size={14} />
                              </span>
                            {/if}
                          </button>
                        </div>

                        <div class="row-controls">
                          {#if currentMember}
                            {#if inlinePortionKey === rowEditKey}
                              <form
                                class="my-portion-stepper my-portion-edit color-{currentMember.color %
                                  6}"
                                onsubmit={(event) =>
                                  saveInlinePortion(event, item, currentMember.id)}
                              >
                                <input
                                  bind:this={inlinePortionInput}
                                  class="portion-num-input"
                                  name="amount"
                                  inputmode="decimal"
                                  aria-label={`My amount for ${item.title}`}
                                  bind:value={inlinePortionAmount}
                                />
                                <button class="portion-step-btn" aria-label="Save my amount">
                                  <Check size={14} />
                                </button>
                              </form>
                            {:else if myQty > 0}
                              <div
                                class="my-portion-stepper color-{currentMember.color % 6}"
                                aria-label={`My amount for ${item.title}`}
                              >
                                <button
                                  type="button"
                                  class="portion-step-btn"
                                  aria-label={`Decrease my amount for ${item.title}`}
                                  onclick={() =>
                                    setPortion(item, currentMember.id, nextPortionCount(myQty, -1))}
                                >
                                  <Minus size={13} />
                                </button>
                                <button
                                  type="button"
                                  class="portion-val-btn"
                                  aria-label={`Edit my amount for ${item.title}`}
                                  onclick={() => startInlinePortion('row', item, currentMember.id)}
                                >
                                  {formatAmount(myQty)}
                                </button>
                                <button
                                  type="button"
                                  class="portion-step-btn"
                                  aria-label={`Increase my amount for ${item.title}`}
                                  onclick={() =>
                                    setPortion(item, currentMember.id, nextPortionCount(myQty, 1))}
                                >
                                  <Plus size={13} />
                                </button>
                              </div>
                            {:else}
                              <button
                                type="button"
                                class="my-portion-join color-{currentMember.color % 6}"
                                aria-label={`Add my amount for ${item.title}`}
                                onclick={() => setPortion(item, currentMember.id, 1)}
                              >
                                +1
                              </button>
                            {/if}
                          {/if}

                          <button
                            type="button"
                            class="portion-total-btn"
                            class:open={openPortionsItemId === item.id}
                            class:zero={item.amount === 0}
                            data-portions-trigger={item.id}
                            aria-label={`Portions for ${item.title}`}
                            aria-expanded={openPortionsItemId === item.id}
                            onclick={(event) => togglePortions(item, event.currentTarget)}
                          >
                            <span class="portion-total-val">
                              <span>{formatAmount(item.amount)}</span>{#if item.unit}<span
                                  class="qty-unit">{item.unit}</span
                                >{/if}
                            </span>
                            {#if members.length > 0}
                              <span class="portion-headcount">
                                <Users size={13} />{voters}/{members.length}
                              </span>
                            {/if}
                          </button>

                          <div class="item-menu-wrap">
                            <button
                              type="button"
                              class="icon-btn sm"
                              aria-label={`Actions for ${item.title}`}
                              aria-expanded={openMenuItem?.id === item.id}
                              onclick={(event) => toggleMenu(item, event.currentTarget)}
                            >
                              <EllipsisVertical size={16} />
                            </button>
                          </div>
                        </div>
                      </div>

                      {#if expanded && visibleSubs.length > 0}
                        <div
                          class="sub-list"
                          data-sub-list-item-id={item.id}
                          transition:slide={{ duration: slideDuration(), easing: cubicOut }}
                        >
                          {#each visibleSubs as sub (sub.id)}
                            <div
                              class="sub-row"
                              class:bought={sub.bought}
                              class:drag-placeholder={activeDrag?.started &&
                                activeDrag.kind === 'sub' &&
                                activeDrag.id === sub.id}
                              data-sub-item-id={sub.id}
                              data-sub-bought={sub.bought ? '1' : '0'}
                              animate:flip={{ duration: flipDuration, easing: cubicOut }}
                            >
                              <button
                                type="button"
                                class="drag-handle sm"
                                aria-label={`Reorder ${sub.title}`}
                                title="Drag to reorder"
                                onpointerdown={(event) =>
                                  startDrag(event, {
                                    kind: 'sub',
                                    id: sub.id,
                                    parentId: item.id,
                                    done: sub.bought,
                                    label: sub.title,
                                    meta: `${formatAmount(sub.amount * item.amount)}${sub.unit ? ` ${sub.unit}` : ''}`
                                  })}
                                onkeydown={(event) => {
                                  if (event.key === 'ArrowUp') {
                                    event.preventDefault();
                                    void nudgeSubItem(item, sub, -1);
                                  } else if (event.key === 'ArrowDown') {
                                    event.preventDefault();
                                    void nudgeSubItem(item, sub, 1);
                                  }
                                }}
                              >
                                <GripVertical size={13} />
                              </button>
                              <button
                                type="button"
                                class="check-circle sm"
                                class:checked={sub.bought}
                                aria-label={sub.bought
                                  ? `Mark ${sub.title} not bought`
                                  : `Mark ${sub.title} bought`}
                                aria-pressed={sub.bought}
                                onclick={() => toggleSubBought(item, sub)}
                              >
                                {#if sub.bought}<Check size={11} strokeWidth={3} />{/if}
                              </button>
                              <span class="sub-name">{sub.title}</span>
                              <span class="dot-leader sub-leader" aria-hidden="true"></span>
                              {#if inlineSubQtyId === sub.id}
                                <form
                                  class="qty-inline-edit sub-inline-edit"
                                  onsubmit={(event) => saveInlineSubQty(event, item, sub)}
                                >
                                  <span class="sub-edit-lbl">per 1</span>
                                  <input
                                    bind:this={inlineSubAmountInput}
                                    class="qty-num-input"
                                    name="amount"
                                    inputmode="decimal"
                                    aria-label={`Per 1 amount for ${sub.title}`}
                                    bind:value={inlineSubAmount}
                                    required
                                  />
                                  <input
                                    class="qty-unit-input"
                                    name="unit"
                                    placeholder="unit"
                                    aria-label={`Unit for ${sub.title}`}
                                    bind:value={inlineSubUnit}
                                    maxlength="20"
                                  />
                                  <button class="icon-btn sm" aria-label="Save ingredient quantity">
                                    <Check size={14} />
                                  </button>
                                </form>
                              {:else}
                                <button
                                  type="button"
                                  class="sub-qty-btn"
                                  class:pop={bumpedItemId === item.id}
                                  title={`${formatAmount(sub.amount)}${sub.unit ? ` ${sub.unit}` : ''} per 1`}
                                  aria-label={`Edit per-unit quantity for ${sub.title}`}
                                  onclick={() => startInlineSubQty(sub)}
                                >
                                  <span>{formatAmount(sub.amount * item.amount)}</span
                                  >{#if sub.unit}<span class="qty-unit">{sub.unit}</span>{/if}
                                </button>
                              {/if}
                            </div>
                          {/each}
                        </div>
                      {/if}
                    </div>
                  {/each}
                {:else if list.items.length > 0}
                  <p class="list-empty-note">All items bought</p>
                {/if}

                <form onsubmit={(event) => addShoppingItem(event, list.id)} class="write-row">
                  <span class="write-plus" aria-hidden="true"><Plus size={16} /></span>
                  <input
                    class="write-name"
                    name="title"
                    placeholder="Add item"
                    aria-label={`Add item to ${list.name}`}
                    required
                    maxlength="100"
                  />
                  <input
                    class="write-amount"
                    name="amount"
                    inputmode="decimal"
                    placeholder="1"
                    aria-label={`Amount for ${list.name}`}
                    maxlength="12"
                  />
                  <input
                    class="write-unit"
                    name="unit"
                    placeholder="Unit"
                    aria-label={`Unit for ${list.name}`}
                    maxlength="20"
                  />
                  <button class="write-submit">Add</button>
                </form>
              </section>
            {/each}
          </div>
        {:else if !showNewList}
          <div class="empty-state">
            <ShoppingBasket size={34} strokeWidth={1.3} />
            <h3>No shopping lists</h3>
            <button
              type="button"
              class="btn primary compact"
              onclick={() => {
                showNewList = true;
                error = '';
              }}><Plus size={16} />New list</button
            >
          </div>
        {/if}
      {:else}
        <div class="lists-toolbar">
          <div
            class="filters"
            aria-label="Filter people"
            use:slidePill={`${bringFilter}:${unassignedBring.length}`}
          >
            <button
              type="button"
              class:active={bringFilter === 'all'}
              onclick={() => setBringFilter('all')}>Everyone</button
            >
            {#if currentMemberId}
              <button
                type="button"
                class:active={bringFilter === 'mine'}
                onclick={() => setBringFilter('mine')}>Mine</button
              >
            {/if}
            <button
              type="button"
              class:active={bringFilter === 'unassigned'}
              onclick={() => setBringFilter('unassigned')}
            >
              Unassigned{#if unassignedBring.length > 0}<span class="pill-count"
                  >{unassignedBring.length}</span
                >{/if}
            </button>
          </div>
        </div>

        <div class="people-grid bring-grid">
          {#each shownBringMembers as member (member.id)}
            {@const items = sortedBringItems(member.id)}
            <article
              class="person-card bring-card"
              class:link-target={highlightedKey === `person:${member.id}`}
              class:drag-drop-target={activeDrag?.started &&
                activeDrag.kind === 'bring' &&
                activeDrag.parentId === member.id &&
                activeDrag.originParentId !== member.id}
              data-bring-person-id={member.id}
              data-bring-card-member={member.id}
              aria-label={member.name}
            >
              <div class="person-card-top bring-card-top">
                <NameBubble name={member.name} color={member.color} avatar={member.avatar} />
                <CopyLinkButton
                  class="card-copy-btn"
                  url={buildTripUrl(tripId, { tab: 'lists', mode: 'bring', person: member.id })}
                  label={`Copy link to ${member.name}'s list`}
                  onCopy={onCopyUrl}
                />
              </div>

              <div class="bring-rows">
                {#each items as item (item.id)}
                  <div
                    class="bring-row"
                    class:done={item.done}
                    class:link-target={highlightedKey === `bring:${item.id}`}
                    class:drag-placeholder={activeDrag?.started &&
                      activeDrag.kind === 'bring' &&
                      activeDrag.id === item.id}
                    data-bring-item-id={item.id}
                    data-bring-done={item.done ? '1' : '0'}
                    animate:flip={{ duration: flipDuration, easing: cubicOut }}
                  >
                    <button
                      type="button"
                      class="drag-handle"
                      aria-label={`Reorder ${item.title}`}
                      title="Drag to reorder"
                      onpointerdown={(event) =>
                        startDrag(event, {
                          kind: 'bring',
                          id: item.id,
                          parentId: member.id,
                          done: item.done,
                          label: item.title,
                          meta: item.quantity
                        })}
                      onkeydown={(event) => {
                        if (event.key === 'ArrowUp') {
                          event.preventDefault();
                          void nudgeBringItem(item, -1);
                        } else if (event.key === 'ArrowDown') {
                          event.preventDefault();
                          void nudgeBringItem(item, 1);
                        }
                      }}
                    >
                      <GripVertical size={14} />
                    </button>
                    <button
                      type="button"
                      class="check-circle"
                      class:checked={item.done}
                      aria-label={item.done ? `Uncheck ${item.title}` : `Mark ${item.title} packed`}
                      aria-pressed={item.done}
                      onclick={() => toggleBring(item)}
                    >
                      <Check size={13} strokeWidth={3} />
                    </button>

                    <button
                      type="button"
                      class="bring-label"
                      onclick={() => openEditBringItem(item)}
                    >
                      <span>{item.title}</span>{#if item.quantity}<span class="bring-qty">
                          · {item.quantity}</span
                        >{/if}
                    </button>

                    <button
                      type="button"
                      class="icon-btn sm danger row-del"
                      aria-label={`Remove ${item.title}`}
                      onclick={() => removeBringItem(item)}><X size={15} /></button
                    >
                  </div>
                {:else}
                  <p class="bring-empty-note">Nothing yet</p>
                {/each}
              </div>

              <form onsubmit={(event) => addBringItem(event, member.id)} class="write-row">
                <span class="write-plus" aria-hidden="true"><Plus size={16} /></span>
                <input
                  class="write-name"
                  name="title"
                  placeholder="Add item"
                  aria-label={`Add item for ${member.name}`}
                  required
                  maxlength="100"
                />
                <button class="write-submit">Add</button>
              </form>
            </article>
          {/each}

          {#if bringFilter === 'all' || bringFilter === 'unassigned'}
            <article
              class="person-card bring-card unassigned"
              class:drag-drop-target={activeDrag?.started &&
                activeDrag.kind === 'bring' &&
                activeDrag.parentId === '' &&
                activeDrag.originParentId !== ''}
              data-bring-card-member=""
              aria-label="Unassigned"
            >
              <div class="person-card-top bring-card-top">
                <h3>Unassigned</h3>
                <CopyLinkButton
                  class="card-copy-btn"
                  url={buildTripUrl(tripId, {
                    tab: 'lists',
                    mode: 'bring',
                    bringFilter: 'unassigned'
                  })}
                  label="Copy link to Unassigned list"
                  onCopy={onCopyUrl}
                />
              </div>

              <div class="bring-rows">
                {#each unassignedBring as item (item.id)}
                  <div
                    class="bring-row"
                    class:link-target={highlightedKey === `bring:${item.id}`}
                    class:drag-placeholder={activeDrag?.started &&
                      activeDrag.kind === 'bring' &&
                      activeDrag.id === item.id}
                    data-bring-item-id={item.id}
                    data-bring-done="0"
                    animate:flip={{ duration: flipDuration, easing: cubicOut }}
                  >
                    <button
                      type="button"
                      class="drag-handle"
                      aria-label={`Reorder ${item.title}`}
                      title="Drag to reorder"
                      onpointerdown={(event) =>
                        startDrag(event, {
                          kind: 'bring',
                          id: item.id,
                          parentId: '',
                          done: false,
                          label: item.title,
                          meta: item.quantity
                        })}
                      onkeydown={(event) => {
                        if (event.key === 'ArrowUp') {
                          event.preventDefault();
                          void nudgeBringItem(item, -1);
                        } else if (event.key === 'ArrowDown') {
                          event.preventDefault();
                          void nudgeBringItem(item, 1);
                        }
                      }}
                    >
                      <GripVertical size={14} />
                    </button>
                    <button
                      type="button"
                      class="bring-label"
                      onclick={() => openEditBringItem(item)}
                    >
                      <span>{item.title}</span>{#if item.quantity}<span class="bring-qty">
                          · {item.quantity}</span
                        >{/if}
                    </button>

                    {#if currentMemberId}
                      <button
                        type="button"
                        class="btn soft compact"
                        onclick={() => claimBring(item)}>I'll bring</button
                      >
                    {/if}
                    <button
                      type="button"
                      class="icon-btn sm danger row-del"
                      aria-label={`Remove ${item.title}`}
                      onclick={() => removeBringItem(item)}><X size={15} /></button
                    >
                  </div>
                {:else}
                  <p class="bring-empty-note">Nothing unassigned</p>
                {/each}
              </div>

              <form
                onsubmit={(event) =>
                  addBringItem(event, null, {
                    everybody: unassignedEverybody,
                    rawCount: unassignedCount
                  })}
                class="write-row unassigned-write"
              >
                <span class="write-plus" aria-hidden="true"><Plus size={16} /></span>
                <input
                  class="write-name"
                  name="title"
                  placeholder={unassignedEverybody
                    ? 'Add item for everybody'
                    : 'Add unassigned item'}
                  aria-label="Add unassigned item"
                  required
                  maxlength="100"
                />
                <input
                  class="write-count"
                  name="count"
                  inputmode="numeric"
                  placeholder="Amount"
                  aria-label="Amount"
                  maxlength="2"
                  disabled={unassignedEverybody}
                  bind:value={unassignedCount}
                />
                <button
                  type="button"
                  class="write-toggle"
                  class:active={unassignedEverybody}
                  aria-pressed={unassignedEverybody}
                  onclick={() => {
                    unassignedEverybody = !unassignedEverybody;
                    if (unassignedEverybody) unassignedCount = '';
                  }}
                >
                  <Users size={14} />Everybody
                </button>
                <button class="write-submit">Add</button>
              </form>
            </article>
          {/if}
        </div>
      {/if}
    </div>
  {/key}
</section>

{#if activeDrag?.started && activeDrag.kind !== 'draft-sub'}
  <div
    class="drag-floating"
    style:left={`${activeDrag.x}px`}
    style:top={`${activeDrag.y}px`}
    style:width={`${activeDrag.width}px`}
    aria-hidden="true"
  >
    <GripVertical size={14} />
    <span class="drag-floating-label">{activeDrag.label}</span>
    {#if activeDrag.meta}<span class="drag-floating-meta">{activeDrag.meta}</span>{/if}
  </div>
{/if}

<div
  bind:this={portionsEl}
  popover="manual"
  role="dialog"
  class="portions-popover"
  aria-label={openPortionsItem ? `Portions for ${openPortionsItem.title}` : 'Portions'}
>
  {#if openPortionsItem}
    {@const activeItem = openPortionsItem}
    {@const groups = splitPortionMembers(activeItem)}
    <div class="portions-head">
      <div class="portions-head-title">
        <strong>{activeItem.title}</strong>
        <span class="portions-head-meta">
          {formatAmount(activeItem.amount)}{activeItem.unit ? ` ${activeItem.unit}` : ''} · {groups
            .active.length}/{members.length}
        </span>
      </div>
      <div class="portions-head-actions">
        <CopyLinkButton
          url={buildTripUrl(tripId, {
            tab: 'lists',
            mode: 'buy',
            list: activeItem.list_id,
            item: activeItem.id,
            itemView: 'portions'
          })}
          label={`Copy link to ${activeItem.title}`}
          onCopy={onCopyUrl}
        />
        <button
          type="button"
          class="icon-btn sm"
          aria-label="Close portions"
          onclick={closePortions}
        >
          <X size={15} />
        </button>
      </div>
    </div>

    <form class="portions-config" onsubmit={(event) => savePortionConfig(event, activeItem)}>
      <span class="portions-config-lbl">Per portion</span>
      <input
        class="portion-num-input"
        name="portion_size"
        inputmode="decimal"
        aria-label={`Per portion amount for ${activeItem.title}`}
        bind:value={draftPortionStep}
        required
      />
      <input
        class="portion-unit-input"
        name="unit"
        placeholder="Unit"
        aria-label={`Unit for ${activeItem.title}`}
        bind:value={draftPortionUnit}
        maxlength="20"
      />
      <button class="icon-btn sm" aria-label="Save portion settings">
        <Check size={14} />
      </button>
    </form>

    <div class="portions-body native-scroll">
      {#each groups.active as member (member.id)}
        {@const qty = memberPortion(activeItem, member.id)}
        {@const popKey = `pop:${activeItem.id}:${member.id}`}
        <div class="portion-member-row">
          <NameBubble name={member.name} color={member.color} avatar={member.avatar} />
          <span class="dot-leader sub-leader" aria-hidden="true"></span>
          {#if inlinePortionKey === popKey}
            <form
              class="portion-pop-edit"
              onsubmit={(event) => saveInlinePortion(event, activeItem, member.id)}
            >
              <input
                bind:this={inlinePortionInput}
                class="portion-num-input"
                name="amount"
                inputmode="decimal"
                aria-label={`Amount for ${member.name}`}
                bind:value={inlinePortionAmount}
              />
              <button class="icon-btn sm" aria-label={`Save amount for ${member.name}`}>
                <Check size={14} />
              </button>
            </form>
          {:else}
            <div class="portion-pop-stepper">
              <button
                type="button"
                class="qty-step-btn"
                aria-label={`Decrease ${member.name}`}
                onclick={() => setPortion(activeItem, member.id, nextPortionCount(qty, -1))}
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                class="portion-pop-val"
                aria-label={`Edit amount for ${member.name}`}
                onclick={() => startInlinePortion('pop', activeItem, member.id)}
              >
                {formatAmount(qty)}
              </button>
              <button
                type="button"
                class="qty-step-btn"
                aria-label={`Increase ${member.name}`}
                onclick={() => setPortion(activeItem, member.id, nextPortionCount(qty, 1))}
              >
                <Plus size={13} />
              </button>
            </div>
          {/if}
        </div>
      {/each}

      {#if groups.active.length > 0 && groups.waiting.length > 0}
        <div class="portions-sep" role="separator"></div>
      {/if}

      {#each groups.waiting as member (member.id)}
        {@const popKey = `pop:${activeItem.id}:${member.id}`}
        <div class="portion-member-row zero">
          <NameBubble name={member.name} color={member.color} avatar={member.avatar} />
          <span class="dot-leader sub-leader" aria-hidden="true"></span>
          {#if inlinePortionKey === popKey}
            <form
              class="portion-pop-edit"
              onsubmit={(event) => saveInlinePortion(event, activeItem, member.id)}
            >
              <input
                bind:this={inlinePortionInput}
                class="portion-num-input"
                name="amount"
                inputmode="decimal"
                aria-label={`Amount for ${member.name}`}
                bind:value={inlinePortionAmount}
              />
              <button class="icon-btn sm" aria-label={`Save amount for ${member.name}`}>
                <Check size={14} />
              </button>
            </form>
          {:else}
            <div class="portion-pop-stepper">
              <button
                type="button"
                class="qty-step-btn"
                aria-label={`Decrease ${member.name}`}
                disabled
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                class="portion-pop-val"
                aria-label={`Edit amount for ${member.name}`}
                onclick={() => startInlinePortion('pop', activeItem, member.id)}
              >
                0
              </button>
              <button
                type="button"
                class="qty-step-btn"
                aria-label={`Increase ${member.name}`}
                onclick={() => setPortion(activeItem, member.id, 1)}
              >
                <Plus size={13} />
              </button>
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

<div bind:this={menuEl} popover="manual" role="menu" class="item-menu" aria-label="Item actions">
  {#if openMenuItem}
    {@const activeItem = openMenuItem}
    <button type="button" role="menuitem" onclick={() => openEditShoppingItem(activeItem, true)}>
      <span>{activeItem.sub_items.length > 0 ? 'Edit ingredients' : 'Add ingredients'}</span>
      <Layers size={15} />
    </button>
    {#if activeItem.sub_items.length === 0}
      <button type="button" role="menuitem" onclick={() => openEditShoppingItem(activeItem, false)}>
        <span>Edit</span>
        <Pencil size={15} />
      </button>
    {/if}
    <button
      type="button"
      role="menuitem"
      onclick={() => {
        const href = buildTripUrl(tripId, {
          tab: 'lists',
          mode: 'buy',
          list: activeItem.list_id,
          item: activeItem.id
        });
        closeMenu();
        void onCopyUrl(href);
      }}
    >
      <span>Copy link</span>
      <Link2 size={15} />
    </button>
    <button
      type="button"
      role="menuitem"
      class="danger-item"
      onclick={() => removeShoppingItem(activeItem)}
    >
      <span>Delete</span>
      <Trash2 size={15} />
    </button>
  {/if}
</div>

<Modal
  open={Boolean(editingList)}
  onClose={() => {
    editingList = null;
    error = '';
  }}
  title="Rename list"
>
  {#if editingList}
    <form onsubmit={renameList} class="stack">
      <label>Name<input name="name" value={editingList.name} required maxlength="40" /></label>
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="modal-actions">
        <button
          type="button"
          class="btn secondary"
          onclick={() => {
            editingList = null;
            error = '';
          }}>Cancel</button
        >
        <button class="btn primary">Save</button>
      </div>
    </form>
  {/if}
</Modal>

<Modal
  open={Boolean(deletingList)}
  onClose={() => {
    deletingList = null;
    error = '';
  }}
  title="Delete list?"
>
  {#if deletingList}
    <form onsubmit={confirmDeleteList} class="stack">
      <p>
        Delete “{deletingList.name}”{#if deletingList.items.length}
          and its {deletingList.items.length}
          {deletingList.items.length === 1 ? 'item' : 'items'}{/if}?
      </p>
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="modal-actions">
        <button
          type="button"
          class="btn secondary"
          onclick={() => {
            deletingList = null;
            error = '';
          }}>Cancel</button
        >
        <button class="btn danger-solid">Delete list</button>
      </div>
    </form>
  {/if}
</Modal>

<Modal open={Boolean(editingShoppingItem)} onClose={closeEditShoppingItem} title="Edit item">
  {#snippet headerExtra()}
    {#if editingShoppingItem}
      <CopyLinkButton
        url={buildTripUrl(tripId, {
          tab: 'lists',
          mode: 'buy',
          list: editingShoppingItem.list_id,
          item: editingShoppingItem.id
        })}
        label={`Copy link to ${editingShoppingItem.title}`}
        onCopy={onCopyUrl}
      />
    {/if}
  {/snippet}
  {#if editingShoppingItem}
    {@const modalHasSubs = draftSubs.length > 0 || draftNewSubTitle.trim().length > 0}
    {@const modalHasPortions = editingShoppingItem.portions.length > 0}
    {@const parsedModalSize = Number(draftEditPortionSize.trim().replace(',', '.'))}
    {@const parsedModalAmt = modalHasPortions
      ? Number.isFinite(parsedModalSize) && parsedModalSize > 0
        ? roundAmount(sumPortions(editingShoppingItem.portions) * parsedModalSize)
        : editingShoppingItem.amount
      : Number(draftEditAmount.trim().replace(',', '.'))}
    <form onsubmit={saveEditedShoppingItem} class="stack">
      <label
        >Item<input
          name="title"
          value={editingShoppingItem.title}
          required
          maxlength="100"
        /></label
      >
      {#if modalHasPortions}
        <div class="form-grid">
          <label
            >Per portion<input
              name="portion_size"
              inputmode="decimal"
              bind:value={draftEditPortionSize}
              required
            /></label
          >
          <label
            >Unit<input
              name="unit"
              placeholder="g, kg, L…"
              value={editingShoppingItem.unit}
              maxlength="20"
            /></label
          >
        </div>
      {:else}
        <div class="form-grid">
          <label
            >{modalHasSubs ? 'Count' : 'Amount'}<input
              name="amount"
              inputmode="decimal"
              bind:value={draftEditAmount}
              required
            /></label
          >
          <label
            >Unit<input
              name="unit"
              placeholder={modalHasSubs ? '×' : 'g, kg, L…'}
              value={editingShoppingItem.unit}
              maxlength="20"
            /></label
          >
        </div>
      {/if}
      {#if localLists.length > 1}
        <label
          >List<select name="list_id" value={editingShoppingItem.list_id}>
            {#each localLists as list (list.id)}
              <option value={list.id}>{list.name}</option>
            {/each}
          </select></label
        >
      {:else}
        <input type="hidden" name="list_id" value={editingShoppingItem.list_id} />
      {/if}

      <div class="ing-editor">
        <div class="ing-editor-head">
          <span>Ingredients</span>
          <small>
            Per 1{#if Number.isFinite(parsedModalAmt) && parsedModalAmt > 1}
              · list shows ×{formatAmount(parsedModalAmt)}{/if}
          </small>
        </div>

        {#if draftSubs.length}
          <div class="ing-editor-list">
            {#each draftSubs as sub (sub.key)}
              <div
                class="ing-editor-row"
                class:drag-placeholder={activeDrag?.started &&
                  activeDrag.kind === 'draft-sub' &&
                  activeDrag.id === sub.key}
                data-draft-sub-key={sub.key}
                animate:flip={{
                  duration:
                    activeDrag?.started && activeDrag.kind === 'draft-sub' ? flipDuration() : 0,
                  easing: cubicOut
                }}
              >
                <button
                  type="button"
                  class="drag-handle sm"
                  aria-label={`Reorder ${sub.title || 'ingredient'}`}
                  title="Drag to reorder"
                  onpointerdown={(event) =>
                    startDrag(event, {
                      kind: 'draft-sub',
                      id: sub.key,
                      parentId: 'draft',
                      done: false,
                      label: sub.title || 'Ingredient',
                      meta: `${sub.amount || '1'}${sub.unit ? ` ${sub.unit}` : ''}`
                    })}
                  onkeydown={(event) => {
                    if (event.key === 'ArrowUp') {
                      event.preventDefault();
                      nudgeDraftSub(sub.key, -1);
                    } else if (event.key === 'ArrowDown') {
                      event.preventDefault();
                      nudgeDraftSub(sub.key, 1);
                    }
                  }}
                >
                  <GripVertical size={14} />
                </button>
                <input
                  bind:value={sub.title}
                  aria-label="Ingredient name"
                  placeholder="Ingredient"
                  maxlength="100"
                />
                <input
                  class="ing-num"
                  inputmode="decimal"
                  bind:value={sub.amount}
                  aria-label={`Per 1 amount for ${sub.title || 'ingredient'}`}
                  placeholder="1"
                  maxlength="12"
                />
                <input
                  bind:value={sub.unit}
                  aria-label={`Unit for ${sub.title || 'ingredient'}`}
                  placeholder="unit"
                  maxlength="20"
                />
                <button
                  type="button"
                  class="icon-btn sm danger"
                  aria-label={`Remove ${sub.title || 'ingredient'}`}
                  onclick={() => removeDraftSub(sub.key)}><X size={15} /></button
                >
              </div>
            {/each}
          </div>
        {/if}

        <div class="ing-editor-add">
          <input
            bind:this={draftNewSubInput}
            bind:value={draftNewSubTitle}
            placeholder="+ Add ingredient"
            aria-label="New ingredient name"
            maxlength="100"
            onkeydown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                appendDraftSub();
              }
            }}
          />
          <input
            class="ing-num"
            inputmode="decimal"
            bind:value={draftNewSubAmount}
            placeholder="Per 1"
            aria-label="New ingredient amount per 1"
            maxlength="12"
            onkeydown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                appendDraftSub();
              }
            }}
          />
          <input
            bind:value={draftNewSubUnit}
            placeholder="Unit"
            aria-label="New ingredient unit"
            maxlength="20"
            onkeydown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                appendDraftSub();
              }
            }}
          />
          <button type="button" class="btn secondary compact" onclick={appendDraftSub}>Add</button>
        </div>
      </div>

      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="modal-actions">
        <button type="button" class="btn secondary" onclick={closeEditShoppingItem}>Cancel</button>
        <button class="btn primary">Save</button>
      </div>
    </form>
    <div class="detail-actions">
      <button
        type="button"
        class="text-btn danger"
        onclick={() => editingShoppingItem && removeShoppingItem(editingShoppingItem)}
        ><Trash2 size={14} />Delete</button
      >
    </div>
    {#if activeDrag?.started && activeDrag.kind === 'draft-sub'}
      <div
        class="drag-floating"
        style:left={`${activeDrag.x}px`}
        style:top={`${activeDrag.y}px`}
        style:width={`${activeDrag.width}px`}
        aria-hidden="true"
      >
        <GripVertical size={14} />
        <span class="drag-floating-label">{activeDrag.label}</span>
        {#if activeDrag.meta}<span class="drag-floating-meta">{activeDrag.meta}</span>{/if}
      </div>
    {/if}
  {/if}
</Modal>

<Modal open={Boolean(editingBringItem)} onClose={closeEditBringItem} title="Edit item">
  {#snippet headerExtra()}
    {#if editingBringItem}
      <CopyLinkButton
        url={buildTripUrl(tripId, {
          tab: 'lists',
          mode: 'bring',
          bring: editingBringItem.id
        })}
        label={`Copy link to ${editingBringItem.title}`}
        onCopy={onCopyUrl}
      />
    {/if}
  {/snippet}
  {#if editingBringItem}
    <form onsubmit={saveEditedBringItem} class="stack">
      <label
        >Item<input name="title" value={editingBringItem.title} required maxlength="100" /></label
      >
      <div class="form-grid">
        <label
          >Quantity<input name="quantity" value={editingBringItem.quantity} maxlength="40" /></label
        >
        <label
          >Assigned to<select name="member_id" value={editingBringItem.member_id ?? ''}>
            <option value="">Unassigned</option>
            {#each members as member (member.id)}
              <option value={member.id}>{member.name}</option>
            {/each}
          </select></label
        >
      </div>
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="modal-actions">
        <button type="button" class="btn secondary" onclick={closeEditBringItem}>Cancel</button>
        <button class="btn primary">Save</button>
      </div>
    </form>
    <div class="detail-actions">
      <button
        type="button"
        class="text-btn danger"
        onclick={() => editingBringItem && removeBringItem(editingBringItem)}
        ><Trash2 size={14} />Delete</button
      >
    </div>
  {/if}
</Modal>
