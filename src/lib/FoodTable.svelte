<script lang="ts">
  import { Clock, EllipsisVertical, Minus, Plus, X } from '@lucide/svelte';
  import FoodPicture from '#lib/FoodPicture.svelte';
  import MealIcon from '#lib/MealIcon.svelte';
  import MemberAvatar from '#lib/MemberAvatar.svelte';
  import { EDGE, edgeScroll } from '#lib/edge-scroll.ts';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import {
    formatCount,
    MEALS,
    roundPortions,
    type Meal,
    type MealKey,
    type MealSpot
  } from '#lib/food.ts';
  import type { Member } from '#lib/types.ts';

  let {
    plan,
    look,
    shortNames,
    onOpenItem,
    onAdd,
    onEditDay
  }: {
    plan: FoodPlan;
    /** Whose food to show, or null for everyone's shared board. */
    look: string | null;
    shortNames: Map<string, string>;
    onOpenItem: (itemId: string) => void;
    onAdd: (spot: MealSpot | 'anytime') => void;
    onEditDay: (day: string) => void;
  } = $props();

  type Place = MealSpot | null;
  type Chip = {
    itemId: string;
    emoji: string;
    image: string;
    title: string;
    total: number;
    mine: number;
    people: { member: Member; name: string; count: number }[];
  };

  /** Who board edits apply to: the viewed person, or the signed-in user on the shared board. */
  const actor = $derived(look ?? plan.me);
  const members = $derived(
    look ? plan.members.filter((member) => member.id === look) : plan.members
  );

  const labelFor = (member: Member) =>
    member.id === plan.me ? 'You' : (shortNames.get(member.id) ?? member.name);

  function buildChips(byItem: Map<string, Map<string, number>>): Chip[] {
    const out: Chip[] = [];
    for (const [itemId, perMember] of byItem) {
      const item = plan.items.get(itemId);
      if (!item) continue;
      let total = 0;
      const people: Chip['people'] = [];
      for (const [memberId, count] of perMember) {
        if (count <= 0) continue;
        const member = plan.member(memberId);
        if (!member) continue;
        total = roundPortions(total + count);
        people.push({ member, name: labelFor(member), count });
      }
      if (total <= 0) continue;
      out.push({
        itemId,
        emoji: item.emoji,
        image: item.image ?? '',
        title: item.title,
        total,
        mine: actor ? (perMember.get(actor) ?? 0) : 0,
        people
      });
    }
    return out;
  }

  const keyOf = (place: Place) => (place ? `${place.day} ${place.meal}` : 'anytime');

  const chips = $derived.by(() => {
    const cells = new Map<string, Map<string, Map<string, number>>>();
    for (const member of members) {
      for (const { day, meal, itemId, portions } of plan.placed.get(member.id)?.placed ?? []) {
        const key = `${day} ${meal}`;
        let cell = cells.get(key);
        if (!cell) {
          cell = new Map();
          cells.set(key, cell);
        }
        let perMember = cell.get(itemId);
        if (!perMember) {
          perMember = new Map();
          cell.set(itemId, perMember);
        }
        perMember.set(member.id, roundPortions((perMember.get(member.id) ?? 0) + portions));
      }
    }
    return new Map([...cells].map(([key, cell]) => [key, buildChips(cell)]));
  });

  const anytime = $derived.by(() => {
    const byItem = new Map<string, Map<string, number>>();
    for (const member of members) {
      for (const [itemId, count] of plan.placed.get(member.id)?.unplaced ?? []) {
        if (count <= 0) continue;
        let perMember = byItem.get(itemId);
        if (!perMember) {
          perMember = new Map();
          byItem.set(itemId, perMember);
        }
        perMember.set(member.id, count);
      }
    }
    return buildChips(byItem);
  });

  const rows = $derived(
    plan.table.map((meals) => {
      const day = meals[0].day;
      const date = new Date(`${day}T12:00:00`);
      return {
        day,
        meals,
        some: meals.some((meal) => meal.on),
        weekday: date.toLocaleDateString('en', { weekday: 'short' }),
        date: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
      };
    })
  );
  const titleOf = (key: MealKey) => MEALS.find((meal) => meal.key === key)!.title;

  // ---- Drag between meals and Anytime ----

  type Drag = {
    itemId: string;
    emoji: string;
    image: string;
    title: string;
    from: Place;
    fromKey: string;
    count: number;
    pointerId: number;
    touch: boolean;
    startX: number;
    startY: number;
    x: number;
    y: number;
    on: boolean;
    over: string;
  };
  type PendingMove = {
    itemId: string;
    emoji: string;
    image: string;
    title: string;
    from: Place;
    to: Place;
    max: number;
    amount: number;
    x: number;
    y: number;
    bottom: number;
  };
  let drag = $state<Drag | null>(null);
  let pendingMove = $state<PendingMove | null>(null);
  let movePopEl = $state<HTMLElement | null>(null);
  let droppedAt = 0;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let tableEl = $state<HTMLElement | null>(null);

  const justDropped = () => Date.now() - droppedAt < 350;

  function grabChip(event: PointerEvent, entry: Chip, at: Place) {
    if (event.button || drag || !actor || entry.mine <= 0) return;
    drag = {
      itemId: entry.itemId,
      emoji: entry.emoji,
      image: entry.image,
      title: entry.title,
      from: at,
      fromKey: keyOf(at),
      count: entry.mine,
      pointerId: event.pointerId,
      touch: event.pointerType !== 'mouse',
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      on: false,
      over: ''
    };
    if (drag.touch) holdTimer = setTimeout(lift, 220);
  }

  function lift() {
    if (!drag || drag.on) return;
    clearTimeout(holdTimer);
    drag.on = true;
    active = null;
    pendingMove = null;
    if (drag.touch) navigator.vibrate?.(12);
    edge.start(drag.y);
  }

  function aim() {
    if (!drag) return;
    const cell = document.elementFromPoint(drag.x, drag.y)?.closest<HTMLElement>('[data-at]');
    const key = cell && tableEl?.contains(cell) ? (cell.dataset.at ?? '') : '';
    drag.over = key && key !== drag.fromKey ? key : '';
  }

  const edge = edgeScroll({
    left(side) {
      const mealRows = tableEl?.querySelectorAll('.row');
      if (!mealRows?.length) return 0;
      return side < 0
        ? EDGE + 30 - mealRows[0].getBoundingClientRect().top
        : mealRows[mealRows.length - 1].getBoundingClientRect().bottom + 24 - innerHeight;
    },
    onScroll: aim
  });

  function dragMove(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.on) {
      aim();
      edge.move(drag.y);
      return;
    }
    const dx = Math.abs(drag.x - drag.startX);
    const dy = Math.abs(drag.y - drag.startY);
    if (drag.touch ? dx > 9 && dx > dy * 1.4 : dx + dy > 5) lift();
    else if (drag.touch && dy > 9) stopDrag();
  }

  function stopDrag() {
    clearTimeout(holdTimer);
    edge.stop();
    drag = null;
  }

  function placeFromKey(key: string): Place {
    if (key === 'anytime') return null;
    const [day, meal] = key.split(' ');
    return { day, meal: meal as MealKey };
  }

  function commitMove(portions: number) {
    if (!pendingMove || !actor) return;
    const { itemId, from, to } = pendingMove;
    pendingMove = null;
    droppedAt = 0;
    plan.move(actor, itemId, {
      from: from ?? undefined,
      to: to ?? undefined,
      portions: Math.max(0, Math.min(portions, MAX_MOVE))
    });
  }

  const MAX_MOVE = 100_000;

  function drop(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { on, over, itemId, emoji, image, title, from, count, x, y } = drag;
    stopDrag();
    if (!on) return;
    droppedAt = Date.now();
    if (!over || !actor) return;
    const to = placeFromKey(over);
    if (count <= 1) {
      plan.move(actor, itemId, {
        from: from ?? undefined,
        to: to ?? undefined,
        portions: count
      });
      return;
    }
    const target = tableEl?.querySelector<HTMLElement>(`[data-at="${CSS.escape(over)}"]`);
    const rect = target?.getBoundingClientRect();
    pendingMove = {
      itemId,
      emoji,
      image,
      title,
      from,
      to,
      max: count,
      amount: Math.min(2, count),
      x: rect ? rect.left + rect.width / 2 : x,
      y: rect ? rect.top : y,
      bottom: rect ? rect.bottom : y
    };
  }

  function stepMove(delta: number) {
    if (!pendingMove) return;
    const next = Math.max(1, Math.min(pendingMove.max, roundPortions(pendingMove.amount + delta)));
    pendingMove = { ...pendingMove, amount: next };
  }

  const moveLabel = (place: Place) => {
    if (!place) return 'Anytime';
    const day = new Date(`${place.day}T12:00:00`).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short'
    });
    return `${day}, ${titleOf(place.meal).toLowerCase()}`;
  };

  function anchorStyle(anchor: { x: number; y: number; bottom: number } | null): string {
    if (!anchor) return '';
    const margin = 12;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 800;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 700;
    const width = Math.min(312, vw - margin * 2);
    const left = Math.max(margin, Math.min(vw - width - margin, anchor.x - width / 2));
    const placeAbove = anchor.bottom + 210 > vh && anchor.y > 210;
    return placeAbove
      ? `left:${left}px;bottom:${vh - anchor.y + 8}px;width:${width}px;`
      : `left:${left}px;top:${anchor.bottom + 8}px;width:${width}px;`;
  }

  function holdPage(node: HTMLElement) {
    const hold = (event: TouchEvent) => {
      if (drag?.on && event.cancelable) event.preventDefault();
    };
    node.addEventListener('touchmove', hold, { passive: false });
    return () => node.removeEventListener('touchmove', hold);
  }

  // ---- Anchored portion popover ----

  let active = $state<{ itemId: string; at: Place; x: number; y: number; bottom: number } | null>(
    null
  );
  let popoverEl = $state<HTMLElement | null>(null);

  const activeChip = $derived.by(() => {
    if (!active) return null;
    const list = active.at ? (chips.get(keyOf(active.at)) ?? []) : anytime;
    return list.find((entry) => entry.itemId === active!.itemId) ?? null;
  });

  $effect(() => {
    void look;
    active = null;
    pendingMove = null;
  });

  $effect(() => {
    if (active && !activeChip) active = null;
  });

  const isActive = (itemId: string, at: Place) =>
    Boolean(activeChip) && active?.itemId === itemId && keyOf(active.at) === keyOf(at);

  const isCompact = () =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 820px)').matches;

  function openChip(event: MouseEvent, itemId: string, at: Place) {
    event.stopPropagation();
    if (justDropped()) return;
    if (!plan.locked && at && actor && isCompact()) {
      active = null;
      onAdd(at);
      return;
    }
    if (isActive(itemId, at)) {
      active = null;
      return;
    }
    const button = event.currentTarget as HTMLElement;
    const rect = button.getBoundingClientRect();
    active = {
      itemId,
      at,
      x: rect.left + rect.width / 2,
      y: rect.top,
      bottom: rect.bottom
    };
  }

  function tapCell(meal: Meal) {
    if (justDropped()) return;
    active = null;
    if (!meal.on) {
      onEditDay(meal.day);
    } else if (actor && !plan.locked) {
      onAdd({ day: meal.day, meal: meal.key });
    }
  }

  function adjust(delta: number) {
    if (!active || !activeChip || !actor) return;
    const next = Math.max(0, roundPortions(activeChip.mine + delta));
    plan.setCellPortion(actor, active.itemId, active.at, next);
  }

  const popoverStyle = $derived(anchorStyle(active));
  const movePopoverStyle = $derived(anchorStyle(pendingMove));
