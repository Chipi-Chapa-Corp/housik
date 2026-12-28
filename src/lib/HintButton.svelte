<script lang="ts">
  import { CircleQuestionMark } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  import Modal from '#lib/Modal.svelte';

  let { label, title, children }: { label: string; title: string; children: Snippet } = $props();

  let open = $state(false);
</script>

<button
  type="button"
  class="icon-btn"
  aria-label={label}
  aria-haspopup="dialog"
  onclick={() => (open = true)}><CircleQuestionMark size={20} /></button
>
<!-- Escape closes only this, not the window it opened from. -->
<span
  role="presentation"
  onkeydown={(event) => {
    if (event.key === 'Escape') event.stopPropagation();
  }}
>
  <Modal bind:open {title} width="min(calc(100vw - 24px), 440px)">{@render children()}</Modal>
</span>

<style>
  span {
    display: contents;
  }
</style>
