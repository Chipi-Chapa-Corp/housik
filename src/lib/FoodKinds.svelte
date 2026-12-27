<script lang="ts">
  import KindIcon from '#lib/KindIcon.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { FOOD_KINDS, KIND_TITLES } from '#lib/food.ts';
  import type { FoodKind, ShoppingList } from '#lib/types.ts';

  let {
    plan,
    onSaved
  }: {
    plan: FoodPlan;
    onSaved: () => void;
  } = $props();

  /** What someone tapped but hasn't saved yet. */
  let chosen = $state<Record<string, FoodKind>>({});
  const kindOf = (list: ShoppingList) => chosen[list.id] ?? (list.kind_set ? list.kind : null);
  const changed = $derived(
    plan.lists.flatMap((list) => {
      const kind = chosen[list.id];
      return kind && (kind !== list.kind || !list.kind_set) ? [{ list, kind }] : [];
    })
  );

  async function save() {
    const results = await Promise.all(
      changed.map(({ list, kind }) => plan.saveList(list.id, { name: list.name, kind }))
    );
    if (results.every((result) => result.ok)) onSaved();
  }
</script>

<section class="kinds" aria-labelledby="kinds-title">
  <h3 id="kinds-title">What’s in each list?</h3>
  <p>
    Meals, snacks and drinks are bought by what people pick. Their old amounts are kept, but not
    used.
  </p>
  {#each plan.lists as list (list.id)}
    <div class="row" role="radiogroup" aria-label={list.name}>
      <b>{list.name}</b>
      <span>
        {#each FOOD_KINDS as kind (kind)}
          <button
            type="button"
            role="radio"
            aria-checked={kindOf(list) === kind}
            onclick={() => (chosen[list.id] = kind)}
            ><KindIcon {kind} size={17} />{KIND_TITLES[kind]}</button
          >
        {/each}
      </span>
    </div>
  {/each}
  <button type="button" class="btn primary" disabled={!changed.length} onclick={save}>Save</button>
</section>

<style>
  .kinds {
    display: grid;
    gap: 10px;
    padding: 18px 16px;
    border: 1px solid var(--line);
    border-radius: 24px;
    background: var(--surface);
    box-shadow: var(--shadow-sm);
  }

  h3 {
    font-size: 1.1875rem;
  }

  p {
    margin-bottom: 4px;
    font-size: 0.9375rem;
    color: var(--ink-2);
  }

  .row {
    display: grid;
    gap: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }

  .row b {
    font-weight: 650;
    overflow-wrap: anywhere;
  }

  .row span {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
  }

  .row button {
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

  .row [aria-checked='true'] {
    background: var(--link);
    color: var(--surface);
  }

  .btn {
    justify-self: end;
    margin-top: 4px;
  }

  @media (min-width: 821px) {
    .kinds {
      padding: 22px;
    }

    .row {
      grid-template-columns: minmax(0, 1fr) 460px;
      align-items: center;
    }

    .row button {
      flex-direction: row;
      gap: 7px;
      min-height: 42px;
      font-size: 0.875rem;
    }
  }
</style>