</script>

<svelte:window
  onpointermove={dragMove}
  onpointerup={drop}
  onpointercancel={stopDrag}
  onpointerdown={(event) => {
    const target = event.target as HTMLElement | null;
    if (active && !popoverEl?.contains(target) && !target?.closest('.chip')) active = null;
    if (pendingMove && !movePopEl?.contains(target)) pendingMove = null;
  }}
  onkeydown={(event) => {
    if (event.key !== 'Escape') return;
    stopDrag();
    active = null;
    pendingMove = null;
  }}
/>

{#snippet food(entry: Chip, at: Place)}
  {@const mine = !look && entry.mine > 0}
  {@const draggable = Boolean(actor) && entry.mine > 0}
  {@const held = Boolean(drag?.on && drag.itemId === entry.itemId && drag.fromKey === keyOf(at))}
  <button
    type="button"
    class="chip"
    class:mine
    class:draggable
    class:held
    class:open={isActive(entry.itemId, at)}
    aria-label={`${entry.title}, ${formatCount(entry.total)}`}
    aria-expanded={isActive(entry.itemId, at)}
    data-name={entry.title}
    onpointerdown={draggable ? (event) => grabChip(event, entry, at) : undefined}
    oncontextmenu={draggable
      ? (event) => {
          if (drag?.touch) event.preventDefault();
        }
      : undefined}
    onclick={(event) => openChip(event, entry.itemId, at)}
  >
    <span class="pic"
      ><FoodPicture emoji={entry.emoji} image={entry.image} title={entry.title} /></span
    >
    {#if !look || entry.total !== 1}<i class:badge={mine}>{formatCount(entry.total)}</i>{/if}
  </button>
{/snippet}

<div
  class="table"
  class:dragging={drag?.on}
  style:--meals={MEALS.length}
  bind:this={tableEl}
  {@attach holdPage}
  role="group"
  aria-label="Meals"
>
  <div class="row head">
    <span></span>
    {#each MEALS as meal (meal.key)}
      <span class="meal-name" title={meal.title}
        ><MealIcon meal={meal.key} /><span>{meal.title}</span></span
      >
    {/each}
  </div>

  {#each rows as row (row.day)}
    <div class="row">
      <button
        type="button"
        class="day"
        aria-label={`${row.weekday} ${row.date}: change its meals`}
        onclick={() => {
          active = null;
          onEditDay(row.day);
        }}
      >
        <span class="date"
          ><b>{row.weekday}<EllipsisVertical size={13} /></b><span>{row.date}</span></span
        >
      </button>
      {#if row.some}
        {#each row.meals as meal (meal.key)}
          {@const spot = { day: row.day, meal: meal.key }}
          {@const key = keyOf(spot)}
          {@const list = meal.on ? (chips.get(key) ?? []) : []}
          <!-- The buttons inside do the same for the keyboard. -->
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
          <div
            class="cell {meal.key}"
            class:empty={!list.length}
            class:gone={!meal.on}
            class:editable={Boolean(actor) && !plan.locked}
            class:from={drag?.on && drag.fromKey === key}
            class:over={drag?.on && drag.over === key}
            data-at={meal.on ? key : undefined}
            onclick={() => tapCell(meal)}
          >
            {#each list as entry (entry.itemId)}{@render food(entry, spot)}{/each}
            {#if meal.on && actor && !plan.locked}
              <button
                type="button"
                class="add"
                class:inline={list.length > 0}
                aria-label={`${row.weekday} ${row.date}, ${titleOf(meal.key)}: add`}
                onclick={(event) => {
                  event.stopPropagation();
                  active = null;
                  onAdd(spot);
                }}><Plus size={15} /></button
              >
            {/if}
          </div>
        {/each}
      {:else}
        <button type="button" class="no-meals" onclick={() => onEditDay(row.day)}>No meals</button>
      {/if}
    </div>
  {/each}

  <div class="row anytime-row">
    <span class="anytime-label"><Clock size={14} /><span>Anytime</span></span>
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class="cell anytime"
      class:empty={!anytime.length}
      class:editable={Boolean(actor) && !plan.locked}
      class:from={drag?.on && drag.fromKey === 'anytime'}
      class:over={drag?.on && drag.over === 'anytime'}
      data-at="anytime"
      onclick={() => {
        if (justDropped()) return;
        active = null;
        if (actor && !plan.locked) onAdd('anytime');
      }}
    >
      {#each anytime as entry (entry.itemId)}{@render food(entry, null)}{/each}
      {#if actor && !plan.locked}
        <button
          type="button"
          class="add"
          class:inline={anytime.length > 0}
          aria-label="Anytime: add"
          onclick={(event) => {
            event.stopPropagation();
            active = null;
            onAdd('anytime');
          }}><Plus size={15} /></button
        >
      {/if}
    </div>
  </div>
</div>

{#if drag?.on}
  <div class="ghost" style:left={`${drag.x}px`} style:top={`${drag.y}px`} aria-hidden="true">
    <span><FoodPicture emoji={drag.emoji} image={drag.image} title={drag.title} /></span><b
      >{drag.title}{#if drag.count > 1}&nbsp;×{formatCount(drag.count)}{/if}</b
    >
  </div>
{/if}

{#if pendingMove}
  {@const half = Math.floor(pendingMove.max / 2)}
  <div
    class="pop"
    style={movePopoverStyle}
    bind:this={movePopEl}
    role="dialog"
    aria-label={`Move ${pendingMove.title}`}
  >
    <div class="pop-head">
      <div class="pop-title">
        <span class="pop-pic"
          ><FoodPicture
            emoji={pendingMove.emoji}
            image={pendingMove.image}
            title={pendingMove.title}
          /></span
        >
        <div class="move-meta">
          <b>{pendingMove.title}</b>
          <small>to {moveLabel(pendingMove.to)}</small>
        </div>
      </div>
      <button
        type="button"
        class="icon-btn"
        aria-label="Cancel move"
        onclick={() => (pendingMove = null)}><X size={16} /></button
      >
    </div>

    <div class="move-presets">
      <button type="button" class="preset" onclick={() => commitMove(1)}>1</button>
      {#if half > 1 && half < pendingMove.max}
        <button type="button" class="preset" onclick={() => commitMove(half)}
          >Half ({formatCount(half)})</button
        >
      {/if}
      <button type="button" class="preset" onclick={() => commitMove(pendingMove!.max)}
        >All ({formatCount(pendingMove.max)})</button
      >
    </div>

    <div class="pop-ctrl">
      <div class="stepper">
        <button
          type="button"
          class="round"
          aria-label="Fewer to move"
          disabled={pendingMove.amount <= 1}
          onclick={() => stepMove(-1)}><Minus size={16} /></button
        >
        <b>{formatCount(pendingMove.amount)}</b>
        <button
          type="button"
          class="round"
          aria-label="More to move"
          disabled={pendingMove.amount >= pendingMove.max}
          onclick={() => stepMove(1)}><Plus size={16} /></button
        >
      </div>
      <button type="button" class="move-go" onclick={() => commitMove(pendingMove!.amount)}
        >Move</button
      >
    </div>
  </div>
{/if}

{#if active && activeChip}
  <div
    class="pop"
    style={popoverStyle}
    bind:this={popoverEl}
    role="dialog"
    aria-label={activeChip.title}
  >
    <div class="pop-head">
      <button
        type="button"
        class="pop-title"
        onclick={() => {
          const id = activeChip.itemId;
          active = null;
          onOpenItem(id);
        }}
      >
        <span class="pop-pic"
          ><FoodPicture
            emoji={activeChip.emoji}
            image={activeChip.image}
            title={activeChip.title}
          /></span
        >
        <b>{activeChip.title}</b>
      </button>
      <button type="button" class="icon-btn" aria-label="Close" onclick={() => (active = null)}
        ><X size={16} /></button
      >
    </div>

    {#if (!look || plan.locked) && activeChip.people.length}
      <div class="pop-who">
        {#each activeChip.people as person (person.member.id)}
          <span class="who-pill name-bubble color-{person.member.color % 6}">
            <MemberAvatar member={person.member} />
            <span class="who-name">{person.name}</span>
            {#if person.count !== 1}<b>×{formatCount(person.count)}</b>{/if}
          </span>
        {/each}
      </div>
    {/if}

    {#if actor && !plan.locked}
      <div class="pop-ctrl">
        <span>{actor === plan.me ? 'Your portions' : plan.nameOf(actor)}</span>
        <div class="stepper">
          <button
            type="button"
            class="round"
            aria-label="Fewer portions"
            disabled={activeChip.mine <= 0}
            onclick={() => adjust(-1)}><Minus size={16} /></button
          >
          <b>{formatCount(activeChip.mine)}</b>
          <button type="button" class="round" aria-label="More portions" onclick={() => adjust(1)}
            ><Plus size={16} /></button
          >
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .table {
    display: grid;
    gap: 4px;
  }

  .row {
    display: grid;
    grid-template-columns: 58px repeat(var(--meals), minmax(0, 1fr));
    gap: 4px;
  }

  .meal-name {
    display: grid;
    place-items: center;
    height: 26px;
    font-size: 0.875rem;
    color: var(--ink-3);
  }

  .meal-name span {
    display: none;
  }

  .day {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 4px;
    min-width: 0;
    min-height: 54px;
    padding-right: 6px;
    border-radius: 10px;
    text-align: left;
    white-space: nowrap;
  }

  .date {
    display: flex;
    flex-direction: column;
    line-height: 1.2;
    font-size: 0.8125rem;
    color: var(--ink-3);
  }

  .date b {
    display: inline-flex;
    align-items: center;
    gap: 1px;
    font-size: 0.9375rem;
    color: var(--ink-2);
  }

  .date :global(svg) {
    color: var(--ink-3);
  }

  .day:hover b,
  .day:hover :global(svg) {
    color: var(--ink);
  }

  .anytime-row {
    margin-top: 4px;
  }

  .anytime-label {
    display: flex;
    align-items: center;
    gap: 5px;
    min-height: 46px;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink-3);
  }

  .cell {
    display: flex;
    flex-wrap: wrap;
    align-content: center;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-width: 0;
    min-height: 54px;
    padding: 5px 4px;
    border-radius: 12px;
    background: var(--surface-sub);
  }

  .cell.anytime {
    grid-column: 2 / -1;
    justify-content: flex-start;
    min-height: 46px;
    padding: 6px 10px;
    background: var(--surface-quiet);
    box-shadow: inset 0 0 0 1px var(--line);
  }

  .cell.breakfast:not(.empty) {
    background: var(--meal-breakfast);
  }
  .cell.lunch:not(.empty) {
    background: var(--meal-lunch);
  }
  .cell.dinner:not(.empty) {
    background: var(--meal-dinner);
  }
  .cell.snacks:not(.empty) {
    background: var(--meal-snacks);
  }

  .cell.editable,
  .cell.gone {
    cursor: pointer;
  }

  .cell.gone {
    background: none;
  }

  .cell.gone:hover {
    box-shadow: inset 0 0 0 1.5px var(--line-strong);
  }

  .dragging .cell:not(.gone):not(.from) {
    box-shadow: inset 0 0 0 1.5px var(--ink-3);
  }

  .dragging .cell.over {
    background: var(--surface);
    box-shadow: inset 0 0 0 2.5px var(--link);
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 32px;
    padding: 2px 6px 2px 4px;
    border-radius: 99px;
    font-size: 1.1875rem;
    line-height: 1;
    color: var(--ink);
    user-select: none;
    -webkit-user-select: none;
  }

  .chip.draggable {
    cursor: grab;
    touch-action: pan-y;
    -webkit-touch-callout: none;
  }

  .chip.held {
    opacity: 0.3;
  }

  .chip:hover {
    background: rgba(255, 255, 255, 0.34);
  }

  :global(:root[data-theme='dark']) .chip:hover {
    background: rgba(255, 255, 255, 0.08);
  }

  .chip.mine {
    background: rgba(255, 255, 255, 0.72);
    box-shadow:
      0 1px 3px rgba(16, 18, 22, 0.1),
      inset 0 1px 0 rgba(255, 255, 255, 0.85);
  }

  :global(:root[data-theme='dark']) .chip.mine {
    background: rgba(255, 255, 255, 0.13);
    box-shadow:
      0 2px 6px rgba(0, 0, 0, 0.32),
      inset 0 1px 0 rgba(255, 255, 255, 0.16);
  }

  .chip.open {
    box-shadow:
      0 0 0 2px var(--link),
      0 2px 8px rgba(16, 18, 22, 0.14);
  }

  .chip .pic {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .chip > i {
    font-size: 0.8125rem;
    font-style: normal;
    font-weight: 700;
    line-height: 1.1;
    color: var(--ink-2);
    pointer-events: none;
  }

  .chip > i.badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 99px;
    background: var(--link);
    color: #ffffff;
    font-size: 0.8125rem;
  }

  :global(:root[data-theme='dark']) .chip > i.badge {
    color: #0f1013;
  }

  .add {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: 99px;
    color: var(--ink-3);
  }

  .add.inline {
    width: 30px;
    height: 30px;
    color: color-mix(in srgb, var(--ink-3) 72%, transparent);
  }

  @media (max-width: 820px) {
    .cell:not(.anytime) .add.inline {
      display: none;
    }
  }

  .dragging .add {
    visibility: hidden;
  }

  .cell:hover .add,
  .add:focus-visible {
    color: var(--ink);
    background: rgba(255, 255, 255, 0.38);
  }

  :global(:root[data-theme='dark']) .cell:hover .add,
  :global(:root[data-theme='dark']) .add:focus-visible {
    background: rgba(255, 255, 255, 0.1);
  }

  .no-meals {
    grid-column: 2 / -1;
    min-height: 40px;
    padding: 0 8px;
    font-size: 0.875rem;
    color: var(--ink-3);
    text-align: left;
  }

  .ghost {
    position: fixed;
    z-index: 60;
    pointer-events: none;
  }

  .ghost span {
    position: absolute;
    transform: translate(-50%, -64%);
    font-size: 2.5rem;
    line-height: 1;
  }

  .ghost b {
    position: absolute;
    bottom: 42px;
    transform: translateX(-50%);
    padding: 4px 10px;
    border-radius: 99px;
    background: var(--ink);
    color: var(--canvas);
    font-size: 0.875rem;
    white-space: nowrap;
  }

  .pop {
    position: fixed;
    z-index: 50;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 12px 14px;
    border-radius: 18px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    box-shadow: var(--shadow-md);
    box-sizing: border-box;
    overflow: hidden;
  }

  .pop-head {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .pop-title {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    text-align: left;
  }

  .pop-title b {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.9375rem;
    font-weight: 650;
  }

  .pop-title:hover b {
    text-decoration: underline;
  }

  .pop-pic {
    flex: none;
    font-size: 1.5rem;
    line-height: 1;
  }

  .pop-who {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    min-width: 0;
  }

  .who-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    height: 28px;
    padding: 0 10px 0 3px;
    border-radius: 99px;
    font-size: 0.8125rem;
    font-weight: 600;
    --avatar-size: 22px;
    --avatar-ring: transparent;
  }

  .who-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .who-pill b {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    opacity: 0.82;
  }

  .pop-ctrl {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
    padding-top: 8px;
    border-top: 1px solid var(--line);
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--ink-2);
  }

  .stepper {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex: none;
  }

  .stepper b {
    min-width: 22px;
    text-align: center;
    font-size: 1rem;
    font-variant-numeric: tabular-nums;
    color: var(--ink);
  }

  .round {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: var(--surface-sub);
    color: var(--ink);
  }

  .round:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .move-meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .move-meta small {
    font-size: 0.8125rem;
    color: var(--ink-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .move-presets {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .preset {
    flex: 1;
    min-height: 34px;
    padding: 4px 10px;
    border-radius: 99px;
    background: var(--surface-sub);
    color: var(--ink);
    font-size: 0.875rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .preset:hover {
    background: var(--pill-0-bg);
    color: var(--pill-0-fg);
  }

  .move-go {
    min-height: 34px;
    padding: 0 16px;
    border-radius: 99px;
    background: var(--link);
    color: var(--surface);
    font-size: 0.875rem;
    font-weight: 650;
  }

  @media (min-width: 821px) {
    .table {
      gap: 6px;
    }

    .row {
      grid-template-columns: 118px repeat(var(--meals), minmax(0, 1fr));
      gap: 6px;
    }

    .meal-name {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      height: 32px;
      font-weight: 500;
    }

    .meal-name span {
      display: inline;
    }

    .day {
      min-height: 58px;
      padding-right: 14px;
    }

    .date {
      flex-direction: row;
      align-items: baseline;
      gap: 5px;
      font-size: 0.875rem;
    }

    .date b {
      align-items: center;
    }

    .anytime-label {
      font-size: 0.875rem;
    }

    .cell {
      min-height: 58px;
      gap: 6px;
      padding: 6px 8px;
    }

    .chip {
      height: 36px;
      padding: 3px 8px 3px 5px;
      font-size: 1.4375rem;
      gap: 4px;
    }
  }
</style>
