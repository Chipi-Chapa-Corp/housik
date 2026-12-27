<script lang="ts">
  import { Plus } from '@lucide/svelte';
  import { untrack } from 'svelte';
  import EmojiButton from '#lib/EmojiButton.svelte';
  import Modal from '#lib/Modal.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { isPlaceable } from '#lib/food.ts';

  let {
    plan,
    listId,
    forMeal,
    onNewList,
    onAdd,
    onClose
  }: {
    plan: FoodPlan;
    listId: string;
    /** Something for a meal can only go to a list of food that has meals. */
    forMeal: boolean;
    onNewList: () => void;
    onAdd: (input: { title: string; list_id: string; emoji: string }) => Promise<boolean>;
    onClose: () => void;
  } = $props();

  let title = $state('');
  let emoji = $state('');
  let choosing = $state(false);
  let missing = $state(false);
  let chosen = $state(untrack(() => listId));
  let saving = $state(false);
  const lists = $derived(plan.lists.filter((list) => !forMeal || isPlaceable(list.kind)));
  const list = $derived(lists.find((entry) => entry.id === chosen) ?? lists[0]);

  async function add(event: SubmitEvent) {
    event.preventDefault();
    if (!title.trim() || !list || saving) return;
    if (!emoji) {
      missing = true;
      choosing = true;
      return;
    }
    saving = true;
    await onAdd({ title: title.trim(), list_id: list.id, emoji });
    saving = false;
  }
</script>

<Modal open title="Add" {onClose} width="min(calc(100vw - 24px), 460px)">
  <form class="stack" onsubmit={add}>
    <div class="name">
      <EmojiButton
        {emoji}
        name=""
        bind:open={choosing}
        {missing}
        onChange={(next) => {
          emoji = next;
          missing = false;
        }}
      />
      <div>
        <!-- svelte-ignore a11y_autofocus -->
        <input
          bind:value={title}
          aria-label="Name"
          placeholder="Name"
          maxlength="100"
          required
          autofocus
        />
      </div>
    </div>
    {#if missing}<p class="form-error" role="alert">Choose an emoji</p>{/if}
    <div class="lists" role="group" aria-label="List">
      {#each lists as entry (entry.id)}
        <button
          type="button"
          aria-pressed={entry.id === list?.id}
          onclick={() => (chosen = entry.id)}>{entry.name}</button
        >
      {/each}
      <button type="button" onclick={onNewList}><Plus size={15} />New list</button>
    </div>
    {#if plan.error}<p class="form-error" role="alert">{plan.error}</p>{/if}
    <div class="modal-actions">
      <button class="btn primary" disabled={saving || !list}>Add</button>
    </div>
  </form>
</Modal>

<style>
  .name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
  }

  .name div {
    flex: 1;
    min-width: 0;
  }

  .lists {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .lists button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 40px;
    padding: 4px 12px;
    border-radius: 99px;
    background: var(--surface-sub);
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink-2);
  }

  .lists [aria-pressed='true'] {
    background: var(--link);
    color: var(--surface);
  }
</style>
