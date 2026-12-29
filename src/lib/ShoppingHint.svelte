<script lang="ts">
  import FoodPicture from '#lib/FoodPicture.svelte';
  import HintButton from '#lib/HintButton.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { exampleRow, gramUnit, isPickable, KIND_TITLES } from '#lib/food.ts';
  import PortionsOf from '#lib/PortionsOf.svelte';

  let { plan }: { plan: FoodPlan } = $props();

  const SHOWN = 2;
  const isPicked = (itemId: string) => isPickable(plan.items.get(itemId)?.kind ?? 'other');
  const row = $derived(exampleRow(plan.rows, isPicked));
  const lang = (text: string) => (/[а-яё]/i.test(text) ? 'ru' : undefined);
  const twoNames = $derived(gramUnit(plan.names) === 'г' ? ['Яйца', 'Яйцо'] : ['Eggs', 'Egg']);
</script>

<HintButton label="How is this list made?" title="How this list is made">
  {#if row}
    {@const uses = row.uses}
    {@const more = uses.length - SHOWN}
    <div class="dishes" class:one={uses.length === 1}>
      {#each uses.slice(0, SHOWN) as use (`${use.itemId} ${use.subId}`)}
        {@const item = plan.items.get(use.itemId)}
        <div class="dish">
          <i aria-hidden="true"
            ><FoodPicture
              emoji={item?.emoji ?? ''}
              image={item?.image ?? ''}
              title={use.title}
            /></i
          >
          <b lang={lang(use.title)}>{use.title}</b>
          <span
            >{#if isPicked(use.itemId)}<PortionsOf {use} />{:else}{KIND_TITLES[
                item?.kind ?? 'other'
              ]}{/if}</span
          >
          <strong>{use.amount}</strong>
        </div>
      {/each}
    </div>
    {#if more > 0}<p class="more">and {more} more {more === 1 ? 'dish' : 'dishes'}</p>{/if}
    <svg aria-hidden="true" viewBox="0 0 320 30" preserveAspectRatio="none">
      <path
        d={uses.length === 1 ? 'M160 0V30' : 'M78 0C78 20 160 8 160 30M242 0C242 20 160 8 160 30'}
      />
    </svg>
    <div class="row"><b lang={lang(row.name)}>{row.name}</b><strong>{row.amount}</strong></div>
  {/if}
  <p>
    {row ? 'Every row is made like this and' : 'Amounts are'} rounded up. Different names stay apart,
    like
    <span lang={lang(twoNames[0])}>{twoNames[0]}</span> and
    <span lang={lang(twoNames[1])}>{twoNames[1]}</span>.
  </p>
  <p>“{KIND_TITLES.other}” things are added with the amount set there.</p>
</HintButton>

<style>
  .dishes {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .dishes.one {
    grid-template-columns: minmax(0, 1fr);
  }

  .dish {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 12px 8px;
    border-radius: 18px;
    background: var(--surface-sub);
    text-align: center;
    overflow-wrap: anywhere;
  }

  i {
    font-size: 1.875rem;
    font-style: normal;
    line-height: 1.1;
  }

  b {
    font-weight: 650;
  }

  .dish b {
    margin-top: 4px;
  }

  .dish span {
    font-size: 0.875rem;
    color: var(--ink-2);
  }

  .dish strong {
    margin-top: auto;
    padding-top: 6px;
    font-size: 1.125rem;
  }

  svg {
    display: block;
    width: 100%;
    height: 30px;
    fill: none;
    stroke: var(--ink-3);
    stroke-width: 2;
  }

  path {
    vector-effect: non-scaling-stroke;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 16px;
    border-radius: 18px;
    background: var(--ink);
    color: var(--surface);
    font-size: 1.125rem;
    overflow-wrap: anywhere;
  }

  .row strong {
    text-align: right;
  }

  p {
    margin: 14px 2px 0;
    font-size: 0.9375rem;
    color: var(--ink-2);
  }

  .more {
    margin: 10px 0 0;
    text-align: center;
  }
</style>
