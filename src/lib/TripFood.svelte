<script lang="ts">
  import { GripVertical, Minus, Pencil, Plus, ThumbsUp, Users } from '@lucide/svelte';
  import { tick, untrack } from 'svelte';
  import FoodAdd from '#lib/FoodAdd.svelte';
  import FoodDay from '#lib/FoodDay.svelte';
  import FoodDish from '#lib/FoodDish.svelte';
  import FoodListPanel from '#lib/FoodListPanel.svelte';
  import FoodMeal from '#lib/FoodMeal.svelte';
  import FoodPicture from '#lib/FoodPicture.svelte';
  import FoodShopping from '#lib/FoodShopping.svelte';
  import FoodTable from '#lib/FoodTable.svelte';
  import MemberAvatar from '#lib/MemberAvatar.svelte';
  import PortionHint from '#lib/PortionHint.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import {
    formatAmount,
    formatCount,
    isPickable,
    barScale,
    describeMeals,
    mealGrams,
    mealPortions,
    roundPortions,
    type MealSpot
  } from '#lib/food.ts';
  import { ListDrag } from '#lib/list-drag.svelte.ts';
  import { buildTripUrl, type TripRouteState } from '#lib/trip-url.ts';
  import type { FoodKind, ShoppingItem } from '#lib/types.ts';

  let {
    tripId,
    plan,
    route,
    onRouteChange,
    onCopyUrl
  }: {
    tripId: string;
    plan: FoodPlan;
    route: TripRouteState;
    onRouteChange: (patch: Partial<TripRouteState>, options?: { replace?: boolean }) => void;
    onCopyUrl: (href: string, toastText?: string) => Promise<boolean>;
  } = $props();

  type Panel =
    | { kind: 'day'; day: string }
    | { kind: 'meal'; spot: MealSpot | 'anytime' }
    | { kind: 'list'; listId: string }
    | { kind: 'add'; listId: string; spot: MealSpot | 'anytime' | null };
  let panel = $state<Panel | null>(null);
  /** Where a new list should lead back to. */
  let pendingSpot: MealSpot | 'anytime' | null = null;

  /** Whose food is on the page, or null for everyone's shared board (default). */
  let look = $state<string | null>(null);
  const looked = $derived(look ? plan.member(look) : undefined);
  $effect(() => {
    if (look && !looked) look = null;
  });

  $effect(() => {
    if (plan.locked && (panel?.kind === 'add' || panel?.kind === 'meal')) panel = null;
  });

  const openItem = $derived(plan.items.get(route.item) ?? null);

  function showItem(itemId: string) {
    panel = null;
    onRouteChange({ tab: 'lists', item: itemId });
  }

  function showPage(shop: boolean) {
    onRouteChange({ tab: 'lists', shop });
    window.scrollTo(0, 0);
  }

  // ---- How much people picked ---

  const shortNames = $derived.by(() => {
    const first = plan.members.map((member) => member.name.split(' ')[0]);
    return new Map(
      plan.members.map((member, index) => [
        member.id,
        first.filter((name) => name === first[index]).length > 1 ? member.name : first[index]
      ])
    );
  });
  const picking = $derived(
    new Set(plan.food.filter((food) => food.portions.size > 0).map((food) => food.memberId))
  );
  const counts = $derived(
    new Map(plan.food.map((food) => [food.memberId, mealPortions(food, plan.items)]))
  );

  /** Everyone's bar is as long, so that two people can be compared. */
  const ROOM = 20;
  const status = $derived.by(() => {
    const all = [...counts.values()];
    const count = look ? (counts.get(look) ?? 0) : roundPortions(all.reduce((a, b) => a + b, 0));
    const scale = barScale(
      look ? Math.max(ROOM, ...all) : Math.max(ROOM * plan.members.length, count)
    );
    const name = look ? plan.nameOf(look) : '';
    const waits = look ? !picking.has(look) : picking.size === 0;
    const title = !waits
      ? `${name ? `${name} picked ` : ''}${formatCount(count)} meal ${count === 1 ? 'portion' : 'portions'}${name ? '' : ' picked'}`
      : plan.locked
        ? `${name ? `${name}: ` : ''}0 meal portions`
        : look === plan.me
          ? 'Pick your food'
          : look
            ? `${name} hasn't picked yet`
            : 'Nobody has picked yet';
    const portions = look
      ? plan.food.find((food) => food.memberId === look)?.portions
      : plan.totals;
    const weight = describeMeals(mealGrams(portions ?? new Map(), plan.items));
    return { title, weight, scale, fill: (count / scale[scale.length - 1]) * 100 };
  });

  // ---- Lists ---

  const hasFood = $derived([...plan.items.values()].some((item) => isPickable(item.kind)));

  /** What the chosen person wants, or anyone when the page is about everyone. */
  function isWanted(itemId: string): boolean {
    const wantedBy = plan.wantedBy(itemId);
    return look ? wantedBy.has(look) : wantedBy.size > 0;
  }
  /** Food is picked in portions, and Not Pickable items are liked with a thumb. */
  type Group = 'picked' | 'not-picked' | 'liked' | 'not-liked';
  function groupOf(item: ShoppingItem): Group {
    if (isPickable(item.kind)) return isWanted(item.id) ? 'picked' : 'not-picked';
    return isWanted(item.id) ? 'liked' : 'not-liked';
  }
  /** As many pictures as fit in a row of a card. */
  const PICTURES = 5;
  const cards = $derived.by(() => {
    const items = [...plan.items.values()];
    const hasPickable = items.some((item) => isPickable(item.kind));
    const card = (group: Group, name: string) => {
      const own = items.filter((item) => groupOf(item) === group);
      const drawn = own.filter((item) => item.image || item.emoji);
      const pictures = drawn.slice(0, own.length > PICTURES ? PICTURES - 1 : PICTURES);
      return {
        group,
        name,
        count: own.length,
        pictures,
        more: pictures.length ? own.length - pictures.length : 0
      };
    };
    return [
      ...(hasPickable ? [card('picked', 'Picked'), card('not-picked', 'Not picked')] : []),
      ...(items.some((item) => !isPickable(item.kind))
        ? [card('liked', 'Liked'), card('not-liked', 'Not liked')]
        : [])
    ];
  });

  let chosen = $state<Group | null>(null);
  /** The only group on the page, or null for all food. */
  const only = $derived(cards.some((card) => card.group === chosen) ? chosen : null);
  /** Shown since the card was chosen. A tap on a thumb doesn't take it away under the finger. */
  let kept = $state.raw(new Set<string>());

  function keepMatches() {
    kept = new Set(
      [...plan.items.values()].filter((item) => groupOf(item) === chosen).map((item) => item.id)
    );
  }
  function showOnly(group: Group | null) {
    chosen = group;
    keepMatches();
  }
  function lookAt(memberId: string | null) {
    look = memberId;
    keepMatches();
  }

  const shows = (item: ShoppingItem) => !only || kept.has(item.id) || groupOf(item) === only;
  /** A list with nothing in it stays, so that food can be added to it. */
  const lists = $derived(
    plan.lists
      .map((list) => ({ ...list, items: list.items.filter(shows) }))
      .filter((list, index) => list.items.length || !plan.lists[index].items.length)
  );

  /** Who the thumbs on the page are for. */
  const wisher = $derived(look ?? plan.me);

  function tile(item: ShoppingItem) {
    const pickable = isPickable(item.kind);
    const count = !pickable
      ? 0
      : look
        ? plan.portionsOf(look, item.id)
        : plan.totalPickedOf(item.id);
    const mine = pickable && wisher ? plan.portionsOf(wisher, item.id) : 0;
    return {
      pickable,
      count,
      mine,
      owner: item.owner_id ? plan.member(item.owner_id) : undefined,
      wantedBy: plan.wantedBy(item.id),
      votes: pickable ? plan.wantedBy(item.id).size : 0,
      amount: pickable
        ? ''
        : item.sub_items.length
          ? ''
          : formatAmount(item.portions * item.portion_size, item.unit)
    };
  }

  /** The list someone most likely wants when they add something new. */
  function likelyList(spot: MealSpot | 'anytime'): string {
    const meal = spot === 'anytime' ? 'snacks' : spot.meal;
    const named =
      meal === 'breakfast'
        ? plan.lists.find((list) => /завтрак|breakfast/i.test(list.name))
        : undefined;
    const list =
      named ??
      plan.lists.find((entry) => entry.items.some((item) => isPickable(item.kind))) ??
      plan.lists[0];
    return list?.id ?? '';
  }

  async function addItem(input: {
    title: string;
    list_id: string;
    kind: FoodKind;
    in_table: boolean;
    count_as_meal: boolean;
    emoji: string;
  }) {
    const spot = panel?.kind === 'add' ? panel.spot : null;
    const id = await plan.addItem(input, wisher, spot ?? undefined);
    if (!id) return false;
    kept = new Set([...kept, id]);
    showItem(id);
    return true;
  }

  const drag = new ListDrag((listId, to) => plan.moveList(listId, to));

  // A link to a list scrolls to it once.
  let handledList = '';
  let highlighted = $state('');
  $effect(() => {
    const listId = route.list;
    if (listId === handledList) return;
    handledList = listId;
    if (!listId || route.item) return;
    if (untrack(() => !lists.some((list) => list.id === listId))) showOnly(null);
    highlighted = listId;
    setTimeout(() => (highlighted = ''), 2400);
    void tick().then(() =>
      document
        .querySelector(`[data-food-list="${CSS.escape(listId)}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    );
  });
</script>

<svelte:window
  onpointermove={drag.move}
  onpointerup={drag.drop}
  onpointercancel={drag.cancel}
  onkeydown={(event) => {
    if (event.key === 'Escape') drag.cancel();
  }}
/>

{#snippet face(memberId: string | null, name: string)}
  {@const member = memberId ? plan.member(memberId) : undefined}
  <button
    type="button"
    class="person"
    class:on={look === memberId}
    aria-pressed={look === memberId}
    title={member?.name}
    onclick={() => lookAt(memberId)}
  >
    <span class="face">
      {#if member}<MemberAvatar {member} />{:else}<span class="all"><Users size={20} /></span>{/if}
    </span>
    <b>{name}</b>
    {#if memberId && memberId !== plan.me && plan.waits(memberId)}<em>No picks</em>{/if}
  </button>
{/snippet}

{#if route.shop}
  <FoodShopping {plan} {onCopyUrl} onOpenItem={showItem} onBack={() => showPage(false)} />
{:else}
  {#if plan.error && !panel && !openItem}
    <p class="form-error" role="alert">{plan.error}</p>
  {/if}

  {#if plan.members.length}
    <section class="plan" aria-label="Who eats what">
      <div class="people" role="group" aria-label="Whose food">
        {@render face(null, 'Everyone')}
        {#each plan.members as member (member.id)}
          {@render face(
            member.id,
            member.id === plan.me ? 'You' : (shortNames.get(member.id) ?? member.name)
          )}
        {/each}
      </div>

      {#if !hasFood}
        <p class="no-food"><b>No food to pick yet</b></p>
      {:else}
        <div class="status">
          <div class="title-row">
            {#if looked}<MemberAvatar member={looked} />{:else}<Users size={20} />{/if}
            <b>{status.title}</b>
            {#if status.weight}<span class="weight">{status.weight}</span>{/if}
            <PortionHint {plan} />
          </div>
          <div class="amount" aria-hidden="true">
            <i style:width={`${status.fill}%`}></i>
          </div>
          <div class="scale" aria-hidden="true">
            {#each status.scale as number (number)}<span>{formatCount(number)}</span>{/each}
          </div>
        </div>
      {/if}

      <FoodTable
        {plan}
        {look}
        {shortNames}
        onOpenItem={showItem}
        onAdd={(spot) => (panel = { kind: 'meal', spot })}
        onEditDay={(day) => (panel = { kind: 'day', day })}
      />
    </section>
  {/if}

  {#if plan.items.size}
    <div class="cards" role="group" aria-label="Show only">
      {#each cards as card (card.group)}
        <button
          type="button"
          class="card"
          aria-pressed={only === card.group}
          onclick={() => showOnly(only === card.group ? null : card.group)}
        >
          <b
            >{#if card.group === 'liked' || card.group === 'not-liked'}<span
                class="thumb"
                class:up={card.group === 'liked'}><ThumbsUp size={16} /></span
              >{/if}{card.name} <small>{card.count}</small></b
          >
          <span class="pictures" aria-hidden="true">
            {#each card.pictures as item (item.id)}<span
                ><FoodPicture emoji={item.emoji} image={item.image} title={item.title} /></span
              >{/each}
            {#if card.more}<small>+{card.more}</small>{/if}
          </span>
        </button>
      {/each}
    </div>
    {#if !lists.some((list) => list.items.length)}<p>Nothing here</p>{/if}
  {/if}

  {#if lists.length}
    <div class="lists" class:closed={drag.closed} style={drag.boxStyle} bind:this={drag.box}>
      {#each lists as list, index (list.id)}
        <section
          class="list"
          class:link-target={highlighted === list.id}
          class:held={drag.held(list.id)}
          style={drag.rowStyle(list.id)}
          data-food-list={list.id}
          aria-label={list.name}
        >
          <div class="list-name">
            {#if lists.length > 1 && lists.length === plan.lists.length}
              <button
                type="button"
                class="icon-btn grip"
                aria-label={`Move ${list.name}`}
                title="Drag to move"
                onpointerdown={(event) => drag.grab(event, list.id)}
                onkeydown={(event) => void drag.nudge(event, list.id, index)}
                ><GripVertical size={18} /></button
              >
            {/if}
            <h3>{list.name}</h3>
            <button
              type="button"
              class="icon-btn"
              aria-label={`Edit ${list.name}`}
              onclick={() => (panel = { kind: 'list', listId: list.id })}
              ><Pencil size={15} /></button
            >
          </div>
          <div class="tiles">
            {#each list.items as item (item.id)}
              {@const info = tile(item)}
              {@const lockedLikes = plan.locked && !info.pickable ? info.wantedBy.size : 0}
              <div class="cell" class:has-step={info.pickable && Boolean(wisher) && !plan.locked}>
                <button
                  type="button"
                  class="tile"
                  class:zero={info.pickable && info.count <= 0}
                  data-food-id={item.id}
                  onclick={() => showItem(item.id)}
                >
                  <span class="picture"
                    ><span
                      ><FoodPicture
                        emoji={item.emoji}
                        image={item.image}
                        title={item.title}
                      /></span
                    >{#if info.count > 0}<b>×{formatCount(info.count)}</b>{/if}</span
                  >
                  <b class="title" lang={/[а-яё]/i.test(item.title) ? 'ru' : undefined}
                    >{item.title}</b
                  >
                  {#if info.owner || info.votes || lockedLikes || info.amount}
                    <span class="foot">
                      {#if info.owner}
                        <span
                          class="owner color-{info.owner.color % 6}"
                          title={`Owner: ${info.owner.name}`}
                          ><MemberAvatar member={info.owner} /><span
                            >{info.owner.id === plan.me
                              ? 'You'
                              : shortNames.get(info.owner.id)}</span
                          ></span
                        >
                      {/if}
                      {#if info.votes}
                        <span
                          class="votes"
                          title={`${info.votes} ${info.votes === 1 ? 'person wants' : 'people want'} it`}
                          ><Users size={15} />{info.votes}</span
                        >
                      {/if}
                      {#if lockedLikes}
                        <span
                          class="votes"
                          title={[...info.wantedBy].map((id) => plan.nameOf(id)).join(', ')}
                          ><ThumbsUp size={14} />{lockedLikes}</span
                        >
                      {/if}
                      {#if info.amount}<span class="votes">{info.amount}</span>{/if}
                    </span>
                  {/if}
                </button>
                {#if !plan.locked && info.pickable && wisher}
                  <div class="pick-ctrl" class:active={info.mine > 0}>
                    {#if info.mine > 0}
                      <button
                        type="button"
                        class="pick-btn"
                        aria-label={`${plan.nameOf(wisher)}: one less ${item.title}`}
                        onclick={() => plan.stepTile(wisher, item.id, -1)}
                        ><Minus size={15} /></button
                      >
                      <span class="pick-count">{formatCount(info.mine)}</span>
                      <button
                        type="button"
                        class="pick-btn"
                        aria-label={`${plan.nameOf(wisher)}: one more ${item.title}`}
                        onclick={() => plan.stepTile(wisher, item.id, 1)}><Plus size={15} /></button
                      >
                    {:else}
                      <button
                        type="button"
                        class="pick-add"
                        aria-label={`${plan.nameOf(wisher)}: add ${item.title}`}
                        onclick={() => plan.stepTile(wisher, item.id, 1)}><Plus size={16} /></button
                      >
                    {/if}
                  </div>
                {:else if !plan.locked && !info.pickable && wisher}
                  {@const wants = info.wantedBy.has(wisher)}
                  <button
                    type="button"
                    class="want"
                    aria-pressed={wants}
                    aria-label={`${plan.nameOf(wisher)}: want ${item.title}`}
                    title={[...info.wantedBy].map((id) => plan.nameOf(id)).join(', ') || undefined}
                    onclick={() => plan.setPick(wisher, item.id, wants ? 0 : 1)}
                    ><ThumbsUp size={17} />{info.wantedBy.size || ''}</button
                  >
                {/if}
              </div>
            {/each}
            {#if !plan.locked}
              <button
                type="button"
                class="tile new"
                aria-label={`Add to ${list.name}`}
                onclick={() => (panel = { kind: 'add', listId: list.id, spot: null })}
                ><Plus size={24} /></button
              >
            {/if}
          </div>
        </section>
      {/each}
    </div>
  {/if}

  {#if !plan.locked}
    <button
      type="button"
      class="btn primary new-list"
      onclick={() => (panel = { kind: 'list', listId: '' })}><Plus size={16} />New list</button
    >
  {/if}
{/if}

<FoodDay {plan} day={panel?.kind === 'day' ? panel.day : null} onClose={() => (panel = null)} />
<FoodMeal
  {plan}
  actor={wisher}
  {look}
  {shortNames}
  spot={panel?.kind === 'meal' ? panel.spot : null}
  onOpenItem={showItem}
  onNew={(spot) => (panel = { kind: 'add', listId: likelyList(spot), spot })}
  onClose={() => {
    if (panel?.kind === 'meal') panel = null;
  }}
/>
{#if panel?.kind === 'list'}
  {@const { listId } = panel}
  {#key listId}
    <FoodListPanel
      {plan}
      {listId}
      {onCopyUrl}
      url={buildTripUrl(tripId, { tab: 'lists', list: listId })}
      onAdded={(added) => {
        panel = { kind: 'add', listId: added, spot: pendingSpot };
        pendingSpot = null;
      }}
      onClose={() => {
        panel = null;
        pendingSpot = null;
      }}
    />
  {/key}
{/if}
{#if panel?.kind === 'add'}
  {@const { listId, spot } = panel}
  <FoodAdd
    {plan}
    {listId}
    meal={spot === 'anytime' ? 'snacks' : (spot?.meal ?? null)}
    onNewList={() => {
      pendingSpot = spot;
      panel = { kind: 'list', listId: '' };
    }}
    onAdd={addItem}
    onClose={() => (panel = null)}
  />
{/if}
{#if openItem}
  {#key openItem.id}
    <FoodDish
      {tripId}
      {plan}
      item={openItem}
      {onCopyUrl}
      url={buildTripUrl(tripId, { tab: 'lists', item: openItem.id })}
      onClose={() => onRouteChange({ tab: 'lists', shop: route.shop })}
    />
  {/key}
{/if}

<style>
  .plan {
    padding: 14px 12px;
    border: 1px solid var(--line);
    border-radius: 24px;
    background: var(--surface);
    box-shadow: var(--shadow-sm);
  }

  .no-food {
    display: flex;
    align-items: center;
    min-height: 44px;
    margin: 14px 2px 8px;
  }

  .people {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 4px 2px;
  }

  .person {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    min-width: 0;
    min-height: 82px;
    padding: 8px 0 6px;
    border-radius: 18px;
    text-align: center;
    --avatar-size: 42px;
    --avatar-ring: transparent;
  }

  .person:hover {
    background: var(--surface-quiet);
  }

  .person.on {
    background: var(--pill-0-bg);
  }

  .person > b {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.8125rem;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.2;
    color: var(--ink-2);
  }

  .person.on > b {
    color: var(--ink);
    font-weight: 700;
  }

  .person em {
    font-size: 0.8125rem;
    font-style: normal;
    font-weight: 600;
    line-height: 1.15;
    color: var(--ink-3);
  }

  .face {
    position: relative;
    display: grid;
  }

  .all {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    border-radius: 50%;
    background: var(--surface-sub);
    color: var(--ink-2);
  }

  .on .all {
    background: var(--surface);
  }

  .status {
    margin: 12px 4px 8px;
    --avatar-size: 26px;
    --avatar-ring: transparent;
  }

  .title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
  }

  .title-row > b {
    font-size: 1rem;
    font-weight: 650;
    letter-spacing: -0.01em;
  }

  .weight {
    order: 1;
    width: 100%;
    font-size: 0.9375rem;
    font-weight: 500;
    color: var(--ink-2);
  }

  .title-row > :global(.icon-btn) {
    margin: -8px 0 -8px -8px;
  }

  .amount {
    height: 20px;
    margin-top: 9px;
    border-radius: 99px;
    background: var(--surface-sub);
    overflow: hidden;
  }

  .amount i {
    display: block;
    height: 100%;
    border-radius: 99px;
    background: var(--link);
    transition: width 0.25s var(--ease);
  }

  .scale {
    display: flex;
    justify-content: space-between;
    margin-top: 4px;
    font-size: 0.8125rem;
    line-height: 20px;
    color: var(--ink-3);
  }

  .cards {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 9px;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: 7px;
    min-width: 0;
    min-height: 78px;
    padding: 11px 12px;
    border: 1px solid var(--line);
    border-radius: 20px;
    background: var(--surface);
    box-shadow: var(--shadow-sm);
    text-align: left;
    white-space: nowrap;
  }

  .card:hover {
    border-color: var(--line-strong);
  }

  .card b {
    font-weight: 650;
  }

  .card b small {
    margin-left: 2px;
    font-size: 1rem;
    font-weight: 500;
    color: var(--ink-3);
  }

  .thumb {
    display: inline-block;
    margin-right: 6px;
    vertical-align: -2px;
    color: var(--ink-3);
  }

  .thumb.up {
    color: var(--link);
  }

  .thumb.up :global(svg) {
    fill: color-mix(in srgb, currentColor 25%, transparent);
  }

  .pictures {
    display: flex;
    align-items: center;
    gap: 5px;
    min-height: 26px;
    font-size: 1.25rem;
    line-height: 26px;
  }

  .pictures small {
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink-3);
  }

  .card[aria-pressed='true'] {
    border-color: var(--link);
    background: var(--link);
  }

  .card[aria-pressed='true'],
  .card[aria-pressed='true'] :is(small, .thumb) {
    color: var(--surface);
  }

  .lists {
    display: flex;
    flex-direction: column;
    gap: inherit;
  }

  .list {
    border-radius: 20px;
  }

  .closed {
    gap: 8px;
    user-select: none;
  }

  .closed .list {
    margin-inline: -12px;
    padding-inline: 12px;
    border-radius: 14px;
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--line);
    transition: transform 0.16s var(--ease);
  }

  .closed .held {
    position: relative;
    z-index: 2;
    box-shadow:
      0 0 0 1px var(--line-strong),
      var(--shadow-md);
    transition: none;
  }

  .closed .tiles {
    display: none;
  }

  .list-name {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 44px;
  }

  h3 {
    font-size: 1.25rem;
    overflow-wrap: anywhere;
  }

  .list-name .icon-btn {
    color: var(--ink-3);
  }

  /* The dots are right before the name, above the edge of the tiles. */
  .list-name .grip {
    width: 34px;
    margin: 0 -4px 0 -11px;
    border-radius: 12px;
    cursor: grab;
    touch-action: none;
  }

  .closed .grip {
    cursor: grabbing;
  }

  .tiles {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 9px;
  }

  .cell {
    position: relative;
    display: grid;
    min-width: 0;
  }

  .has-step .tile {
    padding-bottom: 46px;
  }

  .pick-ctrl {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    height: 32px;
    border-radius: 99px;
    background: var(--surface-sub);
    color: var(--ink-2);
  }

  .pick-ctrl.active {
    justify-content: space-between;
    padding: 0 2px;
    background: var(--pill-0-bg);
    color: var(--pill-0-fg);
  }

  .pick-add {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    border-radius: inherit;
    color: var(--ink-2);
  }

  .pick-add:hover {
    color: var(--ink);
  }

  .pick-btn {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    color: inherit;
  }

  .pick-btn:hover {
    background: rgba(128, 128, 128, 0.14);
  }

  .pick-count {
    font-size: 0.875rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }

  /* Bigger than it looks, up into the gap between tiles, because a miss opens the item. */
  .want {
    position: absolute;
    top: -4px;
    right: -4px;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 3px;
    min-width: 56px;
    height: 52px;
    padding: 0 13px 4px;
    border-radius: 8px;
    font-size: 0.8125rem;
    font-weight: 650;
    color: var(--ink-3);
  }

  .want:hover {
    color: var(--ink);
  }

  .want[aria-pressed='true'] {
    color: var(--link);
  }

  .want[aria-pressed='true'] :global(svg) {
    fill: color-mix(in srgb, var(--link) 25%, transparent);
  }

  .tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    min-width: 0;
    min-height: 112px;
    padding: 14px 5px 8px;
    border: 1px solid var(--line);
    border-radius: 18px;
    background: var(--surface);
    box-shadow: var(--shadow-sm);
  }

  .tile:hover {
    border-color: var(--line-strong);
  }

  .picture {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 2.125rem;
    line-height: 1.15;
  }

  .picture b {
    margin-left: 14px;
    font-size: 1.0625rem;
    font-weight: 650;
    color: var(--ink-2);
    white-space: nowrap;
  }

  .title {
    font-size: 0.875rem;
    font-weight: 650;
    line-height: 1.2;
    text-align: center;
    overflow-wrap: anywhere;
    hyphens: auto;
  }

  .zero .picture > span {
    opacity: 0.4;
  }

  .zero .title {
    font-weight: 500;
    color: var(--ink-3);
  }

  .foot {
    display: flex;
    flex-wrap: wrap-reverse;
    align-items: center;
    justify-content: center;
    gap: 3px 6px;
    width: 100%;
    min-height: 26px;
    margin-top: auto;
    padding-top: 4px;
  }

  .owner {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    height: 26px;
    padding: 0 8px 0 2px;
    border-radius: 99px;
    font-size: 0.8125rem;
    font-weight: 650;
    --avatar-size: 22px;
    --avatar-ring: transparent;
  }

  .owner > span:last-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .color-0 {
    background: var(--pill-0-bg);
    color: var(--pill-0-fg);
  }
  .color-1 {
    background: var(--pill-1-bg);
    color: var(--pill-1-fg);
  }
  .color-2 {
    background: var(--pill-2-bg);
    color: var(--pill-2-fg);
  }
  .color-3 {
    background: var(--pill-3-bg);
    color: var(--pill-3-fg);
  }
  .color-4 {
    background: var(--pill-4-bg);
    color: var(--pill-4-fg);
  }
  .color-5 {
    background: var(--pill-5-bg);
    color: var(--pill-5-fg);
  }

  .votes {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink-3);
  }

  .new {
    justify-content: center;
    border: 1.5px dashed var(--line-strong);
    background: none;
    box-shadow: none;
    color: var(--ink-3);
  }

  .new:hover {
    border-color: var(--ink-3);
    color: var(--ink);
  }

  .new-list {
    align-self: flex-start;
  }

  @media (min-width: 821px) {
    .cards {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }

    .plan {
      padding: 14px 20px 18px;
    }

    .people {
      grid-template-columns: repeat(auto-fit, minmax(84px, 1fr));
    }

    .person > b {
      font-size: 0.875rem;
      letter-spacing: 0;
    }

    .status {
      margin: 14px 2px 8px;
      --avatar-size: 30px;
    }

    .title-row > b {
      font-size: 1.1875rem;
    }

    .weight {
      order: 0;
      width: auto;
      font-size: 1.0625rem;
    }

    .tiles {
      grid-template-columns: repeat(auto-fill, minmax(138px, 1fr));
      gap: 12px;
    }

    .tile {
      padding: 14px 8px 10px;
    }

    .picture {
      font-size: 2.5rem;
    }

    .picture b {
      margin-left: 18px;
      font-size: 1.25rem;
    }
  }

  @media (max-width: 380px) {
    .weight {
      order: 0;
      width: auto;
    }

    .pictures {
      gap: 3px;
      font-size: 1.0625rem;
    }

    .scale {
      font-size: 0.75rem;
    }

    .picture {
      font-size: 1.875rem;
    }

    .picture b {
      margin-left: 9px;
    }
  }
</style>
