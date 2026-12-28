<script lang="ts">
  import { Check, ChevronDown } from '@lucide/svelte';
  import KindIcon from '#lib/KindIcon.svelte';
  import { FOOD_KINDS, KIND_NOTES, KIND_TITLES } from '#lib/food.ts';
  import type { FoodKind } from '#lib/types.ts';

  let {
    kind,
    kinds = FOOD_KINDS,
    onChange
  }: {
    kind: FoodKind;
    kinds?: readonly FoodKind[];
    onChange: (kind: FoodKind) => void;
  } = $props();

  const id = $props.id();
  let trigger: HTMLButtonElement;
  let menu: HTMLDivElement;
  let expanded = $state(false);

  function place() {
    const bounds = trigger.getBoundingClientRect();
    menu.style.width = `${bounds.width}px`;
    menu.style.left = `${bounds.left}px`;
    const below = bounds.bottom + 6;
    menu.style.top = `${
      below + menu.offsetHeight <= innerHeight - 12
        ? below
        : Math.max(12, bounds.top - menu.offsetHeight - 6)
    }px`;
  }

  function toggled(event: ToggleEvent) {
    expanded = event.newState === 'open';
    if (!expanded) return;
    place();
    menu.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
  }

  function choose(next: FoodKind) {
    menu.hidePopover();
    trigger.focus();
    if (next !== kind) onChange(next);
  }

  function keydown(event: KeyboardEvent) {
    if (!menu.matches(':popover-open')) {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      menu.showPopover();
      return;
    }
    const options = [...menu.querySelectorAll<HTMLElement>('[role="option"]')];
    const at = options.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: (at + 1) % options.length,
      ArrowUp: (at - 1 + options.length) % options.length,
      Home: 0,
      End: options.length - 1
    }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      options[to].focus({ preventScroll: true });
    } else if (event.key === 'Escape') {
      // Only this closes, not the window it is in.
      event.preventDefault();
      event.stopPropagation();
      menu.hidePopover();
      trigger.focus();
    } else if (event.key === 'Tab') menu.hidePopover();
  }
</script>

<svelte:window
  onresize={() => {
    if (expanded) menu.hidePopover();
  }}
/>
<svelte:document
  onscrollcapture={() => {
    if (expanded) place();
  }}
/>

{#snippet text(option: FoodKind)}
  <KindIcon kind={option} size={19} />
  <span><b>{KIND_TITLES[option]}</b><small>{KIND_NOTES[option]}</small></span>
{/snippet}

<button
  bind:this={trigger}
  type="button"
  class="trigger"
  popovertarget="{id}-menu"
  aria-label={`Type: ${KIND_TITLES[kind]}`}
  aria-describedby="{id}-note"
  aria-haspopup="listbox"
  aria-expanded={expanded}
  onkeydown={keydown}>{@render text(kind)}<ChevronDown size={18} /></button
>
<span id="{id}-note" hidden>{KIND_NOTES[kind]}</span>
<div
  bind:this={menu}
  id="{id}-menu"
  class="menu"
  popover="auto"
  role="listbox"
  aria-label="Type"
  tabindex="-1"
  ontoggle={toggled}
  onkeydown={keydown}
>
  {#each kinds as option (option)}
    <button
      type="button"
      role="option"
      aria-label={KIND_TITLES[option]}
      aria-selected={option === kind}
      tabindex="-1"
      onclick={() => choose(option)}
      >{@render text(option)}{#if option === kind}<Check size={18} />{/if}</button
    >
  {/each}
</div>

<style>
  button {
    display: grid;
    grid-template-columns: 22px minmax(0, 1fr) 18px;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 56px;
    padding: 7px 14px;
    text-align: left;
    color: var(--ink);
  }

  .trigger {
    border-radius: 14px;
    background: var(--surface-sub);
  }

  .trigger > :global(svg:last-child) {
    color: var(--ink-3);
    transition: transform 0.18s var(--ease);
  }

  .trigger[aria-expanded='true'] > :global(svg:last-child) {
    transform: rotate(180deg);
  }

  b,
  small {
    display: block;
  }

  b {
    font-size: 1rem;
    font-weight: 600;
  }

  small {
    font-size: 0.875rem;
    font-weight: 400;
    color: var(--ink-2);
  }

  .menu {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 6px;
    border: 1px solid var(--line);
    border-radius: 18px;
    background: var(--surface);
    box-shadow: var(--shadow-md);
  }

  .menu button {
    border-radius: 13px;
  }

  .menu button:hover,
  .menu button:focus-visible,
  .menu [aria-selected='true'] {
    background: var(--surface-sub);
  }
</style>
