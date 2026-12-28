<script lang="ts">
  import FoodPlate from '#lib/FoodPlate.svelte';
  import HintButton from '#lib/HintButton.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { gramUnit, MEAL_KCAL, mealsWithoutSize, portionSizes } from '#lib/food.ts';

  let { plan }: { plan: FoodPlan } = $props();

  const SHOWN = 4;
  const sizes = $derived(portionSizes(plan.lists, plan.totals));
  const unknown = $derived(mealsWithoutSize(plan.lists, plan.totals));
  const grams = $derived(gramUnit(plan.names));
  const lang = (text: string) => (/[а-яё]/i.test(text) ? 'ru' : undefined);
</script>

<HintButton label="What is a portion?" title="One portion">
  <ul>
    {#each sizes as { size, title, weight, dishes } (size)}
      {@const names = dishes.slice(0, SHOWN).map((item) => item.title)}
      <li>
        <FoodPlate {size} />
        <div><b>{title}</b><span>{weight} {grams}</span></div>
        <p lang={lang(names.join())}>
          {names.join(', ')}{#if dishes.length > SHOWN}&nbsp;+{dishes.length - SHOWN}{/if}
        </p>
      </li>
    {/each}
    {#if unknown.length}
      {@const names = unknown.slice(0, SHOWN).map((item) => item.title)}
      <li>
        <i aria-hidden="true">+</i>
        <div><b>No size yet</b></div>
        <p lang={lang(names.join())}>
          {names.join(', ')}{#if unknown.length > SHOWN}&nbsp;+{unknown.length - SHOWN}{/if}
        </p>
      </li>
    {/if}
  </ul>
  <p class="kcal">
    Calories are inaccurate and only a rough guide: {MEAL_KCAL.low}–{MEAL_KCAL.high} kcal for every 100&nbsp;{grams}
    of a meal.
  </p>
</HintButton>

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: 62px 84px minmax(0, 1fr);
    align-items: center;
    gap: 14px;
    min-height: 62px;
    padding: 8px 0;
  }

  li + li {
    border-top: 1px solid var(--line);
  }

  li b {
    display: block;
    font-weight: 650;
  }

  li span {
    font-size: 0.875rem;
    color: var(--ink-3);
  }

  li i {
    justify-self: center;
    font-size: 1.5rem;
    font-style: normal;
    color: var(--ink-3);
  }

  .kcal {
    padding-top: 14px;
    border-top: 1px solid var(--line);
  }

  p {
    margin: 0;
    font-size: 0.9375rem;
    font-weight: 400;
    text-align: left;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
</style>
