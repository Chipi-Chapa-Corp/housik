<script lang="ts">
  import { deserialize } from '$app/forms';
  import { refreshAll } from '$app/navigation';
  import { tick } from 'svelte';
  import { flip } from 'svelte/animate';
  import { cubicOut } from 'svelte/easing';
  import {
    Check,
    EllipsisVertical,
    Minus,
    Pencil,
    Plus,
    ShoppingBasket,
    Trash2,
    Users,
    X
  } from '@lucide/svelte';
  import Modal from '#lib/Modal.svelte';
  import NameBubble from '#lib/NameBubble.svelte';
  import { slidePill } from '#lib/slide-pill.ts';
  import type {
    BringItem,
    Member,
    ShoppingChoiceMode,
    ShoppingItem,
    ShoppingList
  } from '#lib/types.ts';

  let {
    members,
    currentMemberId,
    shoppingLists,
    bringItems,
    onNotice
  }: {
    members: Member[];
    currentMemberId: string | null;
    shoppingLists: ShoppingList[];
    bringItems: BringItem[];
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
          choices: item.choices.map((choice) => ({ ...choice }))
        }))
      }));
      localBring = incomingBring.map((item) => ({ ...item }));
    }
  });

  let mode = $state<'buy' | 'bring'>('buy');
  let modeDir = $state<'next' | 'prev' | 'none'>('none');
  let buyFilter = $state('all');
  let hideBought = $state(false);
  let bringFilter = $state<'all' | 'mine' | 'unassigned'>('all');

  function setMode(next: 'buy' | 'bring') {
    if (next === mode) return;
    modeDir = next === 'bring' ? 'next' : 'prev';
    mode = next;
    error = '';
    closeMenu();
  }

  function flipDuration(): number {
    if (typeof window !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
      return 0;
    return 220;
  }
  let showNewList = $state(false);
  let unassignedEverybody = $state(false);
  let unassignedCount = $state('');
  let error = $state('');

  let editingList = $state<ShoppingList | null>(null);
  let deletingList = $state<ShoppingList | null>(null);
  let editingShoppingItem = $state<ShoppingItem | null>(null);
  let editingBringItem = $state<BringItem | null>(null);

  let inlineQtyId = $state('');
  let inlineAmount = $state('');
  let inlineUnit = $state('');
  let inlineAmountInput = $state<HTMLInputElement | null>(null);

  let openMenuItem = $state<ShoppingItem | null>(null);
  let menuEl = $state<HTMLDivElement | null>(null);
  let menuAnchor: HTMLElement | null = null;

  const memberById = $derived(new Map(members.map((member) => [member.id, member])));
  const orderedMembers = $derived([
    ...members.filter((member) => member.id === currentMemberId),
    ...members.filter((member) => member.id !== currentMemberId)
  ]);

  const activeBuyFilter = $derived(
    buyFilter === 'all' || localLists.some((list) => list.id === buyFilter) ? buyFilter : 'all'
  );
  const visibleLists = $derived(
    activeBuyFilter === 'all'
      ? localLists
      : localLists.filter((list) => list.id === activeBuyFilter)
  );
  const buyOpenCount = $derived(
    localLists.reduce((sum, list) => sum + list.items.filter((item) => !item.bought).length, 0)
  );
  const totalBought = $derived(
    localLists.reduce((sum, list) => sum + list.items.filter((item) => item.bought).length, 0)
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

  function formatAmount(value: number): string {
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
  }

  function nextQuantity(amount: number, unit: string, delta: -1 | 1): number {
    const u = unit.trim().toLowerCase();
    const smallUnit = ['g', 'г', 'ml', 'мл'].includes(u);
    if (smallUnit) {
      if (delta > 0) {
        const step = amount >= 100 ? 100 : amount >= 50 ? 50 : 10;
        return Math.round((amount + step) * 1000) / 1000;
      }
      if (amount > 100) return Math.max(50, Math.round((amount - 100) * 1000) / 1000);
      if (amount > 50) return Math.max(50, Math.round((amount - 50) * 1000) / 1000);
      if (amount > 10) return Math.max(10, Math.round((amount - 10) * 1000) / 1000);
      return Math.max(1, Math.round((amount - 1) * 1000) / 1000);
    }
    const step = Number.isInteger(amount) ? 1 : 0.5;
    const min = Number.isInteger(amount) ? 1 : 0.5;
    return Math.max(min, Math.round((amount + delta * step) * 1000) / 1000);
  }

  function canDecrement(item: ShoppingItem): boolean {
    return nextQuantity(item.amount, item.unit, -1) < item.amount;
  }

  function sortedShoppingItems(list: ShoppingList): ShoppingItem[] {
    const unbought = list.items.filter((item) => !item.bought);
    if (hideBought) return unbought;
    return [...unbought, ...list.items.filter((item) => item.bought)];
  }

  function sortedBringItems(memberId: string): BringItem[] {
    const items = localBring.filter((item) => item.member_id === memberId);
    return [...items.filter((item) => !item.done), ...items.filter((item) => item.done)];
  }

  function itemChoices(item: ShoppingItem) {
    const full = item.choices
      .filter((choice) => choice.mode === 'full')
      .map((choice) => memberById.get(choice.member_id))
      .filter((member): member is Member => Boolean(member));
    const excluded = item.choices
      .filter((choice) => choice.mode === 'exclude')
      .map((choice) => memberById.get(choice.member_id))
      .filter((member): member is Member => Boolean(member));
    const my = currentMemberId
      ? item.choices.find((choice) => choice.member_id === currentMemberId)?.mode
      : undefined;
    const otherFull = full.length > 0 && !full.some((member) => member.id === currentMemberId);
    return { full, excluded, my, otherFull };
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

  async function toggleMenu(item: ShoppingItem, trigger: HTMLElement) {
    if (openMenuItem?.id === item.id) {
      closeMenu();
      return;
    }
    openMenuItem = item;
    menuAnchor = trigger;
    await tick();
    if (!menuEl || !menuAnchor) return;
    if (!menuEl.matches(':popover-open')) menuEl.showPopover();
    const bounds = menuAnchor.getBoundingClientRect();
    const popup = menuEl.getBoundingClientRect();
    const left = Math.max(12, Math.min(bounds.right - popup.width, innerWidth - popup.width - 12));
    const top =
      bounds.bottom + popup.height + 6 <= innerHeight - 12
        ? bounds.bottom + 6
        : Math.max(12, bounds.top - popup.height - 6);
    menuEl.style.left = `${left}px`;
    menuEl.style.top = `${top}px`;
  }

  async function createList(event: SubmitEvent) {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const name = String(new FormData(form).get('name') || '').trim();
    if (!name) return;
    error = '';
    const tempId = `temp-list-${crypto.randomUUID()}`;
    const tripId = localLists[0]?.trip_id ?? '';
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
    if (buyFilter !== 'all') buyFilter = realId;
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
      bought: false,
      choices: []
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
    }
  }

  async function toggleBought(item: ShoppingItem) {
    const nextBought = !item.bought;
    error = '';
    localLists = localLists.map((list) =>
      list.id === item.list_id
        ? {
            ...list,
            items: list.items.map((entry) =>
              entry.id === item.id ? { ...entry, bought: nextBought } : entry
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

  async function setQuantity(item: ShoppingItem, amount: number, unit: string) {
    error = '';
    const cleanUnit = unit.trim().slice(0, 20);
    localLists = localLists.map((list) =>
      list.id === item.list_id
        ? {
            ...list,
            items: list.items.map((entry) =>
              entry.id === item.id ? { ...entry, amount, unit: cleanUnit } : entry
            )
          }
        : list
    );
    const result = await postAction('shoppingItemQuantity', {
      id: item.id,
      amount: String(amount),
      unit: cleanUnit
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function startInlineQty(item: ShoppingItem) {
    inlineQtyId = item.id;
    inlineAmount = formatAmount(item.amount);
    inlineUnit = item.unit;
    await tick();
    inlineAmountInput?.focus();
    inlineAmountInput?.select();
  }

  async function saveInlineQty(event: SubmitEvent, item: ShoppingItem) {
    event.preventDefault();
    const parsed = Number(inlineAmount.trim().replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000) {
      error = 'Enter a quantity greater than zero.';
      return;
    }
    const rounded = Math.round(parsed * 1000) / 1000;
    inlineQtyId = '';
    await setQuantity(item, rounded, inlineUnit);
  }

  async function toggleChoice(item: ShoppingItem, targetMode: ShoppingChoiceMode) {
    if (!currentMemberId) return;
    closeMenu();
    error = '';
    const existing = item.choices.find((choice) => choice.member_id === currentMemberId);
    const nextMode: 'share' | ShoppingChoiceMode =
      existing?.mode === targetMode ? 'share' : targetMode;

    localLists = localLists.map((list) =>
      list.id === item.list_id
        ? {
            ...list,
            items: list.items.map((entry) => {
              if (entry.id !== item.id) return entry;
              const others = entry.choices.filter((c) => c.member_id !== currentMemberId);
              return {
                ...entry,
                choices:
                  nextMode === 'share'
                    ? others
                    : [...others, { member_id: currentMemberId, mode: nextMode }]
              };
            })
          }
        : list
    );

    const result = await postAction('shoppingChoice', {
      item_id: item.id,
      mode: nextMode
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function saveEditedShoppingItem(event: SubmitEvent) {
    event.preventDefault();
    if (!editingShoppingItem) return;
    const fd = new FormData(event.currentTarget as HTMLFormElement);
    const title = String(fd.get('title') || '').trim();
    const listId = String(fd.get('list_id') || '');
    const rawAmount = String(fd.get('amount') || '')
      .trim()
      .replace(',', '.');
    const parsed = Number(rawAmount || '1');
    if (!title || !Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000) {
      error = 'Enter a valid item and quantity.';
      return;
    }
    const amount = Math.round(parsed * 1000) / 1000;
    const unit = String(fd.get('unit') || '')
      .trim()
      .slice(0, 20);
    const current = editingShoppingItem;
    const updated: ShoppingItem = { ...current, list_id: listId, title, amount, unit };
    error = '';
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
    editingShoppingItem = null;
    const result = await postAction('shoppingItem', {
      id: current.id,
      list_id: listId,
      title,
      amount: String(amount),
      unit
    });
    if (!result.ok) {
      error = result.error;
      await refreshAll();
    }
  }

  async function removeShoppingItem(item: ShoppingItem) {
    closeMenu();
    editingShoppingItem = null;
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
    editingBringItem = null;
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
  onresize={closeMenu}
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      closeMenu();
      inlineQtyId = '';
    }
  }}
  onclick={(event) => {
    const target = event.target as Node;
    if (
      openMenuItem &&
      menuEl &&
      !menuEl.contains(target) &&
      (!menuAnchor || !menuAnchor.contains(target))
    ) {
      closeMenu();
    }
  }}
/>

<section class="lists-section">
  <div class="section-heading lists-heading">
    <div class="lists-heading-left">
      <h2>Lists</h2>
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
                use:slidePill={`${activeBuyFilter}:${localLists.map((list) => list.name).join(',')}`}
              >
                <button
                  type="button"
                  class:active={activeBuyFilter === 'all'}
                  onclick={() => (buyFilter = 'all')}>All</button
                >
                {#each localLists as list (list.id)}
                  <button
                    type="button"
                    class:active={activeBuyFilter === list.id}
                    onclick={() => (buyFilter = list.id)}>{list.name}</button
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
                onclick={() => (hideBought = !hideBought)}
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
          <div class="list-stack">
            {#each visibleLists as list (list.id)}
              {@const items = sortedShoppingItems(list)}
              {@const left = list.items.filter((item) => !item.bought).length}
              <section class="list-card" aria-label={list.name}>
                <div class="list-card-head">
                  <div class="list-card-title">
                    <h3>{list.name}</h3>
                    <div class="list-head-actions">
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
                  <span class="list-progress" class:all-done={left === 0 && list.items.length > 0}>
                    {left === 0 && list.items.length > 0 ? 'All bought' : `${left} left`}
                  </span>
                </div>

                {#if items.length}
                  {#each items as item (item.id)}
                    {@const split = itemChoices(item)}
                    {@const mutedMe = split.my === 'exclude' || split.otherFull}
                    <div
                      class="buy-row"
                      class:bought={item.bought}
                      class:muted-me={mutedMe}
                      animate:flip={{ duration: flipDuration, easing: cubicOut }}
                    >
                      <button
                        type="button"
                        class="check-circle"
                        class:checked={item.bought}
                        aria-label={item.bought
                          ? `Mark ${item.title} not bought`
                          : `Mark ${item.title} bought`}
                        aria-pressed={item.bought}
                        onclick={() => toggleBought(item)}
                      >
                        <Check size={13} strokeWidth={3} />
                      </button>

                      <div class="item-info">
                        <button
                          type="button"
                          class="item-headline"
                          onclick={() => {
                            editingShoppingItem = item;
                            error = '';
                          }}
                        >
                          <span class="item-title">{item.title}</span>
                        </button>

                        {#if split.full.length}
                          <div class="split-line">
                            <span>Paid in full by</span>
                            {#each split.full as member (member.id)}
                              <NameBubble
                                name={member.name}
                                color={member.color}
                                avatar={member.avatar}
                              />
                            {/each}
                          </div>
                        {:else if split.excluded.length === members.length && members.length > 0}
                          <div class="split-line">
                            <span class="split-warn">No one included</span>
                          </div>
                        {:else if split.excluded.length}
                          <div class="split-line">
                            <span>Without</span>
                            {#each split.excluded as member (member.id)}
                              <NameBubble
                                name={member.name}
                                color={member.color}
                                avatar={member.avatar}
                              />
                            {/each}
                          </div>
                        {/if}
                      </div>

                      <div class="row-controls">
                        {#if inlineQtyId === item.id}
                          <form
                            class="qty-inline-edit"
                            onsubmit={(event) => saveInlineQty(event, item)}
                          >
                            <input
                              bind:this={inlineAmountInput}
                              class="qty-num-input"
                              name="amount"
                              inputmode="decimal"
                              aria-label={`Amount for ${item.title}`}
                              bind:value={inlineAmount}
                              required
                            />
                            <input
                              class="qty-unit-input"
                              name="unit"
                              placeholder="unit"
                              aria-label={`Unit for ${item.title}`}
                              bind:value={inlineUnit}
                              maxlength="20"
                            />
                            <button class="icon-btn sm" aria-label="Save quantity">
                              <Check size={15} />
                            </button>
                          </form>
                        {:else}
                          <div class="qty-stepper" aria-label={`Quantity for ${item.title}`}>
                            <button
                              type="button"
                              class="qty-step-btn"
                              aria-label={`Decrease ${item.title}`}
                              disabled={!canDecrement(item)}
                              onclick={() =>
                                setQuantity(
                                  item,
                                  nextQuantity(item.amount, item.unit, -1),
                                  item.unit
                                )}
                            >
                              <Minus size={14} />
                            </button>
                            <button
                              type="button"
                              class="qty-value-btn"
                              aria-label={`Edit quantity for ${item.title}`}
                              onclick={() => startInlineQty(item)}
                            >
                              <span>{formatAmount(item.amount)}</span>{#if item.unit}<span
                                  class="qty-unit">{item.unit}</span
                                >{/if}
                            </button>
                            <button
                              type="button"
                              class="qty-step-btn"
                              aria-label={`Increase ${item.title}`}
                              onclick={() =>
                                setQuantity(
                                  item,
                                  nextQuantity(item.amount, item.unit, 1),
                                  item.unit
                                )}
                            >
                              <Plus size={14} />
                            </button>
                          </div>
                        {/if}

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
              onclick={() => (bringFilter = 'all')}>Everyone</button
            >
            {#if currentMemberId}
              <button
                type="button"
                class:active={bringFilter === 'mine'}
                onclick={() => (bringFilter = 'mine')}>Mine</button
              >
            {/if}
            <button
              type="button"
              class:active={bringFilter === 'unassigned'}
              onclick={() => (bringFilter = 'unassigned')}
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
            {@const done = items.filter((item) => item.done).length}
            <article class="person-card bring-card" aria-label={member.name}>
              <div class="person-card-top bring-card-top">
                <NameBubble name={member.name} color={member.color} avatar={member.avatar} />
                <span
                  class="list-progress"
                  class:all-done={items.length > 0 && done === items.length}
                >
                  {done} / {items.length}
                </span>
              </div>

              <div class="bring-rows">
                {#each items as item (item.id)}
                  <div
                    class="bring-row"
                    class:done={item.done}
                    animate:flip={{ duration: flipDuration, easing: cubicOut }}
                  >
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
                      onclick={() => {
                        editingBringItem = item;
                        error = '';
                      }}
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
            <article class="person-card bring-card unassigned" aria-label="Unassigned">
              <div class="person-card-top bring-card-top">
                <h3>Unassigned</h3>
                <span class="list-progress">{unassignedBring.length}</span>
              </div>

              <div class="bring-rows">
                {#each unassignedBring as item (item.id)}
                  <div class="bring-row">
                    <button
                      type="button"
                      class="bring-label"
                      onclick={() => {
                        editingBringItem = item;
                        error = '';
                      }}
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

<div bind:this={menuEl} popover="manual" role="menu" class="item-menu" aria-label="Item actions">
  {#if openMenuItem}
    {@const activeItem = openMenuItem}
    {@const split = itemChoices(activeItem)}
    {#if currentMemberId}
      {#if !split.otherFull}
        <button
          type="button"
          role="menuitem"
          class:active-out={split.my === 'exclude'}
          onclick={() => toggleChoice(activeItem, 'exclude')}
        >
          <span>{split.my === 'exclude' ? 'Excluded' : 'Exclude me'}</span>
          {#if split.my === 'exclude'}<Check size={15} />{/if}
        </button>
      {/if}
      <button
        type="button"
        role="menuitem"
        class:active-full={split.my === 'full'}
        onclick={() => toggleChoice(activeItem, 'full')}
      >
        <span>
          {split.my === 'full' ? 'Paying in full' : split.otherFull ? 'Split full' : 'Pay in full'}
        </span>
        {#if split.my === 'full'}<Check size={15} />{/if}
      </button>
      <div class="item-menu-sep" role="separator"></div>
    {/if}
    <button
      type="button"
      role="menuitem"
      onclick={() => {
        editingShoppingItem = activeItem;
        error = '';
        closeMenu();
      }}
    >
      <span>Edit</span>
      <Pencil size={15} />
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

<Modal
  open={Boolean(editingShoppingItem)}
  onClose={() => {
    editingShoppingItem = null;
    error = '';
  }}
  title="Edit item"
>
  {#if editingShoppingItem}
    <form onsubmit={saveEditedShoppingItem} class="stack">
      <label
        >Item<input
          name="title"
          value={editingShoppingItem.title}
          required
          maxlength="100"
        /></label
      >
      <div class="form-grid">
        <label
          >Amount<input
            name="amount"
            inputmode="decimal"
            value={formatAmount(editingShoppingItem.amount)}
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
      <label
        >List<select name="list_id" value={editingShoppingItem.list_id}>
          {#each localLists as list (list.id)}
            <option value={list.id}>{list.name}</option>
          {/each}
        </select></label
      >
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="modal-actions">
        <button
          type="button"
          class="btn secondary"
          onclick={() => {
            editingShoppingItem = null;
            error = '';
          }}>Cancel</button
        >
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
  {/if}
</Modal>

<Modal
  open={Boolean(editingBringItem)}
  onClose={() => {
    editingBringItem = null;
    error = '';
  }}
  title="Edit item"
>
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
        <button
          type="button"
          class="btn secondary"
          onclick={() => {
            editingBringItem = null;
            error = '';
          }}>Cancel</button
        >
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
