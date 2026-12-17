<script lang="ts">
  import { Check, Link2 } from '@lucide/svelte';
  let {
    url,
    label = 'Copy link',
    size = 'sm',
    class: className = '',
    onCopy
  }: {
    url: string | (() => string);
    label?: string;
    size?: 'sm' | 'md';
    class?: string;
    onCopy: (href: string) => Promise<boolean> | boolean;
  } = $props();

  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function handleClick(event: MouseEvent) {
    event.stopPropagation();
    const href = typeof url === 'function' ? url() : url;
    const ok = await onCopy(href);
    if (ok) {
      copied = true;
      clearTimeout(timer);
      timer = setTimeout(() => (copied = false), 1500);
    }
  }
</script>

<button
  type="button"
  class="icon-btn copy-link-btn {className}"
  class:sm={size === 'sm'}
  class:copied
  aria-label={label}
  title={label}
  onclick={handleClick}
>
  {#if copied}
    <Check size={size === 'sm' ? 14 : 17} />
  {:else}
    <Link2 size={size === 'sm' ? 14 : 17} />
  {/if}
</button>
