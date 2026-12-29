<script lang="ts">
  import { ArrowLeft, Check, ChevronDown, Pencil, Plus, Search, ThumbsUp, X } from '@lucide/svelte';
  import { flip } from 'svelte/animate';
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import CopyLinkButton from '#lib/CopyLinkButton.svelte';
  import FoodPicture from '#lib/FoodPicture.svelte';
  import MemberAvatar from '#lib/MemberAvatar.svelte';
  import PortionsOf from '#lib/PortionsOf.svelte';
  import ShoppingHint from '#lib/ShoppingHint.svelte';
  import ShoppingSectionModal from '#lib/ShoppingSectionModal.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import {
    isPickable,
    KIND_TITLES,
    searchRows,
    type ShoppingRow,
    type ShoppingUse
  } from '#lib/food.ts';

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
  let search = $state('');
  let searchField = $state<HTMLInputElement>();
  let sectionModal = $state<string | null>(null);
  const rows = $derived(searchRows(plan.rows, search));
  const searching = $derived(search.trim().length > 0);
  const hasSections = $derived(plan.sections.length > 0);
  const lang = (text: string) => (/[а-яё]/i.test(text) ? 'ru' : undefined);
  const isPicked = (use: ShoppingUse) => isPickable(plan.items.get(use.itemId)?.kind ?? 'other');

  type SectionGroup = {
    id: string;
    name: string;
    editable: boolean;
    rows: ShoppingRow[];
    openCount: number;
  };

  const groups = $derived.by<SectionGroup[]>(() => {
    if (!hasSections) return [];
    const bySection = new Map<string, ShoppingRow[]>();
    const unsorted: ShoppingRow[] = [];
    for (const row of rows) {
      const sectionId = plan.sectionOf(row.key);
      if (sectionId) {
        const list = bySection.get(sectionId);
        if (list) list.push(row);
        else bySection.set(sectionId, [row]);
      } else {
        unsorted.push(row);
      }
    }
    const result: SectionGroup[] = [];
    for (const section of plan.sections) {
      const items = bySection.get(section.id) ?? [];
      if (searching && items.length === 0) continue;
      result.push({
        id: section.id,
        name: section.name,
        editable: true,
        rows: items,
        openCount: items.filter((row) => row.state === 'open').length
      });
    }
    if (unsorted.length > 0) {
      result.push({
        id: 'unsorted',
        name: 'Unsorted',
        editable: false,
        rows: unsorted,
        openCount: unsorted.filter((row) => row.state === 'open').length
      });
    }
    return result;
  });

  const modalItemCount = $derived.by(() => {
    if (!sectionModal) return 0;
    return plan.rows.filter((row) => plan.sectionOf(row.key) === sectionModal).length;
  });

  function jumpToSection(groupId: string) {
    document.getElementById(`shop-section-${groupId}`)?.scrollIntoView({
      behavior: prefersReducedMotion.current ? 'auto' : 'smooth',
      block: 'start'
    });
  }

  function rowLikes(row: ShoppingRow): string[] {
    const ids = new Set<string>();
    for (const use of row.uses) {
      const item = plan.items.get(use.itemId);
      if (item && !isPickable(item.kind)) {
        for (const memberId of plan.wantedBy(item.id)) ids.add(memberId);
      }
    }
    return [...ids];
  }

  /** Their amounts are for whole batches, which may be far too much. */
  const batches = $derived(
    [...plan.items.values()].filter((item) => item.batch && (plan.totals.get(item.id) ?? 0) > 0)
  );
</script>

