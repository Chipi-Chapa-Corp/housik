<script lang="ts">
  import { Package, Utensils } from '@lucide/svelte';
  import type { FoodKind } from '#lib/types.ts';

  let { kind, size = 17 }: { kind: FoodKind; size?: number } = $props();
  const ICONS = {
    food: Utensils,
    other: Package
  };
  const Icon = $derived(ICONS[kind]);
</script>

<Icon {size} aria-hidden="true" />
