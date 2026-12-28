<script lang="ts">
  import KindIcon from '#lib/KindIcon.svelte';
  import { FOOD_KINDS, KIND_TITLES } from '#lib/food.ts';
  import type { FoodKind } from '#lib/types.ts';

  let {
    kind,
    kinds = FOOD_KINDS,
    onChange
  }: {
    kind: FoodKind;
    kinds?: readonly FoodKind[];
    onChange: (kind: FoodKind) => void;
  } = $props();
</script>

<div class="kinds" role="radiogroup" aria-label="What it is">
  {#each kinds as option (option)}
    <button
      type="button"
      role="radio"
      aria-checked={option === kind}
      onclick={() => {
        if (option !== kind) onChange(option);
      }}><KindIcon kind={option} />{KIND_TITLES[option]}</button
    >
  {/each}
</div>

<style>
  .kinds {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    gap: 4px;
  }

  button {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-height: 54px;
    padding: 4px 2px;
    border-radius: 14px;
    background: var(--surface-sub);
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink-2);
  }

  [aria-checked='true'] {
    background: var(--link);
    color: var(--surface);
  }

  @media (min-width: 821px) {
    button {
      flex-direction: row;
      gap: 7px;
      min-height: 42px;
      font-size: 0.875rem;
    }
  }
</style>
