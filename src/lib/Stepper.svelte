<script lang="ts">
  import { Minus, Plus } from '@lucide/svelte';
  import { formatCount, MAX_PORTIONS, roundPortions } from '#lib/food.ts';

  let {
    value,
    label,
    min = 0,
    boxed = false,
    disabled = false,
    onChange
  }: {
    value: number;
    /** What is counted, for people who can't see the page. */
    label: string;
    /** Where "one less" stops. Any smaller part above zero can still be typed. */
    min?: number;
    /** Looks like a field, for amounts that are typed more often than counted. */
    boxed?: boolean;
    disabled?: boolean;
    onChange: (value: number) => void;
  } = $props();

  const shown = $derived(formatCount(value));

  function type(field: HTMLInputElement) {
    const typed = roundPortions(Number(field.value.trim().replace(',', '.')));
    const enough = min ? typed > 0 : typed >= 0;
    const known = field.value.trim() !== '' && enough && typed <= MAX_PORTIONS;
    if (known && typed !== value) onChange(typed);
    else field.value = shown;
  }
</script>

<span class="stepper" role="group" aria-label={label}>
  <button
    type="button"
    aria-label={`${label}: one less`}
    disabled={disabled || value <= min}
    onclick={() => onChange(Math.max(min, Math.ceil(value) - 1))}><Minus size={17} /></button
  >
  <input
    value={shown}
    class:boxed
    {disabled}
    inputmode="decimal"
    autocomplete="off"
    aria-label={`${label}: how many`}
    style:width={boxed ? undefined : `${Math.max(shown.length, 2) + 1.6}ch`}
    onfocus={(event) => event.currentTarget.select()}
    onchange={(event) => type(event.currentTarget)}
    onkeydown={(event) => {
      if (event.key === 'Enter') event.currentTarget.blur();
    }}
  />
  <button
    type="button"
    aria-label={`${label}: one more`}
    disabled={disabled || value >= MAX_PORTIONS}
    onclick={() => onChange(Math.min(MAX_PORTIONS, Math.floor(value) + 1))}
    ><Plus size={17} /></button
  >
</span>

<style>
  .stepper {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  button {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    color: var(--ink-2);
    background: var(--surface-sub);
  }

  button:hover:not(:disabled) {
    background: color-mix(in srgb, var(--surface-sub) 82%, var(--ink) 10%);
    color: var(--ink);
  }

  input {
    min-width: 40px;
    height: 40px;
    padding: 0;
    border: 0;
    border-radius: 10px;
    background: none;
    text-align: center;
    font-size: 1.0625rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  input:hover {
    background: var(--surface-quiet);
  }

  .boxed {
    width: 84px;
    height: 44px;
    margin: 0 6px;
    border: 1.5px solid var(--line-strong);
    border-radius: 12px;
  }

  @media (min-width: 821px) {
    button {
      width: 34px;
      height: 34px;
    }
  }
</style>
