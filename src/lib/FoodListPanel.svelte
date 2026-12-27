<script lang="ts">
  import { Check } from '@lucide/svelte';
  import { untrack } from 'svelte';
  import CopyLinkButton from '#lib/CopyLinkButton.svelte';
  import KindIcon from '#lib/KindIcon.svelte';
  import Modal from '#lib/Modal.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { DRINKS_IN_TABLE, FOOD_KINDS, guessNewListKind } from '#lib/food.ts';
  import type { FoodKind } from '#lib/types.ts';

  let {
    plan,
    listId,
    url,
    onCopyUrl,
    onAdded,
    onClose
  }: {
    plan: FoodPlan;
    /** An empty id is a new list. */
    listId: string;
    url: string;
    onCopyUrl: (href: string, toastText?: string) => Promise<boolean>;
    onAdded: (listId: string) => void;
    onClose: () => void;
  } = $props();

  const KINDS: Record<FoodKind, { title: string; note: string }> = {
    meal: { title: 'Meals', note: 'Counts as portions' },
    snack: { title: 'Snacks', note: 'In the table, but not counted' },
    drink: {
      title: 'Drinks',
      note: DRINKS_IN_TABLE ? 'In the table, but not counted' : 'Only picked, not in the table'
    },
    other: { title: 'Just buy', note: 'Only on the shopping list' }
  };

  const list = $derived(plan.lists.find((entry) => entry.id === listId));
  let name = $state(untrack(() => list?.name ?? ''));
  let chosen = $state<FoodKind | null>(untrack(() => list?.kind ?? null));
  let confirming = $state(false);
  let saving = $state(false);
  const kind = $derived(chosen ?? guessNewListKind(name));

  async function save(event: SubmitEvent) {
    event.preventDefault();
    const title = name.trim();
    if (!title || saving) return;
    saving = true;
    if (list) {
      const result = await plan.saveList(list.id, { name: title, kind });
      if (result.ok) onClose();
    } else {
      const id = await plan.addList(title, kind);
      if (id) onAdded(id);
    }
    saving = false;
  }
</script>

<Modal open title={list ? list.name : 'New list'} {onClose} width="min(calc(100vw - 24px), 460px)">
  {#snippet headerExtra()}
    {#if list}<CopyLinkButton {url} label={`Copy link to ${list.name}`} onCopy={onCopyUrl} />{/if}
  {/snippet}
  <form class="stack" onsubmit={save}>
    <!-- svelte-ignore a11y_autofocus -->
    <input
      bind:value={name}
      aria-label="Name"
      placeholder="Name"
      maxlength="40"
      required
      autofocus={!list}
    />
    <div class="kinds" role="radiogroup" aria-label="What is in it">
      {#each FOOD_KINDS as option (option)}
        <button
          type="button"
          role="radio"
          aria-checked={option === kind}
          onclick={() => (chosen = option)}
        >
          <KindIcon kind={option} size={19} />
          <span><b>{KINDS[option].title}</b><small>{KINDS[option].note}</small></span>
          {#if option === kind}<Check size={18} />{/if}
        </button>
      {/each}
    </div>
    {#if plan.error}<p class="form-error" role="alert">{plan.error}</p>{/if}
    <div class="actions">
      {#if list}
        <button
          type="button"
          class="text-btn danger"
          onclick={() => {
            if (!confirming && list.items.length) {
              confirming = true;
              return;
            }
            plan.removeList(list.id);
            onClose();
          }}>{confirming ? `Remove it with ${list.items.length} inside?` : 'Remove'}</button
        >
      {/if}
      <button class="btn primary" disabled={saving}>{list ? 'Save' : 'Add'}</button>
    </div>
  </form>
</Modal>

<style>
  .kinds {
    display: grid;
    gap: 8px;
  }

  .kinds button {
    display: grid;
    grid-template-columns: 24px minmax(0, 1fr) 20px;
    align-items: center;
    gap: 12px;
    min-height: 62px;
    padding: 8px 14px;
    border-radius: 16px;
    border: 1.5px solid var(--line-strong);
    text-align: left;
  }

  .kinds [aria-checked='true'] {
    border-color: var(--ink);
    background: var(--surface-sub);
  }

  b,
  small {
    display: block;
  }

  b {
    font-weight: 650;
  }

  small {
    font-size: 0.875rem;
    color: var(--ink-2);
  }

  .actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .actions .btn {
    margin-left: auto;
  }
</style>
