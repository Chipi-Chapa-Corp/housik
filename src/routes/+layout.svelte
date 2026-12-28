<script lang="ts">
  import '../app.css';
  import { onMount } from 'svelte';
  import { installValidation } from '#lib/validation.ts';
  import { followNewVersions } from '#lib/new-version.ts';
  import { theme } from '#lib/theme.svelte.ts';
  let { children } = $props();
  onMount(() => {
    theme.init();
    document.documentElement.dataset.hydrated = 'true';
    const stops = [installValidation(document), followNewVersions()];
    return () => stops.forEach((stop) => stop());
  });
</script>

{@render children()}
