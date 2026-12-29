<script lang="ts">
  import { Plus, X } from '@lucide/svelte';
  import { tick, untrack } from 'svelte';
  import CopyLinkButton from '#lib/CopyLinkButton.svelte';
  import EmojiButton from '#lib/EmojiButton.svelte';
  import FoodPicture from '#lib/FoodPicture.svelte';
  import FoodPlate from '#lib/FoodPlate.svelte';
  import ItemOptions from '#lib/ItemOptions.svelte';
  import MemberAvatar from '#lib/MemberAvatar.svelte';
  import Modal from '#lib/Modal.svelte';
  import Stepper from '#lib/Stepper.svelte';
  import UnitSelect from '#lib/UnitSelect.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import {
    formatCount,
    gramUnit,
    hasPlate,
    isPickable,
    isVagueUnit,
    MAX_PORTIONS,
    PLATES,
    plateOf,
    tapPlate,
    roundPortions
  } from '#lib/food.ts';
  import type { ShoppingItem } from '#lib/types.ts';

  let {
    tripId,
    plan,
    item,
    url,
    onCopyUrl,
    onClose
  }: {
    tripId: string;
    plan: FoodPlan;
    item: ShoppingItem;
    url: string;
    onCopyUrl: (href: string, toastText?: string) => Promise<boolean>;
    onClose: () => void;
  } = $props();

  type Ingredient = { id: string; title: string; amount: string; unit: string };

  const itemId = untrack(() => item.id);
  const pickable = $derived(isPickable(item.kind));
  const wantedBy = $derived(plan.wantedBy(item.id));
  const plate = $derived(plateOf(item));
  const grams = $derived(gramUnit(plan.names));
  let ingredients = $state<Ingredient[]>(
    untrack(() => item.sub_items.map((sub) => ({ ...sub, amount: formatCount(sub.amount) })))
  );
  let batchPortions = $state(4);
  let confirming = $state(false);
  let uploadingImage = $state(false);
  let imageError = $state('');
  let list = $state<HTMLElement | null>(null);

  async function uploadImage(file: File) {
    uploadingImage = true;
    imageError = '';
    try {
      const body = new FormData();
      body.set('file', file);
      const response = await fetch(`/trip/${tripId}/food-item/${itemId}/image`, {
        method: 'POST',
        body
      });
      const payload = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!response.ok || !payload.url) {
        imageError = payload.error || 'Could not save the image.';
        return;
      }
      plan.setItemImage(itemId, payload.url);
    } catch {
      imageError = 'Could not save the image.';
    } finally {
      uploadingImage = false;
    }
  }

  async function removeImage() {
    uploadingImage = true;
    imageError = '';
    try {
      const response = await fetch(`/trip/${tripId}/food-item/${itemId}/image`, {
        method: 'DELETE'
      });
      if (!response.ok) {
        imageError = 'Could not remove the image.';
        return;
      }
      plan.setItemImage(itemId, '');
    } catch {
      imageError = 'Could not remove the image.';
    } finally {
      uploadingImage = false;
    }
  }

  const total = $derived(
    roundPortions(
      plan.members.reduce((sum, member) => sum + plan.portionsOf(member.id, item.id), 0)
    )
  );
  const showsPortion = $derived(pickable && !ingredients.length);
  const notes = $derived(
    plan.slots.flatMap((slot) =>
      slot.entries
        .filter((entry) => entry.item_id === item.id && entry.note)
        .map((entry) => ({
          id: entry.id,
          note: entry.note,
          where: [
            slot.day &&
              new Date(`${slot.day}T12:00:00`).toLocaleDateString('en-GB', {
                weekday: 'short',
                day: 'numeric',
                month: 'short'
              }),
            slot.title
          ]
            .filter(Boolean)
            .join(', ')
        }))
    )
  );

  /** A number someone typed, or the one from before when it isn't one. */
  function amountFrom(text: string, before: number): number {
    const amount = Number(text.trim().replace(',', '.'));
    return amount > 0 && amount <= MAX_PORTIONS ? amount : before;
  }

  function saveIngredients() {
    const old = new Map(item.sub_items.map((sub) => [sub.id, sub]));
    plan.saveItem(itemId, {
      sub_items: ingredients.flatMap(({ id, title, amount, unit }) => {
        const before = old.get(id);
        const name = title.trim() || before?.title;
        return name
          ? [{ id, title: name, amount: amountFrom(amount, before?.amount ?? 1), unit }]
          : [];
      })
    });
  }

  async function addIngredient() {
    ingredients.push({ id: crypto.randomUUID(), title: '', amount: '', unit: grams });
    await tick();
    list?.querySelector<HTMLInputElement>('.ingredient:last-of-type input')?.focus();
  }
</script>

