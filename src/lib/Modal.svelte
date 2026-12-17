<script lang="ts">
  import { X } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  let {
    open = $bindable(false),
    title,
    children,
    headerExtra,
    wide = false,
    flush = false,
    variant = 'default',
    width,
    onClose
  }: {
    open?: boolean;
    title: string;
    children: Snippet;
    headerExtra?: Snippet;
    wide?: boolean;
    flush?: boolean;
    variant?: 'default' | 'receipt' | 'surface';
    width?: string;
    onClose?: () => void;
  } = $props();
  let dialog: HTMLDialogElement;
  let programmaticCloses = 0;
  function dismiss() {
    open = false;
    onClose?.();
  }
  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) {
      programmaticCloses += 1;
      dialog.close();
    }
  });
</script>

<dialog
  bind:this={dialog}
  class:wide
  class:flush
  data-variant={variant}
  style:width
  onclose={() => {
    if (programmaticCloses > 0) {
      programmaticCloses -= 1;
      return;
    }
    if (open && !dialog.open) dismiss();
  }}
  onclick={(e) => {
    if (e.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (
      e.clientX < bounds.left ||
      e.clientX > bounds.right ||
      e.clientY < bounds.top ||
      e.clientY > bounds.bottom
    )
      dismiss();
  }}
  onkeydown={(e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      dismiss();
    }
  }}
>
  <div class="modal-scroll native-scroll">
    <div class="modal-header">
      <div class="modal-header-main">
        <h2>{title}</h2>
        {#if headerExtra}{@render headerExtra()}{/if}
      </div>
      <button class="icon-btn" type="button" aria-label="Close" onclick={dismiss}
        ><X size={20} /></button
      >
    </div>
    {@render children()}
  </div>
</dialog>
