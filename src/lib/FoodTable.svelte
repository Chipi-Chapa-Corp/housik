<script lang="ts">
  import { EllipsisVertical, Minus, Plus, X } from '@lucide/svelte';
  import FoodPicture from '#lib/FoodPicture.svelte';
  import MealIcon from '#lib/MealIcon.svelte';
  import { EDGE, edgeScroll } from '#lib/edge-scroll.ts';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import {
    formatCount,
    judge,
    MEALS,
    TOO_MUCH,
    type Meal,
    type MealKey,
    type MealSpot
  } from '#lib/food.ts';

  let {
    plan,
    look,
    onOpenItem,
    onAdd,
    onEditDay
  }: {
    plan: FoodPlan;
    /** Whose food to show, or null for everyone's. */
    look: string | null;
    onOpenItem: (itemId: string) => void;
    onAdd: (spot: MealSpot) => void;
    onEditDay: (day: string) => void;
  } = $props();

  type Chip = { itemId: string; emoji: string; title: string; count: number };
  /** Where a portion is: a meal of a day, or null while it waits for one. */
  type Place = MealSpot | null;

  const waitsForLook = $derived(look === plan.me && plan.waitsForMe);
  const people = $derived(
    look
      ? plan.food
          .filter((person) => person.memberId === look)
          .map((person) =>
            waitsForLook ? { ...person, guess: false, portions: new Map<string, number>() } : person
          )
      : plan.food
  );
  const placedOf = (memberId: string) =>
    waitsForLook ? [] : (plan.placed.get(memberId)?.placed ?? []);
  /** A guess isn't in anyone's hands yet, so there is nothing to move. */
  const movable = $derived(Boolean(look) && !people[0]?.guess);

  function chip(itemId: string, count: number): Chip[] {
    const item = plan.items.get(itemId);
    if (!item) return [];
    return [{ itemId, count, title: item.title, emoji: item.emoji }];
  }

  const chips = $derived.by(() => {
    const cells = new Map<string, Map<string, number>>();
    for (const { memberId } of people)
      for (const { day, meal, itemId, portions } of placedOf(memberId)) {
        const cell = cells.get(`${day} ${meal}`) ?? new Map<string, number>();
        cell.set(itemId, (cell.get(itemId) ?? 0) + portions);
        cells.set(`${day} ${meal}`, cell);
      }
    return new Map(
      [...cells].map(([key, cell]) => [key, [...cell].flatMap(([id, count]) => chip(id, count))])
    );
  });
  const waiting = $derived(
    look && movable && !waitsForLook
      ? [...(plan.placed.get(look)?.unplaced ?? [])].flatMap(([id, count]) => chip(id, count))
      : []
  );

  const keyOf = (place: Place) => (place ? `${place.day} ${place.meal}` : 'none');

  /** A day isn't short of food while there is still some to place. */
  const placing = $derived(
    !waitsForLook &&
      people.some(({ memberId }) =>
        [...(plan.placed.get(memberId)?.unplaced.keys() ?? [])].some(
          (itemId) => plan.kinds.get(itemId) === 'meal'
        )
      )
  );

  const rows = $derived(
    plan.table.map((meals) => {
      const day = meals[0].day;
      const picked = people.reduce(
        (sum, { memberId }) =>
          sum +
          placedOf(memberId)
            .filter((entry) => entry.day === day && plan.kinds.get(entry.itemId) === 'meal')
            .reduce((total, entry) => total + entry.portions, 0),
        0
      );
      const each = meals.reduce((sum, meal) => sum + (meal.on ? meal.needs : 0), 0);
      const need = each * people.length;
      // One portion here or there is nothing to worry about when it's for the whole group.
      const least = look ? 1 : people.length + 1;
      const short = Math.floor(need - picked + 0.01);
      const extra = Math.floor(picked - need * TOO_MUCH + 0.01);
      const low = placing ? 'placing' : 'low';
      const state = picked <= 0 ? 'none' : short >= least ? low : extra >= least ? 'high' : 'ok';
      const date = new Date(`${day}T12:00:00`);
      return {
        day,
        meals,
        need,
        state,
        some: meals.some((meal) => meal.on),
        fill: Math.min(100, (picked / (need || 1)) * 100),
        note: state === 'low' ? `${short} short` : state === 'high' ? `${extra} extra` : '',
        label: `${formatCount(judge(picked, need).picked)} of ${formatCount(need)} portions`,
        weekday: date.toLocaleDateString('en', { weekday: 'short' }),
        date: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
      };
    })
  );
  const titleOf = (key: MealKey) => MEALS.find((meal) => meal.key === key)!.title;

  // ---- One tapped emoji ---

  let selected = $state<{ itemId: string; at: Place } | null>(null);
  const bar = $derived.by(() => {
    if (!selected || !look) return null;
    const { itemId, at } = selected;
    const found = (at ? (chips.get(keyOf(at)) ?? []) : waiting).find(
      (entry) => entry.itemId === itemId
    );
    if (!found) return null;
    return {
      ...found,
      all: plan.portionsOf(look, itemId),
      free: plan.freeOf(look, itemId)
    };
  });

  $effect(() => {
    void look;
    selected = null;
  });

  const isSelected = (itemId: string, at: Place) =>
    Boolean(bar) && selected?.itemId === itemId && keyOf(selected.at) === keyOf(at);

  function tapChip(event: MouseEvent, itemId: string, at: Place) {
    event.stopPropagation();
    if (justDropped()) return;
    if (!movable) onOpenItem(itemId);
    else selected = isSelected(itemId, at) ? null : { itemId, at };
  }

  function tapCell(meal: Meal) {
    if (justDropped()) return;
    const spot = { day: meal.day, meal: meal.key };
    if (!meal.on) {
      selected = null;
      onEditDay(meal.day);
    } else if (bar && selected) {
      if (keyOf(selected.at) === keyOf(spot)) selected = null;
      else move(selected.itemId, selected.at, spot);
    } else if (look) onAdd(spot);
  }

  function move(itemId: string, from: Place, to: Place) {
    if (!look || keyOf(from) === keyOf(to)) return;
    plan.move(look, itemId, { from: from ?? undefined, to: to ?? undefined });
    if (selected) selected = { itemId, at: to };
  }

  // ---- Dragging ---

  type Drag = {
    itemId: string;
    from: Place;
    emoji: string;
    title: string;
    pointerId: number;
    touch: boolean;
    startX: number;
    startY: number;
    x: number;
    y: number;
    on: boolean;
    over: string;
  };
  let drag = $state<Drag | null>(null);
  let droppedAt = 0;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let table = $state<HTMLElement | null>(null);
  let tray = $state<HTMLElement | null>(null);

  const justDropped = () => Date.now() - droppedAt < 350;

  function grab(event: PointerEvent, itemId: string, from: Place, emoji: string, title: string) {
    if (event.button || drag || !movable) return;
    drag = {
      itemId,
      from,
      emoji,
      title,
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
    selected = null;
    if (drag.touch) navigator.vibrate?.(12);
    edge.start(drag.y);
  }

  function aim() {
    if (!drag) return;
    const cell = document.elementFromPoint(drag.x, drag.y)?.closest<HTMLElement>('[data-at]');
    drag.over = cell && table?.contains(cell) ? (cell.dataset.at ?? '') : '';
  }

  const edge = edgeScroll({
    // Only rows of the table are worth scrolling to, and not from the place without a meal.
    left(side) {
      const rows = table?.querySelectorAll('.row');
      if (!rows?.length || !tray || drag?.over === 'none') return 0;
      return side < 0
        ? EDGE + 30 - rows[0].getBoundingClientRect().top
        : rows[rows.length - 1].getBoundingClientRect().bottom +
            12 -
            tray.getBoundingClientRect().top;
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
    const x = Math.abs(drag.x - drag.startX);
    const y = Math.abs(drag.y - drag.startY);
    if (drag.touch ? x > 9 && x > y * 1.4 : x + y > 5) lift();
    else if (drag.touch && y > 9) stopDrag();
  }

  function stopDrag() {
    clearTimeout(holdTimer);
    edge.stop();
    drag = null;
  }

  function drop(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { on, over, itemId, from } = drag;
    stopDrag();
    if (!on) return;
    droppedAt = Date.now();
    if (!over || over === keyOf(from)) return;
    const [day, meal] = over.split(' ');
    move(itemId, from, over === 'none' ? null : { day, meal: meal as MealKey });
  }

  /** Touch would scroll the page instead of moving the food. */
  function holdPage(node: HTMLElement) {
    const hold = (event: TouchEvent) => {
      if (drag?.on && event.cancelable) event.preventDefault();
    };
    node.addEventListener('touchmove', hold, { passive: false });
    return () => node.removeEventListener('touchmove', hold);
  }
</script>

<svelte:window
  onpointermove={dragMove}
  onpointerup={drop}
  onpointercancel={stopDrag}
  onkeydown={(event) => {
    if (event.key !== 'Escape') return;
    stopDrag();
    selected = null;
  }}
/>

{#snippet food(entry: Chip, at: Place)}
  <button
    type="button"
    class="chip"
    class:everyone={!look}
    class:on={isSelected(entry.itemId, at)}
    class:guess={people[0]?.guess && look}
    class:held={drag?.on && drag.itemId === entry.itemId && keyOf(drag.from) === keyOf(at)}
    aria-label={`${entry.title}, ${formatCount(entry.count)}`}
    aria-pressed={movable ? isSelected(entry.itemId, at) : undefined}
    data-name={entry.title}
    onpointerdown={(event) => grab(event, entry.itemId, at, entry.emoji, entry.title)}
    onclick={(event) => tapChip(event, entry.itemId, at)}
    oncontextmenu={(event) => {
      if (drag?.touch) event.preventDefault();
    }}
  >
    {#if look && entry.count > 1}<span class="twin"
        ><FoodPicture emoji={entry.emoji} title={entry.title} /></span
      >{/if}
    <span><FoodPicture emoji={entry.emoji} title={entry.title} /></span>
    {#if !look || entry.count !== 1}<i>{formatCount(entry.count)}</i>{/if}
  </button>
{/snippet}

<div
  class="table"
  class:one={look}
  class:dragging={drag?.on}
  style:--meals={MEALS.length}
  bind:this={table}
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
        class="day {row.state}"
        aria-label={`${row.weekday} ${row.date}: change its meals`}
        onclick={() => {
          selected = null;
          onEditDay(row.day);
        }}
      >
        <span class="date"
          ><b>{row.weekday}<EllipsisVertical size={13} /></b><span>{row.date}</span></span
        >
        {#if row.need > 0}
          <span class="fill" role="img" aria-label={row.label} title={row.label}
            ><i style:width={`${row.fill}%`}></i></span
          >
        {/if}
        {#if row.note}<em>{row.note}</em>{/if}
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
            class:target={bar && meal.on && keyOf(selected?.at ?? null) !== key}
            class:over={drag?.on && drag.over === key}
            data-at={meal.on ? key : undefined}
            onclick={() => tapCell(meal)}
          >
            {#each list as entry (entry.itemId)}{@render food(entry, spot)}{/each}
            {#if meal.on && look}
              <button
                type="button"
                class="add"
                class:shown={!list.length && !bar}
                aria-label={`${row.weekday} ${row.date}, ${titleOf(meal.key)}: add`}
                ><Plus size={16} /></button
              >
            {/if}
          </div>
        {/each}
      {:else}
        <button type="button" class="no-meals" onclick={() => onEditDay(row.day)}>No meals</button>
      {/if}
    </div>
  {/each}

  {#if waiting.length || drag?.on}
    <div class="tray" class:over={drag?.on && drag.over === 'none'} data-at="none" bind:this={tray}>
      <b>Still to place</b>
      <div>
        {#each waiting as entry (entry.itemId)}{@render food(entry, null)}{/each}
      </div>
    </div>
  {/if}
</div>

{#if drag?.on}
  <div class="ghost" style:left={`${drag.x}px`} style:top={`${drag.y}px`} aria-hidden="true">
    <span><FoodPicture emoji={drag.emoji} title={drag.title} /></span><b>{drag.title}</b>
  </div>
{/if}

{#if bar && selected && look}
  {@const { itemId, at } = selected}
  <div class="bar" role="group" aria-label={bar.title}>
    <span><FoodPicture emoji={bar.emoji} title={bar.title} /></span>
    <button type="button" class="name" onclick={() => onOpenItem(itemId)}>
      <b>{bar.title}</b><small>{plan.nameOf(look)} picked {formatCount(bar.all)}</small>
    </button>
    <button
      type="button"
      class="round"
      aria-label="Take one off this meal"
      disabled={!at}
      onclick={() => plan.move(look, itemId, { from: at ?? undefined })}><Minus size={18} /></button
    >
    <b class="count">{formatCount(bar.count)} of {formatCount(bar.all)}</b>
    <button
      type="button"
      class="round"
      aria-label="One more here"
      disabled={!at || bar.free <= 0}
      onclick={() => at && plan.move(look, itemId, { to: at })}><Plus size={18} /></button
    >
    <button type="button" class="icon-btn" aria-label="Close" onclick={() => (selected = null)}
      ><X size={18} /></button
    >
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

  .fill {
    display: block;
    height: 7px;
    border-radius: 9px;
    background: var(--surface-sub);
    overflow: hidden;
  }

  .fill i {
    display: block;
    height: 100%;
    background: var(--green);
  }

  .placing .fill i {
    background: var(--link);
  }

  .low .fill i,
  .high .fill i {
    background: var(--off);
  }

  .day em {
    font-size: 0.8125rem;
    font-style: normal;
    font-weight: 700;
    line-height: 1;
    letter-spacing: -0.02em;
    color: var(--amber);
  }

  .cell {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-content: center;
    justify-content: center;
    gap: 2px 1px;
    min-width: 0;
    min-height: 54px;
    padding: 4px 1px;
    border-radius: 12px;
    background: var(--surface-sub);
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

  .one .cell,
  .cell.gone {
    cursor: pointer;
  }

  .cell.gone {
    background: none;
  }

  .cell.gone:hover {
    box-shadow: inset 0 0 0 1.5px var(--line-strong);
  }

  .cell.target {
    box-shadow: inset 0 0 0 2px var(--ink-2);
  }

  .dragging .cell:not(.gone) {
    box-shadow: inset 0 0 0 1.5px var(--ink-3);
  }

  .dragging .cell.over {
    background: var(--surface);
    box-shadow: inset 0 0 0 3px var(--ink);
  }

  .chip {
    position: relative;
    display: grid;
    place-items: center;
    width: 26px;
    height: 32px;
    border-radius: 9px;
    font-size: 1.3125rem;
    line-height: 1;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    touch-action: pan-y;
  }

  .one .chip:not(.guess) {
    cursor: grab;
  }

  .chip > span {
    grid-area: 1 / 1;
    pointer-events: none;
  }

  .twin {
    transform: translate(5px, -4px);
  }

  /* The one in front has the letters. */
  .twin + span :global(small) {
    visibility: hidden;
  }

  .chip > i {
    position: absolute;
    right: -4px;
    bottom: -2px;
    display: grid;
    place-items: center;
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    border-radius: 9px;
    background: var(--ink);
    color: var(--canvas);
    font-size: 0.8125rem;
    font-style: normal;
    font-weight: 700;
    line-height: 1;
    pointer-events: none;
  }

  .chip.on {
    background: var(--surface);
    box-shadow: 0 0 0 2px var(--ink);
  }

  .chip.guess > span {
    opacity: 0.6;
  }

  .chip.held > span:last-of-type {
    opacity: 0.25;
  }

  .chip.everyone {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    width: auto;
    height: 28px;
    font-size: 1.125rem;
  }

  .chip.everyone > i {
    position: static;
    min-width: 0;
    height: auto;
    padding: 0;
    background: none;
    color: var(--ink);
  }

  .add {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    border-radius: inherit;
    color: var(--ink-3);
    opacity: 0;
    pointer-events: none;
  }

  .add.shown {
    opacity: 1;
  }

  .add:focus-visible {
    opacity: 1;
  }

  .dragging .add {
    visibility: hidden;
  }

  .no-meals {
    grid-column: 2 / -1;
    min-height: 40px;
    padding: 0 8px;
    font-size: 0.875rem;
    color: var(--ink-3);
    text-align: left;
  }

  .tray {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    margin-top: 8px;
    padding: 8px 14px;
    border-radius: 14px;
    border: 1.5px dashed var(--link);
    background: var(--pill-0-bg);
  }

  .tray > b {
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--link);
    white-space: nowrap;
  }

  .tray > div {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
  }

  .tray .chip {
    width: 34px;
    height: 38px;
    font-size: 1.625rem;
  }

  .dragging .tray {
    position: sticky;
    z-index: 4;
    bottom: calc(96px + env(safe-area-inset-bottom));
    box-shadow: var(--shadow-md);
  }

  /* On a phone it floats over the place to drop food. */
  @media (max-width: 820px) {
    :global(body:has(.table.dragging) .shopping-button) {
      visibility: hidden;
    }
  }

  .tray.over {
    border-color: var(--ink);
    background: var(--surface);
  }

  .ghost {
    position: fixed;
    z-index: 60;
    pointer-events: none;
  }

  .ghost span {
    position: absolute;
    transform: translate(-50%, -64%);
    font-size: 2.75rem;
    line-height: 1;
    filter: drop-shadow(0 6px 8px rgba(0, 0, 0, 0.27));
  }

  .ghost b {
    position: absolute;
    bottom: 46px;
    transform: translateX(-50%);
    padding: 4px 10px;
    border-radius: 99px;
    background: var(--ink);
    color: var(--canvas);
    font-size: 0.875rem;
    white-space: nowrap;
  }

  .bar {
    position: fixed;
    z-index: 34;
    left: 12px;
    right: 12px;
    bottom: calc(88px + env(safe-area-inset-bottom));
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 60px;
    padding: 6px 6px 6px 16px;
    border-radius: 99px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    box-shadow: var(--shadow-dock);
  }

  .bar > span {
    font-size: 1.625rem;
    line-height: 1;
  }

  .name {
    display: grid;
    flex: 1;
    min-width: 0;
    line-height: 1.2;
    text-align: left;
  }

  .name b {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name:hover b {
    text-decoration: underline;
  }

  .name small {
    font-size: 0.8125rem;
    color: var(--ink-3);
  }

  .round {
    display: grid;
    place-items: center;
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: var(--surface-sub);
    color: var(--ink-2);
  }

  .count {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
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

    .cell {
      min-height: 58px;
      gap: 2px 8px;
    }

    .chip {
      width: 38px;
      height: 44px;
      font-size: 1.75rem;
    }

    .chip.everyone {
      height: 38px;
      font-size: 1.5rem;
    }

    .twin {
      transform: translate(8px, -5px);
    }

    .chip:hover::after {
      content: attr(data-name);
      position: absolute;
      z-index: 5;
      left: 50%;
      bottom: calc(100% + 2px);
      transform: translateX(-50%);
      width: max-content;
      padding: 4px 10px;
      border-radius: 99px;
      background: var(--ink);
      color: var(--canvas);
      font-size: 0.8125rem;
      font-weight: 600;
      pointer-events: none;
    }

    .dragging .chip::after {
      display: none;
    }

    .add.shown {
      opacity: 0;
    }

    .cell:hover .add.shown,
    .add:focus-visible {
      opacity: 1;
    }

    .dragging .tray {
      bottom: 24px;
    }

    .bar {
      left: 50%;
      right: auto;
      bottom: 28px;
      width: 460px;
      transform: translateX(-50%);
    }
  }
</style>