{#snippet unitMenu()}
  <UnitSelect
    unit={item.unit}
    names={plan.names}
    label="Unit"
    disabled={plan.locked}
    onChange={(unit) => plan.saveItem(itemId, { unit })}
  />
{/snippet}

<Modal open title={item.title} {onClose} width="min(calc(100vw - 24px), {pickable ? 860 : 520}px)">
  {#snippet headerExtra()}
    {#if pickable}<span class="total"
        >{formatCount(total)} {total === 1 ? 'portion' : 'portions'}</span
      >{/if}
    <CopyLinkButton {url} label={`Copy link to ${item.title}`} onCopy={onCopyUrl} />
  {/snippet}

  <div class="top">
    {#if plan.locked}
      <span class="pic-static">
        <FoodPicture emoji={item.emoji} image={item.image} title={item.title} />
      </span>
    {:else}
      <EmojiButton
        emoji={item.emoji}
        image={item.image}
        name={item.title}
        uploading={uploadingImage}
        onChange={(emoji) => plan.saveItem(itemId, { emoji })}
        onUploadImage={uploadImage}
        onRemoveImage={removeImage}
      />
    {/if}
    <label class="name"
      >Name<input
        value={item.title}
        maxlength="100"
        disabled={plan.locked}
        onchange={(event) => {
          const title = event.currentTarget.value.trim();
          if (title) plan.saveItem(itemId, { title });
          else event.currentTarget.value = item.title;
        }}
      /></label
    >
    <label
      >List<select
        value={item.list_id}
        onchange={(event) => plan.saveItem(itemId, { list_id: event.currentTarget.value })}
      >
        {#each plan.lists as entry (entry.id)}<option value={entry.id}>{entry.name}</option>{/each}
      </select></label
    >
    <label
      >Owner<select
        value={item.owner_id ?? ''}
        disabled={plan.locked}
        onchange={(event) => plan.saveItem(itemId, { owner_id: event.currentTarget.value || null })}
      >
        <option value="">No one</option>
        {#each plan.members as member (member.id)}
          <option value={member.id}>{plan.nameOf(member.id)}</option>
        {/each}
      </select></label
    >
  </div>

  {#if imageError}<p class="form-error" role="alert">{imageError}</p>{/if}
  <div class="kind">
    <ItemOptions
      kind={item.kind}
      inTable={item.in_table}
      countAsMeal={item.count_as_meal}
      disabled={plan.locked}
      onChange={(patch) => plan.saveItem(itemId, patch)}
    />
  </div>

  {#if hasPlate(item)}
    <section class="plates" aria-labelledby="{itemId}-plate">
      <h3 id="{itemId}-plate">One portion is</h3>
      <div>
        {#each PLATES as { size, title, weight } (size)}
          <button
            type="button"
            aria-pressed={plate === size}
            disabled={plan.locked}
            onclick={() => plan.saveItem(itemId, { plate: tapPlate(item, size) })}
            ><FoodPlate {size} /><b>{title}</b><span
              >{weight ? `${weight} ${grams}` : 'hard to say'}</span
            ></button
          >
        {/each}
      </div>
    </section>
  {/if}

  <div class="columns" class:two={pickable}>
    {#if pickable}
      <section class="who" aria-label="Who wants it">
        <div class="heading">
          <h3>Who wants it</h3>
          <span class="count">Portions</span>
        </div>
        {#each plan.members as member (member.id)}
          {@const portions = plan.portionsOf(member.id, item.id)}
          <div class="person" class:none={!portions}>
            <MemberAvatar {member} />
            <span>{plan.nameOf(member.id)}</span>
            {#if plan.locked}
              <span class="locked-count">{formatCount(portions)}</span>
            {:else}
              <Stepper
                label={plan.nameOf(member.id)}
                value={portions}
                onChange={(value) => plan.setPick(member.id, item.id, value)}
              />
            {/if}
          </div>
        {/each}
      </section>
    {:else}
      <section aria-label="Who wants it">
        <h3>Who wants it</h3>
        <div class="wants">
          {#each plan.members as member (member.id)}
            {@const wants = wantedBy.has(member.id)}
            <button
              type="button"
              aria-pressed={wants}
              aria-label={plan.nameOf(member.id)}
              disabled={plan.locked}
              onclick={() => plan.setPick(member.id, item.id, wants ? 0 : 1)}
              ><MemberAvatar {member} /><span>{plan.nameOf(member.id)}</span></button
            >
          {/each}
        </div>
      </section>
    {/if}

    {#if !pickable && !ingredients.length}
      <section class="buy" aria-label="How much to buy">
        <h3>How much to buy</h3>
        <div>
          {#if !isVagueUnit(item.unit)}
            <Stepper
              label="How much to buy"
              value={roundPortions(item.portions * item.portion_size)}
              min={1}
              boxed
              disabled={plan.locked}
              onChange={(value) => plan.saveItem(itemId, { portions: value, portion_size: 1 })}
            />
          {/if}
          {@render unitMenu()}
        </div>
      </section>
    {/if}

    {#if ingredients.length || showsPortion || notes.length || !plan.locked}
      <section aria-label="Ingredients" bind:this={list}>
        {#if item.batch && !plan.locked}
          <div class="batch">
            <p>How many portions does 1 {item.unit} make?</p>
            <div>
              <Stepper
                label="Portions"
                value={batchPortions}
                min={1}
                onChange={(value) => (batchPortions = value)}
              />
              <button
                type="button"
                class="btn primary compact"
                onclick={() => plan.saveItem(itemId, { serves: batchPortions })}>Save</button
              >
            </div>
          </div>
        {/if}
        {#if ingredients.length || !plan.locked}
          <div class="heading">
            <h3>Ingredients</h3>
            {#if pickable && ingredients.length && !item.batch}
              <span class="serves"
                >for
                {#if plan.locked}
                  <b>{formatCount(item.serves)}</b>
                {:else}
                  <Stepper
                    label="Ingredients for portions"
                    value={item.serves}
                    min={1}
                    onChange={(value) => plan.saveItem(itemId, { serves: value })}
                  />
                {/if}
                {item.serves === 1 ? 'portion' : 'portions'}</span
              >
            {/if}
          </div>
        {/if}
        {#each ingredients as ingredient, index (ingredient.id)}
          <div
            class="ingredient"
            class:vague={isVagueUnit(ingredient.unit)}
            class:locked={plan.locked}
          >
            <input
              bind:value={ingredient.title}
              aria-label="Ingredient"
              title={ingredient.title}
              maxlength="100"
              disabled={plan.locked}
              onchange={saveIngredients}
            />
            {#if !isVagueUnit(ingredient.unit)}
              <input
                class="amount"
                bind:value={ingredient.amount}
                inputmode="decimal"
                placeholder="1"
                aria-label={`${ingredient.title}: amount`}
                disabled={plan.locked}
                onchange={saveIngredients}
              />
            {/if}
            <UnitSelect
              unit={ingredient.unit}
              names={plan.names}
              label={`${ingredient.title}: unit`}
              disabled={plan.locked}
              onChange={(unit) => {
                ingredient.unit = unit;
                saveIngredients();
              }}
            />
            {#if !plan.locked}
              <button
                type="button"
                class="icon-btn sm danger"
                aria-label={`Remove ${ingredient.title}`}
                onclick={() => {
                  ingredients.splice(index, 1);
                  saveIngredients();
                }}><X size={16} /></button
              >
            {/if}
          </div>
        {/each}
        {#if !plan.locked}
          <button type="button" class="text-btn" onclick={addIngredient}
            ><Plus size={16} />Add ingredient</button
          >
        {/if}
        {#if showsPortion}
          <div class="one">
            <h3>{hasPlate(item) ? 'To buy per portion' : 'One portion'}</h3>
            <div class="ingredient" class:vague={isVagueUnit(item.unit)}>
              {#if !isVagueUnit(item.unit)}
                <input
                  class="amount"
                  value={formatCount(item.portion_size)}
                  inputmode="decimal"
                  aria-label="Amount"
                  disabled={plan.locked}
                  onchange={(event) => {
                    const amount = amountFrom(event.currentTarget.value, item.portion_size);
                    event.currentTarget.value = formatCount(amount);
                    plan.saveItem(itemId, { portion_size: amount });
                  }}
                />
              {/if}
              {@render unitMenu()}
            </div>
          </div>
        {/if}
        {#each notes as entry (entry.id)}
          <label class="note"
            >{entry.where}<input
              value={entry.note}
              maxlength="120"
              disabled={plan.locked}
              onchange={(event) => plan.saveNote(entry.id, event.currentTarget.value.trim())}
            /></label
          >
        {/each}
      </section>
    {/if}
  </div>

  {#if plan.error}<p class="form-error" role="alert">{plan.error}</p>{/if}
  <div class="actions">
    {#if !plan.locked}
      <button
        type="button"
        class="text-btn danger"
        onclick={() => {
          if (!confirming) {
            confirming = true;
            return;
          }
          onClose();
          plan.removeItem(itemId);
        }}>{confirming ? 'Remove for everyone?' : 'Remove'}</button
      >
    {/if}
    <button type="button" class="btn primary" onclick={onClose}>Done</button>
  </div>
</Modal>

<style>
  .total {
    font-size: 0.9375rem;
    color: var(--ink-3);
  }

  .pic-static {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: 16px;
    background: var(--surface-sub);
    font-size: 2.125rem;
    line-height: 1;
  }

  .top {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) minmax(0, 1fr);
    align-items: end;
    gap: 12px 14px;
  }

  .name {
    grid-column: 2 / -1;
  }

  .top label:nth-of-type(2) {
    grid-column: 1 / 3;
  }

  .kind {
    margin-top: 16px;
  }

  .plates {
    margin-top: 22px;
  }

  .plates > div {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
    margin-top: 8px;
  }

  .plates button {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 12px 4px 10px;
    border: 0;
    border-radius: 16px;
    background: var(--surface-sub);
    font-size: 0.8125rem;
    color: var(--ink-2);
  }

  .plates button[aria-pressed='true'] {
    background: color-mix(in srgb, var(--link) 12%, var(--surface));
    box-shadow: inset 0 0 0 2px var(--link);
  }

  .plates button:disabled,
  .wants button:disabled {
    cursor: default;
  }

  .plates button[aria-pressed='true']:disabled,
  .wants button[aria-pressed='true']:disabled {
    opacity: 1;
  }

  .plates button:last-child {
    grid-column: 1 / -1;
    flex-direction: row;
    justify-content: center;
    gap: 8px;
    min-height: 46px;
    padding: 6px;
  }

  .plates button:last-child b {
    margin: 0;
  }

  .plates b {
    margin-top: 4px;
    font-size: 0.9375rem;
    font-weight: 650;
    color: var(--ink);
  }

  .columns {
    display: grid;
    gap: 22px;
    margin-top: 22px;
  }

  h3,
  .count {
    font-size: 0.9375rem;
    font-weight: 650;
    letter-spacing: -0.01em;
    color: var(--ink-2);
  }

  .person {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 46px;
  }

  .person > span:nth-of-type(2) {
    min-width: 0;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .person > :global(.stepper),
  .locked-count {
    margin-left: auto;
  }

  .locked-count {
    width: 124px;
    text-align: center;
    font-size: 1.0625rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .none .locked-count {
    font-weight: 500;
    color: var(--ink-3);
  }

  .none > span:nth-of-type(2) {
    font-weight: 500;
    color: var(--ink-3);
  }

  .wants {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
    --avatar-ring: transparent;
  }

  .wants button {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    max-width: 100%;
    min-height: 44px;
    padding: 0 14px 0 8px;
    border-radius: 99px;
    background: var(--surface-sub);
    font-weight: 500;
    color: var(--ink-2);
  }

  .wants button > span:last-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .wants button[aria-pressed='true'] {
    background: color-mix(in srgb, var(--link) 12%, var(--surface));
    box-shadow: inset 0 0 0 2px var(--link);
    font-weight: 650;
    color: var(--ink);
  }

  .heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 42px;
  }

  /* As wide as the buttons and the number below it. */
  .count {
    width: 124px;
    text-align: center;
  }

  .serves {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.9375rem;
    color: var(--ink-2);
  }

  .ingredient {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 72px 92px auto;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
  }

  .ingredient.vague {
    grid-template-columns: minmax(0, 1fr) 170px auto;
  }

  .ingredient.locked {
    grid-template-columns: minmax(0, 1fr) 72px 92px;
  }

  .ingredient.vague.locked {
    grid-template-columns: minmax(0, 1fr) 170px;
  }

  .ingredient input {
    padding: 8px 11px;
  }

  .ingredient .amount {
    text-align: right;
  }

  .buy > div {
    display: flex;
    align-items: center;
    gap: 14px;
    margin-top: 8px;
  }

  .buy :global(select),
  .buy :global(div > input) {
    width: 130px;
    min-width: 0;
  }

  .one {
    margin-top: 10px;
  }

  .one .ingredient {
    grid-template-columns: 96px 130px;
    margin-top: 6px;
  }

  .batch {
    margin-bottom: 14px;
    padding: 14px 16px;
    border-radius: 16px;
    background: var(--amber-soft);
    color: var(--amber);
    font-weight: 600;
  }

  .batch div {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 10px;
    color: var(--ink);
  }

  .note {
    margin-top: 14px;
  }

  .form-error {
    margin-top: 14px;
  }

  .actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 22px;
  }

  .actions .btn {
    margin-left: auto;
  }

  @media (min-width: 821px) {
    .plates > div {
      grid-template-columns: repeat(5, minmax(0, 1fr));
    }

    .plates button:last-child {
      grid-column: auto;
      flex-direction: column;
      gap: 2px;
      padding: 12px 4px 10px;
    }

    .plates button:last-child b {
      margin-top: 4px;
    }

    .count,
    .locked-count {
      width: 112px;
    }

    .top:has(~ .two) {
      grid-template-columns: auto minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr);
    }

    .top:has(~ .two) label {
      grid-column: auto;
    }

    .two {
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
      gap: 34px;
    }

    .who {
      grid-column: 2;
      grid-row: 1;
    }

    .who h3 {
      padding: 10px 0;
    }

    .person {
      min-height: 42px;
    }
  }
</style>
