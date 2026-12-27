<script lang="ts">
  import { Pencil } from '@lucide/svelte';
  import { EMOJI_CHOICES } from '#lib/food.ts';

  let {
    emoji,
    name,
    onChange
  }: {
    emoji: string;
    name: string;
    onChange: (emoji: string) => void;
  } = $props();

  let open = $state(false);
  let root = $state<HTMLElement | null>(null);
</script>

<svelte:window
  onpointerdown={(event) => {
    if (open && root && !event.composedPath().includes(root)) open = false;
  }}
/>

<span
  class="emoji"
  bind:this={root}
  role="presentation"
  onkeydown={(event) => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      open = false;
    }
  }}
>
  <button
    type="button"
    class="current"
    aria-label={name ? `Change the picture of ${name}` : 'Choose a picture'}
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    {emoji}<i><Pencil size={13} /></i>
  </button>
  {#if open}
    <span class="choices native-scroll" role="group" aria-label="Pictures">
      {#each EMOJI_CHOICES as choice (choice)}
        <button
          type="button"
          class:selected={choice === emoji}
          onclick={() => {
            open = false;
            onChange(choice);
          }}>{choice}</button
        >
      {/each}
    </span>
  {/if}
</span>

<style>
  .emoji {
    position: relative;
    flex: none;
  }

  .current {
    position: relative;
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: 16px;
    background: var(--surface-sub);
    font-size: 2.125rem;
    line-height: 1;
  }

  i {
    position: absolute;
    right: -5px;
    bottom: -5px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--link);
    color: var(--surface);
    box-shadow: 0 0 0 2px var(--surface);
  }

  .choices {
    position: absolute;
    z-index: 6;
    left: 0;
    top: calc(100% + 8px);
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2px;
    width: min(312px, calc(100vw - 76px));
    max-height: 232px;
    overflow-y: auto;
    padding: 8px;
    border-radius: 18px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    box-shadow: var(--shadow-md);
  }

  .choices button {
    height: 40px;
    border-radius: 10px;
    font-size: 1.5rem;
    line-height: 1;
  }

  .choices button:hover,
  .choices .selected {
    background: var(--surface-sub);
  }
</style>
