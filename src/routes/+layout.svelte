<script lang="ts">
  import '../app.css';
  import { onMount } from 'svelte';
  import { installValidation } from '#lib/validation.ts';
  import { theme } from '#lib/theme.svelte.ts';
  let { children } = $props();
  onMount(() => {
    theme.init();
    document.documentElement.dataset.hydrated = 'true';
    return installValidation(document);
  });
</script>

{@render children()}
