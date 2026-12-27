<script lang="ts">
  import { Cookie, CupSoda, Package, Utensils } from '@lucide/svelte';
  import type { FoodKind } from '#lib/types.ts';

  let { kind, size = 17 }: { kind: FoodKind; size?: number } = $props();
  const ICONS = { meal: Utensils, snack: Cookie, drink: CupSoda, other: Package };
  const Icon = $derived(ICONS[kind]);
</script>

<Icon {size} aria-hidden="true" />
