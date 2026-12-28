<script lang="ts">
  import { foodLetters } from '#lib/food.ts';

  let { emoji, title, image = '' }: { emoji: string; title: string; image?: string } = $props();
</script>

{#if image}
  <img class="pic" src={image} alt="" decoding="async" />
{:else if emoji}
  {emoji}
{:else}
  <span class="letters"><small>{foodLetters(title)}</small></span>
{/if}

<style>
  .pic {
    display: inline-block;
    width: 1.24em;
    height: 1.24em;
    object-fit: contain;
    vertical-align: -0.2em;
    filter: drop-shadow(0 1px 1.5px rgba(16, 18, 22, 0.2));
  }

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
