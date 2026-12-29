<script lang="ts">
  import type { FoodKind } from '#lib/types.ts';

  let {
    kind,
    inTable,
    countAsMeal,
    forTable = false,
    disabled = false,
    onChange
  }: {
    kind: FoodKind;
    inTable: boolean;
    countAsMeal: boolean;
    /** Locked to portioned + in meal table when adding directly into a meal cell. */
    forTable?: boolean;
    disabled?: boolean;
    onChange: (patch: { kind?: FoodKind; in_table?: boolean; count_as_meal?: boolean }) => void;
  } = $props();

  function setMode(next: FoodKind) {
    if (disabled || next === kind) return;
    onChange({ kind: next });
  }

  function toggleInTable() {
    if (disabled) return;
    const next = !inTable;
    onChange(next ? { in_table: true } : { in_table: false, count_as_meal: false });
  }

  function toggleCountAsMeal() {
    if (disabled) return;
    onChange({ count_as_meal: !countAsMeal });
  }
</script>

<div class="options">
  {#if !forTable}
    <div class="mode" role="group" aria-label="How it is picked">
      <button
        type="button"
        aria-pressed={kind === 'food'}
        {disabled}
        onclick={() => setMode('food')}>By portions</button
      >
      <button
        type="button"
        aria-pressed={kind === 'other'}
        {disabled}
        onclick={() => setMode('other')}>Fixed amount</button
      >
    </div>
  {/if}

  {#if kind === 'food'}
    <div class="toggles">
      {#if !forTable}
        <button
          type="button"
          class="toggle"
          role="switch"
          aria-checked={inTable}
          {disabled}
          onclick={toggleInTable}
        >
          <i></i><span>In meal table</span>
        </button>
      {/if}
      <button
        type="button"
        class="toggle"
        role="switch"
        aria-checked={countAsMeal}
        {disabled}
        onclick={toggleCountAsMeal}
      >
        <i></i><span>Count as meal</span>
      </button>
    </div>
  {/if}
</div>

<style>
  .options {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .mode {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 4px;
    border-radius: 14px;
    background: var(--surface-sub);
  }

  .mode button {
    min-height: 40px;
    padding: 6px 12px;
    border-radius: 10px;
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--ink-2);
    transition:
      background-color 0.14s var(--ease),
      color 0.14s var(--ease);
  }

  .mode button[aria-pressed='true'] {
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-sm);
  }

  .mode button:disabled,
  .toggle:disabled {
    cursor: default;
  }

  .mode button[aria-pressed='true']:disabled,
  .toggle[aria-checked='true']:disabled {
    opacity: 0.9;
  }

  .toggles {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 20px;
  }

  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-height: 40px;
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--ink);
  }

  .toggle[aria-checked='false'] {
    font-weight: 500;
    color: var(--ink-3);
  }

  .toggle i {
    position: relative;
    flex: none;
    width: 40px;
    height: 24px;
    border-radius: 99px;
    background: var(--ink-3);
    transition: background-color 0.15s var(--ease);
  }

  .toggle i::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--surface);
    transition: transform 0.15s var(--ease);
  }

  .toggle[aria-checked='true'] i {
    background: var(--green);
  }

  .toggle[aria-checked='true'] i::after {
    transform: translateX(16px);
  }
</style>
