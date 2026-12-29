<script lang="ts">
  import { tick } from 'svelte';
  import { unitChoices } from '#lib/food.ts';

  let {
    unit,
    names,
    label,
    disabled = false,
    onChange
  }: {
    /** Shown exactly as someone wrote it, whether or not the menu has it. */
    unit: string;
    names: string;
    label: string;
    disabled?: boolean;
    onChange: (unit: string) => void;
  } = $props();

  const OTHER = 'other…';
  let typing = $state(false);
  let input = $state<HTMLInputElement | null>(null);
  const choices = $derived([...new Set([unit, ...unitChoices(names), ''])]);

  async function choose(event: Event & { currentTarget: HTMLSelectElement }) {
    const next = event.currentTarget.value;
    if (next !== OTHER) {
      onChange(next);
      return;
    }
    typing = true;
    await tick();
    input?.focus();
    input?.select();
  }

  function finish() {
    if (!typing || !input) return;
    typing = false;
    const next = input.value.trim();
    if (next !== unit) onChange(next);
  }
</script>

{#if typing}
  <input
    bind:this={input}
    value={unit}
    maxlength="20"
    aria-label={label}
    onblur={finish}
    onkeydown={(event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        finish();
      }
    }}
  />
{:else}
  <select value={unit} aria-label={label} title={unit} {disabled} onchange={choose}>
    {#each choices as choice (choice)}<option value={choice}>{choice || '–'}</option>{/each}
    <option value={OTHER}>Other…</option>
  </select>
{/if}

<style>
  input,
  select {
    padding: 8px 10px;
  }

  select {
    appearance: none;
    padding-right: 24px;
    text-overflow: ellipsis;
    background: var(--surface-sub)
      url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23808590' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")
      no-repeat right 9px center;
  }
</style>
