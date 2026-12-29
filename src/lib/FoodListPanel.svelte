<script lang="ts">
  import { untrack } from 'svelte';
  import CopyLinkButton from '#lib/CopyLinkButton.svelte';
  import Modal from '#lib/Modal.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';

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

  const list = $derived(plan.lists.find((entry) => entry.id === listId));
  let name = $state(untrack(() => list?.name ?? ''));
  let confirming = $state(false);
  let saving = $state(false);

  async function save(event: SubmitEvent) {
    event.preventDefault();
    const title = name.trim();
    if (!title || saving) return;
    saving = true;
    if (list) {
      const result = await plan.renameList(list.id, title);
      if (result.ok) onClose();
    } else {
      const id = await plan.addList(title);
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
    {#if plan.error}<p class="form-error" role="alert">{plan.error}</p>{/if}
    <div class="actions">
      {#if list && !plan.locked}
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
