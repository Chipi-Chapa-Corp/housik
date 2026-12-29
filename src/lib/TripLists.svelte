<script lang="ts">
  import { Lock, LockOpen, ShoppingBasket } from '@lucide/svelte';
  import { refreshAll } from '$app/navigation';
  import CopyLinkButton from '#lib/CopyLinkButton.svelte';
  import TripBring from '#lib/TripBring.svelte';
  import TripFood from '#lib/TripFood.svelte';
  import { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { slidePill } from '#lib/slide-pill.ts';
  import type { ListMode, TripRouteState } from '#lib/trip-url.ts';
  import type {
    BringItem,
    ConsumptionSlot,
    FoodPick,
    Member,
    ShoppingList,
    ShoppingRowSection,
    ShoppingSection
  } from '#lib/types.ts';

  let {
    tripId,
    tripStart,
    tripNights,
    foodLocked = false,
    members,
    currentMemberId,
    shoppingLists,
    shoppingSections = [],
    shoppingRowSections = [],
    bringItems,
    consumptionSlots,
    foodPicks,
    route,
    onRouteChange,
    onCopyUrl,
    onNotice
  }: {
    tripId: string;
    tripStart: string;
    tripNights: number;
    foodLocked?: boolean;
    members: Member[];
    currentMemberId: string | null;
    shoppingLists: ShoppingList[];
    shoppingSections?: ShoppingSection[];
    shoppingRowSections?: ShoppingRowSection[];
    bringItems: BringItem[];
    consumptionSlots: ConsumptionSlot[];
    foodPicks: FoodPick[];
    route: TripRouteState;
    onRouteChange: (patch: Partial<TripRouteState>, options?: { replace?: boolean }) => void;
    onCopyUrl: (href: string, toastText?: string) => Promise<boolean>;
    onNotice: (text: string) => void;
  } = $props();

  const plan = new FoodPlan(() => ({
    tripStart,
    tripNights,
    foodLocked,
    members,
    currentMemberId,
    shoppingLists,
    shoppingSections,
    shoppingRowSections,
    consumptionSlots,
    foodPicks
  }));
  $effect(() => plan.sync());

  const mode = $derived<ListMode>(route.mode);
  const bringOpenCount = $derived(bringItems.filter((item) => !item.done).length);
  const shopping = $derived(mode === 'food' && route.shop);

  function openShopping() {
    onRouteChange({ tab: 'lists', shop: true });
    window.scrollTo(0, 0);
  }
</script>

<!-- Others pick food and cross things off at the same time. -->
<svelte:document
  onvisibilitychange={() => {
    if (document.visibilityState === 'visible') void refreshAll();
  }}
/>

<section class="lists-section">
  {#if !shopping}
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
          use:slidePill={`${mode}:${bringOpenCount}`}
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'food'}
            class:active={mode === 'food'}
            onclick={() => onRouteChange({ tab: 'lists' })}>Food</button
          >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'bring'}
            class:active={mode === 'bring'}
            onclick={() => onRouteChange({ tab: 'lists', mode: 'bring' })}
          >
            Bring{#if bringOpenCount > 0}<span class="pill-count">{bringOpenCount}</span>{/if}
          </button>
        </div>
      </div>
      {#if mode === 'food'}
        <div class="food-actions">
          <button
            type="button"
            class="btn secondary lock-button"
            class:locked={plan.locked}
            aria-pressed={plan.locked}
            onclick={() => plan.setLocked(!plan.locked)}
          >
            {#if plan.locked}<Lock size={16} />Locked{:else}<LockOpen size={16} />Lock{/if}
          </button>
          <button type="button" class="btn primary shopping-button" onclick={openShopping}>
            <ShoppingBasket size={18} />Shopping list{#if plan.openRows > 0}<span
                >{plan.openRows}</span
              >{/if}
          </button>
        </div>
      {/if}
    </div>
  {/if}

  {#if mode === 'bring'}
    <TripBring
      {tripId}
      {members}
      {currentMemberId}
      {bringItems}
      {route}
      {onRouteChange}
      {onCopyUrl}
      {onNotice}
    />
  {:else}
    <TripFood {tripId} {plan} {route} {onRouteChange} {onCopyUrl} />
  {/if}
</section>

<style>
  .food-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .lock-button.locked {
    border-color: color-mix(in srgb, var(--amber) 34%, transparent);
    background: var(--amber-soft);
    color: var(--amber);
  }

  .lock-button.locked:hover {
    background: color-mix(in srgb, var(--amber-soft) 84%, var(--amber) 16%);
  }

  .shopping-button span {
    opacity: 0.75;
    font-variant-numeric: tabular-nums;
  }

  @media (max-width: 820px) {
    .shopping-button {
      position: fixed;
      z-index: 33;
      right: 14px;
      bottom: calc(92px + env(safe-area-inset-bottom));
      min-height: 50px;
      box-shadow: var(--shadow-dock);
    }
  }

  @media (max-width: 680px) {
    .food-actions {
      order: 2;
    }
  }
</style>
