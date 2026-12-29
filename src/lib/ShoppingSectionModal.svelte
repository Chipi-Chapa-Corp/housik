<script lang="ts">
  import { ArrowDown, ArrowUp } from '@lucide/svelte';
  import { untrack } from 'svelte';
  import Modal from '#lib/Modal.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';

  let {
    plan,
    sectionId,
    itemCount = 0,
    onClose
  }: {
    plan: FoodPlan;
    sectionId: string;
    itemCount?: number;
    onClose: () => void;
  } = $props();

  const index = $derived(plan.sections.findIndex((entry) => entry.id === sectionId));
  const section = $derived(index >= 0 ? plan.sections[index] : undefined);
  let name = $state(untrack(() => section?.name ?? ''));
  let confirming = $state(false);
  let saving = $state(false);

  async function save(event: SubmitEvent) {
    event.preventDefault();
    const title = name.trim();
    if (!title || saving) return;
    saving = true;
    if (section) {
      const result = await plan.renameSection(section.id, title);
      if (result.ok) onClose();
    } else {
      const id = await plan.addSection(title);
      if (id) onClose();
    }
    saving = false;
  }
</script>

<Modal
  open
  title={section ? section.name : 'New section'}
  {onClose}
  width="min(calc(100vw - 24px), 440px)"
>
  <form class="stack" onsubmit={save}>
    <!-- svelte-ignore a11y_autofocus -->
    <input
      bind:value={name}
      aria-label="Section name"
      placeholder="Produce, Dairy, Bakery..."
      maxlength="40"
      required
      autofocus={!section}
    />
    {#if section && plan.sections.length > 1}
      <div class="order-row">
        <span>Order</span>
        <div class="order-btns">
          <button
            type="button"
            class="btn secondary order-btn"
            disabled={index <= 0}
            aria-label="Move section up"
            onclick={() => plan.moveSection(section.id, index - 1)}
          >
            <ArrowUp size={16} />Up
          </button>
          <button
            type="button"
            class="btn secondary order-btn"
            disabled={index >= plan.sections.length - 1}
            aria-label="Move section down"
            onclick={() => plan.moveSection(section.id, index + 1)}
          >
            <ArrowDown size={16} />Down
          </button>
        </div>
      </div>
    {/if}
    {#if plan.error}<p class="form-error" role="alert">{plan.error}</p>{/if}
    <div class="actions">
      {#if section}
        <button
          type="button"
          class="text-btn danger"
          onclick={() => {
            if (!confirming && itemCount > 0) {
              confirming = true;
              return;
            }
            plan.removeSection(section.id);
            onClose();
          }}>{confirming ? 'Remove section? Items move to Unsorted' : 'Remove'}</button
        >
      {/if}
      <button class="btn primary" disabled={saving}>{section ? 'Save' : 'Add'}</button>
    </div>
  </form>
</Modal>

<style>
  .order-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 0.9375rem;
    color: var(--ink-2);
  }

  .order-btns {
    display: flex;
    gap: 8px;
  }

  .order-btn {
    min-height: 38px;
    padding: 0 12px;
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
