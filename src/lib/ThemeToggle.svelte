<script lang="ts">
  import { Moon, Sun } from '@lucide/svelte';
  import { theme } from '#lib/theme.svelte.ts';
</script>

<button
  type="button"
  class="icon-btn theme-toggle"
  aria-label={theme.current === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
  title={theme.current === 'dark' ? 'Light theme' : 'Dark theme'}
  onclick={() => theme.toggle()}
>
  {#key theme.current}
    <span class="theme-icon-swap">
      {#if theme.current === 'dark'}
        <Sun size={18} />
      {:else}
        <Moon size={18} />
      {/if}
    </span>
  {/key}
</button>
