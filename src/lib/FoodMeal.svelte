<script lang="ts">
  import { Plus } from '@lucide/svelte';
  import FoodPicture from '#lib/FoodPicture.svelte';
  import Modal from '#lib/Modal.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { formatCount, isPlaceable, MEALS, type MealSpot } from '#lib/food.ts';

  let {
    plan,
    spot,
    look,
    onNew,
    onClose
  }: {
    plan: FoodPlan;
    /** The meal to add food to. */
    spot: MealSpot | null;
    look: string | null;
    onNew: (spot: MealSpot) => void;
    onClose: () => void;
  } = $props();

  const title = $derived.by(() => {
    if (!spot) return '';
    const day = new Date(`${spot.day}T12:00:00`).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short'
    });
    return `${day}, ${MEALS.find((meal) => meal.key === spot.meal)!.title.toLowerCase()}`;
  });
  const foods = $derived.by(() => {
    if (!look) return [];
    const drinks = spot?.meal === 'drinks';
    return [...plan.items.values()]
      .filter((item) => isPlaceable(item.kind))
      .map((item) => ({
        id: item.id,
        title: item.title,
        emoji: item.emoji,
        fits: (item.kind === 'drink') === drinks,
        picked: plan.portionsOf(look, item.id),
        free: plan.freeOf(look, item.id)
      }))
      .sort((a, b) => Number(b.fits) - Number(a.fits));
  });
  const free = $derived(foods.filter((food) => food.free > 0));
  const fresh = $derived(foods.filter((food) => food.picked <= 0));
  const placed = $derived(foods.filter((food) => food.picked > 0 && food.free <= 0));

  function add(itemId: string) {
    if (!spot || !look) return;
    plan.move(look, itemId, { to: spot, pick: true });
    onClose();
  }
</script>

{#snippet choice(food: (typeof foods)[number])}
  <button type="button" class="food" onclick={() => add(food.id)}>
    <span><FoodPicture emoji={food.emoji} title={food.title} /></span><b>{food.title}</b>
    <em>{food.free > 1 ? formatCount(food.free) : ''}</em><Plus size={17} />
  </button>
{/snippet}

<Modal open={Boolean(spot)} {title} {onClose} width="min(calc(100vw - 24px), 640px)">
  {#snippet headerExtra()}
    {#if look && look !== plan.me}<span class="who">{plan.nameOf(look)}</span>{/if}
  {/snippet}
  <button type="button" class="btn soft" onclick={() => spot && onNew(spot)}
    ><Plus size={16} />Something new</button
  >
  {#if free.length}
    <section class="free" aria-label="Still to place">
      <h3>Still to place</h3>
      <div>
        {#each free as food (food.id)}{@render choice(food)}{/each}
      </div>
    </section>
  {/if}
  {#if fresh.length}
    <section aria-label="Not picked yet">
      <h3>Not picked yet</h3>
      <div>
        {#each fresh as food (food.id)}{@render choice(food)}{/each}
      </div>
    </section>
  {/if}
  {#if placed.length}
    <section class="placed" aria-label="All placed">
      <h3>All placed</h3>
      <div>
        {#each placed as food (food.id)}
          <p class="food">
            <span><FoodPicture emoji={food.emoji} title={food.title} /></span><b>{food.title}</b>
          </p>
        {/each}
      </div>
    </section>
  {/if}
  <button
    type="button"
    class="text-btn danger off"
    onclick={() => {
      if (spot) plan.setMeal(spot, { on: false });
      onClose();
    }}>Remove this meal for everyone</button
  >
</Modal>

<style>
  .who {
    font-size: 0.9375rem;
    color: var(--ink-3);
  }

  section {
    margin-top: 18px;
  }

  h3 {
    padding-bottom: 6px;
    font-size: 0.875rem;
    font-weight: 600;
    letter-spacing: 0;
    color: var(--ink-3);
  }

  section > div {
    display: grid;
    gap: 0 28px;
  }

  .food {
    display: grid;
    grid-template-columns: 34px minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 8px;
    min-height: 50px;
    border-top: 1px solid var(--line);
    text-align: left;
  }

  .food > span {
    font-size: 1.5rem;
    line-height: 1;
  }

  .food b {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .food em {
    font-style: normal;
    font-weight: 700;
  }

  .food :global(svg) {
    color: var(--ink-3);
  }

  button.food:hover b {
    text-decoration: underline;
  }

  .free h3 {
    color: var(--link);
  }

  .free > div {
    gap: 6px 12px;
  }

  .free .food {
    padding: 0 12px;
    border: 1.5px dashed var(--link);
    border-radius: 14px;
    background: var(--pill-0-bg);
  }

  .free .food :global(svg) {
    color: var(--link);
  }

  .placed .food > span {
    filter: grayscale(1);
    opacity: 0.5;
  }

  .placed .food b {
    font-weight: 500;
    color: var(--ink-3);
    text-decoration: line-through;
  }

  .off {
    margin-top: 18px;
  }

  @media (min-width: 700px) {
    section > div {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