{#snippet shoppingLines(list: ShoppingRow[])}
  <div class="lines">
    {#each list as row (row.key)}
      {@const by = plan.member(row.by[0] ?? null)}
      {@const likes = rowLikes(row)}
      {@const currentSection = plan.sectionOf(row.key) ?? ''}
      <div
        class="line {row.state}"
        animate:flip={{ duration: prefersReducedMotion.current ? 0 : 260, easing: cubicOut }}
      >
        <button
          type="button"
          class="tick"
          aria-pressed={row.state === 'bought'}
          aria-label={`${row.name}: bought`}
          onclick={() => plan.crossOff(row, row.state === 'open' ? 'bought' : 'open')}
        >
          <i
            >{#if row.state === 'bought'}<Check
                size={16}
                strokeWidth={3}
              />{:else if row.state === 'skipped'}<X size={16} strokeWidth={3} />{/if}</i
          >
        </button>
        <button
          type="button"
          class="about"
          aria-expanded={open === row.key}
          onclick={() => (open = open === row.key ? '' : row.key)}
        >
          <span class="name"
            ><b lang={lang(row.name)}>{row.name}</b>{#if row.state === 'skipped'}<small
                >Not needed</small
              >{/if}</span
          >
          {#if by}<MemberAvatar member={by} />{/if}
          {#if likes.length}
            <span
              class="likes"
              title={likes.map((id) => plan.nameOf(id)).join(', ')}
              aria-label={`${likes.length} ${likes.length === 1 ? 'like' : 'likes'}`}
              ><ThumbsUp size={13} />{likes.length}</span
            >
          {/if}
          <span class="amount">{row.amount}</span><ChevronDown size={15} />
        </button>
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
                <i
                  ><FoodPicture
                    emoji={item?.emoji ?? ''}
                    image={item?.image ?? ''}
                    title={item?.title ?? use.title}
                  /></i
                >
                <span class="what"
                  ><span lang={lang(use.title)}>{use.title}</span>
                  <small
                    >{#if isPicked(use)}<PortionsOf {use} />{:else}{KIND_TITLES.other}{/if}</small
                  ></span
                >
                <b>{use.amount}</b>
              </div>
            {/each}
            {#if row.uses.length > 1 || row.sum !== row.amount}
              <div class="sum">
                <span
                  >{#if row.sum === row.amount}Together{:else if row.uses.length > 1}Together {row.sum},
                    rounded up{:else}Rounded up{/if}</span
                >
                <b>{row.amount}</b>
              </div>
            {/if}
            {#if hasSections}
              <div class="section-picker">
                <label for={`row-section-${row.key}`}>Section</label>
                <select
                  id={`row-section-${row.key}`}
                  aria-label={`Section for ${row.name}`}
                  value={currentSection}
                  onchange={(event) =>
                    plan.setRowSection(row.key, event.currentTarget.value || null)}
                >
                  <option value="">Unsorted</option>
                  {#each plan.sections as section (section.id)}
                    <option value={section.id}>{section.name}</option>
                  {/each}
                </select>
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {/each}
  </div>
{/snippet}

<div class="shopping">
  <header>
    <button type="button" class="icon-btn" aria-label="Back to Lists" onclick={onBack}
      ><ArrowLeft size={20} /></button
    >
    <h2>Shopping list</h2>
    {#if plan.rows.length}<ShoppingHint {plan} />{/if}
    <CopyLinkButton
      url={() => window.location.href}
      label="Copy link to the shopping list"
      onCopy={onCopyUrl}
    />
    <span class="left">{plan.openRows} left</span>
    <button type="button" class="section-add" onclick={() => (sectionModal = '')}>
      <Plus size={15} />Section
    </button>
    {#if plan.rows.length}
      <label class="search-box"
        ><Search size={18} /><input
          type="text"
          inputmode="search"
          enterkeyhint="search"
          autocomplete="off"
          aria-label="Search the shopping list"
          placeholder="Search"
          bind:value={search}
          bind:this={searchField}
          onkeydown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            else if (event.key === 'Escape') search = '';
          }}
        />{#if search}<button
            type="button"
            class="icon-btn"
            aria-label="Clear the search"
            onclick={() => {
              search = '';
              searchField?.focus();
            }}><X size={17} /></button
          >{/if}</label
      >
    {/if}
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

  {#if hasSections}
    {#if !searching && groups.length > 1}
      <nav class="aisles" aria-label="Shopping sections">
        {#each groups as group (group.id)}
          {@const done = group.rows.length > 0 && group.openCount === 0}
          <button
            type="button"
            class="aisle-pill"
            class:done
            onclick={() => jumpToSection(group.id)}
          >
            <span lang={lang(group.name)}>{group.name}</span>
            {#if done}
              <Check size={14} strokeWidth={2.75} />
            {:else if group.openCount > 0}
              <span class="aisle-count">{group.openCount}</span>
            {/if}
          </button>
        {/each}
      </nav>
    {/if}

    {#if groups.length}
      <div class="sections">
        {#each groups as group (group.id)}
          {@const done = group.rows.length > 0 && group.openCount === 0}
          <section class="section-block" id={`shop-section-${group.id}`}>
            <div class="section-head">
              <h3 lang={lang(group.name)}>{group.name}</h3>
              {#if done}
                <span class="section-done"><Check size={14} strokeWidth={2.75} />Done</span>
              {:else if group.openCount > 0}
                <span class="section-count">{group.openCount} left</span>
              {/if}
              {#if group.editable}
                <button
                  type="button"
                  class="icon-btn section-edit"
                  aria-label={`Edit ${group.name}`}
                  onclick={() => (sectionModal = group.id)}
                >
                  <Pencil size={16} />
                </button>
              {/if}
            </div>
            {#if group.rows.length}
              {@render shoppingLines(group.rows)}
            {:else}
              <p class="section-empty">No items in this section</p>
            {/if}
          </section>
        {/each}
      </div>
    {:else}
      <p class="nothing" role="status">
        {plan.rows.length ? 'Nothing found' : 'Nothing to buy yet'}
      </p>
    {/if}
  {:else if rows.length}
    {@render shoppingLines(rows)}
  {:else}
    <p class="nothing" role="status">{plan.rows.length ? 'Nothing found' : 'Nothing to buy yet'}</p>
  {/if}
</div>

{#if sectionModal !== null}
  <ShoppingSectionModal
    {plan}
    sectionId={sectionModal}
    itemCount={modalItemCount}
    onClose={() => (sectionModal = null)}
  />
{/if}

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
    flex-wrap: wrap;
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
    margin: 0 2px 0 auto;
    font-size: 0.9375rem;
    color: var(--ink-2);
    white-space: nowrap;
  }

  .section-add {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 36px;
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: 99px;
    background: var(--surface);
    color: var(--ink);
    font-size: 0.875rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .section-add:hover {
    border-color: var(--ink-3);
  }

  /* As wide as the list below it. */
  .search-box {
    flex: 1 0 calc(100% - 8px);
    min-height: 48px;
    margin-left: 8px;
    padding-right: 4px;
  }

  .search-box input {
    flex: 1;
    min-width: 0;
    min-height: 44px;
    font-size: 1rem;
    color: var(--ink);
  }

  .search-box .icon-btn {
    flex: none;
    width: 40px;
    height: 40px;
  }

  .aisles {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    padding: 2px 0;
    scrollbar-width: none;
  }

  .aisles::-webkit-scrollbar {
    display: none;
  }

  .aisle-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: none;
    min-height: 36px;
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: 99px;
    background: var(--surface);
    color: var(--ink);
    font-size: 0.875rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .aisle-pill:hover {
    border-color: var(--ink-3);
  }

  .aisle-pill.done {
    color: var(--green);
    border-color: var(--line);
  }

  .aisle-count {
    color: var(--ink-2);
    font-size: 0.8125rem;
    font-variant-numeric: tabular-nums;
  }

  .sections {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .section-block {
    scroll-margin-top: 124px;
  }

  .section-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 4px 8px 6px;
  }

  .section-head h3 {
    flex: 1 1 0;
    min-width: 0;
    font-size: 1rem;
    font-weight: 700;
    color: var(--ink);
    overflow-wrap: anywhere;
  }

  .section-count {
    font-size: 0.875rem;
    color: var(--ink-2);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .section-done {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--green);
    white-space: nowrap;
  }

  .section-edit {
    width: 36px;
    height: 36px;
    color: var(--ink-2);
  }

  .section-empty {
    padding: 16px 18px;
    border: 1px dashed var(--line);
    border-radius: 18px;
    font-size: 0.875rem;
    color: var(--ink-3);
  }

  /* The page stays where it is when a line goes to the bottom. */
  .lines {
    overflow-anchor: none;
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

  /* Big enough to hit in the store. Everything next to it only shows what the item is for. */
  .tick {
    display: grid;
    place-items: center;
    flex: none;
    width: 58px;
    height: 58px;
  }

  .tick i {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    border: 2px solid var(--ink-3);
    color: var(--surface);
  }

  .tick:hover i {
    border-color: var(--link);
  }

  .bought .tick i {
    border-color: var(--green);
    background: var(--green);
  }

  .skipped .tick i {
    border-color: var(--ink-3);
    background: var(--ink-3);
  }

  .about {
    flex: 1 1 0;
    display: flex;
    align-items: center;
    gap: 3px;
    min-width: 0;
    min-height: 58px;
    padding: 7px 6px 7px 0;
    text-align: left;
  }

  .name {
    flex: 1 1 0;
    min-width: 0;
    padding-right: 8px;
  }

  .name b {
    display: block;
    font-size: 1.0625rem;
    font-weight: 600;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .name small {
    display: block;
    margin-top: 2px;
    line-height: 1.3;
    font-size: 0.8125rem;
    color: var(--ink-3);
  }

  .likes {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    height: 24px;
    padding: 0 8px;
    border-radius: 99px;
    background: var(--pill-0-bg);
    color: var(--pill-0-fg);
    font-size: 0.8125rem;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }

  .amount {
    max-width: 45%;
    padding-left: 6px;
    font-weight: 700;
    line-height: 1.2;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .bought .name b,
  .skipped .name b,
  .bought .amount,
  .skipped .amount {
    font-weight: 500;
    color: var(--ink-3);
  }

  .bought .name b,
  .skipped .name b {
    text-decoration: line-through;
  }

  .about > :global(svg) {
    flex: none;
    color: var(--ink-3);
    transition: transform 0.18s var(--ease);
  }

  .about[aria-expanded='true'] > :global(svg) {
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
    grid-template-columns: 26px minmax(0, 1fr) minmax(56px, auto);
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 40px;
    padding: 6px 0;
    border-top: 1px solid var(--line);
    font-size: 0.9375rem;
    text-align: left;
  }

  .uses .sum {
    grid-template-columns: minmax(0, 1fr) auto;
    border-top: 2px solid var(--ink);
  }

  .uses .section-picker {
    grid-template-columns: auto minmax(0, 1fr);
    gap: 12px;
    padding-top: 8px;
  }

  .section-picker label {
    font-size: 0.875rem;
    color: var(--ink-2);
    white-space: nowrap;
  }

  .section-picker select {
    width: 100%;
    min-height: 38px;
    padding: 4px 10px;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: var(--canvas);
    color: var(--ink);
    font-size: 0.9375rem;
  }

  /* The portions go below a name that is too long for one line with them. */
  .what {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 10px;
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

    .section-block {
      scroll-margin-top: 196px;
    }
  }
</style>
