<script lang="ts">
  import { refreshAll } from '$app/navigation';
  import { tick, untrack } from 'svelte';
  import { flip } from 'svelte/animate';
  import { cubicOut } from 'svelte/easing';
  import { Check, GripVertical, Plus, Trash2, Users, X } from '@lucide/svelte';
  import CopyLinkButton from '#lib/CopyLinkButton.svelte';
  import Modal from '#lib/Modal.svelte';
  import NameBubble from '#lib/NameBubble.svelte';
  import { postAction as sendAction } from '#lib/post-action.ts';
  import { slidePill } from '#lib/slide-pill.ts';
  import { buildTripUrl, type BringFilter, type TripRouteState } from '#lib/trip-url.ts';
  import type { BringItem, Member } from '#lib/types.ts';

  type ActiveDrag = {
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
    snapshot: BringItem[];
  };

  let {
    tripId,
    members,
    currentMemberId,
    bringItems,
    route,
    onRouteChange,
    onCopyUrl,
    onNotice
  }: {
    tripId: string;
    members: Member[];
    currentMemberId: string | null;
    bringItems: BringItem[];
    route: TripRouteState;
    onRouteChange: (patch: Partial<TripRouteState>, options?: { replace?: boolean }) => void;
    onCopyUrl: (href: string, toastText?: string) => Promise<boolean>;
    onNotice: (text: string) => void;
  } = $props();

  let localBring = $state<BringItem[]>(untrack(() => bringItems.map((item) => ({ ...item }))));
  let inFlight = 0;

  $effect(() => {
    const incoming = bringItems;
    if (inFlight === 0) localBring = incoming.map((item) => ({ ...item }));
  });

  const bringFilter = $derived<BringFilter>(route.bringFilter);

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
  let unassignedEverybody = $state(false);
  let unassignedCount = $state('');
  let error = $state('');
  let editingBringItem = $state<BringItem | null>(null);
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

  const orderedMembers = $derived([
    ...members.filter((member) => member.id === currentMemberId),
    ...members.filter((member) => member.id !== currentMemberId)
  ]);

  $effect(() => {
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
  });

  const unassignedBring = $derived(localBring.filter((item) => item.member_id === null));
  const shownBringMembers = $derived(
    bringFilter === 'mine'
      ? orderedMembers.filter((member) => member.id === currentMemberId)
      : bringFilter === 'unassigned'
        ? []
        : orderedMembers
  );

  function sortedBringItems(memberId: string): BringItem[] {
    const items = localBring.filter((item) => item.member_id === memberId);
    return [...items.filter((item) => !item.done), ...items.filter((item) => item.done)];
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
    config: { id: string; parentId: string; done: boolean; label: string; meta: string }
  ) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (config.id.startsWith('temp-')) return;
    event.preventDefault();
    event.stopPropagation();
    const row = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-bring-item-id]');
    const rect = row?.getBoundingClientRect();
    activeDrag = {
      ...config,
      pointerId: event.pointerId,
      originParentId: config.parentId,
      startX: event.clientX,
      startY: event.clientY,
      x: rect ? rect.left : event.clientX - 24,
      y: rect ? rect.top : event.clientY - 20,
      offsetX: rect ? event.clientX - rect.left : 24,
      offsetY: rect ? event.clientY - rect.top : 20,
      width: rect ? rect.width : 280,
      started: false,
      changed: false,
      snapshot: localBring.map((item) => ({ ...item }))
    };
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
      activeDrag.started = true;
    }
    event.preventDefault();
    activeDrag.x = event.clientX - activeDrag.offsetX;
    activeDrag.y = event.clientY - activeDrag.offsetY;
    if (event.clientY < 68) window.scrollBy(0, -14);
    else if (event.clientY > innerHeight - 68) window.scrollBy(0, 14);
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
      targetCard = cards.find((el) => (el.dataset.bringCardMember ?? '') === activeDrag?.parentId);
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

  function cancelDrag() {
    if (!activeDrag) return;
    if (activeDrag.changed) localBring = activeDrag.snapshot;
    activeDrag = null;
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
    activeDrag = null;
    if (!drag.started || !drag.changed) return;
    error = '';
    await persistBringOrder(drag.parentId);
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

  async function postAction(action: string, fields: Record<string, string>) {
    inFlight++;
    try {
      return await sendAction(action, fields);
    } finally {
      inFlight--;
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
  onkeydown={(event) => {
    if (event.key === 'Escape' && activeDrag) {
      event.preventDefault();
      cancelDrag();
    }
  }}
/>

{#if error && !editingBringItem}
  <p class="form-error" role="alert">{error}</p>
{/if}

<div class="lists-toolbar">
  <div
    class="filters"
    aria-label="Filter people"
    use:slidePill={`${bringFilter}:${unassignedBring.length}`}
  >
    <button type="button" class:active={bringFilter === 'all'} onclick={() => setBringFilter('all')}
      >Everyone</button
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
            class:drag-placeholder={activeDrag?.started && activeDrag.id === item.id}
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

            <button type="button" class="bring-label" onclick={() => openEditBringItem(item)}>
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
            class:drag-placeholder={activeDrag?.started && activeDrag.id === item.id}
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
            <button type="button" class="bring-label" onclick={() => openEditBringItem(item)}>
              <span>{item.title}</span>{#if item.quantity}<span class="bring-qty">
                  · {item.quantity}</span
                >{/if}
            </button>

            {#if currentMemberId}
              <button type="button" class="btn soft compact" onclick={() => claimBring(item)}
                >I'll bring</button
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
          placeholder={unassignedEverybody ? 'Add item for everybody' : 'Add unassigned item'}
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

{#if activeDrag?.started}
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
