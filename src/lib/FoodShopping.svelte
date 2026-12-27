<script lang="ts">
  import { ArrowLeft, Check, ChevronDown, X } from '@lucide/svelte';
  import CopyLinkButton from '#lib/CopyLinkButton.svelte';
  import FoodPicture from '#lib/FoodPicture.svelte';
  import MemberAvatar from '#lib/MemberAvatar.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { formatCount, isEaten, SHELVES } from '#lib/food.ts';

  let {
    plan,
    onOpenItem,
    onCopyUrl,
    onBack
  }: {
    plan: FoodPlan;
    onOpenItem: (itemId: string) => void;
    onCopyUrl: (href: string, toastText?: string) => Promise<boolean>;
    onBack: () => void;
  } = $props();

  let open = $state('');
  const shelves = $derived(
    SHELVES.map((shelf) => ({
      ...shelf,
      rows: plan.rows.filter((row) => row.shelf === shelf.key)
    })).filter((shelf) => shelf.rows.length)
  );
  /** Their amounts are for whole batches, which may be far too much. */
  const batches = $derived(
    [...plan.items.values()].filter((item) => item.batch && (plan.totals.get(item.id) ?? 0) > 0)
  );
</script>

<div class="shopping">
  <header>
    <button type="button" class="icon-btn" aria-label="Back to Lists" onclick={onBack}
      ><ArrowLeft size={20} /></button
    >
    <h2>Shopping list</h2>
    <CopyLinkButton
      url={() => window.location.href}
      label="Copy link to the shopping list"
      onCopy={onCopyUrl}
    />
    <span class="left">{plan.openRows} left</span>
  </header>

  {#if plan.error}<p class="form-error" role="alert">{plan.error}</p>{/if}

  {#if batches.length}
    <section class="batches">
      <p>How many portions does one of these make?</p>
      <div>
        {#each batches as item (item.id)}
          <button type="button" onclick={() => onOpenItem(item.id)}>{item.title}</button>
        {/each}
      </div>
    </section>
  {/if}

  {#each shelves as shelf (shelf.key)}
    <section aria-label={shelf.title}>
      <h3>{shelf.title}</h3>
      <div class="shelf">
        {#each shelf.rows as row (row.key)}
          {@const by = plan.member(row.by[0] ?? null)}
          <div class="line {row.state}">
            <button
              type="button"
              class="tick"
              aria-pressed={row.state === 'bought'}
              aria-label={`${row.name}, ${row.amount}`}
              onclick={() => plan.crossOff(row, row.state === 'open' ? 'bought' : 'open')}
            >
              <i
                >{#if row.state === 'bought'}<Check
                    size={16}
                    strokeWidth={3}
                  />{:else if row.state === 'skipped'}<X size={16} strokeWidth={3} />{/if}</i
              >
              <span
                ><b lang={/[а-яё]/i.test(row.name) ? 'ru' : undefined}>{row.name}</b
                >{#if row.state === 'skipped'}<small>Not needed</small>{/if}</span
              >
            </button>
            {#if by}<MemberAvatar member={by} />{/if}
            <button
              type="button"
              class="amount"
              aria-expanded={open === row.key}
              aria-label={`${row.name}: what it is for`}
              onclick={() => (open = open === row.key ? '' : row.key)}
              ><span>{row.amount}</span><ChevronDown size={15} /></button
            >
            {#if row.state === 'open'}
              <button
                type="button"
                class="icon-btn skip"
                aria-label={`${row.name}: not needed`}
                title="Not needed"
                onclick={() => plan.crossOff(row, 'skipped')}><X size={17} /></button
              >
            {/if}
            {#if open === row.key}
              <div class="uses">
                {#each row.uses as use (`${use.itemId} ${use.subId}`)}
                  {@const item = plan.items.get(use.itemId)}
                  <div>
                    <i><FoodPicture emoji={item?.emoji ?? ''} title={item?.title ?? use.title} /></i
                    >
                    <span>{use.title}</span>
                    <small
                      >{#if item && isEaten(item.kind)}{formatCount(use.portions)}
                        {use.portions === 1 ? 'portion' : 'portions'}{/if}</small
                    >
                    <b>{use.amount}</b>
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </section>
  {:else}
    <p class="nothing">Nothing to buy yet</p>
  {/each}
</div>

<style>
  .shopping {
    display: flex;
    flex-direction: column;
    gap: 18px;
    width: 100%;
    max-width: 640px;
    margin: 0 auto;
  }

  header {
    position: sticky;
    top: 0;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 -8px;
    padding: 6px 8px 6px 0;
    background: var(--canvas);
  }

  h2 {
    font-size: 1.5rem;
    line-height: 1.15;
    white-space: nowrap;
  }

  .left {
    margin: 0 8px 0 auto;
    font-size: 0.9375rem;
    color: var(--ink-2);
    white-space: nowrap;
  }

  h3 {
    padding: 0 4px 8px;
    font-size: 1rem;
    letter-spacing: -0.01em;
    color: var(--ink-2);
  }

  .shelf {
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: 22px;
    background: var(--surface);
    box-shadow: var(--shadow-sm);
  }

  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    padding-right: 4px;
  }

  .line + .line {
    border-top: 1px solid var(--line);
  }

  .tick {
    flex: 1 1 0;
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    min-height: 58px;
    padding: 7px 8px 7px 16px;
    text-align: left;
  }

  .tick i {
    display: grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    border: 2px solid var(--ink-3);
    color: var(--surface);
  }

  .tick:hover i {
    border-color: var(--link);
  }

  .tick b {
    display: block;
    font-size: 1.0625rem;
    font-weight: 600;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .tick small {
    font-size: 0.8125rem;
    color: var(--ink-3);
  }

  .bought .tick i {
    border-color: var(--green);
    background: var(--green);
  }

  .skipped .tick i {
    border-color: var(--ink-3);
    background: var(--ink-3);
  }

  .bought b,
  .skipped .tick b,
  .bought .amount,
  .skipped .amount {
    font-weight: 500;
    color: var(--ink-3);
  }

  .bought .tick b,
  .skipped .tick b {
    text-decoration: line-through;
  }

  .amount {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 3px;
    max-width: 36%;
    min-height: 44px;
    padding: 4px 6px;
    font-weight: 700;
    line-height: 1.2;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .amount :global(svg) {
    color: var(--ink-3);
    transition: transform 0.18s var(--ease);
  }

  .amount[aria-expanded='true'] :global(svg) {
    transform: rotate(180deg);
  }

  .bought,
  .skipped {
    padding-right: 10px;
  }

  .skip {
    width: 44px;
    height: 44px;
    color: var(--ink-3);
  }

  .uses {
    flex-basis: 100%;
    padding: 0 12px 10px 20px;
  }

  .uses div {
    display: grid;
    grid-template-columns: 26px minmax(0, 1fr) auto minmax(56px, auto);
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 40px;
    border-top: 1px solid var(--line);
    font-size: 0.9375rem;
    text-align: left;
  }

  .uses span {
    overflow-wrap: anywhere;
  }

  .uses i {
    font-size: 1.25rem;
    font-style: normal;
    line-height: 1;
    text-align: center;
  }

  .uses small {
    font-size: 0.875rem;
    color: var(--ink-3);
  }

  .uses b {
    text-align: right;
  }

  .batches {
    padding: 14px 16px;
    border-radius: 18px;
    background: var(--amber-soft);
    color: var(--amber);
    font-weight: 600;
  }

  .batches div {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }

  .batches button {
    min-height: 40px;
    padding: 4px 14px;
    border-radius: 99px;
    background: var(--surface);
    color: var(--ink);
    font-size: 0.9375rem;
  }

  .nothing {
    padding: 40px 0;
    text-align: center;
    color: var(--ink-3);
  }

  @media (min-width: 821px) {
    header {
      top: 76px;
    }
  }
</style>
