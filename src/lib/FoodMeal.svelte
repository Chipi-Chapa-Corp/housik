<script lang="ts">
  import { Check, Plus } from '@lucide/svelte';
  import FoodPicture from '#lib/FoodPicture.svelte';
  import Modal from '#lib/Modal.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { formatCount, isEaten, isPlaceable, MEALS, type MealSpot } from '#lib/food.ts';

  let {
    plan,
    spot,
    actor,
    onNew,
    onClose
  }: {
    plan: FoodPlan;
    /** The meal to add food to, 'anytime', or null when closed. */
    spot: MealSpot | 'anytime' | null;
    actor: string | null;
    onNew: (spot: MealSpot | 'anytime') => void;
    onClose: () => void;
  } = $props();

  const place = $derived(spot && spot !== 'anytime' ? spot : null);

  const title = $derived.by(() => {
    if (!spot) return '';
    if (spot === 'anytime') return 'Anytime';
    const day = new Date(`${spot.day}T12:00:00`).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short'
    });
    return `${day}, ${MEALS.find((meal) => meal.key === spot.meal)!.title.toLowerCase()}`;
  });

  const foods = $derived.by(() => {
    if (!actor || !spot) return [];
    const snacksFirst = spot === 'anytime' || place?.meal === 'snacks';
    const drinksFirst = place?.meal === 'drinks';
    const rank = (kind: string) => {
      if (drinksFirst) return kind === 'drink' ? 0 : 1;
      if (snacksFirst) return kind === 'snack' || kind === 'food' ? 0 : 1;
      return kind === 'meal' ? 0 : 1;
    };
    return [...plan.items.values()]
      .filter((item) => isPlaceable(item.kind))
      .map((item) => ({
        id: item.id,
        title: item.title,
        emoji: item.emoji,
        image: item.image ?? '',
        kind: item.kind,
        here: plan.cellPortions(actor, item.id, place),
        rank: rank(item.kind)
      }))
      .sort((a, b) => a.rank - b.rank);
  });

  const inHere = $derived(foods.filter((food) => food.here > 0));
  const choices = $derived(foods.filter((food) => food.here <= 0));

  function add(itemId: string, kind: (typeof foods)[number]['kind'], current: number) {
    if (!spot || !actor) return;
    const next = isEaten(kind) ? current + 1 : 1;
    plan.setCellPortion(actor, itemId, place, next);
    onClose();
  }
</script>

{#snippet choice(food: (typeof foods)[number])}
  <button type="button" class="food" onclick={() => add(food.id, food.kind, food.here)}>
    <span><FoodPicture emoji={food.emoji} image={food.image} title={food.title} /></span><b
      >{food.title}</b
    >
    <em>{food.here > 0 && isEaten(food.kind) ? `×${formatCount(food.here)}` : ''}</em>
    {#if food.here > 0 && !isEaten(food.kind)}<Check size={17} />{:else}<Plus size={17} />{/if}
  </button>
{/snippet}

<Modal open={Boolean(spot)} {title} {onClose} width="min(calc(100vw - 24px), 640px)">
  {#snippet headerExtra()}
    {#if actor && actor !== plan.me}<span class="who">{plan.nameOf(actor)}</span>{/if}
  {/snippet}
  <button type="button" class="btn soft" onclick={() => spot && onNew(spot)}
    ><Plus size={16} />Something new</button
  >
  {#if inHere.length}
    <section class="here" aria-label="Already here">
      <h3>Already here</h3>
      <div>
        {#each inHere as food (food.id)}{@render choice(food)}{/each}
      </div>
    </section>
  {/if}
  {#if choices.length}
    <section aria-label="Add food">
      <h3>{inHere.length ? 'Other food' : 'Food'}</h3>
      <div>
        {#each choices as food (food.id)}{@render choice(food)}{/each}
      </div>
    </section>
  {/if}
  {#if place}
    <button
      type="button"
      class="text-btn danger off"
      onclick={() => {
        plan.setMeal(place, false);
        onClose();
      }}>Remove this meal for everyone</button
    >
  {/if}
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
    color: var(--ink-2);
  }

  .food :global(svg) {
    color: var(--ink-3);
  }

  button.food:hover b {
    text-decoration: underline;
  }

  .here h3 {
    color: var(--link);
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
