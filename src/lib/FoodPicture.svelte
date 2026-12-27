<script lang="ts">
  import { foodLetters } from '#lib/food.ts';

  let { emoji, title }: { emoji: string; title: string } = $props();
</script>

{#if emoji}{emoji}{:else}<span class="letters"><small>{foodLetters(title)}</small></span>{/if}

<style>
  /* As big as an emoji of the same font size. */
  .letters {
    display: inline-grid;
    place-items: center;
    width: 1.2em;
    height: 1.2em;
    border-radius: 0.32em;
    background: var(--surface);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    color: var(--ink-2);
    line-height: 1;
    vertical-align: middle;
  }

  .letters small {
    font-size: 0.52em;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
</style>
